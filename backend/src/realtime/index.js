import { parse as parseCookie } from 'cookie';
import { Server } from 'socket.io';
import { env } from '../config/env.js';
import { conversationsRepo } from '../modules/conversations/conversations.repository.js';
import { usersRepo } from '../modules/users/users.repository.js';
import { AUTH_COOKIE, verifyToken } from '../shared/authToken.js';
import { conversationRoom, setIo, userRoom } from './emitter.js';
import { registerMessageHandlers } from './handlers.js';
import { presence } from './presence.js';

// Xác thực bằng cookie jwt trong handshake (thay cho userId tự khai qua query như bản cũ)
async function authenticate(socket, next) {
  const cookies = parseCookie(socket.handshake.headers.cookie ?? '');
  const userId = verifyToken(cookies[AUTH_COOKIE]);
  if (!userId) return next(new Error('UNAUTHENTICATED'));

  try {
    const user = await usersRepo.findById(userId);
    if (!user) return next(new Error('UNAUTHENTICATED'));
    socket.data.userId = String(user.id);
    next();
  } catch (error) {
    next(error);
  }
}

async function onConnection(socket) {
  const { userId } = socket.data;
  // Đăng ký trước mọi await để không lỡ sự kiện disconnect (bộ đếm presence sẽ lệch)
  presence.connected(userId);
  socket.on('disconnect', () => presence.disconnected(userId));
  registerMessageHandlers(socket);
  socket.join(userRoom(userId));

  try {
    const conversationIds = await conversationsRepo.roomIdsForUser(userId);
    if (socket.connected && conversationIds.length > 0) socket.join(conversationIds.map(conversationRoom));
  } catch (error) {
    console.error('❌ join rooms:', error.message);
  }
  if (!socket.connected) return;

  // Client đồng bộ lại dữ liệu khi nhận được sự kiện này (đã vào đủ room, không lỡ sự kiện nào sau đó)
  socket.emit('session:ready', { userId });
}

export function initRealtime(httpServer) {
  const io = new Server(httpServer, {
    cors: { origin: env.CLIENT_URL, credentials: true },
    pingInterval: 20_000,
    pingTimeout: 20_000,
  });
  io.use(authenticate);
  io.on('connection', onConnection);
  setIo(io);
  return io;
}
