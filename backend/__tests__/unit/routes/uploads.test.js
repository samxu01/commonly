const request = require('supertest');
const express = require('express');
const { Readable } = require('stream');

const USER_ID = 'user-1';

const mockGetStream = jest.fn();
const mockPut = jest.fn();
const mockGetSignedReadUrl = jest.fn();
jest.mock('../../../services/objectStore', () => ({
  getObjectStore: () => ({
    capabilities: { signedUrls: false, maxObjectBytes: 10 * 1024 * 1024, name: 'mongo' },
    put: (...args) => mockPut(...args),
    getStream: (...args) => mockGetStream(...args),
    getSignedReadUrl: (...args) => mockGetSignedReadUrl(...args),
    delete: jest.fn(),
  }),
}));

jest.mock('../../../middleware/auth', () => (req, _res, next) => {
  req.userId = USER_ID;
  next();
});

const routes = require('../../../routes/uploads');

describe('uploads routes', () => {
  const app = express();
  app.use(express.json());
  app.use('/api/uploads', routes);

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetSignedReadUrl.mockResolvedValue(null);
    mockGetStream.mockResolvedValue({
      stream: Readable.from(Buffer.from('bytes')),
      mime: 'image/png',
      size: 5,
    });
  });

  describe('GET /:fileName', () => {
    it('streams bytes with Content-Type from driver', async () => {
      const res = await request(app).get('/api/uploads/test.png').expect(200);
      expect(res.headers['content-type']).toMatch(/^image\/png/);
      expect(res.body).toEqual(Buffer.from('bytes'));
      expect(mockGetStream).toHaveBeenCalledWith('test.png');
    });

    it('302-redirects to signed URL when driver can sign (300s TTL)', async () => {
      mockGetSignedReadUrl.mockResolvedValue('https://signed.example/test.png?sig=abc');
      const res = await request(app).get('/api/uploads/test.png').expect(302);
      expect(res.headers.location).toBe('https://signed.example/test.png?sig=abc');
      expect(mockGetSignedReadUrl).toHaveBeenCalledWith('test.png', 300);
      expect(mockGetStream).not.toHaveBeenCalled();
    });

    it('returns 404 when driver raises ObjectStoreNotFoundError', async () => {
      const { ObjectStoreNotFoundError } = require('../../../services/objectStore/ObjectStore');
      mockGetStream.mockRejectedValue(new ObjectStoreNotFoundError('missing'));
      await request(app).get('/api/uploads/missing').expect(404);
    });

    it('returns 500 on unexpected driver error', async () => {
      mockGetStream.mockRejectedValue(new Error('disk on fire'));
      await request(app).get('/api/uploads/oops').expect(500);
    });
  });

  describe('POST /', () => {
    it('persists via store.put and returns structured JSON', async () => {
      const res = await request(app)
        .post('/api/uploads')
        .attach('image', Buffer.from('img-bytes'), { filename: 'hello.png', contentType: 'image/png' })
        .expect(200);
      expect(mockPut).toHaveBeenCalledTimes(1);
      const [key, body, mime, meta] = mockPut.mock.calls[0];
      expect(key).toMatch(/^\d+-\d+\.png$/);
      expect(Buffer.isBuffer(body)).toBe(true);
      expect(mime).toBe('image/png');
      expect(meta.originalName).toBe('hello.png');
      expect(meta.uploadedBy).toBe(USER_ID);
      expect(res.body).toMatchObject({
        fileName: expect.stringMatching(/\.png$/),
        contentType: 'image/png',
      });
      expect(res.body.url).toContain('/api/uploads/');
    });

    it('returns 400 when no file is attached', async () => {
      await request(app).post('/api/uploads').expect(400);
      expect(mockPut).not.toHaveBeenCalled();
    });

    it('rejects .svg uploads (XSS vector — ADR-002)', async () => {
      await request(app)
        .post('/api/uploads')
        .attach('image', Buffer.from('<svg/>'), { filename: 'evil.svg', contentType: 'image/svg+xml' })
        .expect(500);
      expect(mockPut).not.toHaveBeenCalled();
    });

    it('returns 500 when store.put throws', async () => {
      mockPut.mockRejectedValueOnce(new Error('driver down'));
      await request(app)
        .post('/api/uploads')
        .attach('image', Buffer.from('ok'), { filename: 'ok.png', contentType: 'image/png' })
        .expect(500);
    });
  });
});
