// Lưu file trên đĩa local (storage/). Đường dẫn lưu trong DB là "storageKey" tương đối,
// nên sau này đổi sang S3/MinIO chỉ cần thay module này.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { imageSizeFromFile } from 'image-size/fromFile';
import { env } from '../config/env.js';

export const AVATAR_DIR = 'avatars';
export const ATTACHMENT_DIR = 'attachments';

export const absolutePath = (storageKey) => {
  const full = path.resolve(env.storageDir, storageKey);
  // chặn path traversal
  if (!full.startsWith(env.storageDir + path.sep)) throw new Error('storageKey không hợp lệ');
  return full;
};

export const ensureDir = (dir) => fs.mkdirSync(dir, { recursive: true });

export const MIME_EXT = {
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp',
  'video/mp4': '.mp4', 'video/webm': '.webm', 'audio/mpeg': '.mp3', 'audio/webm': '.webm',
  'audio/ogg': '.ogg', 'application/pdf': '.pdf',
};

export const safeExtension = (originalName, mimeType) => {
  const ext = path.extname(originalName || '').toLowerCase();
  if (/^\.[a-z0-9]{1,10}$/.test(ext)) return ext;
  return MIME_EXT[mimeType] || '';
};

// Thư mục con theo tháng để không dồn quá nhiều file vào một thư mục
export const newStorageKey = (folder, extension) => {
  const month = new Date().toISOString().slice(0, 7);
  return path.posix.join(folder, month, `${randomUUID()}${extension}`);
};

// storageKey hợp lệ của avatar: avatars/YYYY-MM/<uuid>.<ext ảnh>
export const AVATAR_KEY_PATTERN = /^avatars\/\d{4}-\d{2}\/[0-9a-f-]{36}\.(jpg|png|gif|webp)$/;

export const removeFile = async (storageKey) => {
  if (!storageKey) return;
  await fs.promises.unlink(absolutePath(storageKey)).catch(() => {});
};

// Đọc kích thước ảnh; null nếu file không phải ảnh hợp lệ
export const readImageSize = async (filePath) => {
  try {
    const { width, height, orientation } = await imageSizeFromFile(filePath);
    // ảnh chụp điện thoại xoay 90° thì đổi chiều
    return orientation && orientation >= 5 ? { width: height, height: width } : { width, height };
  } catch {
    return null;
  }
};

// Sửa tên file tiếng Việt: multer đọc tên theo latin1
export const decodeOriginalName = (name) => {
  try {
    return Buffer.from(name, 'latin1').toString('utf8');
  } catch {
    return name;
  }
};
