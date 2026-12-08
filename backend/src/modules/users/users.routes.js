import express from 'express';
import { z } from 'zod';
import { validate } from '../../middlewares/validate.js';
import { idSchema } from '../../shared/ids.js';
import { usersService } from './users.service.js';

const idParam = z.object({ id: idSchema });

// /api/users
export const usersRouter = express.Router();

usersRouter.get(
  '/search',
  validate({ query: z.object({ q: z.string().trim().min(1, 'Nhập từ khóa để tìm').max(100) }) }),
  async (req, res) => res.json(await usersService.search(req.user, req.valid.query.q)),
);

usersRouter.get('/blocked', async (req, res) => res.json(await usersService.listBlocked(req.user)));

usersRouter.get('/:id', validate({ params: idParam }), async (req, res) => {
  res.json(await usersService.profile(req.user, req.valid.params.id));
});

usersRouter.post('/:id/block', validate({ params: idParam }), async (req, res) => {
  res.json(await usersService.block(req.user, req.valid.params.id));
});

usersRouter.delete('/:id/block', validate({ params: idParam }), async (req, res) => {
  res.json(await usersService.unblock(req.user, req.valid.params.id));
});

// /api/presence?ids=1,2,3
export const presenceRouter = express.Router();

presenceRouter.get(
  '/',
  validate({
    query: z.object({
      ids: z
        .string()
        .default('')
        .transform((s) => [...new Set(s.split(',').map((x) => x.trim()).filter(Boolean))])
        .pipe(z.array(idSchema).max(200, 'Tối đa 200 người mỗi lần')),
    }),
  }),
  async (req, res) => res.json(await usersService.presence(req.user, req.valid.query.ids)),
);
