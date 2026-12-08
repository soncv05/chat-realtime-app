# SonChat

Ứng dụng nhắn tin theo mô hình Messenger: chat 1-1 và nhóm theo thời gian thực, gửi ảnh/video/file, trả lời, bày tỏ cảm xúc, đã xem/đã nhận, đang nhập, tin nhắn chờ, chặn người dùng, gọi thoại/video 1-1 và nhóm.

- **Frontend**: React 19 + Vite, Zustand, Socket.IO client, LiveKit client
- **Backend**: Node.js (Express 5) + Socket.IO, SQL Server 2022, LiveKit (WebRTC SFU)

Tài liệu: [Kiến trúc](ARCHITECTURE.md) · [Thiết kế chi tiết](docs/MESSENGER_DESIGN.md)

## Chạy trên máy (Docker)

Yêu cầu: Docker Desktop.

```bash
docker compose up -d --build
```

| Dịch vụ | Địa chỉ |
|---|---|
| Ứng dụng | http://localhost:5173 |
| API (qua proxy của Vite) | http://localhost:5173/api |
| SQL Server | localhost:1433 (`sa` / `SonChat@Dev123`) |
| LiveKit | ws://localhost:7880 (UDP 7882, TCP 7881) |

Lần chạy đầu, service `db-init` tự tạo database, chạy migration và nạp **dữ liệu mẫu**. Mọi tài khoản mẫu dùng mật khẩu `123456`:

| Email | Ghi chú |
|---|---|
| `son@sonchat.dev` | Admin nhóm "Team SonChat 🚀", có tin nhắn chờ từ Mai và lời mời kết bạn từ Tuấn |
| `lan@sonchat.dev`, `minh@sonchat.dev`, `ha@sonchat.dev` | Bạn bè của Sơn, thành viên nhóm |
| `tuan@sonchat.dev`, `mai@sonchat.dev`, `quan@sonchat.dev` | Lời mời kết bạn / người lạ / hội thoại đã lưu trữ |

### Thử với 2 tài khoản cùng lúc

Cookie đăng nhập gắn theo tên miền, nên mở **http://localhost:5173** cho tài khoản thứ nhất và **http://127.0.0.1:5173** cho tài khoản thứ hai. Có thể dùng chung một trình duyệt, không cần cửa sổ ẩn danh.

Gọi thoại/video cần quyền micro/camera. Trình duyệt chỉ cấp quyền trên `localhost`/`127.0.0.1` hoặc HTTPS, vì vậy thử giữa hai máy khác nhau trong mạng LAN cần cấu hình HTTPS.

### Lệnh thường dùng

```bash
docker compose logs -f backend        # xem log API
docker compose down                   # dừng (giữ dữ liệu)
docker compose down -v                # dừng và xóa sạch database (lần sau seed lại)
docker compose up -d --build -V frontend   # sau khi thêm thư viện npm cho frontend
```

Sửa code trong `backend/src` hoặc `frontend/src` thì container tự reload (nodemon / Vite HMR).

## Kiểm thử

Bộ test tích hợp (49 test, theo từng phase) chạy với server thật qua HTTP và Socket.IO:

```bash
cd backend
npm install
npm test            # cần docker compose đang chạy
```

## Cấu trúc thư mục

```
backend/
  db/migrations/      001_init.sql, 002_calls.sql (chạy bằng npm run migrate)
  db/seed.js          dữ liệu mẫu
  src/modules/        auth, users, friends, conversations, messages, attachments, calls
  src/realtime/       Socket.IO: xác thực, room, presence, đang nhập
  test/               test tích hợp theo phase
frontend/src/
  app/                khung ứng dụng, điều hướng
  pages/              Đoạn chat, Mọi người, Cài đặt, Đăng nhập
  features/           conversations, chat, info, calls
  stores/             Zustand (hội thoại, tin nhắn, cuộc gọi, ...)
  realtime/           socket client
infra/livekit.yaml    cấu hình LiveKit cho dev
```
