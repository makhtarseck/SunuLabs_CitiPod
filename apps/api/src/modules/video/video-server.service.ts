import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { SignJWT } from 'jose';
import { ENV, type Env } from '../../config/env.js';

const TIMEOUT_MS = 3_000;
/** Durée pour entrer dans la salle. Une fois dedans, l'appel n'est pas limité. */
export const JOIN_TOKEN_SECONDS = 120;

export interface Participant {
  identity: string;
  /** Nom affiché aux autres participants ; null pour le citoyen. */
  name: string | null;
}

export interface VideoAccess {
  url: string;
  token: string;
  expiresAt: Date;
}

/**
 * API serveur de LiveKit, sans rien de propre à LiveKit ou à OpenVidu : jetons JWT signés et
 * appels RoomService en JSON. Aucun droit d'enregistrement n'est jamais accordé.
 */
@Injectable()
export class VideoServer {
  private readonly key: Uint8Array;

  constructor(@Inject(ENV) private readonly env: Env) {
    this.key = new TextEncoder().encode(env.LIVEKIT_API_SECRET);
  }

  async access(room: string, { identity, name }: Participant): Promise<VideoAccess> {
    const expiresAt = new Date(Date.now() + JOIN_TOKEN_SECONDS * 1_000);
    const token = await this.sign(
      {
        ...(name && { name }),
        video: {
          room,
          roomJoin: true,
          canSubscribe: true,
          canPublish: true,
          canPublishSources: ['camera', 'microphone'],
          canPublishData: false,
          canUpdateOwnMetadata: false,
        },
      },
      expiresAt,
      identity,
    );
    return { url: this.env.LIVEKIT_PUBLIC_URL, token, expiresAt };
  }

  /** Échoue si le serveur ne répond pas : mieux vaut le savoir avant de lancer l'appel. */
  async assertAvailable(): Promise<void> {
    try {
      const response = await fetch(this.env.LIVEKIT_URL, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.ok) return;
    } catch {
      // Même réponse que pour un serveur en erreur.
    }
    throw new ServiceUnavailableException('Visio indisponible');
  }

  async rooms(): Promise<string[]> {
    const { rooms } = await this.call<{ rooms?: { name: string }[] }>('ListRooms', {
      roomList: true,
    });
    return (rooms ?? []).map((room) => room.name);
  }

  async identities(room: string): Promise<string[]> {
    const { participants } = await this.call<{ participants?: { identity: string }[] }>(
      'ListParticipants',
      { roomAdmin: true, room },
      { room },
    );
    return (participants ?? []).map((participant) => participant.identity);
  }

  /** Ferme la salle et déconnecte tout le monde. Sans effet si elle n'existe pas. */
  async close(room: string): Promise<void> {
    await this.call('DeleteRoom', { roomCreate: true }, { room });
  }

  async remove(room: string, identity: string): Promise<void> {
    await this.call('RemoveParticipant', { roomAdmin: true, room }, { room, identity });
  }

  private async call<T>(method: string, video: object, body: object = {}): Promise<T> {
    const token = await this.sign({ video }, new Date(Date.now() + 60_000));
    const response = await fetch(`${this.env.LIVEKIT_URL}/twirp/livekit.RoomService/${method}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // 404 : salle ou participant déjà parti, ce qui est le but recherché.
    if (response.status === 404) return {} as T;
    if (!response.ok) throw new Error(`LiveKit a refusé ${method} (HTTP ${response.status})`);
    return (await response.json()) as T;
  }

  private sign(claims: { video: object }, expiresAt: Date, subject?: string): Promise<string> {
    const jwt = new SignJWT({ ...claims })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer(this.env.LIVEKIT_API_KEY)
      .setNotBefore(new Date(Date.now() - 10_000))
      .setExpirationTime(expiresAt);
    return (subject ? jwt.setSubject(subject) : jwt).sign(this.key);
  }
}
