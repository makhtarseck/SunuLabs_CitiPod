import { randomBytes } from 'node:crypto';
import { isRole, type Role, TERMINAL_ROLE } from '@citipod/shared';
import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';

const TIMEOUT_MS = 8_000;

export interface NewStaffAccount {
  username: string;
  email: string;
  firstName: string;
  lastName: string;
}

export interface StaffAccount {
  username: string;
  email: string | null;
  enabled: boolean;
}

interface RoleRepresentation {
  id: string;
  name: string;
}

export const generateSecret = () => randomBytes(24).toString('base64url');

/**
 * Gestion des comptes et des bornes dans Keycloak, avec un compte de service limité à ce realm.
 * Les journaux ne contiennent que la méthode et le statut : jamais de corps ni d'identifiant.
 */
@Injectable()
export class KeycloakAdmin {
  private readonly logger = new Logger(KeycloakAdmin.name);
  private token: { value: string; expiresAt: number } | null = null;

  constructor(@Inject(ENV) private readonly env: Env) {}

  // --- Personnel ----------------------------------------------------------

  /** Crée un compte. Le mot de passe provisoire devra être changé à la première connexion. */
  async createStaff(account: NewStaffAccount, temporaryPassword: string): Promise<string> {
    const response = await this.request('POST', '/users', {
      ...account,
      enabled: true,
      emailVerified: true,
      credentials: [{ type: 'password', value: temporaryPassword, temporary: true }],
    });
    return createdId(response);
  }

  async getStaff(id: string): Promise<StaffAccount> {
    const user = await this.json<{ username: string; email?: string; enabled: boolean }>(
      `/users/${id}`,
    );
    return { username: user.username, email: user.email ?? null, enabled: user.enabled };
  }

  async getRoles(userId: string): Promise<Role[]> {
    const roles = await this.realmRoles(userId);
    return roles.map((role) => role.name).filter(isRole);
  }

  /** Remplace les rôles CitiPod, sans toucher aux rôles techniques de Keycloak. */
  async setRoles(userId: string, roles: readonly Role[]): Promise<void> {
    const current = (await this.realmRoles(userId)).filter((role) => isRole(role.name));
    const removed = current.filter((role) => !(roles as readonly string[]).includes(role.name));
    const missing = roles.filter((name) => !current.some((role) => role.name === name));
    const added = await Promise.all(missing.map((name) => this.role(name)));
    const path = `/users/${userId}/role-mappings/realm`;
    // Retirer d'abord : en cas d'échec, il manque un droit au lieu d'en rester un de trop.
    if (removed.length > 0) await this.request('DELETE', path, removed);
    if (added.length > 0) await this.request('POST', path, added);
  }

  async setStaffEnabled(id: string, enabled: boolean): Promise<void> {
    // Keycloak remplace la fiche entière : on renvoie donc celle qui existe.
    const user = await this.json<Record<string, unknown>>(`/users/${id}`);
    await this.request('PUT', `/users/${id}`, { ...user, enabled });
    if (!enabled) await this.logout(id);
  }

  async resetPassword(id: string, temporaryPassword: string): Promise<void> {
    await this.request('PUT', `/users/${id}/reset-password`, {
      type: 'password',
      value: temporaryPassword,
      temporary: true,
    });
    await this.logout(id);
  }

  async logout(id: string): Promise<void> {
    await this.request('POST', `/users/${id}/logout`);
  }

  async deleteStaff(id: string): Promise<void> {
    await this.request('DELETE', `/users/${id}`);
  }

  // --- Bornes -------------------------------------------------------------

  /** Crée le client confidentiel d'une borne et renvoie son secret, connu de ce seul appel. */
  async createTerminal(clientId: string, name: string): Promise<string> {
    const secret = generateSecret();
    const response = await this.request('POST', '/clients', {
      clientId,
      name,
      secret,
      enabled: true,
      protocol: 'openid-connect',
      publicClient: false,
      serviceAccountsEnabled: true,
      standardFlowEnabled: false,
      implicitFlowEnabled: false,
      directAccessGrantsEnabled: false,
      protocolMappers: [
        {
          name: 'audience-citipod-api',
          protocol: 'openid-connect',
          protocolMapper: 'oidc-audience-mapper',
          config: {
            'included.custom.audience': this.env.KEYCLOAK_AUDIENCE,
            'access.token.claim': 'true',
          },
        },
      ],
    });
    const id = createdId(response);
    try {
      const account = await this.json<{ id: string }>(`/clients/${id}/service-account-user`);
      await this.request('POST', `/users/${account.id}/role-mappings/realm`, [
        await this.role(TERMINAL_ROLE),
      ]);
    } catch (error) {
      await this.request('DELETE', `/clients/${id}`);
      throw error;
    }
    return secret;
  }

  async rotateTerminalSecret(clientId: string): Promise<string> {
    const id = await this.clientUuid(clientId);
    const response = await this.request('POST', `/clients/${id}/client-secret`);
    return ((await response.json()) as { value: string }).value;
  }

  async setTerminalEnabled(clientId: string, enabled: boolean): Promise<void> {
    const id = await this.clientUuid(clientId);
    const client = await this.json<Record<string, unknown>>(`/clients/${id}`);
    await this.request('PUT', `/clients/${id}`, { ...client, enabled });
  }

  async deleteTerminal(clientId: string): Promise<void> {
    await this.request('DELETE', `/clients/${await this.clientUuid(clientId)}`);
  }

  // --- Technique ----------------------------------------------------------

  private async clientUuid(clientId: string): Promise<string> {
    const query = new URLSearchParams({ clientId });
    const [client] = await this.json<{ id: string }[]>(`/clients?${query}`);
    if (!client) throw new NotFoundException('Borne absente de Keycloak');
    return client.id;
  }

  private realmRoles(userId: string): Promise<RoleRepresentation[]> {
    return this.json(`/users/${userId}/role-mappings/realm`);
  }

  private async role(name: string): Promise<RoleRepresentation> {
    const { id } = await this.json<RoleRepresentation>(`/roles/${name}`);
    return { id, name };
  }

  private async json<T>(path: string): Promise<T> {
    return (await (await this.request('GET', path)).json()) as T;
  }

  private async request(method: string, path: string, body?: unknown): Promise<Response> {
    const response = await this.fetch(`${this.env.KEYCLOAK_ADMIN_URL}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${await this.accessToken()}`,
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    if (response.ok) return response;
    if (response.status === 409) throw new ConflictException('Ce compte existe déjà');
    if (response.status === 404) throw new NotFoundException('Compte absent de Keycloak');
    if (response.status === 401) this.token = null;
    this.logger.error(`Keycloak a refusé ${method} (HTTP ${response.status})`);
    throw new ServiceUnavailableException('Service de comptes indisponible');
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now()) return this.token.value;
    const response = await this.fetch(this.env.KEYCLOAK_TOKEN_URL, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: this.env.KEYCLOAK_API_CLIENT_ID,
        client_secret: this.env.KEYCLOAK_API_CLIENT_SECRET,
      }),
    });
    if (!response.ok) {
      this.logger.error(`Compte de service refusé par Keycloak (HTTP ${response.status})`);
      throw new ServiceUnavailableException('Service de comptes indisponible');
    }
    const token = (await response.json()) as { access_token: string; expires_in: number };
    const lifetime = Math.max(0, token.expires_in - 15) * 1_000;
    this.token = { value: token.access_token, expiresAt: Date.now() + lifetime };
    return token.access_token;
  }

  private async fetch(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      this.logger.error('Keycloak injoignable');
      throw new ServiceUnavailableException('Service de comptes indisponible');
    }
  }
}

function createdId(response: Response): string {
  const id = response.headers.get('location')?.split('/').at(-1);
  if (!id) throw new ServiceUnavailableException('Service de comptes indisponible');
  return id;
}
