// Đọc + kiểm tra biến môi trường một lần khi khởi động; sai cấu hình thì dừng ngay
import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ quiet: true });

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  CLIENT_URL: z.string().default('http://localhost:5173'),
  JWT_SECRET: z.string().min(16, 'JWT_SECRET phải dài ít nhất 16 ký tự'),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string().min(1),
  STORAGE_DIR: z.string().default('storage'),
  LIVEKIT_URL: z.string().optional(),
  LIVEKIT_PUBLIC_URL: z.string().optional(),
  LIVEKIT_API_KEY: z.string().optional(),
  LIVEKIT_API_SECRET: z.string().optional(),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  console.error('❌ Cấu hình môi trường không hợp lệ:\n' + z.prettifyError(parsed.error));
  process.exit(1);
}

export const env = {
  ...parsed.data,
  isProd: parsed.data.NODE_ENV === 'production',
  storageDir: path.resolve(parsed.data.STORAGE_DIR),
  livekitEnabled: Boolean(
    parsed.data.LIVEKIT_URL && parsed.data.LIVEKIT_API_KEY && parsed.data.LIVEKIT_API_SECRET,
  ),
};
