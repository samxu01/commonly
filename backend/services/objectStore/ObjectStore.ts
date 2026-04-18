export type ObjectStoreDriverName = 'mongo' | 'filesystem' | 'gcs' | 's3';

export interface ObjectStoreCapabilities {
  signedUrls: boolean;
  maxObjectBytes: number;
  name: ObjectStoreDriverName;
}

export interface ObjectStoreStreamResult {
  stream: NodeJS.ReadableStream;
  mime: string;
  size: number;
}

export interface ObjectStorePutMetadata {
  originalName?: string;
  size?: number;
  uploadedBy?: string;
}

export interface ObjectStore {
  put(
    key: string,
    body: Buffer | NodeJS.ReadableStream,
    mime: string,
    meta?: ObjectStorePutMetadata,
  ): Promise<void>;
  getSignedReadUrl(key: string, ttlSeconds: number): Promise<string | null>;
  getStream(key: string): Promise<ObjectStoreStreamResult>;
  delete(key: string): Promise<void>;
  readonly capabilities: ObjectStoreCapabilities;
}

export class ObjectStoreNotFoundError extends Error {
  constructor(key: string) {
    super(`Object not found: ${key}`);
    this.name = 'ObjectStoreNotFoundError';
  }
}
