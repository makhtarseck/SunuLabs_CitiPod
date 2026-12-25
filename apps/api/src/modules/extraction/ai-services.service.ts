import type { AudioType, DocumentType, FormField } from '@citipod/shared';
import {
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { z } from 'zod';
import { ENV, type Env } from '../../config/env.js';

/** Un moteur réel peut être lent, mais le citoyen attend : au-delà, la saisie manuelle reprend. */
const TIMEOUT_MS = 20_000;

const readingSchema = z.object({
  name: z.string().min(1).max(40),
  value: z.string().max(2_000),
  confidence: z.number().min(0).max(1),
});
export type Reading = z.infer<typeof readingSchema>;

const documentSchema = z.object({
  simulated: z.boolean().default(false),
  readings: z.array(readingSchema).max(100),
});
const speechSchema = documentSchema.extend({ text: z.string().max(5_000) });
export type Heard = z.infer<typeof speechSchema>;

export interface Question {
  type: FormField['type'];
  options: { value: string; label: string }[];
}

/**
 * Services d'IA, joints par leur contrat HTTP. Changer de moteur revient à changer d'adresse. Ils ne
 * reçoivent ni l'identité du citoyen, ni la référence du dossier.
 */
@Injectable()
export class AiServices {
  private readonly logger = new Logger(AiServices.name);

  constructor(@Inject(ENV) private readonly env: Env) {}

  async readDocument(content: Buffer, contentType: string, documentType: DocumentType) {
    const response = await this.post(
      `${this.env.OCR_URL}/v1/documents/read?documentType=${documentType}`,
      contentType,
      new Uint8Array(content),
    );
    return this.parse(response, documentSchema);
  }

  async understand(audio: Buffer, contentType: AudioType, language: string, question?: Question) {
    const response = await this.post(
      `${this.env.VOICE_URL}/v1/understand`,
      'application/json',
      JSON.stringify({ language, contentType, audio: audio.toString('base64'), question }),
    );
    return this.parse(response, speechSchema);
  }

  async speak(text: string, language: string): Promise<Buffer> {
    const response = await this.post(
      `${this.env.VOICE_URL}/v1/speech`,
      'application/json',
      JSON.stringify({ language, text }),
    );
    return Buffer.from(await response.arrayBuffer().catch(() => this.unavailable('body')));
  }

  private async post(url: string, contentType: string, body: string | Uint8Array<ArrayBuffer>) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': contentType },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch(() => this.unavailable('unreachable'));
    if (response.status === 422)
      throw new UnprocessableEntityException('Contenu illisible : recommencez ou saisissez');
    return response.ok ? response : this.unavailable(`status_${response.status}`);
  }

  private async parse<T>(response: Response, schema: z.ZodType<T>): Promise<T> {
    const body: unknown = await response.json().catch(() => null);
    const parsed = schema.safeParse(body);
    return parsed.success ? parsed.data : this.unavailable('contract');
  }

  /** Le journal dit pourquoi, jamais ce qui a été lu. */
  private unavailable(reason: string): never {
    this.logger.warn({ reason }, 'Service d’IA indisponible');
    throw new ServiceUnavailableException('Lecture automatique indisponible : saisissez à la main');
  }
}
