# Thiết kế: nâng cấp Chat Realtime App theo mô hình Messenger

> Trạng thái: **Đã triển khai Phase 0–4 (06/12/2026)**; Phase 5 (mở rộng nhiều instance) chưa làm. Các quyết định nằm ở [mục 11](#11-quyết-định-đã-chốt), những điểm triển khai khác thiết kế ở [mục 12](#12-khác-biệt-khi-triển-khai).
> Kiến trúc hiện tại: xem [`ARCHITECTURE.md`](../ARCHITECTURE.md).

## 1. Mục tiêu và phạm vi

### 1.1 "Giống Messenger" nghĩa là gì

| Nhóm | Tính năng Messenger | Hiện tại |
|---|---|---|
| Danh sách hội thoại | Sắp xếp theo hoạt động mới nhất, số tin chưa đọc, preview tin cuối, avatar "đã xem", trạng thái online / "hoạt động X phút trước" | Chưa sắp xếp, không có unread, online chỉ có/không |
| Tin nhắn | Gửi lạc quan (hiện ngay), trạng thái *đang gửi → đã gửi → đã nhận → đã xem*, trả lời (reply), cảm xúc (reaction), chỉnh sửa, thu hồi với mọi người / gỡ ở phía bạn, nhiều ảnh/file trong một tin | Chỉ text + 1 ảnh |
| Realtime | Đang nhập…, đã xem theo từng người, đồng bộ nhiều tab/thiết bị | Chỉ tin mới, hội thoại mới, danh sách online |
| Nhóm | Thêm/xóa thành viên, rời nhóm, đổi tên/ảnh, quản trị viên, tin hệ thống ("A đã thêm B") | Chỉ tạo nhóm |
| Cá nhân hóa | Tắt thông báo, lưu trữ, xóa hội thoại phía mình, biệt danh | Không có |
| An toàn | Tin nhắn chờ (từ người lạ), chặn người dùng | Bắt buộc là bạn bè, không chặn được |
| Giao diện | 3 cột: danh sách, khung chat, bảng thông tin hội thoại; URL `/t/:id` | 2 cột, không có URL theo hội thoại |
| Thông báo | Badge, tiêu đề tab, thông báo trình duyệt | Không có |
| Gọi điện | Gọi thoại/video 1-1 và nhóm, đổ chuông trên mọi thiết bị, tham gia cuộc gọi nhóm đang diễn ra, lịch sử cuộc gọi trong khung chat | Không có |

### 1.2 Ngoài phạm vi

- Stories, mã hóa đầu cuối, ứng dụng mobile.
- Chia sẻ màn hình và ghi âm/ghi hình cuộc gọi (kiến trúc cho phép thêm sau).

### 1.3 Nguyên tắc thiết kế

1. **Giữ stack hiện tại**: Node.js/Express, Socket.IO, React/Vite/Zustand, SQL Server. Chỉ thêm thư viện khi thật cần.
2. **Ghi dữ liệu qua HTTP, đẩy dữ liệu qua socket.** Mọi thay đổi cần lưu vào DB (gửi tin, reaction, đánh dấu đã đọc…) đi qua REST, nên chỉ có một luồng validate, xử lý lỗi và upload. Socket chỉ dùng để server đẩy sự kiện xuống, và cho các tín hiệu tạm thời không lưu DB (đang nhập).
3. **Server quyết định room.** Client không còn tự `join` room; server tự đưa socket vào room sau khi xác thực.
4. **Một người dùng có nhiều kết nối** (nhiều tab, nhiều thiết bị) là trường hợp bình thường, không phải ngoại lệ.
5. **Thiết kế để mở rộng ngang được về sau** (Redis adapter, object storage) nhưng chưa triển khai khi chưa cần.

## 2. Kiến trúc đích

```mermaid
flowchart LR
    subgraph Client["Frontend (React SPA)"]
        UI["Features<br/>conversations / chat / info / people / calls"]
        ST["Zustand stores<br/>(chuẩn hóa, cache theo hội thoại)"]
        API["api/ (axios)"]
        RT["realtime/ (socket client)"]
        LKC["livekit-client<br/>(WebRTC)"]
        UI <--> ST
        ST --> API
        RT --> ST
        UI --> LKC
    end

    subgraph Server["Backend (Node.js)"]
        R["routes + controllers<br/>(HTTP, validate zod)"]
        S["services<br/>(nghiệp vụ, transaction, phân quyền)"]
        REPO["repositories<br/>(SQL)"]
        EV["realtime emitter"]
        IO["Socket.IO<br/>auth JWT, rooms user:/conv:"]
        PR["presence"]
        STO["storage adapter<br/>(local disk → S3/MinIO)"]
        R --> S --> REPO
        S -- "sau khi commit" --> EV --> IO
        IO --> PR
        S --> STO
    end

    DB[("SQL Server")]
    LK["LiveKit SFU<br/>(media server + TURN)"]
    REDIS[("Redis<br/>(Phase 5)")]

    API -- "REST + cookie jwt" --> R
    RT <-- "WebSocket + cookie jwt" --> IO
    REPO --> DB
    LKC <-- "WebRTC audio/video<br/>(token do backend cấp)" --> LK
    LK -- "webhook (participant/room)" --> R
    IO -. adapter .-> REDIS
    PR -. presence .-> REDIS
```

Âm thanh/video **không đi qua backend Node**. Backend chỉ quản lý trạng thái cuộc gọi (đổ chuông, nhận, từ chối, kết thúc) qua Socket.IO và cấp token để client kết nối thẳng tới LiveKit. Chi tiết ở [mục 6](#6-gọi-thoạivideo).

### 2.1 Thay đổi chính so với hiện tại

| Vấn đề hiện tại | Thiết kế mới |
|---|---|
| Socket nhận `userId` từ query, không xác thực | Middleware `io.use` đọc cookie `jwt` trong handshake, verify, gắn `socket.data.userId`; sai thì từ chối kết nối |
| `onlineUsers: Map<userId, socketId>` (1 socket/user) | Mỗi socket join room `user:{id}`; presence đếm số socket theo user; offline khi socket cuối cùng ngắt |
| Client tự emit `join-conversation` | Server dùng `io.in("user:X").socketsJoin("conv:Y")` khi user được thêm vào hội thoại |
| Client bỏ qua `new-message` của chính mình (tab khác của cùng user không nhận được) | Khử trùng lặp bằng `clientMessageId` |
| Broadcast toàn bộ danh sách online cho mọi người | Chỉ gửi `presence:update` tới bạn bè/người cùng hội thoại |
| Controller vừa validate, vừa nghiệp vụ, vừa emit, try/catch lặp lại | Tách controller → service → repository; middleware lỗi tập trung |
| Nhiều câu SQL rời rạc khi tạo hội thoại | Transaction ở tầng service |
| So sánh id dạng chuỗi (lỗi `"9" > "10"`) | Quy ước id là chuỗi trong API; so sánh bằng `BigInt` qua một helper duy nhất |
| `DATETIME` + `GETDATE()` (giờ máy chủ), format không có múi giờ | `DATETIME2` + `SYSUTCDATETIME()`, API trả ISO 8601 UTC (`...Z`) |
| URL `localhost:5000` gắn cứng ở frontend | `VITE_API_URL`, `VITE_SOCKET_URL` |
| Schema chỉ có `init.sql`, không có migration | Migration đánh số + bảng `SchemaVersion` |
| Ảnh public trong `/uploads` (chỉ cần đăng nhập là xem được) | `GET /api/attachments/:id` kiểm tra quyền thành viên hội thoại |

## 3. Mô hình dữ liệu

### 3.1 Sơ đồ

```mermaid
erDiagram
    Users ||--o{ ConversationMember : ""
    Conversation ||--o{ ConversationMember : ""
    Conversation ||--o{ Message : ""
    Users ||--o{ Message : "sender"
    Message ||--o{ MessageAttachment : ""
    Message ||--o{ MessageReaction : ""
    Message ||--o{ MessageHidden : "gỡ phía tôi"
    Message |o--o{ Message : "replyTo"
    Users ||--o{ UserBlock : ""
    Users ||--o{ Friendship : ""
    Users ||--o{ FriendRequest : ""
    Conversation ||--o{ Call : ""
    Call ||--o{ CallParticipant : ""
    Users ||--o{ CallParticipant : ""

    Users { bigint id PK
        nvarchar fullName
        nvarchar email UK
        nvarchar hashedPassword
        varchar avatarUrl
        datetime2 lastActiveAt
        datetime2 createdAt
        datetime2 updatedAt }
    Conversation { bigint id PK
        varchar type "personal | group"
        nvarchar name
        varchar avatarUrl
        bigint creatorId
        bigint lastMessageId
        datetime2 lastMessageAt
        varchar personalKey UK "minId:maxId, chỉ cho personal"
        datetime2 createdAt }
    ConversationMember { bigint conversationId PK
        bigint userId PK
        varchar role "admin | member"
        varchar status "active | request | left | removed"
        nvarchar nickname
        bigint lastReadMessageId
        bigint lastDeliveredMessageId
        bigint clearedBeforeMessageId
        datetime2 mutedUntil
        datetime2 archivedAt
        datetime2 joinedAt
        datetime2 leftAt }
    Message { bigint id PK
        bigint conversationId
        bigint senderId
        uniqueidentifier clientMessageId
        varchar type "text | media | file | system"
        nvarchar content
        nvarchar systemPayload "JSON"
        bigint replyToMessageId
        datetime2 createdAt
        datetime2 editedAt
        datetime2 deletedAt "thu hồi"
    }
    MessageAttachment { bigint id PK
        bigint messageId "NULL cho tới khi gắn vào tin"
        bigint uploaderId
        varchar kind "image | video | audio | file"
        varchar storageKey
        varchar mimeType
        bigint sizeBytes
        int width
        int height
        nvarchar originalName
        datetime2 createdAt }
    MessageReaction { bigint messageId PK
        bigint userId PK
        nvarchar emoji
        datetime2 createdAt }
    MessageHidden { bigint messageId PK
        bigint userId PK }
    UserBlock { bigint blockerId PK
        bigint blockedId PK
        datetime2 createdAt }
    Call { bigint id PK
        bigint conversationId
        bigint initiatorId
        varchar mediaType "audio | video"
        varchar status "ringing | ongoing | ended | missed | declined | cancelled"
        varchar roomName UK "tên room trên LiveKit"
        datetime2 createdAt
        datetime2 startedAt "người thứ 2 vào"
        datetime2 endedAt }
    CallParticipant { bigint callId PK
        bigint userId PK
        varchar status "invited | joined | left | declined | missed"
        datetime2 joinedAt
        datetime2 leftAt }
```

`Friendship` và `FriendRequest` giữ nguyên cấu trúc (chỉ đổi kiểu thời gian).

### 3.2 Quyết định thiết kế

- **Thứ tự tin nhắn theo `Message.id`** (IDENTITY tăng dần), không theo `createdAt`. Cursor, "đã đọc tới đâu" và "đã nhận tới đâu" đều là id, so sánh đơn giản và có index.
- **Bỏ bảng `ConversationRead`**, gộp vào `ConversationMember.lastReadMessageId`. Số tin chưa đọc được tính là:
  `COUNT(*) WHERE conversationId = @c AND id > lastReadMessageId AND senderId <> @me AND deletedAt IS NULL`, giới hạn đếm tối đa 100 (hiển thị "99+").
- **`Conversation.lastMessageId / lastMessageAt` được denormalize**, cập nhật trong cùng transaction khi gửi tin. Danh sách hội thoại sắp xếp theo `lastMessageAt DESC` mà không cần subquery tìm tin cuối.
- **`personalKey` UNIQUE** (`"<idNhỏ>:<idLớn>"`) để DB đảm bảo mỗi cặp người dùng chỉ có một hội thoại 1-1, tránh tạo trùng khi hai người bấm cùng lúc.
- **Idempotency**: UNIQUE (`senderId`, `clientMessageId`). Client gửi lại do mạng chập chờn thì server trả về tin đã có thay vì tạo bản mới.
- **Thu hồi với mọi người**: đặt `deletedAt`, xóa `content` và attachment. Tin vẫn còn một "chỗ" trong luồng chat, hiển thị "Tin nhắn đã bị thu hồi".
- **Gỡ ở phía bạn**: ghi một dòng vào `MessageHidden`. Truy vấn tin nhắn loại bỏ các tin này.
- **Xóa hội thoại phía mình**: đặt `clearedBeforeMessageId = lastMessageId`. Người dùng chỉ thấy tin có id lớn hơn mốc này; hội thoại chỉ hiện lại khi có tin mới.
- **Tin hệ thống** (`type = 'system'`, `systemPayload` JSON). Tin được lưu như tin thường để nằm đúng vị trí trong dòng thời gian; frontend tự dựng câu hiển thị. Các `action` gồm:
  - `member_added` `{actorId, targetIds}`: "A đã thêm B và C vào nhóm"
  - `member_removed` `{actorId, targetId}`: "A đã xóa B khỏi nhóm"
  - `member_left` `{actorId}`: "A đã rời nhóm"
  - `role_changed` `{actorId, targetId, role}`
  - `group_renamed` `{actorId, name}` / `group_avatar_changed` `{actorId}`
  - `request_accepted` `{actorId}`
  - `call_ended` `{callId, mediaType, durationSec}` / `call_missed` `{callId, mediaType}`: thẻ cuộc gọi có nút "Gọi lại"
- **Tin nhắn chờ**: hội thoại 1-1 với người chưa là bạn bè thì membership của người nhận có `status = 'request'`. Người nhận thấy hội thoại ở mục "Tin nhắn chờ", không nhận thông báo, và người gửi không thấy trạng thái "đã xem" cho đến khi người nhận chấp nhận.
- **Reaction**: mỗi người một reaction cho mỗi tin (PK `messageId, userId`); đổi emoji thì upsert.
- **Attachment upload trước, gắn sau**: `POST /attachments` tạo bản ghi với `messageId = NULL`, rồi gửi tin kèm `attachmentIds`. Có job dọn các attachment mồ côi quá 24h.

### 3.3 Index chính

| Bảng | Index | Phục vụ |
|---|---|---|
| Message | `(conversationId, id DESC)` INCLUDE `(senderId, type, createdAt, deletedAt)` | Phân trang, đếm chưa đọc |
| Message | UNIQUE `(senderId, clientMessageId)` | Idempotency |
| ConversationMember | `(userId, status)` INCLUDE `(lastReadMessageId, mutedUntil, archivedAt)` | Danh sách hội thoại của user |
| Conversation | `(lastMessageAt DESC)` | Sắp xếp danh sách |
| Conversation | UNIQUE filtered `(personalKey) WHERE personalKey IS NOT NULL` | Chống trùng chat 1-1 |
| MessageAttachment | `(messageId)` | Lấy attachment của trang tin |
| Call | `(conversationId, status)` | Tìm cuộc gọi đang diễn ra của hội thoại |
| CallParticipant | `(userId, status)` | Kiểm tra user đang bận |

### 3.4 Khởi tạo lại DB và migration

**Quyết định: xóa DB cũ, dựng lại từ đầu**, không chuyển dữ liệu.

- Xóa volume `mssql-data` (`docker compose down -v`) và các file trong `backend/public/uploads`.
- Dùng migration đánh số cho các thay đổi về sau: thư mục `backend/db/migrations/NNN_ten.sql`, bảng `SchemaVersion(version, appliedAt)`. Script `npm run migrate` áp dụng các file chưa chạy, mỗi file trong một transaction.
- `001_init.sql` tạo **toàn bộ schema mới** ở mục 3.1, trừ các bảng cuộc gọi. Bảng cuộc gọi do `002_calls.sql` tạo ở Phase 4.
- Bỏ `backend/db/init.sql` và `backend/src/lib/setupDB.sql`. Service `db-init` trong docker-compose đổi sang chạy `npm run migrate`.
- Thêm `npm run seed`: tạo vài user, quan hệ bạn bè và hội thoại mẫu để dev và test nhanh.

## 4. API REST

Quy ước chung:
- Mọi id trong JSON là **chuỗi**; thời gian là ISO 8601 UTC.
- Lỗi trả về dạng `{ "error": { "code": "NOT_A_MEMBER", "message": "..." } }`; frontend dùng `code` để xử lý, dùng `message` để hiển thị.
- Danh sách dùng cursor: `?before=<id>&limit=` và trả về `{ items, nextCursor, hasMore }`.

### 4.1 Hội thoại

| Method | Endpoint | Mô tả |
|---|---|---|
| GET | `/api/conversations?folder=inbox\|requests\|archived&before=` | Danh sách sắp theo `lastMessageAt`, kèm `members`, `lastMessage`, `unreadCount`, cài đặt của tôi (`mutedUntil`, `archived`) và mốc đã xem của từng thành viên |
| GET | `/api/conversations/:id` | Chi tiết một hội thoại (khi mở thẳng URL `/t/:id`) |
| POST | `/api/conversations` | `{ type: "personal", userId }` thì tìm hoặc tạo; `{ type: "group", name, memberIds }` thì tạo nhóm |
| PATCH | `/api/conversations/:id` | Đổi tên/ảnh nhóm (mọi thành viên) |
| POST | `/api/conversations/:id/members` | Thêm thành viên `{ userIds }` (mọi thành viên; chỉ thêm được bạn bè của mình) |
| DELETE | `/api/conversations/:id/members/:userId` | Xóa thành viên (admin) |
| POST | `/api/conversations/:id/leave` | Rời nhóm |
| PATCH | `/api/conversations/:id/members/:userId` | Đổi role (admin), biệt danh |
| PATCH | `/api/conversations/:id/settings` | Của riêng tôi: `mutedUntil`, `archived` |
| POST | `/api/conversations/:id/read` | `{ messageId }`, chỉ tăng, không lùi |
| POST | `/api/conversations/:id/accept` | Chấp nhận tin nhắn chờ |
| DELETE | `/api/conversations/:id` | Xóa hội thoại phía mình |

### 4.2 Tin nhắn

| Method | Endpoint | Mô tả |
|---|---|---|
| GET | `/api/conversations/:id/messages?before=\|after=\|around=&limit=` | `before`: cuộn lên tải tin cũ; `after`: đồng bộ sau khi mất kết nối; `around`: nhảy tới tin được reply hoặc kết quả tìm kiếm. Kèm attachments, reactions (tổng hợp) và tin được reply (rút gọn) |
| POST | `/api/conversations/:id/messages` | `{ clientMessageId, content?, attachmentIds?, replyToMessageId? }` |
| PATCH | `/api/messages/:id` | Sửa nội dung (người gửi, trong 15 phút, chỉ tin text) |
| DELETE | `/api/messages/:id?scope=everyone\|me` | Thu hồi (người gửi) / gỡ phía tôi |
| PUT | `/api/messages/:id/reaction` | `{ emoji }` (upsert) |
| DELETE | `/api/messages/:id/reaction` | Bỏ reaction |
| POST | `/api/attachments` | `multipart`, nhiều file; trả về `[{ id, kind, url, width, height, ... }]` |
| GET | `/api/attachments/:id` | Tải file, kiểm tra quyền thành viên |

### 4.3 Người dùng và quan hệ

Giữ các endpoint bạn bè, lời mời kết bạn và tìm kiếm hiện có (chuyển sang quy ước mới). Thêm:

| Method | Endpoint | Mô tả |
|---|---|---|
| GET | `/api/users/:id` | Hồ sơ rút gọn và `lastActiveAt` (nếu được phép thấy) |
| POST / DELETE | `/api/users/:id/block` | Chặn / bỏ chặn |
| GET | `/api/presence?ids=` | Trạng thái online ban đầu cho danh sách user |

### 4.4 Cuộc gọi

| Method | Endpoint | Mô tả |
|---|---|---|
| POST | `/api/conversations/:id/calls` | Bắt đầu cuộc gọi `{ mediaType }`. Nếu hội thoại đã có cuộc gọi đang diễn ra thì trả về cuộc gọi đó (để tham gia) thay vì tạo mới |
| GET | `/api/conversations/:id/calls/active` | Cuộc gọi đang diễn ra (nếu có), để hiện banner "Tham gia" |
| POST | `/api/calls/:id/accept` | Nhận cuộc gọi; trả về `{ token, livekitUrl }` |
| POST | `/api/calls/:id/join` | Tham gia cuộc gọi nhóm đang diễn ra; trả về `{ token, livekitUrl }` |
| POST | `/api/calls/:id/decline` | Từ chối |
| POST | `/api/calls/:id/leave` | Rời cuộc gọi (người gọi rời khi chưa ai nhận thì thành *hủy*) |
| POST | `/api/livekit/webhook` | Webhook từ LiveKit (xác thực bằng chữ ký), dùng để đối soát ai thực sự đang ở trong room |

## 5. Realtime

### 5.1 Kết nối và room

```mermaid
sequenceDiagram
    participant C as Client
    participant IO as Socket.IO
    participant DB as SQL Server

    C->>IO: connect (cookie jwt, withCredentials)
    IO->>IO: io.use: verify JWT → socket.data.userId
    alt token sai/hết hạn
        IO-->>C: connect_error "UNAUTHORIZED"
    end
    IO->>IO: join "user:{id}"
    IO->>DB: các conversationId có status active/request
    IO->>IO: join "conv:{id}" cho từng hội thoại
    IO->>IO: presence: số socket của user 0 → 1 thì online
    IO-->>C: (tới bạn bè/người cùng hội thoại) presence:update online
```

- **`user:{id}`**: mọi tab/thiết bị của một người. Dùng cho sự kiện riêng: hội thoại mới, cài đặt của tôi thay đổi, đồng bộ "đã đọc" giữa các tab.
- **`conv:{id}`**: mọi socket của thành viên đang hoạt động trong hội thoại.
- Khi thành viên được thêm hoặc bị xóa, service gọi `io.in("user:X").socketsJoin/socketsLeave("conv:Y")`.
- Khi user bị ngắt hết socket: đợi 10 giây (để tránh nhấp nháy khi reload trang) rồi mới đánh dấu offline và ghi `Users.lastActiveAt`.

### 5.2 Danh mục sự kiện

Quy ước tên: `domain:action`. Mọi sự kiện server gửi đều có payload đầy đủ để client cập nhật store mà không phải gọi lại API.

| Sự kiện | Hướng | Room | Payload |
|---|---|---|---|
| `message:new` | S→C | `conv:{id}` | message đầy đủ (kèm `clientMessageId`) và `conversation.lastMessageAt` |
| `message:updated` | S→C | `conv:{id}` | `{ id, conversationId, content, editedAt, deletedAt }` |
| `message:reaction` | S→C | `conv:{id}` | `{ messageId, userId, emoji \| null }` |
| `conversation:new` | S→C | `user:{id}` | conversation đầy đủ như trong danh sách |
| `conversation:updated` | S→C | `conv:{id}` | thay đổi tên, ảnh, thành viên, role |
| `conversation:removed` | S→C | `user:{id}` | `{ conversationId }` (bị xóa khỏi nhóm, xóa hội thoại phía mình) |
| `conversation:read` | S→C | `conv:{id}` | `{ conversationId, userId, lastReadMessageId }` |
| `conversation:delivered` | S→C | `conv:{id}` | `{ conversationId, userId, lastDeliveredMessageId }` |
| `conversation:settings` | S→C | `user:{id}` | cài đặt riêng (mute, archive) để đồng bộ giữa các tab |
| `presence:update` | S→C | `user:{bạn bè}` | `{ userId, online, lastActiveAt }` |
| `typing` | S→C | `conv:{id}` (trừ người gửi) | `{ conversationId, userId, isTyping }` |
| `typing:start` / `typing:stop` | C→S | — | `{ conversationId }`; server kiểm tra thành viên rồi phát `typing` |
| `message:ack` | C→S | — | `{ conversationId, messageId }`, client xác nhận đã nhận |
| `call:incoming` | S→C | `user:{id}` của từng người được gọi | `{ call, conversation, caller }` |
| `call:updated` | S→C | `conv:{id}` | `{ callId, status, participants }` (có người vào/ra, bắt đầu, kết thúc) |
| `call:handled_elsewhere` | S→C | `user:{id}` | `{ callId, action: "accepted" \| "declined" }`: tắt chuông ở các tab/thiết bị khác |

Đang nhập: client gửi `typing:start` tối đa mỗi 3 giây khi đang gõ, gửi `typing:stop` khi gửi tin hoặc dừng gõ 5 giây. Phía nhận tự tắt chỉ báo sau 6 giây nếu không nhận thêm tín hiệu. Trạng thái này không lưu DB.

### 5.3 Luồng gửi tin

```mermaid
sequenceDiagram
    participant A1 as A (tab 1)
    participant A2 as A (tab 2)
    participant S as Backend
    participant DB as SQL Server
    participant B as B

    A1->>A1: tạo clientMessageId (UUID), thêm tin tạm status=sending
    A1->>S: POST /conversations/7/messages
    S->>S: kiểm tra thành viên, chặn, request
    S->>DB: BEGIN; INSERT Message; UPDATE Conversation.lastMessage*; UPDATE sender.lastReadMessageId; COMMIT
    S-->>A1: 201 message
    A1->>A1: thay tin tạm bằng tin thật (status=sent)
    S-->>A2: message:new (conv:7)
    S-->>B: message:new (conv:7)
    A2->>A2: thêm tin (chưa có clientMessageId đó trong store)
    A1->>A1: message:new trùng clientMessageId thì bỏ qua
    B->>S: message:ack
    S->>DB: UPDATE lastDeliveredMessageId (chỉ tăng)
    S-->>A1: conversation:delivered (status=delivered)
    B->>B: đang mở hội thoại và tab đang hiển thị
    B->>S: POST /conversations/7/read { messageId }
    S-->>A1: conversation:read, hiện avatar B dưới tin
```

Xử lý lỗi:
- POST thất bại do mạng: tin tạm chuyển `failed`, hiện nút "Thử lại". Thử lại dùng **cùng** `clientMessageId` nên không bị tạo trùng.
- Bị chặn hoặc không còn là thành viên: lỗi `403` với `code` tương ứng; tin tạm chuyển `failed` kèm lý do.

### 5.4 Đồng bộ sau khi mất kết nối

Khi Socket.IO kết nối lại:
1. Gọi lại `GET /conversations` (trang đầu) để cập nhật thứ tự, unread và tin cuối.
2. Với mỗi hội thoại đang có tin trong cache: `GET /messages?after=<id lớn nhất đã có>`.
3. Gọi `GET /presence` cho các user đang hiển thị.
4. Gọi `GET /calls/active` cho hội thoại đang mở (nếu đang trong cuộc gọi, LiveKit client tự kết nối lại phần media).

## 6. Gọi thoại/video

### 6.1 Lựa chọn công nghệ

| Phương án | Ưu | Nhược |
|---|---|---|
| WebRTC P2P (mesh) + coturn | Không cần media server; hiểu rõ WebRTC | Gọi nhóm nặng dần theo số người (mỗi người gửi N-1 luồng), tối đa khoảng 4 người; tự viết signaling, ICE restart, chuyển thiết bị |
| P2P cho 1-1 + SFU cho nhóm | Tối ưu băng thông 1-1 | Hai luồng code khác nhau để duy trì |
| **LiveKit SFU cho mọi cuộc gọi** | Một luồng code cho 1-1 và nhóm; TURN tích hợp; SDK React có sẵn xử lý thiết bị, chất lượng mạng, kết nối lại; mã nguồn mở, tự host bằng Docker | Thêm một service phải vận hành |

**Đề xuất: LiveKit** (`livekit/livekit-server` tự host). Backend dùng `livekit-server-sdk` để cấp token và nhận webhook; frontend dùng `livekit-client` và `@livekit/components-react`.

### 6.2 Phân chia trách nhiệm

| Thành phần | Trách nhiệm |
|---|---|
| Backend (Socket.IO + REST) | Ai được gọi, đổ chuông, nhận/từ chối/hết giờ, bận máy, đồng bộ giữa các thiết bị, ghi `Call`/`CallParticipant`, tạo tin hệ thống, cấp token |
| LiveKit | Truyền audio/video, TURN, thích ứng băng thông (simulcast), phát hiện người nói |
| Frontend | UI đổ chuông, cửa sổ cuộc gọi, chọn thiết bị, bật/tắt mic/camera |

Token LiveKit chỉ cấp cho thành viên `active` của hội thoại, với `room = Call.roomName` và `identity = userId`, sống 2 phút: đủ để kết nối, hết hạn thì không dùng lại được.

### 6.3 Luồng gọi 1-1

```mermaid
sequenceDiagram
    participant A as A (người gọi)
    participant S as Backend
    participant LK as LiveKit
    participant B1 as B (tab 1)
    participant B2 as B (điện thoại)

    A->>S: POST /conversations/7/calls {mediaType: video}
    S->>S: kiểm tra: thành viên active, không chặn, không phải tin nhắn chờ, B không bận
    S->>S: tạo Call(ringing), CallParticipant(A joined, B invited)
    S-->>A: { call, token }
    A->>LK: kết nối room, bật camera (đang chờ)
    S-->>B1: call:incoming
    S-->>B2: call:incoming
    B1->>S: POST /calls/42/accept
    S-->>B2: call:handled_elsewhere (tắt chuông)
    S-->>B1: { token }
    B1->>LK: kết nối room
    S->>S: Call → ongoing, startedAt
    S-->>A: call:updated (ongoing)
    Note over A,B1: audio/video đi qua LiveKit
    A->>S: POST /calls/42/leave
    S->>S: còn < 2 người → Call ended; tin hệ thống call_ended (durationSec)
    S-->>B1: call:updated (ended) → rời room
    S->>LK: xóa room
```

### 6.4 Máy trạng thái cuộc gọi

```mermaid
stateDiagram-v2
    [*] --> ringing: người gọi bắt đầu
    ringing --> ongoing: có người nhận
    ringing --> cancelled: người gọi hủy
    ringing --> declined: (1-1) người nhận từ chối
    ringing --> missed: hết 45 giây không ai nhận
    ongoing --> ended: còn dưới 2 người (1-1) / không còn ai (nhóm)
    cancelled --> [*]
    declined --> [*]
    missed --> [*]
    ended --> [*]
```

Quy tắc:
- **Hết giờ đổ chuông** 45 giây: timer trên server. Với nhóm, người không nhận sẽ thành `missed` riêng người đó, còn cuộc gọi vẫn diễn ra.
- **Bận máy**: người được gọi đang `joined` trong một cuộc gọi khác thì không đổ chuông. Với 1-1, người gọi nhận thông báo "đang bận"; cuộc gọi thành `missed` và người bận nhận tin hệ thống "cuộc gọi nhỡ".
- **Mỗi hội thoại chỉ có một cuộc gọi đang diễn ra.** Gọi vào hội thoại đang có cuộc gọi thì tham gia cuộc gọi đó.
- **Gọi nhóm**: đổ chuông cho mọi thành viên `active` (trừ người đang tắt thông báo hội thoại: chỉ hiện banner, không reo). Người vào sau thấy banner "Tham gia" trên header. Giới hạn 16 người có video, tối đa 50 người tham gia.
- **Rời nhóm khi đang gọi** thì cũng rời cuộc gọi. Người bị xóa khỏi nhóm bị server kick khỏi room LiveKit.
- **Đối soát bằng webhook**: `participant_left` và `room_finished` từ LiveKit cập nhật `CallParticipant` khi client mất mạng hoặc đóng tab mà không gọi `leave`.
- **Lịch sử**: khi cuộc gọi kết thúc, tạo đúng một tin hệ thống `call_ended` hoặc `call_missed`. Tin này cập nhật `lastMessage` và hiện trong khung chat.

### 6.5 Giao diện

- **Cuộc gọi đến**: modal toàn màn hình kèm nhạc chuông, avatar, tên, nút Nhận (thoại/video) và Từ chối. Khi tab ẩn thì kèm thông báo trình duyệt.
- **Cửa sổ cuộc gọi**: lớp phủ toàn màn hình trong app (giữ nguyên kết nối socket và store). Thu nhỏ được thành khung nổi để tiếp tục nhắn tin trong lúc gọi.
- **Điều khiển**: mic, camera, chọn thiết bị, đổi sang loa ngoài/tai nghe, kết thúc. Lưới video tự co theo số người; viền sáng khi có người nói.
- Nút gọi thoại và gọi video nằm trên `ChatHeader`.

### 6.6 Hạ tầng

- docker-compose thêm service `livekit` (chế độ `--dev` cho môi trường dev). Cổng: 7880 (HTTP/WebSocket), 7881 (TCP), 7882/udp (media).
- Biến môi trường backend: `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`.
- `getUserMedia` chỉ chạy trong **secure context**. `localhost` dùng được ngay; muốn test giữa hai máy trong mạng LAN cần HTTPS (ví dụ `vite --https` với mkcert, hoặc tunnel).
- Production: LiveKit cần domain có TLS và mở dải cổng UDP; bật TURN/TLS trên cổng 443 cho mạng công ty chặn UDP.

## 7. Backend: cấu trúc mã

```
backend/src/
├── server.js                  # khởi tạo app, http server, io; mount modules
├── config/env.js              # đọc + validate biến môi trường (zod), fail-fast
├── db/
│   ├── pool.js                # getPool()
│   ├── transaction.js         # withTransaction(async (tx) => ...)
│   └── migrate.js             # runner cho db/migrations
├── modules/
│   ├── auth/                  # routes, controller, service
│   ├── users/                 # + block, presence query
│   ├── friends/               # friendship + friend requests
│   ├── conversations/         # routes, controller, service, repository, schemas
│   ├── messages/              # routes, controller, service, repository, schemas
│   ├── attachments/           # routes, service, storage/{local,s3}.js
│   └── calls/                 # routes, controller, service (máy trạng thái, timer), repository,
│                              # livekit.js (cấp token, xóa room, kick), webhook.js
├── realtime/
│   ├── index.js               # tạo io, io.use(auth), on connection
│   ├── emitter.js             # toUser(id), toConversation(id): dùng bởi services
│   ├── presence.js            # đếm socket theo user (in-memory → Redis)
│   └── handlers/typing.js, ack.js
├── middlewares/
│   ├── requireAuth.js
│   ├── validate.js            # zod schema → 400 VALIDATION_ERROR
│   ├── upload.js              # multer (memory/disk), giới hạn theo loại
│   └── errorHandler.js        # AppError → JSON; lỗi lạ → 500 + log
└── shared/
    ├── ids.js                 # toId(), compareIds(), orderPair() dùng BigInt
    ├── errors.js              # AppError(status, code, message)
    └── time.js
```

Trách nhiệm từng tầng:

| Tầng | Được làm | Không được làm |
|---|---|---|
| Controller | Đọc `req`, gọi service, trả response | SQL, emit socket, kiểm tra quyền nghiệp vụ |
| Service | Quy tắc nghiệp vụ, phân quyền (`assertActiveMember`, `assertNotBlocked`), transaction, emit sự kiện **sau khi commit** | Biết về `req`/`res` |
| Repository | SQL có tham số, map row thành object (id thành chuỗi, thời gian thành ISO) | Logic nghiệp vụ |
| Realtime emitter | Gửi sự kiện tới room | Truy vấn DB |

Thư viện thêm mới: `zod` (validate), `express-rate-limit` (đăng nhập, gửi tin, bắt đầu cuộc gọi), `livekit-server-sdk` (Phase 4), `sharp` (thumbnail ảnh, Phase 5).

## 8. Frontend

### 8.1 Bố cục

```
┌──────────────┬──────────────────────────────────┬────────────────────┐
│ Đoạn chat  ✎ │ (●) Tên hội thoại   Đang hoạt động│  Avatar + tên       │
│ [Tìm kiếm  ] │──────────────────────────────────│  [Tắt TB] [Tìm]     │
│ Tất cả|Chưa  │            tin nhắn…              │  ▸ Thành viên       │
│ đọc|Nhóm     │   ┌───────────┐                   │  ▸ File phương tiện │
│──────────────│   │ trả lời…  │ ❤ 2               │  ▸ File             │
│ (●) Lan   •3 │   └───────────┘                   │  ▸ Quyền riêng tư   │
│ Nhóm A    ✓✓ │                       ┌─────────┐ │    Chặn / Rời nhóm  │
│ Minh    1 ph │                       │ tin tôi │ │                    │
│              │                       └─────────┘ │                    │
│ Tin nhắn chờ │                            (B)(C) │                    │
│ Lưu trữ      │ Lan đang nhập…                    │                    │
│              │ [+][🖼] [ Aa…                 ] 👍 │                    │
└──────────────┴──────────────────────────────────┴────────────────────┘
```

- Cột phải có thể đóng/mở. Trên màn hình hẹp, chỉ hiện một cột tại một thời điểm (danh sách → chat → thông tin).
- Trang "Mọi người" (bạn bè, lời mời, tìm kiếm) và "Cài đặt/Hồ sơ" tách khỏi luồng chat chính.

### 8.2 Định tuyến

| Path | Màn hình |
|---|---|
| `/t` | Danh sách, chưa chọn hội thoại |
| `/t/:conversationId` | Danh sách + khung chat (+ bảng thông tin) |
| `/requests` | Tin nhắn chờ |
| `/archived` | Hội thoại đã lưu trữ |
| `/people` | Bạn bè, lời mời, tìm kiếm |
| `/settings` | Hồ sơ, ảnh đại diện, danh sách chặn |
| `/signin`, `/signup` | Như hiện tại |

Hội thoại đang chọn lấy từ URL, không lưu trong store. Reload hoặc chia sẻ link vẫn mở đúng hội thoại.

### 8.3 Cấu trúc mã

```
frontend/src/
├── app/            # App, router, layout 3 cột, guard đăng nhập
├── config.js       # API_URL, SOCKET_URL từ import.meta.env
├── api/            # client.js (axios + chuẩn hóa lỗi) và các hàm theo domain
├── realtime/       # socket.js (kết nối, reconnect sync), bindings.js (event → store)
├── stores/         # auth, conversations, messages, presence, typing, people
├── features/
│   ├── conversations/   # ConversationList, ConversationItem, Filters, NewChatDialog
│   ├── chat/            # ChatHeader, MessageList (virtual), MessageBubble, MessageGroup,
│   │                    # Composer, ReplyBar, AttachmentPreview, ReactionPicker,
│   │                    # TypingIndicator, SeenAvatars, SystemMessage
│   ├── conversation-info/  # InfoPanel, MemberList, SharedMedia, ConversationSettings
│   ├── people/          # Friends, FriendRequests, UserSearch
│   ├── calls/           # IncomingCallModal, CallOverlay, CallControls, ParticipantGrid,
│   │                    # ActiveCallBanner, CallMessageCard, useRingtone
│   └── auth/            # SignIn, SignUp
└── shared/         # Avatar (kèm chấm online), Modal, hooks (useDocumentVisible, useTitleBadge), utils
```

### 8.4 Store (chuẩn hóa)

```js
conversations: {
  byId: { [id]: { id, type, name, avatarUrl, members: [userId],
                  lastMessage, lastMessageAt, unreadCount,
                  myRole, myStatus, mutedUntil, archived,
                  readState: { [userId]: lastReadMessageId },
                  deliveredState: { [userId]: lastDeliveredMessageId } } },
  orderByFolder: { inbox: [id], requests: [id], archived: [id] },
}
messages: {
  [conversationId]: { ids: [], byId: {}, hasMoreBefore, loading,
                      pendingByClientId: { [clientMessageId]: tempMessage } }
}
users:    { byId }                               // cache user xuất hiện trong members/messages
presence: { [userId]: { online, lastActiveAt } }
typing:   { [conversationId]: { [userId]: expiresAt } }
calls:    { incoming: [call],                    // đang đổ chuông (có thể nhiều)
            current: { call, livekitRoom } | null,
            activeByConversation: { [conversationId]: callSummary } }
```

- **Cache theo hội thoại**: chuyển qua lại giữa các hội thoại không tải lại từ đầu, chỉ đồng bộ `after`.
- Trạng thái tin của tôi (đã gửi/đã nhận/đã xem) được **suy ra** khi render bằng cách so `message.id` với `readState`/`deliveredState` của người khác, không lưu riêng cho từng tin.
- Cập nhật lạc quan cho reaction, mute và archive; nếu API báo lỗi thì hoàn tác và hiện toast.

### 8.5 Hiển thị tin nhắn

- Nhóm các tin liên tiếp cùng người gửi trong vòng 5 phút (bo góc kiểu Messenger, chỉ hiện avatar ở tin cuối nhóm).
- Hiện mốc thời gian giữa các nhóm cách nhau hơn 15 phút.
- Avatar "đã xem" của mỗi người đặt dưới tin mới nhất mà người đó đã đọc.
- Dùng danh sách ảo (`react-virtuoso`) để giữ vị trí cuộn khi tải tin cũ và giữ hiệu năng với hội thoại dài.
- Đánh dấu đã đọc chỉ khi hội thoại đang mở, tab đang hiển thị (`document.visibilityState`) và đã cuộn tới cuối.

### 8.6 Thông báo

- Tiêu đề tab: `(3) Chat App`, tính bằng tổng `unreadCount` của các hội thoại không bị tắt thông báo.
- Khi tab ẩn, có `message:new` từ hội thoại không bị tắt thông báo và không phải tin chờ: hiện Notification API (xin quyền khi người dùng bấm, không hỏi ngay khi vào trang).
- Web Push (khi đã đóng tab) để sang Phase 5. Hệ quả: trước Phase 5, người dùng chỉ nhận cuộc gọi khi đang mở app ở ít nhất một tab.

## 9. Quy tắc nghiệp vụ và phân quyền

### 9.1 Bảng quyền

| Hành động | Điều kiện |
|---|---|
| Đọc tin | `status` là `active` hoặc `request` |
| Gửi tin | `status = active`; với chat 1-1: không bên nào chặn bên nào. Người nhận tin chờ trả lời thì tự động chấp nhận |
| Tạo chat 1-1 | Không bị chặn. Là bạn bè thì cả hai `active`; chưa là bạn thì người nhận `request` |
| Tạo nhóm | Thành viên ban đầu phải là bạn bè của người tạo; tối thiểu 3 người tính cả người tạo |
| Thêm thành viên | **Mọi thành viên**; chỉ thêm được bạn bè của mình, không bị chặn hai chiều; nhóm tối đa 250 người |
| Đổi tên/ảnh nhóm | **Mọi thành viên** |
| Rời nhóm | **Mọi thành viên** (chỉ áp dụng cho nhóm; chat 1-1 thì dùng "xóa hội thoại phía mình") |
| Xóa thành viên, đổi role | Admin |
| Sửa tin | Người gửi, trong 15 phút, tin text chưa bị thu hồi |
| Thu hồi với mọi người | Người gửi |
| Gỡ phía tôi | Mọi thành viên |
| Xem `lastActiveAt`/online | Bạn bè hoặc người cùng hội thoại `active` |
| Gọi thoại/video | Thành viên `active`; không áp dụng cho tin nhắn chờ; chat 1-1 không bị chặn |

Mọi thay đổi thành viên đều sinh **tin hệ thống** trong cùng transaction.

### 9.2 Thêm thành viên

Trong một transaction:
1. Với mỗi người được thêm: chưa có membership thì tạo mới; nếu đang `left`/`removed` thì chuyển lại `active` và cập nhật `joinedAt`. Người đang `active` thì bỏ qua.
2. Đặt `lastReadMessageId = lastMessageId` hiện tại để người mới vào không thấy cả lịch sử là "chưa đọc".
3. Tạo một tin hệ thống `member_added` gom tất cả người được thêm trong lần đó.

Sau khi commit:
- `socketsJoin("conv:Y")` cho các socket của người mới.
- `conversation:new` tới `user:{id}` của người mới.
- `conversation:updated` và `message:new` tới `conv:Y`.

Người được thêm **thấy toàn bộ lịch sử** nhóm (giống Messenger).

### 9.3 Rời nhóm

Trong một transaction:
1. Membership chuyển `status = left`, ghi `leftAt`.
2. Nếu người rời là admin cuối cùng: người `active` có `joinedAt` sớm nhất được chuyển thành admin, kèm tin hệ thống `role_changed`.
3. Tạo tin hệ thống `member_left`.

Sau khi commit:
- Nếu người đó đang trong cuộc gọi của nhóm: rời cuộc gọi.
- `socketsLeave("conv:Y")`.
- `conversation:removed` tới mọi tab của người rời.
- `conversation:updated` và `message:new` tới những người còn lại.

Người đã rời không còn thấy hội thoại hay lịch sử. Họ có thể được thành viên khác thêm lại. Nhóm không còn ai thì vẫn giữ trong DB nhưng không hiện ở đâu.

Xóa thành viên (admin) cũng theo luồng trên, với `status = removed`, tin hệ thống `member_removed`, và kick khỏi room LiveKit.

### 9.4 Tin nhắn chờ

- Người nhận thấy hội thoại ở mục **Tin nhắn chờ** (`/requests`), không có badge, không có thông báo và không đổ chuông.
- Trong lúc chờ, người gửi **không** thấy trạng thái đã nhận/đã xem, online hay `lastActiveAt` của người nhận, và không gọi điện được.
- Người nhận có 3 lựa chọn:
  - **Chấp nhận**: `status` thành `active`, tạo tin hệ thống `request_accepted`, hội thoại chuyển sang hộp thư chính. Chấp nhận không đồng nghĩa với kết bạn.
  - **Xóa**: đặt `clearedBeforeMessageId`. Nếu người gửi nhắn tiếp, hội thoại lại xuất hiện trong mục chờ.
  - **Chặn**: tạo `UserBlock` và ẩn hội thoại.
- Người gửi bị giới hạn số hội thoại chờ mới mỗi ngày (ví dụ 20) để chống spam.

## 10. Lộ trình

Mỗi phase có thể dùng được độc lập và được merge riêng.

| Phase | Nội dung | Kết quả nhìn thấy được |
|---|---|---|
| **0. Nền tảng + DB mới** | Xóa DB cũ; migration runner + `001_init` (toàn bộ schema mới) + seed; cấu trúc module backend, service/repository, error middleware, zod, helper id (sửa lỗi so sánh chuỗi), UTC; viết lại các tính năng hiện có (đăng ký, bạn bè, hội thoại, tin nhắn) trên schema mới; xác thực socket bằng JWT, room `user:`/`conv:`, presence nhiều tab; config URL ở frontend | App làm được đúng những gì đang làm, trên nền mới; hết 2 lỗi đã biết; nhiều tab hoạt động đúng |
| **1. Lõi Messenger + thành viên nhóm** | Danh sách sắp xếp + unread; route `/t/:id`; layout 3 cột; gửi lạc quan + idempotency; đã gửi/đã xem; đang nhập; reply; reaction; nhiều ảnh/file; đồng bộ khi reconnect; **thêm thành viên, rời nhóm**, xóa thành viên, đổi tên/ảnh nhóm, tin hệ thống | Chat 1-1 và nhóm giống Messenger, quản lý được thành viên nhóm |
| **2. Tin nhắn và cá nhân hóa** | Sửa/thu hồi/gỡ tin; đổi role; mute, archive, xóa hội thoại phía mình; "đã nhận"; `lastActiveAt`; thông báo trình duyệt + badge | Trạng thái tin đầy đủ, cài đặt riêng cho từng hội thoại |
| **3. Tin nhắn chờ và an toàn** | Tin nhắn chờ (bỏ ràng buộc "chỉ bạn bè" cho chat 1-1); chặn; rate limit; tìm kiếm tin (Full-Text Search của SQL Server); thư viện media trong bảng thông tin; link preview | Nhắn tin với người lạ an toàn |
| **4. Gọi thoại/video** | Service LiveKit trong docker-compose; migration `002_calls`; gọi 1-1 (đổ chuông nhiều thiết bị, bận máy, hết giờ), sau đó gọi nhóm (banner tham gia, giới hạn người); webhook đối soát; thẻ lịch sử cuộc gọi trong chat | Gọi thoại/video 1-1 và nhóm |
| **5. Mở rộng** | Redis (Socket.IO adapter + presence); storage S3/MinIO + thumbnail; Web Push (kể cả báo cuộc gọi đến khi đã đóng tab); TURN/TLS cho production | Chạy nhiều instance, nhận thông báo khi không mở app |

Kiểm thử (đi kèm từ Phase 0):
- Test tích hợp cho service với SQL Server trong Docker: quyền, transaction, idempotency, máy trạng thái cuộc gọi.
- Test realtime bằng `socket.io-client`: 2 user, nhiều tab.
- Một vài test E2E Playwright cho luồng gửi tin/đã xem. Cuộc gọi dùng camera/mic giả của Chromium (`--use-fake-device-for-media-stream`).

## 11. Quyết định đã chốt

| # | Vấn đề | Quyết định |
|---|---|---|
| 1 | Nhắn tin với người chưa là bạn bè | **Có**, theo cơ chế tin nhắn chờ (mục 9.4), Phase 3 |
| 2 | Cơ sở dữ liệu | **Giữ SQL Server** |
| 3 | Gọi thoại/video | **Có**, cả 1-1 và nhóm (mục 6), Phase 4 |
| 4 | Dữ liệu hiện có | **Xóa DB, dựng lại từ đầu** (mục 3.4) |
| 5 | Đổi tên/ảnh nhóm | **Mọi thành viên** |
| 6 | Thêm thành viên / rời nhóm | **Có**, đưa lên Phase 1 (mục 9.2, 9.3) |

Các giả định do người thiết kế đề xuất, có thể điều chỉnh khi review:
- Dùng **LiveKit** (SFU tự host) thay vì WebRTC P2P tự viết.
- Gọi nhóm: tối đa 16 người bật video, 50 người tham gia; đổ chuông 45 giây.
- Nhóm tối đa 250 người; mọi thành viên được thêm người nhưng chỉ thêm được bạn bè của mình.
- Người mới vào nhóm thấy toàn bộ lịch sử.
- Sửa tin trong 15 phút.

## 12. Khác biệt khi triển khai

| Thiết kế | Triển khai | Lý do |
|---|---|---|
| Tìm kiếm tin bằng Full-Text Search | `LIKE` với collation không phân biệt dấu (`Latin1_General_100_CI_AI`) trong từng hội thoại | Image SQL Server trên Linux không có sẵn Full-Text Search; với quy mô local thì `LIKE` đủ nhanh |
| Danh sách tin dạng ảo (`react-virtuoso`) | Danh sách thường, tự giữ vị trí cuộn khi tải tin cũ (đo `scrollHeight`) | Mỗi trang 30 tin nên không cần danh sách ảo; bớt được một thư viện |
| Link preview | Chưa làm; link vẫn bấm được | Server phải tự tải URL do người dùng gửi (rủi ro SSRF), cần thiết kế riêng |
| Biệt danh thành viên | Có cột `nickname` nhưng chưa có giao diện | Ưu tiên các tính năng lõi |
| `GET /conversations?before=` | Cursor gồm `beforeAt` + `beforeId` (thời điểm hoạt động + id) | Sắp theo thời gian hoạt động nên cursor cần cả hai giá trị |
| Danh mục sự kiện mục 5.2 | Thêm `session:ready`, `friends:changed`, `conversation:refresh`, `message:hidden`, `me:updated` | Đồng bộ lại sau khi kết nối lại; làm mới khi quan hệ/chặn thay đổi; đồng bộ giữa các tab |
| Frontend gọi thẳng API | Vite proxy `/api` và `/socket.io` → cùng origin | Cookie gắn theo host (localhost và 127.0.0.1 là hai phiên riêng, tiện thử 2 tài khoản), không cần CORS |
| Thời gian đổ chuông 45 giây | Giữ nguyên, có thể đổi bằng `CALL_RING_TIMEOUT_MS` | Để test nhanh |
| Phase 5 | Chưa làm (Redis adapter, S3/MinIO, Web Push, TURN production) | Mục tiêu hiện tại là chạy tốt ở local |
