import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { validate } from '../../middlewares/validate.js';
import { idSchema } from '../../shared/ids.js';
import { callsService } from './calls.service.js';
import { livekit } from './livekit.js';

const idParam = z.object({ id: idSchema });

const startLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 15,
  keyGenerator: (req) => `call:${req.user.id}`,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (req, res) =>
    res.status(429).json({ error: { code: 'TOO_MANY_REQUESTS', message: 'Bạn gọi quá nhiều lần, hãy thử lại sau ít phút' } }),
});

// /api/conversations/:id/calls...
export const conversationCallsRouter = express.Router();

conversationCallsRouter.post(
  '/:id/calls',
  startLimiter,
  validate({ params: idParam, body: z.object({ mediaType: z.enum(['audio', 'video']).default('audio') }) }),
  async (req, res) => {
    res.status(201).json(await callsService.start(req.user, req.valid.params.id, req.valid.body.mediaType));
  },
);

conversationCallsRouter.get('/:id/calls/active', validate({ params: idParam }), async (req, res) => {
  res.json(await callsService.active(req.user, req.valid.params.id));
});

// /api/calls/:id/...
export const callsRouter = express.Router();

for (const action of ['accept', 'join']) {
  callsRouter.post(`/:id/${action}`, validate({ params: idParam }), async (req, res) => {
    res.json(await callsService.join(req.user, req.valid.params.id));
  });
}

callsRouter.post('/:id/decline', validate({ params: idParam }), async (req, res) => {
  res.json(await callsService.decline(req.user, req.valid.params.id));
});

callsRouter.post('/:id/leave', validate({ params: idParam }), async (req, res) => {
  res.json(await callsService.leave(req.user, req.valid.params.id));
});

// /api/livekit/webhook — LiveKit ký bằng JWT trong header Authorization, body phải giữ nguyên dạng thô
export const livekitWebhook = [
  express.raw({ type: '*/*', limit: '1mb' }),
  async (req, res) => {
    if (!livekit.enabled) return res.status(404).end();
    let event;
    try {
      event = await livekit.receiveWebhook(req.body.toString('utf8'), req.get('Authorization'));
    } catch {
      return res.status(401).json({ error: { code: 'INVALID_SIGNATURE', message: 'Webhook không hợp lệ' } });
    }
    await callsService.handleWebhook(event);
    res.json({ ok: true });
  },
];
