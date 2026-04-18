import { Readable } from 'stream';
import File from '../../../models/File';
import {
  ObjectStore,
  ObjectStoreCapabilities,
  ObjectStoreNotFoundError,
  ObjectStorePutMetadata,
  ObjectStoreStreamResult,
} from '../ObjectStore';

const TEN_MB = 10 * 1024 * 1024;

async function streamToBufferWithCap(stream: NodeJS.ReadableStream, cap: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    stream.on('data', (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > cap) {
        stream.removeAllListeners();
        const maybeDestroy = (stream as unknown as { destroy?: (err?: Error) => void }).destroy;
        if (typeof maybeDestroy === 'function') {
          maybeDestroy.call(stream);
        }
        reject(new Error(`Object exceeds driver max size (${cap} bytes)`));
        return;
      }
      chunks.push(buf);
    });
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}

export class MongoObjectStore implements ObjectStore {
  readonly capabilities: ObjectStoreCapabilities = {
    signedUrls: false,
    maxObjectBytes: TEN_MB,
    name: 'mongo',
  };

  async put(
    key: string,
    body: Buffer | NodeJS.ReadableStream,
    mime: string,
    meta?: ObjectStorePutMetadata,
  ): Promise<void> {
    let buffer: Buffer;
    if (Buffer.isBuffer(body)) {
      // Cap check uses actual bytes — callers can't under-report size in meta to bypass it
      if (body.length > this.capabilities.maxObjectBytes) {
        throw new Error(`Object exceeds driver max size (${this.capabilities.maxObjectBytes} bytes)`);
      }
      buffer = body;
    } else {
      // Stream path aborts mid-read once the cap is exceeded (no full-buffer DoS)
      buffer = await streamToBufferWithCap(body, this.capabilities.maxObjectBytes);
    }
    const size = meta?.size ?? buffer.length;
    await File.findOneAndUpdate(
      { fileName: key },
      {
        fileName: key,
        originalName: meta?.originalName ?? key,
        contentType: mime,
        size,
        data: buffer,
        uploadedBy: meta?.uploadedBy,
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
  }

  async getSignedReadUrl(_key: string, _ttlSeconds: number): Promise<string | null> {
    return null;
  }

  async getStream(key: string): Promise<ObjectStoreStreamResult> {
    const file = await File.findByFileName(key);
    if (!file) throw new ObjectStoreNotFoundError(key);
    return {
      stream: Readable.from(file.data),
      mime: file.contentType,
      size: file.size,
    };
  }

  async delete(key: string): Promise<void> {
    await File.deleteOne({ fileName: key });
  }
}

export default MongoObjectStore;
// CJS compat: let require() return the class directly + preserve named exports
// eslint-disable-next-line @typescript-eslint/no-require-imports
module.exports = exports["default"]; Object.assign(module.exports, exports);
