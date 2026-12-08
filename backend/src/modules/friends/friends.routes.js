import express from 'express';
import { z } from 'zod';
import { validate } from '../../middlewares/validate.js';
import { idSchema } from '../../shared/ids.js';
import { friendsService } from './friends.service.js';

const idParam = z.object({ id: idSchema });

// /api/friends
export const friendsRouter = express.Router();

friendsRouter.get('/', async (req, res) => res.json(await friendsService.listFriends(req.user)));

friendsRouter.delete('/:id', validate({ params: idParam }), async (req, res) => {
  res.json(await friendsService.unfriend(req.user, req.valid.params.id));
});

// /api/friend-requests
export const friendRequestsRouter = express.Router();

friendRequestsRouter.get('/', async (req, res) => res.json(await friendsService.listRequests(req.user)));

friendRequestsRouter.post(
  '/',
  validate({
    body: z.object({
      userId: idSchema,
      message: z.string().trim().max(300, 'Lời nhắn tối đa 300 ký tự').optional(),
    }),
  }),
  async (req, res) => {
    const result = await friendsService.sendRequest(req.user, req.valid.body);
    res.status(result.status === 'sent' ? 201 : 200).json(result);
  },
);

friendRequestsRouter.post('/:id/accept', validate({ params: idParam }), async (req, res) => {
  res.json(await friendsService.accept(req.user, req.valid.params.id));
});

friendRequestsRouter.post('/:id/decline', validate({ params: idParam }), async (req, res) => {
  res.json(await friendsService.decline(req.user, req.valid.params.id));
});

friendRequestsRouter.delete('/:id', validate({ params: idParam }), async (req, res) => {
  res.json(await friendsService.cancel(req.user, req.valid.params.id));
});
