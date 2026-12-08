// Giao tiếp với LiveKit: cấp token, tạo/xóa room, kick người tham gia, xác thực webhook
import { AccessToken, RoomServiceClient, WebhookReceiver } from 'livekit-server-sdk';
import { env } from '../../config/env.js';

const TOKEN_TTL = '10m';

let roomService;
let webhookReceiver;

const service = () => {
  roomService ??= new RoomServiceClient(env.LIVEKIT_URL, env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET);
  return roomService;
};

// Lỗi phía LiveKit không được làm hỏng luồng chính (cuộc gọi vẫn được ghi nhận đúng trong DB)
const safely = async (label, fn) => {
  try {
    return await fn();
  } catch (error) {
    console.error(`⚠️  LiveKit ${label}:`, error.message);
    return null;
  }
};

export const livekit = {
  enabled: env.livekitEnabled,
  publicUrl: env.LIVEKIT_PUBLIC_URL ?? env.LIVEKIT_URL,

  async tokenFor(user, roomName) {
    const token = new AccessToken(env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET, {
      identity: String(user.id),
      name: user.fullName,
      metadata: JSON.stringify({ avatarUrl: user.avatarUrl ?? null }),
      ttl: TOKEN_TTL,
    });
    token.addGrant({ roomJoin: true, room: roomName, canPublish: true, canSubscribe: true, canPublishData: true });
    return token.toJwt();
  },

  createRoom: (roomName) =>
    safely('createRoom', () => service().createRoom({ name: roomName, emptyTimeout: 60, departureTimeout: 20, maxParticipants: 50 })),

  deleteRoom: (roomName) => safely('deleteRoom', () => service().deleteRoom(roomName)),

  removeParticipant: (roomName, userId) => safely('removeParticipant', () => service().removeParticipant(roomName, String(userId))),

  // null nếu không hỏi được LiveKit
  countParticipants: (roomName) => safely('listParticipants', async () => (await service().listParticipants(roomName)).length),

  async receiveWebhook(rawBody, authHeader) {
    webhookReceiver ??= new WebhookReceiver(env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET);
    return webhookReceiver.receive(rawBody, authHeader);
  },
};
