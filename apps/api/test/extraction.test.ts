import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FormField } from '@citipod/shared';
import { Logger } from '@nestjs/common';
import { AiServices } from '../src/modules/extraction/ai-services.service.js';
import { detectAudio, toFieldInput } from '../src/modules/extraction/reading.js';
import { testEnv } from './fixtures.js';

const field = (type: FormField['type'], options?: FormField['options']): FormField => ({
  key: 'f',
  type,
  label: { fr: 'F' },
  required: false,
  ...(options && { options }),
});

describe('traduction d’une information vers un champ', () => {
  const options = [
    { value: 'sn', label: { fr: 'Sénégalaise', en: 'Senegalese' } },
    { value: 'ml', label: { fr: 'Malienne', en: 'Malian' } },
  ];
  it.each([
    [field('text'), ' Awa ', 'Awa'],
    [field('number'), '2,5', 2.5],
    [field('number'), 'deux', 'deux'],
    [field('checkbox'), 'true', true],
    [field('checkbox'), 'peut-être', 'peut-être'],
    [field('select', options), 'SENEGALAISE', 'sn'],
    [field('select', options), 'malian', 'ml'],
    [field('select', options), 'autre', 'autre'],
    [field('address'), '12, rue 10, Dakar', { line: '12, rue 10', city: 'Dakar' }],
    [field('address'), 'Dakar', 'Dakar'],
    // Jamais remplis par une machine.
    [field('confirmation'), 'true', undefined],
    [field('photo'), 'x', undefined],
  ])('%#', (target, raw, expected) => {
    expect(toFieldInput(target, raw)).toEqual(expected);
  });

  it('reconnaît un son à son contenu', () => {
    expect(detectAudio(Buffer.from('OggS...'))).toBe('audio/ogg');
    expect(detectAudio(Buffer.from('RIFF....WAVEfmt '))).toBe('audio/wav');
    expect(detectAudio(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1]))).toBe('audio/webm');
    expect(detectAudio(Buffer.from('RIFF....AVI '))).toBeNull();
    expect(detectAudio(Buffer.alloc(0))).toBeNull();
  });
});

describe('services d’IA', () => {
  let server: Server;
  let answer: { status: number; body: string };
  let received: { url?: string; type?: string; body: string };
  let ai: AiServices;
  const logged: unknown[] = [];

  beforeAll(async () => {
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        received = {
          url: request.url,
          type: request.headers['content-type'],
          body: Buffer.concat(chunks).toString(),
        };
        response.writeHead(answer.status).end(answer.body);
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    ai = new AiServices(testEnv({ OCR_URL: url, VOICE_URL: url }));
    // Le journal ne doit rien contenir de ce que le moteur a répondu.
    const keep = (entry: unknown) => void logged.push(entry);
    Logger.overrideLogger({ log: keep, warn: keep, error: keep });
  });
  afterAll(() => new Promise((done) => server.close(done)));

  it('envoie le fichier tel quel et lit la réponse', async () => {
    const readings = [{ name: 'lastName', value: 'EXEMPLE', confidence: 0.9 }];
    answer = { status: 200, body: JSON.stringify({ simulated: true, readings }) };
    await expect(
      ai.readDocument(Buffer.from('%PDF-1'), 'application/pdf', 'PASSPORT'),
    ).resolves.toEqual({ simulated: true, readings });
    expect(received).toEqual({
      url: '/v1/documents/read?documentType=PASSPORT',
      type: 'application/pdf',
      body: '%PDF-1',
    });
  });

  it.each([
    ['illisible', 422, '{}', 422],
    ['en panne', 500, 'EXEMPLE', 503],
    ['hors contrat', 200, '{"readings":[{"name":"n","value":"EXEMPLE","confidence":7}]}', 503],
    ['pas du JSON', 200, 'EXEMPLE', 503],
  ])('moteur %s', async (_, status, body, expected) => {
    answer = { status, body };
    await expect(ai.understand(Buffer.from('OggS'), 'audio/ogg', 'fr')).rejects.toMatchObject({
      status: expected,
    });
    if (expected === 503) expect(logged).not.toHaveLength(0);
    expect(JSON.stringify(logged)).not.toContain('EXEMPLE');
  });

  it('un moteur arrêté ne bloque pas la saisie', async () => {
    const stopped = new AiServices(testEnv({ VOICE_URL: 'http://127.0.0.1:1' }));
    await expect(stopped.speak('Votre nom ?', 'fr')).rejects.toMatchObject({ status: 503 });
  });
});
