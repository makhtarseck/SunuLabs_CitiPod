import type { AddressInfo } from 'node:net';
import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';
import { io, type Socket } from 'socket.io-client';
import { JwtAuthGuard } from '../src/auth/jwt-auth.guard.js';
import { RolesGuard } from '../src/auth/roles.guard.js';
import { TokenVerifier } from '../src/auth/token-verifier.service.js';
import { RealtimeGateway } from '../src/realtime/realtime.gateway.js';

@WebSocketGateway()
class ProtectedGateway {
  @SubscribeMessage('protege')
  handle() {
    return { event: 'fuite', data: null };
  }
}

@Module({
  imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }])],
  providers: [
    RealtimeGateway,
    ProtectedGateway,
    { provide: TokenVerifier, useValue: {} },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
class TestModule {}

describe('passerelle Socket.IO avec les gardes globales', () => {
  let socket: Socket;
  let close: () => Promise<void>;

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [TestModule] }).compile();
    const app = module.createNestApplication({ logger: false });
    app.useWebSocketAdapter(new IoAdapter(app));
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    socket = io(`http://127.0.0.1:${port}`, { transports: ['websocket'] });
    close = () => app.close();
  });
  afterAll(async () => {
    socket.disconnect();
    await close();
  });

  const exchange = (event: string, payload: unknown) =>
    new Promise<[string, unknown]>((resolve) => {
      socket.offAny();
      socket.onAny((name: string, data: unknown) => resolve([name, data]));
      socket.emit(event, payload);
    });

  it('répond pong sans jeton', async () => {
    const [event, data] = await exchange('ping', { sentAt: 7 });
    expect(event).toBe('pong');
    expect(data).toMatchObject({ sentAt: 7 });
  });

  it('refuse un ping invalide', async () => {
    const [event, data] = await exchange('ping', { sentAt: 'x' });
    expect(event).toBe('exception');
    expect(data).toMatchObject({ message: 'Message invalide' });
  });

  it('refuse tout événement qui n’est pas public', async () => {
    expect((await exchange('protege', {}))[0]).toBe('exception');
  });
});
