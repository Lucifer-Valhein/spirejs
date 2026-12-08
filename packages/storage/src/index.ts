import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';

export interface PutObjectOptions {
  contentType?: string;
  metadata?: Record<string, string>;
}

/**
 * Pluggable object/file storage adapter contract.
 * Swap LocalStorageAdapter for S3StorageAdapter (AWS S3, Cloudflare R2, MinIO, GCS) without changing service code.
 */
export interface StorageAdapter {
  put(key: string, data: Buffer | Uint8Array | string, options?: PutObjectOptions): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
}

/**
 * Path-traversal-safe local filesystem StorageAdapter (zero dependencies).
 */
export class LocalStorageAdapter implements StorageAdapter {
  private readonly root: string;

  constructor(rootDir: string) {
    this.root = resolve(rootDir);
    mkdirSync(this.root, { recursive: true });
  }

  private safePath(key: string): string {
    const cleaned = key.replace(/^\/+/, '');
    const target = resolve(this.root, cleaned);
    if (target !== this.root && !target.startsWith(this.root + sep)) {
      throw new Error(`[SpireJS Storage] Path traversal blocked for key "${key}"`);
    }
    return target;
  }

  async put(key: string, data: Buffer | Uint8Array | string): Promise<void> {
    const target = this.safePath(key);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, data);
  }

  async get(key: string): Promise<Buffer | null> {
    const target = this.safePath(key);
    if (!existsSync(target)) return null;
    return readFileSync(target);
  }

  async delete(key: string): Promise<void> {
    const target = this.safePath(key);
    if (existsSync(target)) unlinkSync(target);
  }

  async exists(key: string): Promise<boolean> {
    return existsSync(this.safePath(key));
  }
}

export interface S3ClientLike {
  send(command: unknown): Promise<{ Body?: { transformToByteArray(): Promise<Uint8Array> } }>;
}

export interface S3AdapterOptions {
  bucket: string;
  client: S3ClientLike;
  PutObjectCommand: new (input: Record<string, unknown>) => unknown;
  GetObjectCommand: new (input: Record<string, unknown>) => unknown;
  DeleteObjectCommand: new (input: Record<string, unknown>) => unknown;
  HeadObjectCommand: new (input: Record<string, unknown>) => unknown;
}

/**
 * Duck-typed S3-compatible StorageAdapter (AWS S3, Cloudflare R2, MinIO, Spaces).
 * Zero hard dependency on @aws-sdk/client-s3 inside @spire-ts/storage.
 */
export class S3StorageAdapter implements StorageAdapter {
  constructor(private readonly opts: S3AdapterOptions) {}

  async put(
    key: string,
    data: Buffer | Uint8Array | string,
    options?: PutObjectOptions,
  ): Promise<void> {
    await this.opts.client.send(
      new this.opts.PutObjectCommand({
        Bucket: this.opts.bucket,
        Key: key,
        Body: data,
        ...(options?.contentType ? { ContentType: options.contentType } : {}),
        ...(options?.metadata ? { Metadata: options.metadata } : {}),
      }),
    );
  }

  async get(key: string): Promise<Buffer | null> {
    try {
      const res = await this.opts.client.send(
        new this.opts.GetObjectCommand({ Bucket: this.opts.bucket, Key: key }),
      );
      if (!res.Body) return null;
      const bytes = await res.Body.transformToByteArray();
      return Buffer.from(bytes);
    } catch {
      return null;
    }
  }

  async delete(key: string): Promise<void> {
    await this.opts.client.send(
      new this.opts.DeleteObjectCommand({ Bucket: this.opts.bucket, Key: key }),
    );
  }

  async exists(key: string): Promise<boolean> {
    try {
      await this.opts.client.send(
        new this.opts.HeadObjectCommand({ Bucket: this.opts.bucket, Key: key }),
      );
      return true;
    } catch {
      return false;
    }
  }
}
