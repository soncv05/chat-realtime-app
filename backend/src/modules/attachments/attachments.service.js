import { badRequest, notFound } from '../../shared/errors.js';
import { compareIds, sameId } from '../../shared/ids.js';
import { toAttachmentDto } from '../../shared/dto.js';
import { absolutePath, decodeOriginalName, readImageSize, removeFile } from '../../shared/storage.js';
import { conversationsRepo } from '../conversations/conversations.repository.js';
import { attachmentsRepo } from '../messages/messages.repository.js';

// Chỉ những định dạng này được hiển thị trực tiếp trong trình duyệt; còn lại luôn tải về (chống XSS qua file HTML/SVG)
const INLINE_IMAGES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/bmp']);
const INLINE_VIDEO = new Set(['video/mp4', 'video/webm', 'video/ogg', 'video/quicktime']);
const INLINE_AUDIO = new Set(['audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/webm', 'audio/wav', 'audio/x-wav', 'audio/aac']);

const ORPHAN_TTL_MS = 24 * 60 * 60 * 1000;

async function classify(file) {
  if (INLINE_IMAGES.has(file.mimetype)) {
    const size = await readImageSize(file.path);
    if (size) return { kind: 'image', ...size };
  }
  if (INLINE_VIDEO.has(file.mimetype)) return { kind: 'video' };
  if (INLINE_AUDIO.has(file.mimetype)) return { kind: 'audio' };
  return { kind: 'file' };
}

const notFoundError = () => notFound('ATTACHMENT_NOT_FOUND', 'File không tồn tại hoặc bạn không có quyền xem');

export const attachmentsService = {
  // Upload trước, gắn vào tin nhắn sau (POST /messages với attachmentIds)
  async upload(user, files) {
    if (!files || files.length === 0) throw badRequest('NO_FILE', 'Chưa chọn file');
    const created = [];
    try {
      for (const file of files) {
        const { kind, width, height } = await classify(file);
        const row = await attachmentsRepo.create({
          uploaderId: user.id,
          kind,
          storageKey: file.storageKey,
          mimeType: kind === 'file' ? file.mimetype || 'application/octet-stream' : file.mimetype,
          sizeBytes: file.size,
          width,
          height,
          originalName: decodeOriginalName(file.originalname).slice(0, 255) || 'file',
        });
        created.push(toAttachmentDto(row));
      }
      return created;
    } catch (error) {
      await Promise.all(files.map((f) => removeFile(f.storageKey)));
      throw error;
    }
  },

  async resolveDownload(user, attachmentId) {
    const row = await attachmentsRepo.findById(attachmentId);
    if (!row || row.messageDeletedAt) throw notFoundError();

    if (!row.messageId) {
      // chưa gửi: chỉ người upload xem được (preview trước khi gửi)
      if (!sameId(row.uploaderId, user.id)) throw notFoundError();
    } else {
      const { membership } = await conversationsRepo.getContext(row.conversationId, user.id);
      if (
        !membership ||
        !['active', 'request'].includes(membership.status) ||
        compareIds(row.messageId, membership.clearedBeforeMessageId) <= 0
      ) {
        throw notFoundError();
      }
    }

    return {
      path: absolutePath(row.storageKey),
      mimeType: row.mimeType,
      name: row.originalName,
      inline: row.kind !== 'file',
    };
  },

  async cleanupOrphans() {
    const keys = await attachmentsRepo.deleteOrphans(new Date(Date.now() - ORPHAN_TTL_MS));
    await Promise.all(keys.map(removeFile));
    if (keys.length > 0) console.log(`🧹 Đã dọn ${keys.length} file đính kèm không được gửi`);
  },
};
