import path from 'node:path';
import multer from 'multer';
import { env } from '../config/env.js';
import { badRequest } from '../shared/errors.js';
import { ATTACHMENT_DIR, AVATAR_DIR, MIME_EXT, ensureDir, newStorageKey, safeExtension } from '../shared/storage.js';

const MB = 1024 * 1024;

// Ghi thẳng vào vị trí cuối cùng; file.storageKey dùng để lưu DB
const storageIn = (folder, extensionOf) =>
  multer.diskStorage({
    destination: (req, file, cb) => {
      file.storageKey = newStorageKey(folder, extensionOf(file));
      const dir = path.dirname(path.resolve(env.storageDir, file.storageKey));
      ensureDir(dir);
      cb(null, dir);
    },
    filename: (req, file, cb) => cb(null, path.basename(file.storageKey)),
  });

const AVATAR_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

// Avatar được phục vụ trực tiếp theo đuôi file, nên đuôi lấy theo MIME đã kiểm tra, không theo tên gốc
export const uploadAvatar = multer({
  storage: storageIn(AVATAR_DIR, (file) => MIME_EXT[file.mimetype]),
  limits: { fileSize: 5 * MB, files: 1 },
  fileFilter: (req, file, cb) => {
    if (!AVATAR_TYPES.has(file.mimetype)) {
      return cb(badRequest('INVALID_IMAGE', 'Ảnh phải là JPG, PNG, WEBP hoặc GIF'));
    }
    cb(null, true);
  },
}).single('avatar');

export const MAX_ATTACHMENTS = 10;

// File đính kèm luôn được phục vụ qua API có kiểm soát Content-Type, đuôi file chỉ để tham khảo
export const uploadAttachments = multer({
  storage: storageIn(ATTACHMENT_DIR, (file) => safeExtension(file.originalname, file.mimetype)),
  limits: { fileSize: 25 * MB, files: MAX_ATTACHMENTS },
}).array('files', MAX_ATTACHMENTS);
