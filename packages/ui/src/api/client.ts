import type { z } from 'zod';

/** Fournit un jeton valide, renouvelé si nécessaire. */
export type TokenSource = () => Promise<string>;

const TIMEOUT_MS = 15_000;
/** Un fichier de 10 Mo part lentement depuis un centre mal relié. */
const UPLOAD_TIMEOUT_MS = 120_000;

/** Échec d'un appel. `status` vaut 0 si l'API n'a pas répondu. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** Réessayer plus tard peut suffire : réseau, surcharge ou panne. */
  get temporary(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

export interface ApiClient {
  /** Lit une ressource. La réponse est validée : un écart avec le contrat se voit aussitôt. */
  get<T>(path: string, schema: z.ZodType<T>, signal?: AbortSignal): Promise<T>;
  /** Envoie une action dont la réponse est attendue. */
  send<T>(method: Method, path: string, body: object | undefined, schema: z.ZodType<T>): Promise<T>;
  /** Envoie une action dont la réponse n'importe pas. */
  send(method: Method, path: string, body?: object): Promise<void>;
  /** Envoie un fichier, tel quel dans le corps de la requête. */
  upload<T>(method: Method, path: string, file: Blob, schema: z.ZodType<T>): Promise<T>;
  upload(method: Method, path: string, file: Blob): Promise<void>;
  /** Récupère un fichier privé : une simple adresse ne porterait pas le jeton. */
  download(path: string, signal?: AbortSignal): Promise<Blob>;
}

type Method = 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export function createApiClient(apiUrl: string, getToken: TokenSource): ApiClient {
  async function request(
    path: string,
    { headers, signal, ...init }: RequestInit & { headers?: Record<string, string> },
    timeoutMs = TIMEOUT_MS,
  ): Promise<Response> {
    const timeout = AbortSignal.timeout(timeoutMs);
    let response: Response;
    try {
      response = await fetch(`${apiUrl}${path}`, {
        ...init,
        headers: { ...headers, Authorization: `Bearer ${await getToken()}` },
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (error) {
      // Abandon voulu par l'écran, qui a changé entre-temps : ce n'est pas une panne.
      if (signal?.aborted) throw error;
      throw new ApiError(0, 'Le service ne répond pas');
    }
    if (!response.ok) throw new ApiError(response.status, await messageOf(response));
    return response;
  }

  async function parse<T>(response: Response, schema?: z.ZodType<T>): Promise<T | undefined> {
    if (!schema) return undefined;
    const result = schema.safeParse(await response.json().catch(() => undefined));
    // Les valeurs reçues peuvent être personnelles : elles ne sont pas reprises dans l'erreur.
    if (!result.success) throw new ApiError(502, 'Réponse inattendue du service');
    return result.data;
  }

  return {
    async get<T>(path: string, schema: z.ZodType<T>, signal?: AbortSignal) {
      return (await parse(await request(path, signal ? { signal } : {}), schema)) as T;
    },
    async send<T>(method: Method, path: string, body?: object, schema?: z.ZodType<T>) {
      const response = await request(path, {
        method,
        ...(body && {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
      });
      return (await parse(response, schema)) as T;
    },
    async upload<T>(method: Method, path: string, file: Blob, schema?: z.ZodType<T>) {
      const init = { method, body: file, headers: { 'Content-Type': file.type } };
      return (await parse(await request(path, init, UPLOAD_TIMEOUT_MS), schema)) as T;
    },
    async download(path, signal) {
      return (await request(path, signal ? { signal } : {}, UPLOAD_TIMEOUT_MS)).blob();
    },
  };
}

/** Message de l'API, écrit pour être lu, ou texte neutre si la réponse vient d'ailleurs. */
async function messageOf(response: Response): Promise<string> {
  // Erreur imprévue : son message technique n'aide pas la personne.
  if (response.status === 500) return 'Le service a rencontré un problème';
  const body: unknown = await response.json().catch(() => null);
  if (typeof body === 'object' && body !== null && 'message' in body) {
    if (typeof body.message === 'string') return body.message;
  }
  return `Erreur ${response.status}`;
}
