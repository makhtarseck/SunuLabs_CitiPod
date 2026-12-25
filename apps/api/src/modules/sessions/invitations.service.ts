import { isAssisted } from '@citipod/shared';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Session } from '#prisma/client.js';
import { type Actor, staffId } from '../../auth/principal.js';
import { SessionEngine, type Unit } from './session-engine.service.js';

/** Invitation d'un collègue habilité dans l'appel en cours (§4.5). Un seul invité à la fois. */
@Injectable()
export class InvitationsService {
  constructor(private readonly engine: SessionEngine) {}

  invite(actor: Actor, guestId: string): Promise<void> {
    return this.engine.run(actor, async (unit) => {
      const session = await this.own(unit, actor);
      if (!isAssisted(session.state))
        throw new ConflictException(`Action impossible dans l’état ${session.state}`);
      if (session.guestId) throw new ConflictException('Un collègue est déjà invité');
      const colleagues = await this.engine.colleagues(unit, session);
      if (!colleagues.some(({ id }) => id === guestId))
        throw new ConflictException('Cet opérateur n’est pas disponible');
      await this.engine.setGuest(unit, session, 'guest_invited', guestId);
    });
  }

  /** L'opérateur retire son invité, ou annule l'invitation. */
  remove(actor: Actor): Promise<void> {
    return this.engine.run(actor, async (unit) => {
      const session = await this.own(unit, actor);
      if (!session.guestId) throw noInvitation();
      await this.engine.setGuest(unit, session, 'guest_removed', null);
      await this.engine.assign(unit);
    });
  }

  accept(actor: Actor): Promise<void> {
    return this.engine.run(actor, async (unit) => {
      const session = await this.engine.ofGuest(unit, staffId(actor));
      if (!session) throw noInvitation();
      if (session.guestJoinedAt) return;
      await this.engine.setGuest(unit, session, 'guest_joined', session.guestId, true);
    });
  }

  /** L'invité refuse l'invitation, ou quitte l'appel. */
  leave(actor: Actor): Promise<void> {
    return this.engine.run(actor, async (unit) => {
      const session = await this.engine.ofGuest(unit, staffId(actor));
      if (!session) throw noInvitation();
      await this.engine.setGuest(unit, session, 'guest_left', null);
      await this.engine.assign(unit);
    });
  }

  private async own(unit: Unit, actor: Actor): Promise<Session> {
    const session = await this.engine.ofOperator(unit, staffId(actor));
    if (!session) throw new NotFoundException('Aucune session en cours');
    return session;
  }
}

const noInvitation = () => new NotFoundException('Aucune invitation');
