import type { VideoAccess } from '@citipod/shared';
import {
  DisconnectReason,
  type LocalTrack,
  type RemoteTrack,
  Room,
  RoomEvent,
  Track,
} from 'livekit-client';
import { ApiError } from '../api/client.js';

const RETRY_MS = 3_000;

export type CallStatus =
  | 'connecting'
  | 'connected'
  /** Coupure réseau : nouvelle tentative en cours. */
  | 'reconnecting'
  /** La même personne a ouvert l'appel dans une autre fenêtre. */
  | 'elsewhere';

export interface Person {
  identity: string;
  /** Null pour le citoyen : son nom ne circule pas dans la visio. */
  name: string | null;
  video: RemoteTrack | null;
  audio: RemoteTrack | null;
}

export interface CallState {
  status: CallStatus;
  people: readonly Person[];
  /** Image de sa propre caméra. */
  self: LocalTrack | null;
  microphone: boolean;
  camera: boolean;
  /** Appareil absent, déjà utilisé, ou refusé dans le navigateur. */
  deviceProblem: boolean;
  /** Le navigateur attend un geste avant de jouer le son. */
  soundBlocked: boolean;
}

const INITIAL: CallState = {
  status: 'connecting',
  people: [],
  self: null,
  microphone: false,
  camera: false,
  deviceProblem: false,
  soundBlocked: false,
};

/**
 * Appel vidéo, tenu jusqu'à `stop`. Chaque entrée demande un nouvel accès à l'API : c'est elle qui
 * décide qui a sa place dans la salle, et une salle change à chaque transfert.
 */
export class Call {
  private room: Room | null = null;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  private current = INITIAL;
  /** Choix de la personne, gardés après une coupure : un micro coupé le reste. */
  private readonly wanted = { microphone: true, camera: true };
  /** Caméra prêtée à l'écran, pour photographier une pièce. */
  private lent = false;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly join: () => Promise<VideoAccess>) {}

  get state(): CallState {
    return this.current;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.update({ status: 'connecting' });
    void this.enter();
  }

  /** Quitte l'appel et éteint la caméra et le micro. */
  stop(): void {
    this.running = false;
    clearTimeout(this.retry);
    const { room } = this;
    this.room = null;
    void room?.disconnect();
    this.current = INITIAL;
  }

  async toggle(device: 'microphone' | 'camera'): Promise<void> {
    this.wanted[device] = !this.wanted[device];
    await this.applyDevice(device);
  }

  /** Coupe l'image de l'appel, puis la rétablit si la personne la voulait. Le son continue. */
  async lendCamera(lent: boolean): Promise<void> {
    if (this.lent === lent) return;
    this.lent = lent;
    await this.applyDevice('camera');
  }

  async allowSound(): Promise<void> {
    await this.room?.startAudio();
  }

  private async enter(): Promise<void> {
    const room = new Room({ adaptiveStream: true, dynacast: true });
    this.room = room;
    try {
      const { url, token } = await this.join();
      if (this.room !== room) return;
      this.listen(room);
      await room.connect(url, token);
      // Écran fermé pendant la connexion.
      if (this.room !== room) return void room.disconnect();
      this.update({ status: 'connected' });
      this.refresh(room);
      // Séparément : sans caméra, on doit au moins s'entendre.
      await this.applyDevice('microphone');
      await this.applyDevice('camera');
    } catch (error) {
      if (this.room !== room) return;
      // Refus définitif : la session est finie. L'écran va changer dès qu'il le saura.
      if (error instanceof ApiError && error.status === 404) return;
      this.enterLater();
    }
  }

  private enterLater(): void {
    if (!this.running) return;
    this.update({ status: 'reconnecting', people: [] });
    clearTimeout(this.retry);
    this.retry = setTimeout(() => void this.enter(), RETRY_MS);
  }

  private listen(room: Room): void {
    const refresh = () => this.refresh(room);
    for (const event of [
      RoomEvent.ParticipantConnected,
      RoomEvent.ParticipantDisconnected,
      RoomEvent.TrackSubscribed,
      RoomEvent.TrackUnsubscribed,
      RoomEvent.TrackMuted,
      RoomEvent.TrackUnmuted,
      RoomEvent.LocalTrackPublished,
      RoomEvent.LocalTrackUnpublished,
      RoomEvent.AudioPlaybackStatusChanged,
    ] as const)
      room.on(event, refresh);
    room.on(RoomEvent.Reconnecting, () => this.updateFrom(room, { status: 'reconnecting' }));
    room.on(RoomEvent.Reconnected, () => this.updateFrom(room, { status: 'connected' }));
    room.on(RoomEvent.Disconnected, (reason) => {
      if (this.room !== room) return;
      if (reason === DisconnectReason.DUPLICATE_IDENTITY) {
        // Revenir aussitôt chasserait l'autre fenêtre, qui ferait de même, sans fin.
        this.stop();
        this.update({ status: 'elsewhere' });
      } else if (this.current.status !== 'connecting') this.enterLater();
    });
  }

  private async applyDevice(device: 'microphone' | 'camera'): Promise<void> {
    const { room } = this;
    if (!room) return;
    const { localParticipant } = room;
    const enabled = this.wanted[device] && !(device === 'camera' && this.lent);
    try {
      if (device === 'camera') await localParticipant.setCameraEnabled(enabled);
      else await localParticipant.setMicrophoneEnabled(enabled);
      if (enabled) this.updateFrom(room, { deviceProblem: false });
    } catch {
      this.wanted[device] = false;
      this.updateFrom(room, { deviceProblem: true });
    }
    this.refresh(room);
  }

  private refresh(room: Room): void {
    const people = [...room.remoteParticipants.values()].map((participant) => {
      const track = (source: Track.Source) => {
        const publication = participant.getTrackPublication(source);
        return publication && !publication.isMuted ? (publication.track ?? null) : null;
      };
      return {
        identity: participant.identity,
        name: participant.name || null,
        video: track(Track.Source.Camera),
        audio: track(Track.Source.Microphone),
      };
    });
    const { localParticipant } = room;
    this.updateFrom(room, {
      people,
      microphone: localParticipant.isMicrophoneEnabled,
      camera: localParticipant.isCameraEnabled,
      self: localParticipant.isCameraEnabled
        ? (localParticipant.getTrackPublication(Track.Source.Camera)?.track ?? null)
        : null,
      soundBlocked: !room.canPlaybackAudio,
    });
  }

  private updateFrom(room: Room, change: Partial<CallState>): void {
    if (this.room === room) this.update(change);
  }

  private update(change: Partial<CallState>): void {
    this.current = { ...this.current, ...change };
    for (const listener of this.listeners) listener();
  }
}
