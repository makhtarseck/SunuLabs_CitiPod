import type { Role } from '@citipod/shared';
import { createParamDecorator, type ExecutionContext, ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import type { Socket } from 'socket.io';
import type { AccessScope } from '../database/access-scope.js';

/** Membre du personnel, enregistré et actif dans la base. */
export interface StaffPrincipal {
  kind: 'staff';
  userId: string;
  roles: readonly Role[];
  /** Administration de rattachement ; null si mutualisé ou rattaché à la plateforme. */
  administrationId: string | null;
  /** Rattachement et habilitations en cours de validité. */
  administrationIds: readonly string[];
  serviceIds: readonly string[];
}

export interface TerminalPrincipal {
  kind: 'terminal';
  terminalId: string;
  centerId: string;
}

export type Principal = StaffPrincipal | TerminalPrincipal;

/** Auteur d'une opération, tel qu'inscrit dans le journal d'audit. */
export interface Actor {
  principal: Principal;
  requestId: string | null;
}

export type AuthenticatedRequest = Request & { id?: unknown; principal?: Principal };

export function isPlatformAdmin(principal: Principal): boolean {
  return principal.kind === 'staff' && principal.roles.includes('super_admin');
}

/** Périmètre SQL d'une identité. Seul super_admin accède à toutes les administrations. */
export function scopeOf(principal: Principal): AccessScope {
  if (principal.kind === 'terminal') return { kind: 'terminal', terminalId: principal.terminalId };
  if (isPlatformAdmin(principal)) return { kind: 'platform' };
  return { kind: 'administrations', administrationIds: principal.administrationIds };
}

/** Périmètre de gestion : un agency_admin ne gère que son administration, même habilité ailleurs. */
export function managementScope(principal: Principal): AccessScope {
  if (isPlatformAdmin(principal)) return { kind: 'platform' };
  const own = principal.kind === 'staff' ? principal.administrationId : null;
  return { kind: 'administrations', administrationIds: own ? [own] : [] };
}

/** Identifiant d'un membre du personnel, sur une route qui lui est réservée. */
export function staffId({ principal }: Actor): string {
  if (principal.kind !== 'staff') throw new ForbiddenException('Réservé au personnel');
  return principal.userId;
}

export function terminalId({ principal }: Actor): string {
  if (principal.kind !== 'terminal') throw new ForbiddenException('Réservé aux bornes');
  return principal.terminalId;
}

export function socketPrincipal(socket: Socket): Principal | undefined {
  return (socket.data as { principal?: Principal }).principal;
}

export function principalOf(context: ExecutionContext): Principal | undefined {
  return context.getType() === 'ws'
    ? socketPrincipal(context.switchToWs().getClient<Socket>())
    : context.switchToHttp().getRequest<AuthenticatedRequest>().principal;
}

/** Injecte l'auteur de la requête HTTP ou de l'événement WebSocket. */
export const CurrentActor = createParamDecorator(
  (_data: unknown, context: ExecutionContext): Actor => {
    const principal = principalOf(context);
    if (!principal) throw new Error('CurrentActor utilisé sur une route publique');
    const requestId =
      context.getType() === 'http'
        ? context.switchToHttp().getRequest<AuthenticatedRequest>().id
        : undefined;
    return { principal, requestId: typeof requestId === 'string' ? requestId : null };
  },
);
