# Kiến trúc SonChat

Tài liệu mô tả kiến trúc **đang chạy**. Lý do của từng quyết định và các phương án đã cân nhắc nằm trong [docs/MESSENGER_DESIGN.md](docs/MESSENGER_DESIGN.md).

## 1. Tổng quan

```mermaid
flowchart LR
    subgraph Browser["Trình duyệt"]
        FE["React SPA<br/>Zustand stores"]
        LKC["livekit-client"]
    end
    subgraph Dev["docker compose"]
        VITE["Vite dev server :5173<br/>proxy /api, /socket.io"]
        API["Node.js :5000<br/>Express REST + Socket.IO"]
        DB[("SQL Server 2022")]
        LK["LiveKit SFU :7880<br/>UDP 7882 / TCP 7881"]
        FS[("backend/storage<br/>ảnh, file")]
    end
    FE -- "HTTP + cookie jwt" --> VITE --> API
    FE <-- "WebSocket + cookie jwt" --> VITE
    API --> DB
    API --> FS
    API -- "tạo/xóa room, cấp token" --> LK
    LK -- "webhook" --> API
    LKC <-- "WebRTC audio/video" --> LK
```

- **Cùng origin**: trình duyệt chỉ gọi `http://localhost:5173`. Vite chuyển `/api` và `/socket.io` sang backend, nên cookie `jwt` (httpOnly, SameSite=Lax) gắn theo host và không cần CORS.
- **Ghi dữ liệu qua REST, đẩy sự kiện qua Socket.IO.** Client chỉ gửi qua socket các tín hiệu nhẹ: đang nhập (`typing:start/stop`) và đã nhận (`message:ack`).
- **Âm thanh/video không đi qua Node.** Backend quản lý trạng thái cuộc gọi và cấp token; media đi thẳng giữa trình duyệt và LiveKit.

## 2. Backend (`backend/src`)

```
server.js              khởi tạo Express, Socket.IO, gắn module, dọn file/cuộc gọi dở dang
config/env.js          đọc + kiểm tra biến môi trường bằng zod
db/pool.js             pool SQL Server, withTransaction(), isUniqueViolation()
middlewares/           requireAuth, validate (zod), upload (multer), errorHandler
shared/                ids (so sánh id bằng BigInt), errors (AppError), dto, storage, authToken
realtime/              index (xác thực socket bằng cookie), emitter, presence, handlers
modules/<tên>/         *.routes.js → *.service.js → *.repository.js
```

| Tầng | Trách nhiệm |
|---|---|
| routes | Định nghĩa endpoint, validate input bằng zod, gọi service |
| service | Quy tắc nghiệp vụ, phân quyền, transaction, phát sự kiện realtime **sau khi commit** |
| repository | SQL có tham số (mssql), không chứa nghiệp vụ |

Lỗi nghiệp vụ được ném dưới dạng `AppError(status, code, message)`. Middleware `errorHandler` chuyển lỗi thành `{ "error": { "code", "message" } }`. Express 5 tự chuyển lỗi của handler async sang đây.

| Module | Nội dung chính |
|---|---|
| auth | Đăng ký/đăng nhập (bcrypt), cookie JWT 7 ngày, hồ sơ, ảnh đại diện |
| users | Tìm kiếm không dấu, hồ sơ + quan hệ, chặn/bỏ chặn, presence |
| friends | Lời mời (hai bên cùng mời thì tự kết bạn), kết bạn chuyển tin nhắn chờ vào hộp thư |
| conversations | Danh sách theo thư mục (inbox/requests/archived), chat 1-1 (`personalKey` UNIQUE), nhóm (thêm/xóa/rời/đổi tên/ảnh/quyền), tắt thông báo, lưu trữ, đã đọc, xóa phía mình |
| messages | Gửi idempotent theo `clientMessageId`, trả lời, cảm xúc, sửa (15 phút), thu hồi, gỡ phía mình, phân trang before/after/around, tìm kiếm |
| attachments | Upload trước rồi gắn vào tin sau, tải về có kiểm tra quyền, dọn file mồ côi |
| calls | Máy trạng thái cuộc gọi, đổ chuông nhiều thiết bị, bận máy, hết giờ, webhook LiveKit |

### Realtime

- Khi kết nối, socket được xác thực bằng cookie `jwt` và join room `user:{id}` cùng `conv:{id}` của mọi hội thoại. Khi thành viên thay đổi, server dùng `socketsJoin`/`socketsLeave` để cập nhật room; client không tự join được.
- Presence đếm số socket của mỗi user và chỉ coi là offline sau 10 giây kể từ khi socket cuối cùng ngắt. Trạng thái chỉ gửi tới bạn bè và người cùng hội thoại.
- Danh sách đầy đủ sự kiện nằm ở mục 5.2 của tài liệu thiết kế. Phần triển khai thêm `session:ready` (client đồng bộ lại sau khi kết nối lại), `friends:changed`, `conversation:refresh`, `message:hidden` và `me:updated`.

## 3. Cơ sở dữ liệu

Migration nằm ở `backend/db/migrations` và được theo dõi trong bảng `SchemaVersion`:

- **`001_init.sql`**: `Users`, `Friendship`, `FriendRequest`, `UserBlock`, `Conversation`, `ConversationMember`, `Message`, `MessageAttachment`, `MessageReaction`, `MessageHidden`.
- **`002_calls.sql`**: `Call`, `CallParticipant`. Index UNIQUE có lọc đảm bảo mỗi hội thoại chỉ có một cuộc gọi đang diễn ra.

Quy ước:
- Mọi id trả về API dưới dạng chuỗi.
- Thời gian lưu bằng `DATETIME2` theo UTC.
- Thứ tự tin nhắn theo `Message.id`.
- Đã đọc, đã nhận và mốc "xóa phía mình" là các con trỏ id trong `ConversationMember`.

## 4. Frontend (`frontend/src`)

```
app/          App (định tuyến, phiên đăng nhập), AppLayout (thanh điều hướng), ThemeToggle
pages/        AuthPage, ChatsPage (3 cột), PeoplePage, SettingsPage
features/
  conversations/  danh sách, mục hội thoại, hộp thoại tin nhắn mới, bộ chọn người
  chat/           ChatView, MessageList (cuộn, nhóm tin, đã xem), MessageItem, Composer, Lightbox
  info/           bảng thông tin: thành viên, file, tìm kiếm, quyền riêng tư
  calls/          CallLayer (cuộc gọi đến), CallRoom (LiveKit, tải lười), banner tham gia
stores/       authStore, conversationsStore, messagesStore (gửi lạc quan), callStore, chatUiStore, miscStores
realtime/     socket.js: gắn sự kiện server vào store, đồng bộ khi kết nối lại
api/client.js axios + chuẩn hóa lỗi
styles/       design tokens (sáng/tối), nút, ô nhập
```

- **URL là nguồn sự thật cho hội thoại đang mở**: `/t/:id`, `/requests/:id`, `/archived/:id`. Khi hội thoại đổi thư mục, URL tự đổi theo.
- **Gửi lạc quan**: tin hiện ngay với trạng thái "Đang gửi"; khi lỗi có nút "Thử lại" và gửi lại cùng `clientMessageId` nên không bị trùng.
- **Cache theo hội thoại**: chuyển qua lại giữa các hội thoại không tải lại từ đầu; khi kết nối lại chỉ lấy các tin `after` tin cuối đã có.

## 5. Môi trường và kiểm thử

- `docker-compose.yml` gồm các service `db`, `db-init` (migrate + seed), `livekit`, `backend`, `frontend`.
- Test tích hợp nằm ở `backend/test/phase{0..4}.*.test.js` (49 test), chạy với server thật.
- Giao diện đã được kiểm tra bằng Chrome thật (Playwright) với 2–3 tài khoản, gồm gọi video qua LiveKit bằng camera giả.

## 6. Giới hạn hiện tại

- Chỉ chạy một instance: presence, timer đổ chuông và room Socket.IO đều nằm trong bộ nhớ. Muốn chạy nhiều instance cần Redis (Phase 5).
- File lưu trên đĩa local (`backend/storage`).
- Chưa có Web Push, nên chỉ nhận được thông báo khi app đang mở ở ít nhất một tab.
- LiveKit đang chạy chế độ dev: khóa cố định và chỉ phục vụ `localhost`. Production cần domain, TLS và TURN.
