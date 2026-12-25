import type { AddressInfo } from 'node:net';
import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';
import { io, type Socket } from 'socket.io-client';
import { Authenticator } from '../src/auth/authenticator.service.js';
import { HttpThrottlerGuard } from '../src/auth/http-throttler.guard.js';
import { JwtAuthGuard } from '../src/auth/jwt-auth.guard.js';
import type { Principal } from '../src/auth/principal.js';
import { Roles } from '../src/auth/roles.decorator.js';
import { RolesGuard } from '../src/auth/roles.guard.js';
import {
  agentRoom,
  RealtimeGateway,
  serviceRoom,
  terminalRoom,
} from '../src/realtime/realtime.gateway.js';
import { TerminalPresence } from '../src/realtime/terminal-presence.service.js';

@WebSocketGateway()
class ProtectedGateway {
  @Roles('operator')
  @SubscribeMessage('protege')
  handle() {
    return { event: 'autorise', data: null };
  }
}

const staff = {
  userId: 'u1',
  administrationId: null,
  administrationIds: [],
  serviceIds: ['s1'],
};
const principals: Record<string, Principal> = {
  operator: { kind: 'staff', roles: ['operator'], ...staff },
  technician: { kind: 'staff', roles: ['technician'], ...staff },
  terminal: { kind: 'terminal', terminalId: 't1', centerId: 'c1' },
  agent: { kind: 'agent', terminalId: 't1', centerId: 'c1' },
  court: { kind: 'terminal', terminalId: 't2', centerId: 'c1' },
};
const authenticator = {
  authenticate: async (token: string) => {
    const principal = principals[token];
    if (!principal) throw new Error('refusé');
    return { principal, expiresAt: Date.now() + (token === 'court' ? 300 : 60_000) };
  },
};
const presence: string[] = [];

@Global()
@Module({
  imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 1 }])],
  providers: [
    RealtimeGateway,
    ProtectedGateway,
    { provide: Authenticator, useValue: authenticator },
    {
      provide: TerminalPresence,
      useValue: {
        set: async ({ terminalId }: { terminalId: string }, status: string) => {
          presence.push(`${terminalId}:${status}`);
        },
        beat: async (items: Principal[]) => {
          for (const item of items) {
            if (item.kind === 'staff') presence.push(item.userId);
            if (item.kind === 'agent') presence.push(`agent:${item.terminalId}`);
          }
        },
      },
    },
    { provide: APP_GUARD, useClass: HttpThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
class TestModule {}

describe('passerelle Socket.IO', () => {
  let url: string;
  let gateway: RealtimeGateway;
  let close: () => Promise<void>;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [TestModule] }).compile();
    const app = module.createNestApplication({ logger: false });
    app.useWebSocketAdapter(new IoAdapter(app));
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
    gateway = app.get(RealtimeGateway);
    close = () => app.close();
  });
  afterAll(async () => {
    for (const socket of sockets) socket.disconnect();
    await close();
  });

  const open = (token?: string) => {
    const options = { transports: ['websocket'], forceNew: true, reconnection: false };
    const socket = io(url, { ...options, auth: token ? { token } : {} });
    sockets.push(socket);
    return socket;
  };
  const once = <T>(socket: Socket, event: string) =>
    new Promise<T>((resolve) => socket.once(event, resolve));
  const connected = async (token: string) => {
    const socket = open(token);
    await once(socket, 'connect');
    return socket;
  };

  it.each([undefined, 'faux'])('refuse la connexion avec le jeton « %s »', async (token) => {
    const error = await once<Error>(open(token), 'connect_error');
    expect(error.message).toBe('unauthorized');
  });

  it('répond pong et refuse un ping invalide', async () => {
    const socket = await connected('operator');
    const pong = once(socket, 'pong');
    socket.emit('ping', { sentAt: 7 });
    expect(await pong).toMatchObject({ sentAt: 7 });
    const refused = once(socket, 'exception');
    socket.emit('ping', { sentAt: 'x' });
    expect(await refused).toMatchObject({ message: 'Message invalide' });
  });

  it('contrôle le rôle à chaque événement', async () => {
    const operator = await connected('operator');
    const allowed = once(operator, 'autorise');
    operator.emit('protege', {});
    await allowed;
    for (const token of ['technician', 'terminal']) {
      const socket = await connected(token);
      const refused = once(socket, 'exception');
      socket.emit('protege', {});
      expect(await refused).toMatchObject({ message: 'Accès refusé' });
    }
  });

  it('suit la présence d’une borne, et la coupe sur demande', async () => {
    const [first, second] = await Promise.all([connected('terminal'), connected('terminal')]);
    presence.length = 0;
    const lost = Promise.all([once(first, 'disconnect'), once(second, 'disconnect')]);
    gateway.disconnect(terminalRoom('t1'));
    await lost;
    for (const socket of sockets) socket.disconnect();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(presence).toContain('t1:OFFLINE');
  });

  it('prévient le personnel habilité sur le service, mais pas les bornes', async () => {
    const [operator, terminal] = await Promise.all([connected('operator'), connected('terminal')]);
    let leaked = false;
    terminal.on('queue.changed', () => (leaked = true));
    const received = once(operator, 'queue.changed');
    // La salle est rejointe juste après la connexion.
    while (!presence.includes('u1')) await new Promise((resolve) => setTimeout(resolve, 10));
    gateway.emit([serviceRoom('s1')], 'queue.changed', { serviceId: 's1' });
    expect(await received).toEqual({ serviceId: 's1' });
    expect(leaked).toBe(false);
  });

  it('réserve à l’agent les signaux de commande, sans le confondre avec l’interface', async () => {
    presence.length = 0;
    const [agent, terminal] = await Promise.all([connected('agent'), connected('terminal')]);
    let leaked = false;
    terminal.on('command.available', () => (leaked = true));
    agent.on('session.changed', () => (leaked = true));
    const received = once(agent, 'command.available');
    while (!presence.includes('agent:t1')) await new Promise((resolve) => setTimeout(resolve, 10));
    gateway.emit([terminalRoom('t1')], 'session.changed', {});
    gateway.emit([agentRoom('t1')], 'command.available', {});
    await received;
    // Le départ de l'interface se voit, même si l'agent reste connecté.
    presence.length = 0;
    for (const socket of sockets) if (socket !== agent) socket.disconnect();
    while (!presence.includes('t1:OFFLINE'))
      await new Promise((resolve) => setTimeout(resolve, 10));
    expect(leaked).toBe(false);
    expect(agent.connected).toBe(true);
  });

  it('coupe la connexion quand le jeton expire', async () => {
    const socket = await connected('court');
    expect(await once(socket, 'disconnect')).toBe('io server disconnect');
    expect(presence).toContain('t2:ONLINE');
  });

  it('coupe un client qui envoie trop de messages', async () => {
    const socket = await connected('operator');
    const lost = once(socket, 'disconnect');
    for (let i = 0; i < 250; i += 1) socket.emit('ping', { sentAt: i });
    expect(await lost).toBe('io server disconnect');
  });
});
