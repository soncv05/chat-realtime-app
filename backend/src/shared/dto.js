// Chuyển dòng DB → JSON trả về API. Id là chuỗi, thời gian là Date (JSON hóa thành ISO UTC).

const parseJson = (text) => {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

export const attachmentUrl = (id) => `/api/attachments/${id}`;

export const toAttachmentDto = (row) => ({
  id: row.id,
  kind: row.kind,
  url: attachmentUrl(row.id),
  mimeType: row.mimeType,
  sizeBytes: Number(row.sizeBytes),
  width: row.width,
  height: row.height,
  name: row.originalName,
});

export const toPublicUser = (row) => ({ id: row.id, fullName: row.fullName, avatarUrl: row.avatarUrl ?? null });

// rows từ messagesRepo (MESSAGE_SELECT) + attachments + reactions → danh sách message DTO
export function toMessageDtos(rows, attachments = [], reactions = []) {
  const attachmentsByMessage = new Map();
  for (const a of attachments) {
    if (!attachmentsByMessage.has(a.messageId)) attachmentsByMessage.set(a.messageId, []);
    attachmentsByMessage.get(a.messageId).push(toAttachmentDto(a));
  }
  const reactionsByMessage = new Map();
  for (const r of reactions) {
    if (!reactionsByMessage.has(r.messageId)) reactionsByMessage.set(r.messageId, []);
    reactionsByMessage.get(r.messageId).push({ userId: r.userId, emoji: r.emoji });
  }

  return rows.map((row) => ({
    id: row.id,
    conversationId: row.conversationId,
    // SQL Server trả UNIQUEIDENTIFIER viết hoa; client tạo UUID viết thường
    clientMessageId: row.clientMessageId ? row.clientMessageId.toLowerCase() : null,
    type: row.type,
    content: row.deletedAt ? null : row.content,
    systemPayload: parseJson(row.systemPayload),
    createdAt: row.createdAt,
    editedAt: row.editedAt,
    deletedAt: row.deletedAt,
    sender: { id: row.senderId, fullName: row.senderName, avatarUrl: row.senderAvatarUrl ?? null },
    replyTo: row.replyId
      ? {
          id: row.replyId,
          senderId: row.replySenderId,
          senderName: row.replySenderName,
          type: row.replyType,
          content: row.replyDeletedAt ? null : row.replyContent,
          deletedAt: row.replyDeletedAt,
        }
      : null,
    attachments: attachmentsByMessage.get(row.id) ?? [],
    reactions: reactionsByMessage.get(row.id) ?? [],
  }));
}

// Dòng từ conversationsRepo (conversationSelect) + thành viên + block → conversation DTO nhìn từ phía viewer
export function toConversationDto(row, members, viewerId, blocks = []) {
  const viewerIsRequest = row.myStatus === 'request';

  const memberDtos = members.map((m) => {
    const isViewer = String(m.userId) === String(viewerId);
    // Người nhận chưa chấp nhận tin nhắn chờ: người gửi không được thấy đã nhận/đã xem
    const hideReceipts = !isViewer && m.status === 'request';
    return {
      id: m.userId,
      fullName: m.fullName,
      avatarUrl: m.avatarUrl ?? null,
      role: m.role,
      status: m.status,
      nickname: m.nickname ?? null,
      joinedAt: m.joinedAt,
      lastReadMessageId: hideReceipts || viewerIsRequest ? '0' : m.lastReadMessageId,
      lastDeliveredMessageId: hideReceipts || viewerIsRequest ? '0' : m.lastDeliveredMessageId,
    };
  });

  let block = null;
  if (row.type === 'personal') {
    block = {
      byMe: blocks.some((b) => String(b.blockerId) === String(viewerId)),
      byThem: blocks.some((b) => String(b.blockedId) === String(viewerId)),
    };
  }

  return {
    id: row.id,
    type: row.type,
    name: row.name ?? null,
    avatarUrl: row.avatarUrl ?? null,
    creatorId: row.creatorId,
    createdAt: row.createdAt,
    lastMessageAt: row.lastMessageAt,
    activityAt: row.activityAt,
    unreadCount: row.unreadCount ?? 0,
    me: {
      role: row.myRole,
      status: row.myStatus,
      mutedUntil: row.mutedUntil,
      archived: Boolean(row.archivedAt),
      lastReadMessageId: row.myLastReadMessageId,
      clearedBeforeMessageId: row.clearedBeforeMessageId,
    },
    lastMessage: row.lm_id
      ? {
          id: row.lm_id,
          conversationId: row.id,
          senderId: row.lm_senderId,
          senderName: row.lm_senderName,
          type: row.lm_type,
          content: row.lm_deletedAt ? null : row.lm_content,
          systemPayload: parseJson(row.lm_systemPayload),
          createdAt: row.lm_createdAt,
          editedAt: row.lm_editedAt,
          deletedAt: row.lm_deletedAt,
        }
      : null,
    members: memberDtos,
    block,
    activeCall: null,
  };
}
