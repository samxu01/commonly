const { Readable } = require('stream');

const mockFindOneAndUpdate = jest.fn();
const mockFindByFileName = jest.fn();
const mockDeleteOne = jest.fn();

jest.mock('../../../models/File', () => ({
  __esModule: true,
  default: {
    findOneAndUpdate: (...args) => mockFindOneAndUpdate(...args),
    findByFileName: (...args) => mockFindByFileName(...args),
    deleteOne: (...args) => mockDeleteOne(...args),
  },
  findOneAndUpdate: (...args) => mockFindOneAndUpdate(...args),
  findByFileName: (...args) => mockFindByFileName(...args),
  deleteOne: (...args) => mockDeleteOne(...args),
}));

const { MongoObjectStore } = require('../../../services/objectStore/drivers/mongo');
const { ObjectStoreNotFoundError } = require('../../../services/objectStore/ObjectStore');
const { getObjectStore, _resetObjectStoreForTests } = require('../../../services/objectStore');

describe('MongoObjectStore driver', () => {
  let store;

  beforeEach(() => {
    jest.clearAllMocks();
    store = new MongoObjectStore();
    mockFindOneAndUpdate.mockResolvedValue({});
  });

  it('advertises mongo capabilities (no signing, 10MB cap)', () => {
    expect(store.capabilities).toEqual({
      signedUrls: false,
      maxObjectBytes: 10 * 1024 * 1024,
      name: 'mongo',
    });
  });

  it('put() writes a Buffer via findOneAndUpdate upsert', async () => {
    const buf = Buffer.from('hello');
    await store.put('key-1.png', buf, 'image/png', {
      originalName: 'hello.png',
      size: buf.length,
      uploadedBy: 'user-1',
    });
    expect(mockFindOneAndUpdate).toHaveBeenCalledTimes(1);
    const [filter, update, opts] = mockFindOneAndUpdate.mock.calls[0];
    expect(filter).toEqual({ fileName: 'key-1.png' });
    expect(update.fileName).toBe('key-1.png');
    expect(update.contentType).toBe('image/png');
    expect(update.size).toBe(buf.length);
    expect(update.data).toBe(buf);
    expect(update.uploadedBy).toBe('user-1');
    expect(opts.upsert).toBe(true);
  });

  it('put() buffers a stream before writing', async () => {
    const stream = Readable.from([Buffer.from('ab'), Buffer.from('cd')]);
    await store.put('key-2.png', stream, 'image/png');
    const [, update] = mockFindOneAndUpdate.mock.calls[0];
    expect(update.data.toString()).toBe('abcd');
    expect(update.size).toBe(4);
  });

  it('put() aborts mid-stream once the cap is exceeded (no full-buffer DoS)', async () => {
    const chunk = Buffer.alloc(4 * 1024 * 1024); // 4MB chunks
    // Three chunks = 12MB total; cap is 10MB — the third push must trigger abort.
    const stream = Readable.from([chunk, chunk, chunk]);
    await expect(store.put('key-stream-big', stream, 'image/png')).rejects.toThrow(/exceeds driver max/);
    expect(mockFindOneAndUpdate).not.toHaveBeenCalled();
  });

  it('put() rejects objects over the driver cap', async () => {
    const big = Buffer.alloc(store.capabilities.maxObjectBytes + 1);
    await expect(store.put('key-big', big, 'image/png')).rejects.toThrow(/exceeds driver max/);
    expect(mockFindOneAndUpdate).not.toHaveBeenCalled();
  });

  it('put() cap check uses buffer length, not caller-reported meta.size', async () => {
    // Caller claims 1 byte but the actual buffer is over the cap — must reject
    const big = Buffer.alloc(store.capabilities.maxObjectBytes + 1);
    await expect(store.put('key-spoof', big, 'image/png', { size: 1 })).rejects.toThrow(/exceeds driver max/);
    expect(mockFindOneAndUpdate).not.toHaveBeenCalled();
  });

  it('put() with no meta falls back to buffer length for size', async () => {
    const buf = Buffer.from('abcde');
    await store.put('key-nometa', buf, 'image/png');
    const [, update] = mockFindOneAndUpdate.mock.calls[0];
    expect(update.size).toBe(5);
    expect(update.originalName).toBe('key-nometa');
  });

  it('getSignedReadUrl() returns null (mongo cannot sign)', async () => {
    await expect(store.getSignedReadUrl('any', 300)).resolves.toBeNull();
  });

  it('getStream() returns a readable stream with mime + size', async () => {
    mockFindByFileName.mockResolvedValue({
      data: Buffer.from('bytes'),
      contentType: 'image/png',
      size: 5,
    });
    const result = await store.getStream('key-1.png');
    expect(result.mime).toBe('image/png');
    expect(result.size).toBe(5);
    const body = await new Promise((resolve, reject) => {
      const chunks = [];
      result.stream.on('data', (c) => chunks.push(c));
      result.stream.on('end', () => resolve(Buffer.concat(chunks).toString()));
      result.stream.on('error', reject);
    });
    expect(body).toBe('bytes');
  });

  it('getStream() throws ObjectStoreNotFoundError when missing', async () => {
    mockFindByFileName.mockResolvedValue(null);
    await expect(store.getStream('missing')).rejects.toBeInstanceOf(ObjectStoreNotFoundError);
  });

  it('delete() removes the file', async () => {
    await store.delete('key-1.png');
    expect(mockDeleteOne).toHaveBeenCalledWith({ fileName: 'key-1.png' });
  });
});

describe('getObjectStore()', () => {
  beforeEach(() => {
    _resetObjectStoreForTests();
    delete process.env.OBJECT_STORE_DRIVER;
  });

  it('defaults to the mongo driver when OBJECT_STORE_DRIVER is unset', () => {
    const s = getObjectStore();
    expect(s.capabilities.name).toBe('mongo');
  });

  it('returns the same singleton across calls', () => {
    expect(getObjectStore()).toBe(getObjectStore());
  });

  it('throws for not-yet-implemented drivers', () => {
    _resetObjectStoreForTests();
    process.env.OBJECT_STORE_DRIVER = 'gcs';
    expect(() => getObjectStore()).toThrow(/not yet implemented/);
  });

  it('throws for unknown driver names', () => {
    _resetObjectStoreForTests();
    process.env.OBJECT_STORE_DRIVER = 'banana';
    expect(() => getObjectStore()).toThrow(/Unknown OBJECT_STORE_DRIVER/);
  });
});
