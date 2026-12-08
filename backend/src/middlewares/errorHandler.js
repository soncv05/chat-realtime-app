import multer from 'multer';
import { ZodError } from 'zod';
import { AppError } from '../shared/errors.js';

const send = (res, status, code, message, details) =>
  res.status(status).json({ error: { code, message, ...(details ? { details } : {}) } });

const MULTER_MESSAGES = {
  LIMIT_FILE_SIZE: 'File vượt quá dung lượng cho phép',
  LIMIT_FILE_COUNT: 'Gửi quá nhiều file một lần',
  LIMIT_UNEXPECTED_FILE: 'Trường file không hợp lệ',
};

export const notFoundHandler = (req, res) => send(res, 404, 'ROUTE_NOT_FOUND', 'Không tìm thấy API');

// eslint-disable-next-line no-unused-vars
export const errorHandler = (error, req, res, next) => {
  if (error instanceof AppError) {
    return send(res, error.status, error.code, error.message, error.details);
  }
  if (error instanceof ZodError) {
    const issue = error.issues[0];
    const field = issue?.path?.join('.');
    return send(res, 400, 'VALIDATION_ERROR', issue?.message || 'Dữ liệu không hợp lệ', field ? { field } : undefined);
  }
  if (error instanceof multer.MulterError) {
    return send(res, 400, error.code, MULTER_MESSAGES[error.code] || 'Upload thất bại');
  }
  if (error?.type === 'entity.parse.failed') {
    return send(res, 400, 'INVALID_JSON', 'JSON không hợp lệ');
  }
  if (error?.type === 'entity.too.large') {
    return send(res, 413, 'PAYLOAD_TOO_LARGE', 'Dữ liệu gửi lên quá lớn');
  }

  console.error(`❌ ${req.method} ${req.originalUrl}:`, error);
  return send(res, 500, 'INTERNAL_ERROR', 'Lỗi máy chủ, vui lòng thử lại');
};
