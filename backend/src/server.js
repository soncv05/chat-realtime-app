import http from 'node:http';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import { env } from './config/env.js';
import { closePool, getPool } from './db/pool.js';
import { errorHandler, notFoundHandler } from './middlewares/errorHandler.js';
import { requireAuth } from './middlewares/requireAuth.js';
import { attachmentsRouter, filesRouter } from './modules/attachments/attachments.routes.js';
import { attachmentsService } from './modules/attachments/attachments.service.js';
import authRoutes from './modules/auth/auth.routes.js';
import { callsRouter, conversationCallsRouter, livekitWebhook } from './modules/calls/calls.routes.js';
import { callsService, registerCallHooks } from './modules/calls/calls.service.js';
import conversationRoutes from './modules/conversations/conversations.routes.js';
import { friendRequestsRouter, friendsRouter } from './modules/friends/friends.routes.js';
import messageRoutes from './modules/messages/messages.routes.js';
import { presenceRouter, usersRouter } from './modules/users/users.routes.js';
import { initRealtime } from './realtime/index.js';
import { ensureDir } from './shared/storage.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback, uniquelocal'); // đứng sau Vite proxy / reverse proxy nội bộ

app.use(cors({ origin: env.CLIENT_URL, credentials: true }));
// Webhook LiveKit cần body thô để kiểm tra chữ ký → khai báo trước express.json
app.post('/api/livekit/webhook', ...livekitWebhook);
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false }));
app.use(cookieParser());

app.get('/api/health', (req, res) => res.json({ ok: true }));

// Public
app.use('/api/auth', authRoutes);

// Cần đăng nhập
const api = express.Router();
api.use(requireAuth);
api.use('/users', usersRouter);
api.use('/presence', presenceRouter);
api.use('/friends', friendsRouter);
api.use('/friend-requests', friendRequestsRouter);
api.use('/conversations', conversationCallsRouter);
api.use('/conversations', conversationRoutes);
api.use('/calls', callsRouter);
api.use('/messages', messageRoutes);
api.use('/attachments', attachmentsRouter);
api.use('/files', filesRouter);
app.use('/api', api);

app.use('/api', notFoundHandler);
app.use(errorHandler);

const server = http.createServer(app);
initRealtime(server);
registerCallHooks();

ensureDir(env.storageDir);
await getPool();

server.listen(env.PORT, () => {
  console.log(`🚀 SonChat API đang chạy tại cổng ${env.PORT}${env.livekitEnabled ? ' (gọi thoại/video: bật)' : ''}`);
});

// Dọn cuộc gọi dở dang từ lần chạy trước (đợi LiveKit sẵn sàng)
if (env.livekitEnabled) {
  setTimeout(() => callsService.reconcile().catch((e) => console.error('❌ reconcile calls:', e.message)), 5000).unref();
}

// Dọn file đính kèm upload nhưng không gửi (mỗi giờ)
const cleanupTimer = setInterval(() => attachmentsService.cleanupOrphans().catch((e) => console.error('❌ cleanup:', e.message)), 60 * 60 * 1000);
cleanupTimer.unref();

// Tắt gọn khi nodemon restart / docker stop
const shutdown = () => {
  server.close();
  closePool().finally(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
