import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client.js';
import { Call } from './call.js';

interface FakeRoom {
  emit: (event: string, payload?: unknown) => void;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  remoteParticipants: Map<string, unknown>;
  localParticipant: {
    setCameraEnabled: ReturnType<typeof vi.fn>;
    setMicrophoneEnabled: ReturnType<typeof vi.fn>;
  };
}
const livekit = vi.hoisted(() => ({ rooms: [] as unknown[], noCamera: false }));

vi.mock('livekit-client', async (original) => {
  const real = await original<typeof import('livekit-client')>();
  class Room {
    listeners = new Map<string, (payload?: unknown) => void>();
    remoteParticipants = new Map();
    canPlaybackAudio = true;
    connect = vi.fn(async () => {});
    disconnect = vi.fn(async () => {});
    startAudio = vi.fn(async () => {});
    localParticipant = {
      isCameraEnabled: false,
      isMicrophoneEnabled: false,
      getTrackPublication: () => ({ track: 'image locale' }),
      setCameraEnabled: vi.fn(async (on: boolean) => {
        if (on && livekit.noCamera) throw new Error('NotFoundError');
        this.localParticipant.isCameraEnabled = on;
      }),
      setMicrophoneEnabled: vi.fn(async (on: boolean) => {
        this.localParticipant.isMicrophoneEnabled = on;
      }),
    };
    constructor() {
      livekit.rooms.push(this);
    }
    on(event: string, listener: (payload?: unknown) => void) {
      this.listeners.set(event, listener);
    }
    emit(event: string, payload?: unknown) {
      this.listeners.get(event)?.(payload);
    }
  }
  return { ...real, Room };
});
const { DisconnectReason, RoomEvent } = await import('livekit-client');

const rooms = livekit.rooms as FakeRoom[];
const last = () => rooms.at(-1)!;
const access = { url: 'ws://video.test', token: 'accès' };
const settle = () => vi.advanceTimersByTimeAsync(0);
const RETRY = 3_000;

beforeEach(() => {
  vi.useFakeTimers();
  rooms.length = 0;
  livekit.noCamera = false;
});
afterEach(() => vi.useRealTimers());

async function started(join = vi.fn(async () => access)) {
  const call = new Call(join);
  call.start();
  await settle();
  return { call, join };
}

describe('appel vidéo', () => {
  it('entre dans la salle donnée par l’API, avec la caméra et le micro', async () => {
    const { call } = await started();
    expect(last().connect).toHaveBeenCalledWith(access.url, access.token);
    expect(call.state).toMatchObject({
      status: 'connected',
      camera: true,
      microphone: true,
      self: 'image locale',
    });
  });

  it('montre l’autre personne, et masque une image coupée', async () => {
    const { call } = await started();
    const publication = { track: 'image', isMuted: false };
    last().remoteParticipants.set('citizen', {
      identity: 'citizen',
      name: '',
      getTrackPublication: () => publication,
    });
    last().emit(RoomEvent.TrackSubscribed);
    expect(call.state.people).toEqual([
      { identity: 'citizen', name: null, video: 'image', audio: 'image' },
    ]);
    publication.isMuted = true;
    last().emit(RoomEvent.TrackMuted);
    expect(call.state.people[0]?.video).toBeNull();
  });

  it('garde le son quand la caméra ne répond pas', async () => {
    livekit.noCamera = true;
    const { call } = await started();
    expect(call.state).toMatchObject({
      status: 'connected',
      microphone: true,
      camera: false,
      deviceProblem: true,
    });
  });

  it('revient après une coupure avec un nouvel accès, sans rallumer un micro coupé', async () => {
    const { call, join } = await started();
    await call.toggle('microphone');
    last().emit(RoomEvent.Disconnected, DisconnectReason.SIGNAL_CLOSE);
    expect(call.state.status).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(RETRY);
    expect(join).toHaveBeenCalledTimes(2);
    expect(call.state).toMatchObject({ status: 'connected', microphone: false, camera: true });
  });

  it('réessaie tant que l’API ne répond pas, et s’arrête si la session est finie', async () => {
    const join = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(503, 'injoignable'))
      .mockRejectedValue(new ApiError(404, 'Aucune session'));
    await started(join);
    await vi.advanceTimersByTimeAsync(RETRY * 5);
    expect(join).toHaveBeenCalledTimes(2);
  });

  it('cède la place à une autre fenêtre, et ne la reprend que sur demande', async () => {
    const { call, join } = await started();
    last().emit(RoomEvent.Disconnected, DisconnectReason.DUPLICATE_IDENTITY);
    await vi.advanceTimersByTimeAsync(RETRY * 5);
    expect(call.state.status).toBe('elsewhere');
    expect(join).toHaveBeenCalledTimes(1);
    call.start();
    await settle();
    expect(call.state.status).toBe('connected');
  });

  it('prête sa caméra à l’écran, puis la reprend si elle était allumée', async () => {
    const { call } = await started();
    await call.lendCamera(true);
    expect(call.state).toMatchObject({ camera: false, microphone: true });
    await call.lendCamera(false);
    expect(call.state.camera).toBe(true);

    await call.toggle('camera');
    await call.lendCamera(true);
    await call.lendCamera(false);
    expect(call.state.camera).toBe(false);
  });

  it('éteint tout à l’arrêt, même pendant la connexion', async () => {
    const { call } = await started();
    const first = last();
    call.stop();
    expect(first.disconnect).toHaveBeenCalled();

    let open = (_: typeof access) => {};
    const slow = new Call(() => new Promise((resolve) => (open = resolve)));
    slow.start();
    slow.stop();
    open(access);
    await settle();
    expect(last().connect).not.toHaveBeenCalled();
    expect(last().localParticipant.setCameraEnabled).not.toHaveBeenCalled();
  });
});
