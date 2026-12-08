import { withTransaction } from '../../db/pool.js';
import { emitter } from '../../realtime/emitter.js';
import { badRequest, conflict, forbidden, notFound } from '../../shared/errors.js';
import { personalKeyOf, sameId } from '../../shared/ids.js';
import { conversationsRepo } from '../conversations/conversations.repository.js';
import { usersRepo } from '../users/users.repository.js';
import { friendsRepo } from './friends.repository.js';

const notifyChanged = (userIds) => emitter.toUsers(userIds, 'friends:changed', {});

// Trở thành bạn bè: tạo Friendship, xóa lời mời hai chiều, chuyển tin nhắn chờ giữa hai người thành hộp thư chính
async function makeFriends(a, b) {
  const activatedConversationId = await withTransaction(async (tx) => {
    await friendsRepo.createFriendship(a, b, tx);
    await friendsRepo.deleteRequestsBetween(a, b, tx);
    return conversationsRepo.activatePersonalRequests(personalKeyOf(a, b), tx);
  });

  notifyChanged([a, b]);
  if (activatedConversationId) {
    emitter.toUsers([a, b], 'conversation:refresh', { conversationId: activatedConversationId });
  }
}

export const friendsService = {
  listFriends: (user) => friendsRepo.listFriends(user.id),

  async listRequests(user) {
    const [received, sent] = await Promise.all([friendsRepo.listReceived(user.id), friendsRepo.listSent(user.id)]);
    return { received, sent };
  },

  async sendRequest(user, { userId, message }) {
    if (sameId(userId, user.id)) throw badRequest('CANNOT_FRIEND_SELF', 'Không thể kết bạn với chính mình');

    const target = await usersRepo.findById(userId);
    if (!target) throw notFound('USER_NOT_FOUND', 'Không tìm thấy người dùng');

    const rel = await usersRepo.relationship(user.id, userId);
    if (rel.blockedByMe || rel.blockedByThem) throw forbidden('USER_UNAVAILABLE', 'Không thể gửi lời mời cho người này');
    if (rel.isFriend) throw conflict('ALREADY_FRIENDS', 'Hai bạn đã là bạn bè');
    if (rel.sentRequestId) throw conflict('REQUEST_EXISTS', 'Bạn đã gửi lời mời kết bạn rồi');

    // Người kia đã mời mình trước: gửi lời mời = chấp nhận luôn
    if (rel.receivedRequestId) {
      await makeFriends(user.id, userId);
      return { status: 'accepted' };
    }

    const request = await friendsRepo.createRequest({ senderId: user.id, receiverId: userId, message });
    notifyChanged([user.id, userId]);
    return { status: 'sent', request };
  },

  async accept(user, requestId) {
    const request = await friendsRepo.findRequestById(requestId);
    if (!request || !sameId(request.receiverId, user.id)) {
      throw notFound('REQUEST_NOT_FOUND', 'Lời mời không còn tồn tại');
    }
    await makeFriends(request.senderId, request.receiverId);
    return { status: 'accepted', userId: request.senderId };
  },

  async decline(user, requestId) {
    const request = await friendsRepo.findRequestById(requestId);
    if (!request || !sameId(request.receiverId, user.id)) {
      throw notFound('REQUEST_NOT_FOUND', 'Lời mời không còn tồn tại');
    }
    await friendsRepo.deleteRequest(request.id);
    notifyChanged([request.senderId, request.receiverId]);
    return { status: 'declined' };
  },

  async cancel(user, requestId) {
    const request = await friendsRepo.findRequestById(requestId);
    if (!request || !sameId(request.senderId, user.id)) {
      throw notFound('REQUEST_NOT_FOUND', 'Lời mời không còn tồn tại');
    }
    await friendsRepo.deleteRequest(request.id);
    notifyChanged([request.senderId, request.receiverId]);
    return { status: 'cancelled' };
  },

  async unfriend(user, userId) {
    const removed = await friendsRepo.deleteFriendship(user.id, userId);
    if (!removed) throw notFound('NOT_FRIENDS', 'Hai bạn không phải bạn bè');
    notifyChanged([user.id, userId]);
    return { status: 'removed' };
  },
};
