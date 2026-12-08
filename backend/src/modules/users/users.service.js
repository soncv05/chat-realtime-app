import { withTransaction } from '../../db/pool.js';
import { emitter } from '../../realtime/emitter.js';
import { presence } from '../../realtime/presence.js';
import { toPublicUser } from '../../shared/dto.js';
import { badRequest, notFound } from '../../shared/errors.js';
import { personalKeyOf, sameId } from '../../shared/ids.js';
import { conversationsRepo } from '../conversations/conversations.repository.js';
import { friendsRepo } from '../friends/friends.repository.js';
import { usersRepo } from './users.repository.js';

const relationshipLabel = (rel) => {
  if (rel.isFriend) return 'friend';
  if (rel.sentRequestId) return 'request_sent';
  if (rel.receivedRequestId) return 'request_received';
  return 'none';
};

// Báo cho hai bên làm mới chat 1-1 giữa họ (trạng thái chặn đổi)
async function refreshPersonal(a, b) {
  const conversationId = await conversationsRepo.findByPersonalKey(personalKeyOf(a, b));
  if (conversationId) emitter.toUsers([a, b], 'conversation:refresh', { conversationId });
  return conversationId;
}

export const usersHooks = {
  afterBlock: async () => {},
};

export const usersService = {
  async search(user, q) {
    const rows = await usersRepo.search({ viewerId: user.id, q });
    return rows.map((row) => ({ ...toPublicUser(row), relationship: row.relationship, requestId: row.requestId ?? null }));
  },

  async profile(user, userId) {
    if (sameId(userId, user.id)) {
      return { ...toPublicUser(user), relationship: 'self', blockedByMe: false };
    }
    const target = await usersRepo.findById(userId);
    if (!target) throw notFound('USER_NOT_FOUND', 'Không tìm thấy người dùng');
    const rel = await usersRepo.relationship(user.id, userId);
    // Người đã chặn mình: coi như không tồn tại
    if (rel.blockedByThem) throw notFound('USER_NOT_FOUND', 'Không tìm thấy người dùng');
    return {
      ...toPublicUser(target),
      relationship: relationshipLabel(rel),
      requestId: rel.sentRequestId ?? rel.receivedRequestId ?? null,
      blockedByMe: rel.blockedByMe,
    };
  },

  async block(user, userId) {
    if (sameId(userId, user.id)) throw badRequest('CANNOT_BLOCK_SELF', 'Không thể chặn chính mình');
    if (!(await usersRepo.findById(userId))) throw notFound('USER_NOT_FOUND', 'Không tìm thấy người dùng');

    await withTransaction(async (tx) => {
      await usersRepo.block(user.id, userId, tx);
      await friendsRepo.deleteRequestsBetween(user.id, userId, tx);
    });

    emitter.toUsers([user.id, userId], 'friends:changed', {});
    const conversationId = await refreshPersonal(user.id, userId);
    await usersHooks.afterBlock(user.id, userId, conversationId);
    return { ok: true };
  },

  async unblock(user, userId) {
    const removed = await usersRepo.unblock(user.id, userId);
    if (!removed) throw notFound('NOT_BLOCKED', 'Bạn chưa chặn người này');
    emitter.toUsers([user.id, userId], 'friends:changed', {});
    await refreshPersonal(user.id, userId);
    return { ok: true };
  },

  listBlocked: (user) => usersRepo.listBlocked(user.id),

  // Chỉ trả trạng thái của những người viewer được phép thấy (bạn bè / cùng hội thoại)
  async presence(user, ids) {
    const visible = await usersRepo.filterPresenceVisible(user.id, ids);
    return visible.map((row) => ({
      userId: row.id,
      online: presence.isOnline(row.id),
      lastActiveAt: row.lastActiveAt,
    }));
  },
};
