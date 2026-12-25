import { hasAnyRole, type Role } from '@citipod/shared';
import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { WsException } from '@nestjs/websockets';
import { principalOf } from './principal.js';
import { IS_PUBLIC } from './public.decorator.js';
import { AGENT_ONLY, REQUIRED_ROLES, TERMINAL_ALLOWED } from './roles.decorator.js';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (this.isAllowed(context)) return true;
    throw context.getType() === 'ws' ? new WsException('Accès refusé') : new ForbiddenException();
  }

  private isAllowed(context: ExecutionContext): boolean {
    const read = <T>(key: string) =>
      this.reflector.getAllAndOverride<T | undefined>(key, [
        context.getHandler(),
        context.getClass(),
      ]);
    if (read<boolean>(IS_PUBLIC)) return true;

    const principal = principalOf(context);
    const roles = read<Role[]>(REQUIRED_ROLES);
    const terminalAllowed = read<boolean>(TERMINAL_ALLOWED) === true;
    if (!principal) return false;
    const agentOnly = read<boolean>(AGENT_ONLY) === true;
    if (agentOnly || principal.kind === 'agent') return agentOnly && principal.kind === 'agent';
    if (principal.kind === 'terminal') return terminalAllowed;
    return roles ? hasAnyRole(principal.roles, roles) : !terminalAllowed;
  }
}
