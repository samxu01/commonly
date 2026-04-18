import { ObjectStore, ObjectStoreDriverName } from './ObjectStore';
import { MongoObjectStore } from './drivers/mongo';

let instance: ObjectStore | null = null;

function buildDriver(name: ObjectStoreDriverName): ObjectStore {
  switch (name) {
    case 'mongo':
      return new MongoObjectStore();
    case 'filesystem':
    case 'gcs':
    case 's3':
      throw new Error(`ObjectStore driver "${name}" not yet implemented (see ADR-002 phases 3+5)`);
    default:
      throw new Error(`Unknown OBJECT_STORE_DRIVER: ${name as string}`);
  }
}

export function getObjectStore(): ObjectStore {
  if (instance) return instance;
  const name = (process.env.OBJECT_STORE_DRIVER || 'mongo') as ObjectStoreDriverName;
  instance = buildDriver(name);
  return instance;
}

export function _resetObjectStoreForTests(): void {
  instance = null;
}

export * from './ObjectStore';
// eslint-disable-next-line @typescript-eslint/no-require-imports
module.exports = { getObjectStore, _resetObjectStoreForTests };
Object.assign(module.exports, exports);
