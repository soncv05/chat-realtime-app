import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { uploadAvatar } from '../../middlewares/upload.js';
import { validate } from '../../middlewares/validate.js';
import { idSchema } from '../../shared/ids.js';
import { messagesService } from '../messages/messages.service.js';
import { conversationsService } from './conversations.service.js';

const idParam = z.object({ id: idSchema });
const memberParam = z.object({ id: idSchema, userId: idSchema });

// memberIds trong multipart có thể là "1,2,3", mảng, hoặc chuỗi JSON
const idList = z.preprocess((value) => {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    const text = value.trim();
    if (text.startsWith('[')) {
      try {
        return JSON.parse(text);
      } catch {
        return [];
      }
    }
    return text ? text.split(',') : [];
  }
  return value;
}, z.array(idSchema));

const groupName = z
  .string()
  .transform((s) => s.trim().replace(/\s+/g, ' '))
  .pipe(z.string().max(100, 'Tên nhóm tối đa 100 ký tự'));

const createBody = z.discriminatedUnion('type', [
  z.object({ type: z.literal('personal'), userId: idSchema }),
  z.object({ type: z.literal('group'), name: groupName.optional(), memberIds: idList }),
]);

const sendLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  keyGenerator: (req) => `send:${req.user.id}`,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (req, res) =>
    res.status(429).json({ error: { code: 'TOO_MANY_REQUESTS', message: 'Bạn gửi tin quá nhanh, hãy chậm lại một chút' } }),
});

const router = express.Router();

router.get(
  '/',
  validate({
    query: z.object({
      folder: z.enum(['inbox', 'requests', 'archived']).default('inbox'),
      beforeAt: z.iso.datetime().optional(),
      beforeId: idSchema.optional(),
      limit: z.coerce.number().int().min(1).max(50).default(30),
    }),
  }),
  async (req, res) => {
    const { beforeAt, ...rest } = req.valid.query;
    res.json(await conversationsService.list(req.user, { ...rest, beforeAt: beforeAt ? new Date(beforeAt) : undefined }));
  },
);

router.get('/unread-summary', async (req, res) => res.json(await conversationsService.unreadSummary(req.user)));

router.post('/', uploadAvatar, async (req, res) => {
  const body = createBody.parse(req.body ?? {});
  if (body.type === 'personal') {
    return res.json(await conversationsService.openPersonal(req.user, body.userId));
  }
  res.status(201).json(await conversationsService.createGroup(req.user, body, req.file));
});

router.get('/:id', validate({ params: idParam }), async (req, res) => {
  res.json(await conversationsService.get(req.user, req.valid.params.id));
});

router.patch('/:id', uploadAvatar, validate({ params: idParam, body: z.object({ name: groupName.optional() }) }), async (req, res) => {
  res.json(await conversationsService.updateGroup(req.user, req.valid.params.id, req.valid.body, req.file));
});

router.post('/:id/members', validate({ params: idParam, body: z.object({ userIds: idList }) }), async (req, res) => {
  res.json(await conversationsService.addMembers(req.user, req.valid.params.id, req.valid.body.userIds));
});

router.delete('/:id/members/:userId', validate({ params: memberParam }), async (req, res) => {
  res.json(await conversationsService.removeMember(req.user, req.valid.params.id, req.valid.params.userId));
});

router.patch(
  '/:id/members/:userId',
  validate({ params: memberParam, body: z.object({ role: z.enum(['admin', 'member']) }) }),
  async (req, res) => {
    const { id, userId } = req.valid.params;
    res.json(await conversationsService.setRole(req.user, id, userId, req.valid.body.role));
  },
);

router.post('/:id/leave', validate({ params: idParam }), async (req, res) => {
  res.json(await conversationsService.leave(req.user, req.valid.params.id));
});

router.patch(
  '/:id/settings',
  validate({
    params: idParam,
    body: z
      .object({
        mutedUntil: z.iso.datetime().nullable().optional(),
        archived: z.boolean().optional(),
      })
      .refine((b) => b.mutedUntil !== undefined || b.archived !== undefined, 'Không có thay đổi nào'),
  }),
  async (req, res) => {
    const { mutedUntil, archived } = req.valid.body;
    res.json(
      await conversationsService.updateSettings(req.user, req.valid.params.id, {
        mutedUntil: mutedUntil === undefined ? undefined : mutedUntil && new Date(mutedUntil),
        archived,
      }),
    );
  },
);

router.post('/:id/read', validate({ params: idParam, body: z.object({ messageId: idSchema }) }), async (req, res) => {
  res.json(await conversationsService.markRead(req.user, req.valid.params.id, req.valid.body.messageId));
});

router.post('/:id/accept', validate({ params: idParam }), async (req, res) => {
  res.json(await conversationsService.acceptRequest(req.user, req.valid.params.id));
});

router.delete('/:id', validate({ params: idParam }), async (req, res) => {
  res.json(await conversationsService.deleteForMe(req.user, req.valid.params.id));
});

// ---- Tin nhắn trong hội thoại ----
router.get(
  '/:id/messages',
  validate({
    params: idParam,
    query: z.object({
      before: idSchema.optional(),
      after: idSchema.optional(),
      around: idSchema.optional(),
      limit: z.coerce.number().int().min(1).max(100).default(30),
    }),
  }),
  async (req, res) => res.json(await messagesService.list(req.user, req.valid.params.id, req.valid.query)),
);

router.post(
  '/:id/messages',
  sendLimiter,
  validate({
    params: idParam,
    body: z.object({
      clientMessageId: z.uuid('clientMessageId phải là UUID'),
      content: z.string().max(5000, 'Tin nhắn tối đa 5000 ký tự').optional().nullable(),
      attachmentIds: z.array(idSchema).max(10, 'Tối đa 10 file mỗi tin').optional(),
      replyToMessageId: idSchema.optional().nullable(),
    }),
  }),
  async (req, res) => {
    const { message, created } = await messagesService.send(req.user, req.valid.params.id, req.valid.body);
    res.status(created ? 201 : 200).json(message);
  },
);

router.get(
  '/:id/messages/search',
  validate({ params: idParam, query: z.object({ q: z.string().trim().min(2, 'Nhập ít nhất 2 ký tự').max(100) }) }),
  async (req, res) => res.json(await messagesService.search(req.user, req.valid.params.id, req.valid.query.q)),
);

router.get(
  '/:id/attachments',
  validate({
    params: idParam,
    query: z.object({
      kind: z.enum(['media', 'file']).default('media'),
      before: idSchema.optional(),
      limit: z.coerce.number().int().min(1).max(60).default(30),
    }),
  }),
  async (req, res) => res.json(await messagesService.listAttachments(req.user, req.valid.params.id, req.valid.query)),
);

export default router;
