// Helper hiển thị hội thoại / tin nhắn
import { sameId } from './ids.js';
import { formatDuration } from './format.js';

export const FOLDER_PATHS = { inbox: '/t', requests: '/requests', archived: '/archived' };

export const folderOf = (conversation) => {
  if (conversation.me?.status === 'request') return 'requests';
  if (conversation.me?.archived) return 'archived';
  return 'inbox';
};

export const conversationPath = (conversation) => `${FOLDER_PATHS[folderOf(conversation)]}/${conversation.id}`;

export const otherMembers = (conversation, meId) => (conversation?.members ?? []).filter((m) => !sameId(m.id, meId));

export const peerOf = (conversation, meId) =>
  conversation?.type === 'personal' ? otherMembers(conversation, meId)[0] ?? null : null;

const firstName = (fullName = '') => fullName.trim().split(/\s+/).at(-1) || fullName;

export function conversationTitle(conversation, meId) {
  if (!conversation) return '';
  if (conversation.type === 'personal') return peerOf(conversation, meId)?.fullName ?? 'Người dùng SonChat';
  if (conversation.name) return conversation.name;
  const others = otherMembers(conversation, meId);
  if (others.length === 0) return 'Nhóm chỉ có bạn';
  const names = others.slice(0, 3).map((m) => firstName(m.fullName));
  return others.length > 3 ? `${names.join(', ')} và ${others.length - 3} người khác` : names.join(', ');
}

export const isMuted = (conversation) =>
  Boolean(conversation?.me?.mutedUntil && new Date(conversation.me.mutedUntil).getTime() > Date.now());

const nameOf = (id, meId, fallback, members = []) => {
  if (sameId(id, meId)) return 'Bạn';
  return members.find((m) => sameId(m.id, id))?.fullName ?? fallback ?? 'Một thành viên';
};

// Câu hiển thị cho tin hệ thống
export function systemText(message, meId, members = []) {
  const p = message.systemPayload ?? {};
  const actor = nameOf(p.actorId ?? message.sender?.id ?? message.senderId, meId, message.sender?.fullName ?? message.senderName, members);
  const targetName = (id, fallback) => nameOf(id, meId, fallback, members);

  switch (p.action) {
    case 'group_created':
      return p.name ? `${actor} đã tạo nhóm "${p.name}"` : `${actor} đã tạo nhóm`;
    case 'member_added': {
      const targets = (p.targets ?? (p.targetIds ?? []).map((id) => ({ id }))).map((t) => targetName(t.id, t.fullName));
      const list = targets.length <= 2 ? targets.join(' và ') : `${targets.slice(0, 2).join(', ')} và ${targets.length - 2} người khác`;
      return `${actor} đã thêm ${list} vào nhóm`;
    }
    case 'member_removed':
      return `${actor} đã xóa ${targetName(p.targetId, p.targetName)} khỏi nhóm`;
    case 'member_left':
      return `${actor} đã rời nhóm`;
    case 'role_changed':
      if (p.auto) return `${targetName(p.targetId, p.targetName)} đã trở thành quản trị viên`;
      return p.role === 'admin'
        ? `${actor} đã chỉ định ${targetName(p.targetId, p.targetName)} làm quản trị viên`
        : `${actor} đã gỡ quyền quản trị viên của ${targetName(p.targetId, p.targetName)}`;
    case 'group_renamed':
      return p.name ? `${actor} đã đổi tên nhóm thành "${p.name}"` : `${actor} đã xóa tên nhóm`;
    case 'group_avatar_changed':
      return `${actor} đã đổi ảnh nhóm`;
    case 'request_accepted':
      return `${actor} đã chấp nhận tin nhắn`;
    case 'call_ended':
      return `Cuộc gọi ${p.mediaType === 'video' ? 'video' : 'thoại'} · ${formatDuration(p.durationSec ?? 0)}`;
    case 'call_missed':
      return `Cuộc gọi ${p.mediaType === 'video' ? 'video' : 'thoại'} nhỡ`;
    default:
      return 'Hoạt động trong nhóm';
  }
}

// Dòng xem trước tin cuối trong danh sách hội thoại
export function messagePreview(message, conversation, meId) {
  if (!message) return '';
  if (message.type === 'system') return systemText(message, meId, conversation?.members);

  const mine = sameId(message.senderId ?? message.sender?.id, meId);
  const senderName = message.senderName ?? message.sender?.fullName ?? '';
  const prefix = mine ? 'Bạn: ' : conversation?.type === 'group' ? `${firstName(senderName)}: ` : '';

  if (message.deletedAt) return mine ? 'Bạn đã thu hồi một tin nhắn' : `${firstName(senderName)} đã thu hồi một tin nhắn`;
  if (message.content) return prefix + message.content.replace(/\s+/g, ' ');
  const subject = mine ? 'Bạn' : firstName(senderName);
  if (message.type === 'media') return `${subject} đã gửi ${message.attachments?.length > 1 ? 'ảnh/video' : 'một ảnh'}`;
  if (message.type === 'file') return `${subject} đã gửi một file`;
  return prefix;
}
