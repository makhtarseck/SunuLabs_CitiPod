import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import {
  Inject,
  Injectable,
  type OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';

@Injectable()
export class StorageService implements OnModuleDestroy {
  private readonly client: S3Client;

  constructor(@Inject(ENV) private readonly env: Env) {
    this.client = new S3Client({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      forcePathStyle: true,
      credentials: {
        accessKeyId: env.S3_ACCESS_KEY_ID,
        secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      },
    });
  }

  async ping(): Promise<void> {
    await this.client.send(new HeadBucketCommand({ Bucket: this.env.S3_BUCKET }), {
      abortSignal: AbortSignal.timeout(3_000),
    });
  }

  async ensureBucket(): Promise<void> {
    try {
      await this.ping();
    } catch (error) {
      const missing = error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404;
      if (!missing) throw error;
      await this.client.send(new CreateBucketCommand({ Bucket: this.env.S3_BUCKET }));
    }
  }

  put(key: string, body: Buffer, contentType: string): Promise<void> {
    return this.attempt(async (options) => {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.env.S3_BUCKET,
          Key: key,
          Body: body,
          ContentType: contentType,
        }),
        options,
      );
    });
  }

  get(key: string): Promise<Buffer> {
    return this.attempt(async (options) => {
      const { Body } = await this.client.send(
        new GetObjectCommand({ Bucket: this.env.S3_BUCKET, Key: key }),
        options,
      );
      if (!Body) throw new Error('objet vide');
      return Buffer.from(await Body.transformToByteArray());
    });
  }

  /** Sans effet si l'objet n'existe plus. */
  remove(key: string): Promise<void> {
    return this.attempt(async (options) => {
      await this.client.send(
        new DeleteObjectCommand({ Bucket: this.env.S3_BUCKET, Key: key }),
        options,
      );
    });
  }

  /** Supprime tout ce qui commence par ce préfixe, y compris un fichier dont la base ignore tout. */
  removeAll(prefix: string): Promise<void> {
    return this.attempt(async (options) => {
      for (;;) {
        const { Contents = [] } = await this.client.send(
          new ListObjectsV2Command({ Bucket: this.env.S3_BUCKET, Prefix: prefix }),
          options,
        );
        if (Contents.length === 0) return;
        for (const { Key } of Contents)
          await this.client.send(
            new DeleteObjectCommand({ Bucket: this.env.S3_BUCKET, Key }),
            options,
          );
      }
    });
  }

  /** Une panne du stockage est passagère : le client peut réessayer. */
  private async attempt<T>(work: (options: { abortSignal: AbortSignal }) => Promise<T>) {
    try {
      return await work({ abortSignal: AbortSignal.timeout(20_000) });
    } catch (cause) {
      throw new ServiceUnavailableException('Stockage des pièces indisponible', { cause });
    }
  }

  onModuleDestroy(): void {
    this.client.destroy();
  }
}
