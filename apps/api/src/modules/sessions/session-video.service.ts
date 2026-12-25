import { randomUUID } from 'node:crypto';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, Session } from '#prisma/client.js';
import type { Actor } from '../../auth/principal.js';
import { PeriodicTask } from '../../common/periodic-task.js';
import { ScopedDatabase } from '../../database/scoped-database.service.js';
import { AuditService } from '../audit/audit.service.js';
import { type Participant, type VideoAccess, VideoServer } from '../video/video-server.service.js';

const PREFIX = 'citipod-';
export const newVideoRoom = () => `${PREFIX}${randomUUID()}`;

export const CITIZEN = 'citizen';
export const staffIdentity = (userId: string) => `staff-${userId}`;

type Occupancy = Pick<Session, 'state' | 'operatorId' | 'guestId' | 'guestJoinedAt'> & {
  terminal: { isActive: boolean };
  operator: { isActive: boolean } | null;
  guest: { isActive: boolean } | null;
};

/** Qui peut se trouver dans la salle en ce moment. Personne avant l'acceptation de l'opérateur. */
export function expectedIdentities(session: Occupancy): string[] {
  if (session.state === 'CONNECTING') return [];
  const { operator, guest, operatorId, guestId } = session;
  return [
    ...(session.terminal.isActive ? [CITIZEN] : []),
    ...(operator?.isActive && operatorId ? [staffIdentity(operatorId)] : []),
    ...(guest?.isActive && guestId && session.guestJoinedAt ? [staffIdentity(guestId)] : []),
  ];
}

const ACTIVE = { select: { isActive: true, displayName: true } } as const;
const OCCUPANCY = {
  terminal: { select: { isActive: true } },
  operator: ACTIVE,
  guest: ACTIVE,
} as const satisfies Prisma.SessionInclude;

/**
 * Accès à la visio d'une session, et surveillance des salles. La surveillance rattrape ce qui a
 * pu échouer (serveur vidéo injoignable) et exclut un jeton encore valide mais devenu illégitime.
 */
@Injectable()
export class SessionVideo extends PeriodicTask {
  constructor(
    private readonly db: ScopedDatabase,
    private readonly audit: AuditService,
    private readonly server: VideoServer,
  ) {
    super(10_000, 10_000);
  }

  /** Jeton pour la session en cours de la borne, de l'opérateur ou de l'invité. */
  async join(actor: Actor, as: 'terminal' | 'operator' | 'guest'): Promise<VideoAccess> {
    const { principal } = actor;
    const id = principal.kind === 'terminal' ? principal.terminalId : principal.userId;
    const where: Prisma.SessionWhereInput = {
      terminal: { terminalId: id },
      operator: { operatorId: id },
      guest: { guestId: id, guestJoinedAt: { not: null } },
    }[as];
    const { room, participant } = await this.db.asSystem(async (tx) => {
      const session = await tx.session.findFirst({
        where: { ...where, endedAt: null, state: { not: 'SESSION_CLOSING' } },
        include: OCCUPANCY,
      });
      if (!session) throw new NotFoundException('Aucune session en cours');
      const identity = as === 'terminal' ? CITIZEN : staffIdentity(id);
      if (!session.videoRoom || !expectedIdentities(session).includes(identity))
        throw new ConflictException('La visio n’est pas ouverte pour cette session');
      const name = as === 'terminal' ? null : (session[as]?.displayName ?? null);
      await this.audit.record(tx, actor, {
        action: 'session.video_access',
        resourceType: 'Session',
        resourceId: session.id,
        administrationId: session.administrationId,
        metadata: { as },
      });
      return { room: session.videoRoom, participant: { identity, name } satisfies Participant };
    });
    await this.server.assertAvailable();
    return this.server.access(room, participant);
  }

  /** Effet immédiat d'un changement. Un échec sera rattrapé par la surveillance. */
  async apply(before: Session, after: Session): Promise<void> {
    if (!before.videoRoom) return;
    try {
      if (after.videoRoom !== before.videoRoom) await this.server.close(before.videoRoom);
      else if (before.guestId && after.guestId !== before.guestId)
        await this.server.remove(before.videoRoom, staffIdentity(before.guestId));
    } catch {
      this.logger.warn('Salle de visio non mise à jour : nouvel essai par la surveillance');
    }
  }

  protected run(): Promise<void> {
    return this.reconcile();
  }

  async reconcile(): Promise<void> {
    // Les salles d'abord : une salle listée a forcément déjà son nom en base.
    const rooms = (await this.server.rooms()).filter((name) => name.startsWith(PREFIX));
    if (rooms.length === 0) return;
    const sessions = await this.db.asSystem((tx) =>
      tx.session.findMany({ where: { videoRoom: { in: rooms } }, include: OCCUPANCY }),
    );
    const known = new Map(sessions.map((session) => [session.videoRoom, session]));
    for (const room of rooms) {
      const session = known.get(room);
      if (!session) {
        await this.server.close(room);
        continue;
      }
      const expected = expectedIdentities(session);
      for (const identity of await this.server.identities(room))
        if (!expected.includes(identity)) await this.server.remove(room, identity);
    }
  }
}
