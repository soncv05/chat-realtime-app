import { isUniqueViolation, withTransaction } from '../../db/pool.js';
import { emitter } from '../../realtime/emitter.js';
import { toAttachmentDto } from '../../shared/dto.js';
import { badRequest, conflict, forbidden, notFound } from '../../shared/errors.js';
import { compareIds, sameId } from '../../shared/ids.js';
import { removeFile } from '../../shared/storage.js';
import { conversationsRepo } from '../conversations/conversations.repository.js';
import { requireMembership } from '../conversations/membership.js';
import { usersRepo } from '../users/users.repository.js';
import { emitNewMessages, insertSystemMessage, loadMessageDtos } from './messageEvents.js';
import { attachmentsRepo, messagesRepo } from './messages.repository.js';

export const EDIT_WINDOW_MS = 15 * 60 * 1000;

const messageNotFound = () => notFound('MESSAGE_NOT_FOUND', 'Tin nhắn không tồn tại hoặc đã bị gỡ');

// Tin nhắn mà user được thấy (là thành viên, sau mốc xóa phía mình, chưa gỡ phía mình)
async function loadVisibleMessage(user, messageId, statuses = ['active', 'request']) {
  const message = await messagesRepo.findById(messageId);
  if (!message) throw messageNotFound();
  const { membership } = await conversationsRepo.getContext(message.conversationId, user.id);
  if (
    !membership ||
    !statuses.includes(membership.status) ||
    compareIds(message.id, membership.clearedBeforeMessageId) <= 0 ||
    (await messagesRepo.isHiddenFor(message.id, user.id))
  ) {
    throw messageNotFound();
  }
  return { message, membership };
}

// Chat 1-1: không gửi được nếu một trong hai bên đã chặn bên kia
async function assertNotBlockedInPersonal(conversation, userId) {
  if (conversation.type !== 'personal') return;
  const others = await conversationsRepo.memberIds(conversation.id, ['active', 'request']);
  for (const other of others) {
    if (!sameId(other.userId, userId) && (await usersRepo.isBlockedEitherWay(userId, other.userId))) {
      throw forbidden('BLOCKED', 'Bạn không thể trả lời cuộc trò chuyện này');
    }
  }
}

// Nạp đầy đủ (file, reaction, reply) và giữ nguyên thứ tự của rows
async function enrich(rows) {
  if (rows.length === 0) return [];
  const dtos = await loadMessageDtos(rows.map((r) => r.id));
  const byId = new Map(dtos.map((d) => [String(d.id), d]));
  return rows.map((r) => byId.get(String(r.id))).filter(Boolean);
}

export const messagesService = {
  async list(user, conversationId, { before, after, around, limit }) {
    const { membership } = await requireMembership(conversationId, user.id, ['active', 'request']);
    const base = { conversationId, viewerId: user.id, clearedBefore: membership.clearedBeforeMessageId };

    if (around) {
      const half = Math.floor(limit / 2);
      const older = await messagesRepo.pageBefore({ ...base, before: around, take: half + 1 });
      const newer = await messagesRepo.pageAfter({ ...base, after: around, take: limit - half + 1, inclusive: true });
      return {
        items: await enrich([...older.slice(0, half).reverse(), ...newer.slice(0, limit - half)]),
        hasMoreBefore: older.length > half,
        hasMoreAfter: newer.length > limit - half,
      };
    }

    if (after) {
      const newer = await messagesRepo.pageAfter({ ...base, after, take: limit + 1 });
      return { items: await enrich(newer.slice(0, limit)), hasMoreBefore: null, hasMoreAfter: newer.length > limit };
    }

    const older = await messagesRepo.pageBefore({ ...base, before: before ?? null, take: limit + 1 });
    return {
      items: await enrich(older.slice(0, limit).reverse()),
      hasMoreBefore: older.length > limit,
      hasMoreAfter: before ? null : false,
    };
  },

  // Idempotent theo clientMessageId: gửi lại (mất mạng, bấm lại) trả về tin đã tạo
  async send(user, conversationId, { clientMessageId, content, attachmentIds, replyToMessageId }) {
    const { conversation, membership } = await requireMembership(conversationId, user.id, ['active', 'request']);

    const existing = await messagesRepo.findByClientId(user.id, clientMessageId);
    if (existing) {
      if (!sameId(existing.conversationId, conversationId)) {
        throw conflict('CLIENT_ID_REUSED', 'Mã tin nhắn đã được dùng cho cuộc trò chuyện khác');
      }
      return { message: (await loadMessageDtos([existing.id]))[0], created: false };
    }

    const text = content?.trim() || null;
    const fileIds = [...new Set((attachmentIds ?? []).map(String))];
    if (!text && fileIds.length === 0) throw badRequest('EMPTY_MESSAGE', 'Tin nhắn không có nội dung');

    await assertNotBlockedInPersonal(conversation, user.id);

    if (replyToMessageId) {
      const target = await messagesRepo.findById(replyToMessageId);
      if (
        !target ||
        !sameId(target.conversationId, conversationId) ||
        target.type === 'system' ||
        target.deletedAt ||
        compareIds(target.id, membership.clearedBeforeMessageId) <= 0
      ) {
        throw badRequest('INVALID_REPLY', 'Không thể trả lời tin nhắn này');
      }
    }

    let files = [];
    if (fileIds.length > 0) {
      files = await attachmentsRepo.findPendingOwned(fileIds, user.id);
      if (files.length !== fileIds.length) {
        throw badRequest('INVALID_ATTACHMENTS', 'File đính kèm không hợp lệ hoặc đã được gửi');
      }
    }
    const type =
      files.length === 0 ? 'text' : files.every((f) => f.kind === 'image' || f.kind === 'video') ? 'media' : 'file';

    const wasRequest = membership.status === 'request';
    let messageIds;
    try {
      messageIds = await withTransaction(async (tx) => {
        const ids = [];
        // Người nhận tin nhắn chờ trả lời = chấp nhận
        if (wasRequest) {
          await conversationsRepo.setMemberStatus(conversationId, user.id, 'active', tx);
          ids.push(await insertSystemMessage(tx, conversationId, user.id, { action: 'request_accepted', actorId: user.id }));
        }
        const id = await messagesRepo.insert(
          { conversationId, senderId: user.id, clientMessageId, type, content: text, replyToMessageId },
          tx,
        );
        if (fileIds.length > 0) {
          const attached = await attachmentsRepo.attach(fileIds, { messageId: id, conversationId, uploaderId: user.id }, tx);
          if (attached !== fileIds.length) throw badRequest('INVALID_ATTACHMENTS', 'File đính kèm đã được gửi ở tin khác');
        }
        await conversationsRepo.setLastMessage(conversationId, id, tx);
        await conversationsRepo.markOwnMessage(conversationId, user.id, id, tx);
        ids.push(id);
        return ids;
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const raced = await messagesRepo.findByClientId(user.id, clientMessageId);
      if (!raced) throw error;
      return { message: (await loadMessageDtos([raced.id]))[0], created: false };
    }

    const dtos = await emitNewMessages(messageIds);
    if (wasRequest) {
      const memberIds = (await conversationsRepo.memberIds(conversationId, ['active'])).map((m) => m.userId);
      emitter.toUsers(memberIds, 'conversation:refresh', { conversationId });
    }
    return { message: dtos.at(-1), created: true };
  },

  async edit(user, messageId, { content }) {
    const { message } = await loadVisibleMessage(user, messageId, ['active']);
    if (!sameId(message.senderId, user.id)) throw forbidden('NOT_SENDER', 'Bạn chỉ có thể sửa tin nhắn của mình');
    if (message.type !== 'text' || message.deletedAt) throw badRequest('CANNOT_EDIT', 'Không thể sửa tin nhắn này');
    if (Date.now() - new Date(message.createdAt).getTime() > EDIT_WINDOW_MS) {
      throw badRequest('EDIT_WINDOW_EXPIRED', 'Chỉ có thể sửa tin nhắn trong 15 phút sau khi gửi');
    }
    const text = content.trim();
    if (text === message.content) return { id: message.id, conversationId: message.conversationId, content: text, editedAt: message.editedAt };

    const updated = await messagesRepo.updateContent(message.id, text);
    const payload = { id: message.id, conversationId: message.conversationId, content: updated.content, editedAt: updated.editedAt };
    emitter.toConversation(message.conversationId, 'message:updated', payload);
    return payload;
  },

  // scope = everyone: thu hồi với mọi người; scope = me: gỡ phía tôi
  async remove(user, messageId, scope) {
    if (scope === 'me') {
      const { message } = await loadVisibleMessage(user, messageId);
      await messagesRepo.hide(message.id, user.id);
      const payload = { id: message.id, conversationId: message.conversationId };
      emitter.toUser(user.id, 'message:hidden', payload);
      return payload;
    }

    const { message } = await loadVisibleMessage(user, messageId, ['active']);
    if (!sameId(message.senderId, user.id)) throw forbidden('NOT_SENDER', 'Bạn chỉ có thể thu hồi tin nhắn của mình');
    if (message.type === 'system') throw badRequest('CANNOT_UNSEND', 'Không thể thu hồi tin nhắn này');
    if (message.deletedAt) return { id: message.id, conversationId: message.conversationId, deletedAt: message.deletedAt };

    const { storageKeys, deletedAt } = await withTransaction((tx) => messagesRepo.markDeleted(message.id, tx));
    await Promise.all(storageKeys.map(removeFile));

    const payload = { id: message.id, conversationId: message.conversationId, content: null, deletedAt, attachments: [], reactions: [] };
    emitter.toConversation(message.conversationId, 'message:updated', payload);
    return payload;
  },

  async react(user, messageId, emoji) {
    const { message } = await loadVisibleMessage(user, messageId, ['active']);
    if (message.type === 'system' || message.deletedAt) throw badRequest('CANNOT_REACT', 'Không thể bày tỏ cảm xúc với tin nhắn này');
    await messagesRepo.setReaction(message.id, user.id, emoji);
    const payload = { messageId: message.id, conversationId: message.conversationId, userId: user.id, emoji };
    emitter.toConversation(message.conversationId, 'message:reaction', payload);
    return payload;
  },

  async unreact(user, messageId) {
    const { message } = await loadVisibleMessage(user, messageId, ['active']);
    await messagesRepo.removeReaction(message.id, user.id);
    const payload = { messageId: message.id, conversationId: message.conversationId, userId: user.id, emoji: null };
    emitter.toConversation(message.conversationId, 'message:reaction', payload);
    return payload;
  },

  async search(user, conversationId, q) {
    const { membership } = await requireMembership(conversationId, user.id, ['active', 'request']);
    const rows = await messagesRepo.search({
      conversationId,
      viewerId: user.id,
      clearedBefore: membership.clearedBeforeMessageId,
      q,
      limit: 30,
    });
    return { items: await enrich(rows) };
  },

  async listAttachments(user, conversationId, { kind, before, limit }) {
    const { membership } = await requireMembership(conversationId, user.id, ['active', 'request']);
    const rows = await attachmentsRepo.listForConversation({
      conversationId,
      viewerId: user.id,
      clearedBefore: membership.clearedBeforeMessageId,
      kinds: kind === 'media' ? ['image', 'video'] : ['file', 'audio'],
      before,
      limit: limit + 1,
    });
    return {
      items: rows.slice(0, limit).map((row) => ({ ...toAttachmentDto(row), messageId: row.messageId, createdAt: row.createdAt, senderId: row.senderId })),
      hasMore: rows.length > limit,
    };
  },

  // Gọi từ socket khi client đã nhận tin
  async markDelivered(userId, conversationId, messageId) {
    const { conversation, membership } = await conversationsRepo.getContext(conversationId, userId);
    if (!membership || membership.status !== 'active' || !conversation.lastMessageId) return;
    if (compareIds(messageId, conversation.lastMessageId) > 0) return;
    const updated = await conversationsRepo.advanceDelivered(conversationId, userId, messageId);
    if (updated) {
      emitter.toConversation(conversationId, 'conversation:delivered', {
        conversationId,
        userId,
        lastDeliveredMessageId: updated.lastDeliveredMessageId,
      });
    }
  },
};
