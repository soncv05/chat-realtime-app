import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { requireAuth } from '../../middlewares/requireAuth.js';
import { uploadAvatar } from '../../middlewares/upload.js';
import { validate } from '../../middlewares/validate.js';
import { clearAuthCookie, setAuthCookie } from '../../shared/authToken.js';
import { authService, toMeDto } from './auth.service.js';

const fullName = z
  .string({ error: 'Vui lòng nhập họ tên' })
  .transform((s) => s.trim().replace(/\s+/g, ' '))
  .pipe(z.string().min(2, 'Họ tên phải có ít nhất 2 ký tự').max(60, 'Họ tên tối đa 60 ký tự'));
const email = z
  .string({ error: 'Vui lòng nhập email' })
  .transform((s) => s.trim().toLowerCase())
  .pipe(z.email('Email không hợp lệ').max(120));
const password = z
  .string({ error: 'Vui lòng nhập mật khẩu' })
  .min(6, 'Mật khẩu phải có ít nhất 6 ký tự')
  .max(100, 'Mật khẩu tối đa 100 ký tự');

// Chống dò mật khẩu: tối đa 30 lần / 15 phút / IP (dev nới rộng để chạy test tự động)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.isProd ? 30 : 1000,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (req, res) =>
    res.status(429).json({ error: { code: 'TOO_MANY_REQUESTS', message: 'Bạn thử quá nhiều lần, vui lòng đợi ít phút' } }),
});

const router = express.Router();

router.post('/signup', authLimiter, validate({ body: z.object({ fullName, email, password }) }), async (req, res) => {
  const user = await authService.signup(req.valid.body);
  setAuthCookie(res, user.id);
  res.status(201).json(user);
});

router.post('/signin', authLimiter, validate({ body: z.object({ email, password: z.string().min(1, 'Vui lòng nhập mật khẩu') }) }), async (req, res) => {
  const user = await authService.signin(req.valid.body);
  setAuthCookie(res, user.id);
  res.json(user);
});

router.post('/signout', (req, res) => {
  clearAuthCookie(res);
  res.json({ ok: true });
});

router.get('/me', requireAuth, (req, res) => res.json(toMeDto(req.user)));

router.patch('/me', requireAuth, validate({ body: z.object({ fullName }) }), async (req, res) => {
  res.json(await authService.updateProfile(req.user, req.valid.body));
});

router.put('/me/avatar', requireAuth, uploadAvatar, async (req, res) => {
  res.json(await authService.updateAvatar(req.user, req.file));
});

export default router;
