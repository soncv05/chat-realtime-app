import express from 'express';
import { z } from 'zod';
import { uploadAttachments } from '../../middlewares/upload.js';
import { validate } from '../../middlewares/validate.js';
import { idSchema } from '../../shared/ids.js';
import { absolutePath, AVATAR_KEY_PATTERN } from '../../shared/storage.js';
import { notFound } from '../../shared/errors.js';
import { attachmentsService } from './attachments.service.js';

// Header an toàn cho file người dùng upload: không cho trình duyệt đoán kiểu, không chạy script
const SAFE_FILE_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
};

// File có trong DB nhưng đã mất trên đĩa → 404 thay vì 500
const sendFileOr404 = (res, next, filePath, options) =>
  res.sendFile(filePath, options, (error) => {
    if (!error || res.headersSent) return;
    next(error.status === 404 || error.code === 'ENOENT' ? notFound('FILE_NOT_FOUND', 'Không tìm thấy file') : error);
  });

const contentDisposition = (type, name) => {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
};

// /api/attachments
export const attachmentsRouter = express.Router();

attachmentsRouter.post('/', uploadAttachments, async (req, res) => {
  res.status(201).json(await attachmentsService.upload(req.user, req.files));
});

attachmentsRouter.get('/:id', validate({ params: z.object({ id: idSchema }) }), async (req, res, next) => {
  const file = await attachmentsService.resolveDownload(req.user, req.valid.params.id);
  const download = req.query.download === '1' || !file.inline;
  sendFileOr404(res, next, file.path, {
    headers: {
      ...SAFE_FILE_HEADERS,
      'Content-Type': download && !file.inline ? 'application/octet-stream' : file.mimeType,
      'Content-Disposition': contentDisposition(download ? 'attachment' : 'inline', file.name),
      'Cache-Control': 'private, max-age=86400',
    },
  });
});

// /api/files/avatars/... (ảnh đại diện người dùng và nhóm)
export const filesRouter = express.Router();

filesRouter.get('/avatars/:month/:name', (req, res, next) => {
  const key = `avatars/${req.params.month}/${req.params.name}`;
  if (!AVATAR_KEY_PATTERN.test(key)) throw notFound('FILE_NOT_FOUND', 'Không tìm thấy file');
  sendFileOr404(res, next, absolutePath(key), {
    headers: { ...SAFE_FILE_HEADERS, 'Cache-Control': 'private, max-age=604800, immutable' },
  });
});
