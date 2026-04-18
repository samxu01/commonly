// eslint-disable-next-line global-require
const express = require('express');
// eslint-disable-next-line global-require
const multer = require('multer');
// eslint-disable-next-line global-require
const auth = require('../middleware/auth');
// eslint-disable-next-line global-require
const { getObjectStore } = require('../services/objectStore');

interface AuthReq {
  userId?: string;
  protocol?: string;
  get?: (header: string) => string | undefined;
  file?: { originalname: string; mimetype: string; size: number; buffer: Buffer };
  params?: { fileName?: string };
}
interface Res {
  status: (n: number) => Res;
  json: (d: unknown) => void;
  set: (header: string, value: string) => void;
  send: (d: unknown) => void;
  redirect: (status: number, url: string) => void;
}

// Multer limit is held in sync with the mongo driver cap (10 MB per ADR-002).
// Other drivers (gcs/s3/filesystem) will raise this via their own capabilities
// once they land; route layer re-checks against the active driver below.
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: { fileSize: MAX_UPLOAD_BYTES },
  fileFilter(_req: unknown, file: { originalname: string }, cb: (err: Error | null, accept: boolean) => void) {
    // SVG deliberately excluded — XSS vector (see ADR-002 security notes)
    if (!file.originalname.match(/\.(jpg|jpeg|png|gif|webp)$/i)) {
      return cb(new Error('Only image files are allowed!'), false);
    }
    cb(null, true);
  },
});

const router: ReturnType<typeof express.Router> = express.Router();

router.post('/', auth, upload.single('image'), async (req: AuthReq, res: Res) => {
  try {
    if (!req.file) return res.status(400).json({ msg: 'No file uploaded' });

    const store = getObjectStore();
    if (req.file.size > store.capabilities.maxObjectBytes) {
      return res.status(413).json({ msg: 'File too large' });
    }

    const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    const fileName = `${uniqueSuffix}.${req.file.originalname.split('.').pop()}`;

    await store.put(fileName, req.file.buffer, req.file.mimetype, {
      originalName: req.file.originalname,
      size: req.file.size,
      uploadedBy: req.userId,
    });

    const { protocol } = req;
    const host = req.get?.('host');
    const url = `${protocol}://${host}/api/uploads/${fileName}`;

    return res.json({ url, fileName, contentType: req.file.mimetype, size: req.file.size });
  } catch (err) {
    const e = err as { message?: string };
    console.error('Upload error:', e.message);
    return res.status(500).json({ msg: 'Server Error' });
  }
});

// GET is intentionally unauthenticated in Phase 1. Browsers don't send Authorization
// headers on <img> tags, so auth-gating this route would 401 every profile picture and
// post/message image. The ADR-002 Phase 1 auth-hole fix moves to a follow-up PR that
// lands alongside a frontend token-injection change (query-param token or signed URL).
// Tracked: docs/adr/ADR-002-attachments-and-object-storage.md §Implementation plan.
router.get('/:fileName', async (req: AuthReq, res: Res) => {
  try {
    const fileName = req.params?.fileName as string;
    const store = getObjectStore();

    const signedUrl = await store.getSignedReadUrl(fileName, 300);
    if (signedUrl) return res.redirect(302, signedUrl);

    const { stream, mime } = await store.getStream(fileName);
    res.set('Content-Type', mime);
    (stream as NodeJS.ReadableStream).pipe(res as unknown as NodeJS.WritableStream);
    return undefined;
  } catch (err) {
    const e = err as { message?: string; name?: string };
    if (e.name === 'ObjectStoreNotFoundError') {
      return res.status(404).json({ msg: 'File not found' });
    }
    console.error('Error retrieving file:', e.message);
    return res.status(500).json({ msg: 'Server Error' });
  }
});

module.exports = router;

export {};
