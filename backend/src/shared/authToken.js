import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

export const AUTH_COOKIE = 'jwt';
const TTL_DAYS = 7;

export const signToken = (userId) => jwt.sign({ id: String(userId) }, env.JWT_SECRET, { expiresIn: `${TTL_DAYS}d` });

// Trả về userId hoặc null nếu token sai/hết hạn
export const verifyToken = (token) => {
  try {
    const payload = jwt.verify(token, env.JWT_SECRET);
    return payload?.id ? String(payload.id) : null;
  } catch {
    return null;
  }
};

export const authCookieOptions = {
  httpOnly: true, // chặn JS đọc cookie (XSS)
  sameSite: 'lax', // chặn gửi cookie từ request cross-site (CSRF)
  secure: env.isProd, // chỉ gửi qua HTTPS khi production
  maxAge: TTL_DAYS * 24 * 60 * 60 * 1000,
  path: '/',
};

export const setAuthCookie = (res, userId) => res.cookie(AUTH_COOKIE, signToken(userId), authCookieOptions);

export const clearAuthCookie = (res) => {
  const { maxAge, ...options } = authCookieOptions;
  res.clearCookie(AUTH_COOKIE, options);
};
