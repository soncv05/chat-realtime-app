import express from 'express';
import { z } from 'zod';
import { validate } from '../../middlewares/validate.js';
import { idSchema } from '../../shared/ids.js';
import { messagesService } from './messages.service.js';

const idParam = z.object({ id: idSchema });

// Emoji: 1–16 ký tự, phải chứa ít nhất một ký tự hình (pictographic)
const emoji = z
  .string()
  .trim()
  .min(1)
  .max(16)
  .refine((s) => /\p{Extended_Pictographic}/u.test(s) && !/\s/.test(s), 'Cảm xúc không hợp lệ');

// /api/messages
const router = express.Router();

router.patch(
  '/:id',
  validate({ params: idParam, body: z.object({ content: z.string().trim().min(1, 'Tin nhắn không được để trống').max(5000) }) }),
  async (req, res) => res.json(await messagesService.edit(req.user, req.valid.params.id, req.valid.body)),
);

router.delete(
  '/:id',
  validate({ params: idParam, query: z.object({ scope: z.enum(['everyone', 'me']).default('me') }) }),
  async (req, res) => res.json(await messagesService.remove(req.user, req.valid.params.id, req.valid.query.scope)),
);

router.put('/:id/reaction', validate({ params: idParam, body: z.object({ emoji }) }), async (req, res) => {
  res.json(await messagesService.react(req.user, req.valid.params.id, req.valid.body.emoji));
});

router.delete('/:id/reaction', validate({ params: idParam }), async (req, res) => {
  res.json(await messagesService.unreact(req.user, req.valid.params.id));
});

export default router;
