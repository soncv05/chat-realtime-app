// Trạng thái online trong bộ nhớ: đếm số socket của mỗi user (nhiều tab/thiết bị).
// User chỉ bị coi là offline khi socket cuối cùng ngắt quá OFFLINE_GRACE_MS (tránh nhấp nháy khi reload).
import { usersRepo } from '../modules/users/users.repository.js';
import { emitter } from './emitter.js';

const OFFLINE_GRACE_MS = 10_000;
const connections = new Map(); // userId -> số socket (0 = đang trong thời gian chờ offline)
const offlineTimers = new Map();

async function broadcast(userId, status) {
  try {
    const audience = await usersRepo.presenceAudience(userId);
    emitter.toUsers(audience, 'presence:update', { userId, ...status });
  } catch (error) {
    console.error('❌ presence broadcast:', error.message);
  }
}

export const presence = {
  isOnline: (userId) => connections.has(String(userId)),

  connected(userId) {
    const count = (connections.get(userId) ?? 0) + 1;
    connections.set(userId, count);

    const timer = offlineTimers.get(userId);
    if (timer) {
      // kết nối lại trong thời gian chờ: người khác vẫn đang thấy online, không cần báo
      clearTimeout(timer);
      offlineTimers.delete(userId);
      return;
    }
    if (count === 1) broadcast(userId, { online: true, lastActiveAt: null });
  },

  disconnected(userId) {
    const count = (connections.get(userId) ?? 1) - 1;
    connections.set(userId, Math.max(count, 0));
    if (count > 0) return;

    offlineTimers.set(
      userId,
      setTimeout(async () => {
        offlineTimers.delete(userId);
        if ((connections.get(userId) ?? 0) > 0) return;
        connections.delete(userId);
        await usersRepo.touchLastActive(userId).catch(() => {});
        broadcast(userId, { online: false, lastActiveAt: new Date().toISOString() });
      }, OFFLINE_GRACE_MS),
    );
  },
};
