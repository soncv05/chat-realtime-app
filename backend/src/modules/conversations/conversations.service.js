import { isUniqueViolation, withTransaction } from '../../db/pool.js';
import { emitter } from '../../realtime/emitter.js';
import { toConversationDto } from '../../shared/dto.js';
import { AppError, badRequest, forbidden, notFound } from '../../shared/errors.js';
import { compareIds, personalKeyOf, sameId } from '../../shared/ids.js';
import { readImageSize, removeFile } from '../../shared/storage.js';
import { activeCallsByConversation } from '../calls/callDto.js';
import { friendsRepo } from '../friends/friends.repository.js';
import { emitNewMessages, insertSystemMessage } from '../messages/messageEvents.js';
import { usersRepo } from '../users/users.repository.js';
import { conversationsRepo } from './conversations.repository.js';
import { requireMembership } from './membership.js';

export const MAX_GROUP_MEMBERS = 250;
const MAX_NEW_REQUESTS_PER_DAY = 20;

const avatarUrlOf = (file) => `/api/files/${file.storageKey}`;
const storageKeyOfAvatar = (url) => (url?.startsWith('/api/files/') ? url.slice('/api/files/'.length) : null);

async function validateAvatarFile(file) {
  if (!file) return;
  if (!(await readImageSize(file.path))) {
    await removeFile(file.storageKey);
    throw badRequest('INVALID_IMAGE', 'File không phải ảnh hợp lệ');
  }
}

// Ghép dòng hội thoại với thành viên + block để ra DTO theo góc nhìn của viewer
async function buildDtos(rows, viewerId) {
  if (rows.length === 0) return [];
  const members = await conversationsRepo.membersOf(rows.map((r) => r.id));
  const membersByConversation = new Map();
  for (const m of members) {
    if (!membersByConversation.has(m.conversationId)) membersByConversation.set(m.conversationId, []);
    membersByConversation.get(m.conversationId).push(m);
  }

  const personalOthers = new Set();
  for (const row of rows) {
    if (row.type !== 'personal') continue;
    for (const m of membersByConversation.get(row.id) ?? []) {
      if (!sameId(m.userId, viewerId)) personalOthers.add(String(m.userId));
    }
  }
  const blocks = await conversationsRepo.blocksInvolving(viewerId, [...personalOthers]);
  const activeCalls = await activeCallsByConversation(rows.map((r) => r.id));

  return rows.map((row) => {
    const rowMembers = membersByConversation.get(row.id) ?? [];
    const otherIds = new Set(rowMembers.filter((m) => !sameId(m.userId, viewerId)).map((m) => String(m.userId)));
    const rowBlocks =
      row.type === 'personal'
        ? blocks.filter((b) => otherIds.has(String(b.blockerId)) || otherIds.has(String(b.blockedId)))
        : [];
    return { ...toConversationDto(row, rowMembers, viewerId, rowBlocks), activeCall: activeCalls.get(String(row.id)) ?? null };
  });
}

// Danh sách thành viên dạng chung (giống nhau cho mọi người) để phát conversation:updated
async function publicMembers(conversationId) {
  const members = await conversationsRepo.membersOf([conversationId]);
  return members.map((m) => ({
    id: m.userId,
    fullName: m.fullName,
    avatarUrl: m.avatarUrl ?? null,
    role: m.role,
    status: m.status,
    nickname: m.nickname ?? null,
    joinedAt: m.joinedAt,
    lastReadMessageId: m.lastReadMessageId,
    lastDeliveredMessageId: m.lastDeliveredMessageId,
  }));
}

async function emitMembersUpdated(conversationId, extra = {}) {
  emitter.toConversation(conversationId, 'conversation:updated', {
    conversationId,
    members: await publicMembers(conversationId),
    ...extra,
  });
}

function requireGroup(conversation) {
  if (conversation.type !== 'group') throw badRequest('NOT_A_GROUP', 'Chỉ áp dụng cho nhóm chat');
}

function requireAdmin(membership) {
  if (membership.role !== 'admin') throw forbidden('NOT_ADMIN', 'Chỉ quản trị viên mới làm được thao tác này');
}

// Kiểm tra danh sách người được thêm vào nhóm: là bạn của người thêm, không bị chặn
async function validateInvitees(actorId, userIds) {
  const friends = await friendsRepo.friendIdsAmong(actorId, userIds);
  const notFriend = userIds.find((id) => !friends.has(String(id)));
  if (notFriend) throw badRequest('NOT_FRIEND', 'Bạn chỉ có thể thêm bạn bè của mình vào nhóm');
  for (const id of userIds) {
    if (await usersRepo.isBlockedEitherWay(actorId, id)) {
      throw forbidden('USER_UNAVAILABLE', 'Không thể thêm một số người vào nhóm');
    }
  }
}

const uniqueIds = (ids, excludeId) => [...new Set(ids.map(String))].filter((id) => !sameId(id, excludeId));

// Tin hệ thống lưu kèm tên để hiển thị được cả khi người đó đã rời nhóm / đổi tên
async function namesOf(userIds) {
  const users = await usersRepo.findPublicByIds(userIds.map(String));
  const byId = new Map(users.map((u) => [String(u.id), u.fullName]));
  return userIds.map((id) => ({ id: String(id), fullName: byId.get(String(id)) ?? 'Người dùng SonChat' }));
}

export const conversationsService = {
  async list(user, { folder, beforeAt, beforeId, limit }) {
    const rows = await conversationsRepo.listForUser({ userId: user.id, folder, beforeAt, beforeId, limit: limit + 1 });
    const page = rows.slice(0, limit);
    const items = await buildDtos(page, user.id);
    const last = page.at(-1);
    return {
      items,
      hasMore: rows.length > limit,
      nextCursor: rows.length > limit && last ? { beforeAt: last.activityAt, beforeId: last.id } : null,
    };
  },

  async get(user, conversationId) {
    const row = await conversationsRepo.getForUser(conversationId, user.id);
    if (!row) throw notFound('CONVERSATION_NOT_FOUND', 'Không tìm thấy cuộc trò chuyện');
    const [dto] = await buildDtos([row], user.id);
    return dto;
  },

  unreadSummary: (user) => conversationsRepo.unreadSummary(user.id),

  // Tìm hoặc tạo chat 1-1. Chưa là bạn bè thì người nhận vào "tin nhắn chờ"
  async openPersonal(user, otherId) {
    if (sameId(otherId, user.id)) throw badRequest('CANNOT_CHAT_SELF', 'Không thể nhắn tin với chính mình');
    const other = await usersRepo.findById(otherId);
    if (!other) throw notFound('USER_NOT_FOUND', 'Không tìm thấy người dùng');

    const key = personalKeyOf(user.id, otherId);
    const existingId = await conversationsRepo.findByPersonalKey(key);
    if (existingId) return this.get(user, existingId);

    if (await usersRepo.isBlockedEitherWay(user.id, otherId)) {
      throw forbidden('USER_UNAVAILABLE', 'Không thể nhắn tin với người này');
    }

    const isFriend = await friendsRepo.areFriends(user.id, otherId);
    if (!isFriend) {
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
      if ((await conversationsRepo.countRequestsStartedSince(user.id, since)) >= MAX_NEW_REQUESTS_PER_DAY) {
        throw new AppError(429, 'REQUEST_LIMIT', 'Bạn đã nhắn cho quá nhiều người lạ hôm nay, hãy thử lại sau');
      }
    }

    let conversationId;
    try {
      conversationId = await withTransaction(async (tx) => {
        const id = await conversationsRepo.create({ type: 'personal', creatorId: user.id, personalKey: key }, tx);
        await conversationsRepo.upsertMember({ conversationId: id, userId: user.id, role: 'member', status: 'active' }, tx);
        await conversationsRepo.upsertMember(
          { conversationId: id, userId: otherId, role: 'member', status: isFriend ? 'active' : 'request' },
          tx,
        );
        return id;
      });
    } catch (error) {
      // Hai người mở chat cùng lúc: UNIQUE personalKey chặn bản thứ hai
      if (!isUniqueViolation(error)) throw error;
      conversationId = await conversationsRepo.findByPersonalKey(key);
    }

    emitter.joinConversation([user.id, otherId], conversationId);
    return this.get(user, conversationId);
  },

  async createGroup(user, { name, memberIds }, file) {
    try {
      const others = uniqueIds(memberIds, user.id);
      if (others.length < 2) throw badRequest('GROUP_TOO_SMALL', 'Nhóm cần ít nhất 3 người (tính cả bạn)');
      if (others.length + 1 > MAX_GROUP_MEMBERS) {
        throw badRequest('GROUP_TOO_LARGE', `Nhóm tối đa ${MAX_GROUP_MEMBERS} người`);
      }
      await validateInvitees(user.id, others);
      await validateAvatarFile(file);

      const conversationId = await withTransaction(async (tx) => {
        const id = await conversationsRepo.create(
          { type: 'group', name: name || null, avatarUrl: file ? avatarUrlOf(file) : null, creatorId: user.id },
          tx,
        );
        await conversationsRepo.upsertMember({ conversationId: id, userId: user.id, role: 'admin', status: 'active' }, tx);
        for (const memberId of others) {
          await conversationsRepo.upsertMember({ conversationId: id, userId: memberId, role: 'member', status: 'active' }, tx);
        }
        await insertSystemMessage(tx, id, user.id, { action: 'group_created', actorId: user.id, name: name || null });
        return id;
      });

      const allIds = [user.id, ...others];
      emitter.joinConversation(allIds, conversationId);
      emitter.toUsers(allIds, 'conversation:new', { conversationId });
      return this.get(user, conversationId);
    } catch (error) {
      if (file) await removeFile(file.storageKey);
      throw error;
    }
  },

  // Mọi thành viên được đổi tên/ảnh nhóm
  async updateGroup(user, conversationId, { name }, file) {
    try {
      const { conversation } = await requireMembership(conversationId, user.id);
      requireGroup(conversation);
      await validateAvatarFile(file);

      const changes = {};
      if (name !== undefined && (name || null) !== (conversation.name || null)) changes.name = name || null;
      if (file) changes.avatarUrl = avatarUrlOf(file);
      if (Object.keys(changes).length === 0) return this.get(user, conversationId);

      const messageIds = await withTransaction(async (tx) => {
        await conversationsRepo.updateGroup(conversationId, changes, tx);
        const ids = [];
        if ('name' in changes) {
          ids.push(await insertSystemMessage(tx, conversationId, user.id, { action: 'group_renamed', actorId: user.id, name: changes.name }));
        }
        if (changes.avatarUrl) {
          ids.push(await insertSystemMessage(tx, conversationId, user.id, { action: 'group_avatar_changed', actorId: user.id }));
        }
        return ids;
      });

      if (changes.avatarUrl) await removeFile(storageKeyOfAvatar(conversation.avatarUrl));
      emitter.toConversation(conversationId, 'conversation:updated', {
        conversationId,
        name: 'name' in changes ? changes.name : conversation.name,
        avatarUrl: changes.avatarUrl ?? conversation.avatarUrl,
      });
      await emitNewMessages(messageIds);
      return this.get(user, conversationId);
    } catch (error) {
      if (file) await removeFile(file.storageKey);
      throw error;
    }
  },

  // Mọi thành viên được thêm bạn bè của mình vào nhóm
  async addMembers(user, conversationId, userIds) {
    const { conversation } = await requireMembership(conversationId, user.id);
    requireGroup(conversation);

    const candidates = uniqueIds(userIds, user.id);
    if (candidates.length === 0) throw badRequest('NO_MEMBERS', 'Chưa chọn người để thêm');
    await validateInvitees(user.id, candidates);
    const candidateNames = await namesOf(candidates);

    const { added, messageId } = await withTransaction(async (tx) => {
      const current = await conversationsRepo.memberIds(conversationId, ['active'], tx);
      const activeIds = new Set(current.map((m) => String(m.userId)));
      const toAdd = candidates.filter((id) => !activeIds.has(id));
      if (toAdd.length === 0) throw badRequest('ALREADY_MEMBERS', 'Những người này đã ở trong nhóm');
      if (activeIds.size + toAdd.length > MAX_GROUP_MEMBERS) {
        throw badRequest('GROUP_TOO_LARGE', `Nhóm tối đa ${MAX_GROUP_MEMBERS} người`);
      }

      const lastMessageId = conversation.lastMessageId ?? '0';
      for (const id of toAdd) {
        // Người mới thấy toàn bộ lịch sử nhưng không bị tính là "chưa đọc"
        await conversationsRepo.upsertMember(
          { conversationId, userId: id, role: 'member', status: 'active', lastReadMessageId: lastMessageId },
          tx,
        );
      }
      const systemId = await insertSystemMessage(tx, conversationId, user.id, {
        action: 'member_added',
        actorId: user.id,
        targetIds: toAdd,
        targets: candidateNames.filter((t) => toAdd.includes(t.id)),
      });
      // Tin "X đã thêm bạn" cũng không tính là chưa đọc với người được thêm
      for (const id of toAdd) await conversationsRepo.markOwnMessage(conversationId, id, systemId, tx);
      return { added: toAdd, messageId: systemId };
    });

    emitter.joinConversation(added, conversationId);
    await emitMembersUpdated(conversationId);
    await emitNewMessages([messageId]);
    emitter.toUsers(added, 'conversation:new', { conversationId });
    return this.get(user, conversationId);
  },

  async removeMember(user, conversationId, targetId) {
    if (sameId(targetId, user.id)) throw badRequest('USE_LEAVE', 'Dùng chức năng rời nhóm để rời khỏi nhóm');
    const { conversation, membership } = await requireMembership(conversationId, user.id);
    requireGroup(conversation);
    requireAdmin(membership);
    const [targetName] = await namesOf([targetId]);

    const messageId = await withTransaction(async (tx) => {
      const target = await conversationsRepo.getMember(conversationId, targetId, tx);
      if (!target || target.status !== 'active') throw notFound('MEMBER_NOT_FOUND', 'Người này không còn trong nhóm');
      await conversationsRepo.setMemberStatus(conversationId, targetId, 'removed', tx);
      return insertSystemMessage(tx, conversationId, user.id, {
        action: 'member_removed',
        actorId: user.id,
        targetId,
        targetName: targetName.fullName,
      });
    });

    emitter.leaveConversation([targetId], conversationId);
    emitter.toUser(targetId, 'conversation:removed', { conversationId, reason: 'removed' });
    await conversationHooks.afterMemberGone(conversationId, targetId);
    await emitMembersUpdated(conversationId);
    await emitNewMessages([messageId]);
    return { ok: true };
  },

  async leave(user, conversationId) {
    const { conversation, membership } = await requireMembership(conversationId, user.id);
    requireGroup(conversation);

    const messageIds = await withTransaction(async (tx) => {
      await conversationsRepo.setMemberStatus(conversationId, user.id, 'left', tx);
      const ids = [await insertSystemMessage(tx, conversationId, user.id, { action: 'member_left', actorId: user.id })];

      // Admin cuối cùng rời nhóm: người tham gia lâu nhất tự động thành admin
      if (membership.role === 'admin' && (await conversationsRepo.countActiveAdmins(conversationId, tx)) === 0) {
        const successor = await conversationsRepo.oldestActiveMember(conversationId, tx);
        if (successor) {
          await conversationsRepo.setRole(conversationId, successor, 'admin', tx);
          const [successorName] = await namesOf([successor]);
          ids.push(
            await insertSystemMessage(tx, conversationId, user.id, {
              action: 'role_changed',
              actorId: user.id,
              targetId: successor,
              targetName: successorName.fullName,
              role: 'admin',
              auto: true,
            }),
          );
        }
      }
      return ids;
    });

    emitter.leaveConversation([user.id], conversationId);
    emitter.toUser(user.id, 'conversation:removed', { conversationId, reason: 'left' });
    await conversationHooks.afterMemberGone(conversationId, user.id);
    await emitMembersUpdated(conversationId);
    await emitNewMessages(messageIds);
    return { ok: true };
  },

  async setRole(user, conversationId, targetId, role) {
    const { conversation, membership } = await requireMembership(conversationId, user.id);
    requireGroup(conversation);
    requireAdmin(membership);
    const [targetName] = await namesOf([targetId]);

    const messageId = await withTransaction(async (tx) => {
      const target = await conversationsRepo.getMember(conversationId, targetId, tx);
      if (!target || target.status !== 'active') throw notFound('MEMBER_NOT_FOUND', 'Người này không còn trong nhóm');
      if (target.role === role) return null;
      if (role === 'member' && (await conversationsRepo.countActiveAdmins(conversationId, tx)) <= 1) {
        throw badRequest('LAST_ADMIN', 'Nhóm cần ít nhất một quản trị viên');
      }
      await conversationsRepo.setRole(conversationId, targetId, role, tx);
      return insertSystemMessage(tx, conversationId, user.id, {
        action: 'role_changed',
        actorId: user.id,
        targetId,
        targetName: targetName.fullName,
        role,
      });
    });

    if (messageId) {
      await emitMembersUpdated(conversationId);
      await emitNewMessages([messageId]);
    }
    return this.get(user, conversationId);
  },

  async updateSettings(user, conversationId, { mutedUntil, archived }) {
    const { membership } = await requireMembership(conversationId, user.id, ['active', 'request']);
    if (archived !== undefined && membership.status !== 'active') {
      throw badRequest('CANNOT_ARCHIVE_REQUEST', 'Không thể lưu trữ tin nhắn chờ');
    }
    const updated = await conversationsRepo.updateSettings(conversationId, user.id, { mutedUntil, archived });
    const settings = { conversationId, mutedUntil: updated.mutedUntil, archived: Boolean(updated.archivedAt) };
    emitter.toUser(user.id, 'conversation:settings', settings);
    return settings;
  },

  async markRead(user, conversationId, messageId) {
    const { conversation, membership } = await requireMembership(conversationId, user.id, ['active', 'request']);
    if (!conversation.lastMessageId || compareIds(messageId, conversation.lastMessageId) > 0) {
      throw badRequest('INVALID_MESSAGE', 'Tin nhắn không thuộc cuộc trò chuyện');
    }
    const updated = await conversationsRepo.advanceRead(conversationId, user.id, messageId);
    if (updated) {
      const payload = { conversationId, userId: user.id, lastReadMessageId: updated.lastReadMessageId };
      // Tin nhắn chờ: chỉ đồng bộ giữa các tab của tôi, không báo "đã xem" cho người gửi
      if (membership.status === 'active') emitter.toConversation(conversationId, 'conversation:read', payload);
      else emitter.toUser(user.id, 'conversation:read', payload);
    }
    return { lastReadMessageId: updated?.lastReadMessageId ?? membership.lastReadMessageId };
  },

  async acceptRequest(user, conversationId) {
    await requireMembership(conversationId, user.id, ['request']);
    const messageId = await withTransaction(async (tx) => {
      await conversationsRepo.setMemberStatus(conversationId, user.id, 'active', tx);
      return insertSystemMessage(tx, conversationId, user.id, { action: 'request_accepted', actorId: user.id });
    });
    const memberIds = (await conversationsRepo.memberIds(conversationId, ['active'])).map((m) => m.userId);
    emitter.toUsers(memberIds, 'conversation:refresh', { conversationId });
    await emitNewMessages([messageId]);
    return this.get(user, conversationId);
  },

  // Xóa hội thoại phía tôi (cũng dùng cho "Xóa" tin nhắn chờ)
  async deleteForMe(user, conversationId) {
    await requireMembership(conversationId, user.id, ['active', 'request']);
    await conversationsRepo.clearHistory(conversationId, user.id);
    emitter.toUser(user.id, 'conversation:removed', { conversationId, reason: 'deleted' });
    return { ok: true };
  },
};

// Điểm móc để module cuộc gọi phản ứng khi một người rời/bị xóa khỏi nhóm (gắn ở Phase 4)
export const conversationHooks = {
  afterMemberGone: async () => {},
};
