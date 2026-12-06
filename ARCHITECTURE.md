# Kiến trúc dự án Chat Realtime App

Ứng dụng nhắn tin thời gian thực: đăng ký/đăng nhập, kết bạn, chat 1-1 và chat nhóm, gửi ảnh, hiển thị trạng thái online.

## 1. Tổng quan

```mermaid
flowchart LR
    subgraph Browser
        FE["Frontend SPA<br/>React 19 + Vite<br/>Zustand stores"]
    end

    subgraph Backend["Backend (Node.js, 1 process)"]
        HTTP["Express 5<br/>REST API /api/*"]
        WS["Socket.IO server"]
        UP[("public/uploads<br/>ảnh trên đĩa")]
    end

    DB[("SQL Server 2022<br/>CHAT_REALTIME_APP")]

    FE -- "HTTP + cookie jwt<br/>(axios, withCredentials)" --> HTTP
    FE -- "WebSocket<br/>(query: userId)" --> WS
    FE -- "GET /uploads/*" --> UP
    HTTP -- "mssql (tedious)" --> DB
    WS -- "lấy danh sách conversation để join room" --> DB
    HTTP -- "io.emit sau khi ghi DB" --> WS
    HTTP -- "multer ghi file" --> UP
```

| Thành phần | Công nghệ | Cổng dev |
|---|---|---|
| Frontend | React 19, Vite 7, React Router 7, Zustand 5, axios, socket.io-client, CSS Modules, lucide-react, react-hot-toast | 5173 |
| Backend | Node.js (ESM), Express 5, Socket.IO 4, mssql, jsonwebtoken, bcryptjs, multer, cookie-parser, cors | 5000 |
| Database | Microsoft SQL Server 2022 | 1433 |

Backend là một **monolith**: REST API và Socket.IO chạy chung một HTTP server (`backend/src/lib/socket.js` tạo `app` và `server`, `server.js` gắn route rồi `server.listen`).

## 2. Cấu trúc thư mục

```
chat-realtime-app/
├── docker-compose.yml          # db, db-init, backend, frontend (môi trường dev)
├── backend/
│   ├── Dockerfile
│   ├── db/init.sql             # script tạo DB idempotent (dùng bởi db-init)
│   └── src/
│       ├── server.js           # entry: middleware, mount routes, listen
│       ├── routes/             # định nghĩa endpoint → controller
│       ├── controllers/        # validate input, nghiệp vụ, emit socket
│       ├── models/             # truy vấn SQL thuần (mssql), mỗi bảng/nhóm một object
│       ├── middlewares/        # checkToken, checkConversationPermission, upload (multer)
│       └── lib/
│           ├── database.js     # connection pool singleton (getConnection)
│           ├── socket.js       # Express app + HTTP server + Socket.IO + onlineUsers
│           ├── utils.js        # generateToken → set cookie jwt
│           ├── cloudinary.js   # còn sót lại, không còn dùng để upload
│           └── setupDB.sql     # file SQL nháp (có DROP, SELECT thử) – không dùng để chạy tự động
└── frontend/
    ├── Dockerfile
    ├── vite.config.js
    └── src/
        ├── main.jsx            # BrowserRouter + App
        ├── App.jsx             # checkAuth, connect socket, định tuyến
        ├── pages/              # ChatPage, ProfilePage, SignIn/SignUp, Loading, NotFound
        ├── components/         # UI con + *.module.css
        ├── stores/             # useAuthStore, useChatStore, useFriendStore, useSocketStore
        └── lib/                # axios instance, getImageURL, formatDateTime
```

## 3. Backend

### 3.1 Phân lớp

```
Request → [cors, json, cookieParser] → [checkToken] → route → [multer / checkConversationPermission] → controller → model → SQL Server
                                                                                                          └→ io.emit (Socket.IO)
```

- **Routes** chỉ ánh xạ URL sang controller và gắn middleware riêng của route.
- **Controllers** validate input, kiểm tra quyền nghiệp vụ (ví dụ chỉ chat với bạn bè), gọi model, rồi phát sự kiện realtime.
- **Models** là các object chứa hàm `async`, viết SQL thuần với tham số (`.input(...)`), không dùng ORM. Một số truy vấn dùng `FOR JSON PATH` để trả về dữ liệu lồng nhau (members, lastMessage) trong một lần gọi.
- **Kết nối DB**: `getConnection()` tạo pool một lần (`sql.connect`) rồi tái sử dụng.

### 3.2 Xác thực

- Đăng ký/đăng nhập: mật khẩu băm bằng bcrypt (salt 10). Thành công thì `generateToken` ký JWT `{ id }`, hạn 1 ngày, đặt vào cookie `jwt` (`httpOnly`, `sameSite: strict`, `secure` khi `NODE_ENV !== "development"`).
- `checkToken` đọc cookie, verify JWT, nạp user từ DB vào `req.user`.
- Trong `server.js`, `/api/auth` được mount **trước** `app.use(checkToken)`; mọi route sau đó (kể cả `/uploads`) đều yêu cầu đăng nhập. Riêng `check-auth` và `update-profile` gắn `checkToken` trực tiếp trên route.

### 3.3 REST API

| Method | Endpoint | Mô tả |
|---|---|---|
| POST | `/api/auth/signup` | Đăng ký, set cookie |
| POST | `/api/auth/signin` | Đăng nhập, set cookie |
| POST | `/api/auth/signout` | Xóa cookie |
| GET | `/api/auth/check-auth` | Trả user hiện tại (gọi khi reload trang) |
| PUT | `/api/auth/update-profile` | Upload ảnh đại diện (`multipart`, field `profilePic`) |
| GET | `/api/users/search?q=` | Tìm user theo tên |
| GET | `/api/friends` | Danh sách bạn bè |
| GET | `/api/friend-requests` | `{ sent, received }` |
| POST | `/api/friend-requests` | Gửi lời mời `{ receiverId, message }` |
| POST | `/api/friend-requests/:id/accept` | Chấp nhận (tạo Friendship + xóa request trong 1 transaction) |
| POST | `/api/friend-requests/:id/decline` | Từ chối (xóa request) |
| GET | `/api/conversations` | Danh sách hội thoại kèm `members` và `lastMessage` |
| POST | `/api/conversations/personal` | Tạo chat 1-1 `{ memberId, type: "personal" }` (trả về hội thoại cũ nếu đã có) |
| POST | `/api/conversations/group` | Tạo nhóm (`multipart`: `name`, `type: "group"`, `memberIds[]` ≥ 2, `groupPic`) |
| GET | `/api/messages/:conversationId?cursor=&limit=` | Lấy tin nhắn, phân trang theo cursor |
| POST | `/api/messages` | Gửi tin (`multipart`: `conversationId`, `content`, `image`) |
| GET | `/uploads/:file` | File ảnh tĩnh (cần cookie đăng nhập) |

Ràng buộc nghiệp vụ chính:
- Chỉ được tạo hội thoại với **bạn bè** (`Friendship.checkFriendship`).
- Gửi/đọc tin nhắn phải là **thành viên** hội thoại (`checkConversationPermission`).
- Người tạo nhóm có `role = 'admin'`, các thành viên khác là `member`.

### 3.4 Phân trang tin nhắn

Phân trang bằng **keyset (cursor = id tin nhắn)**:
- Lần đầu: `SELECT TOP(@limit) ... ORDER BY id DESC`.
- Các lần sau: thêm điều kiện `id < @cursor`.
- Server đảo mảng thành thứ tự cũ → mới, trả về `nextCursor` = id nhỏ nhất và `hasMore = (số bản ghi == limit)`.
- Index `idx_message_Message_created (conversationId, createdAt DESC, id DESC)` hỗ trợ truy vấn này.

### 3.5 Upload ảnh

- `multer.diskStorage` ghi vào `backend/public/uploads/`, tên file `<field>-<timestamp>-<random><ext>`.
- Giới hạn 2MB, chỉ nhận MIME `image/*`.
- DB chỉ lưu đường dẫn tương đối `/uploads/...`; frontend ghép thêm `http://localhost:5000` (`lib/getImageURL.js`).
- Không còn dùng Cloudinary (commit `5a7e6cd`), nhưng `lib/cloudinary.js` và dependency vẫn còn.

## 4. Realtime (Socket.IO)

```mermaid
sequenceDiagram
    participant A as Client A
    participant S as Backend
    participant DB as SQL Server
    participant B as Client B

    A->>S: connect (query.userId)
    S->>S: onlineUsers.set(userId, socket.id)
    S-->>A: online-users [ids] (broadcast to all)
    S->>DB: getConversationIds(userId)
    S->>S: socket.join(room = conversationId) for each

    A->>S: POST /api/messages
    S->>DB: INSERT Message
    S-->>A: 200 message (HTTP)
    S-->>B: new-message (room conversationId)
    Note over A: Client bỏ qua new-message do chính mình gửi
```

| Sự kiện | Hướng | Payload | Xử lý |
|---|---|---|---|
| `online-users` | server → tất cả | `userId[]` | `useSocketStore.onlineUsers` |
| `new-message` | server → room `conversationId` | message | `useChatStore.updateMessage`: cập nhật `lastMessage`; thêm vào `messages` nếu đang mở hội thoại đó |
| `new-conversation` | server → socket của từng thành viên | conversation | `useChatStore.updateConversation`, sau đó client emit `join-conversation` |
| `join-conversation` | client → server | `conversationId` | `socket.join(room)` |

Trạng thái online nằm trong `Map<userId, socketId>` **trong bộ nhớ của process**.

## 5. Cơ sở dữ liệu

```mermaid
erDiagram
    Users ||--o{ FriendRequest : "sender / receiver"
    Users ||--o{ Friendship : "user1 / user2"
    Users ||--o{ Conversation : "creator"
    Users ||--o{ ConversationMember : ""
    Conversation ||--o{ ConversationMember : ""
    Conversation ||--o{ Message : ""
    Users ||--o{ Message : "sender"
    Conversation ||--o{ ConversationRead : ""
    Users ||--o{ ConversationRead : ""

    Users { bigint id PK
        nvarchar fullName
        nvarchar email UK
        nvarchar hashedPassword
        varchar profilePic
        datetime createdAt
        datetime updatedAt }
    Friendship { bigint user1Id PK
        bigint user2Id PK
        datetime createdAt }
    FriendRequest { bigint id PK
        bigint senderId
        bigint receiverId
        nvarchar message
        datetime createdAt }
    Conversation { bigint id PK
        varchar type "personal | group"
        nvarchar name
        bigint creatorId
        varchar groupPic
        datetime createdAt }
    ConversationMember { bigint conversationId PK
        bigint userId PK
        varchar role "admin | member"
        datetime joinedAt }
    Message { bigint id PK
        bigint conversationId
        bigint senderId
        nvarchar content
        varchar image
        bit isDeleted
        datetime createdAt }
    ConversationRead { bigint conversationId PK
        bigint userId PK
        datetime lastReadAt }
```

Một số quy ước:
- `Friendship` lưu mỗi cặp **một lần** với `CHECK (user1Id < user2Id)`, nên code phải sắp xếp hai id trước khi ghi hoặc tra cứu.
- `Message` bắt buộc có `content` hoặc `image` (CHECK). `isDeleted` dùng cho xóa mềm (truy vấn đã lọc `isDeleted = 0`, chưa có API xóa).
- `ConversationRead` được tạo khi thêm thành viên. Phía API chưa dùng tới (chưa có tính năng tin chưa đọc).
- Trigger `updateTimestamp` cập nhật `Users.updatedAt` sau mỗi UPDATE.
- Schema chuẩn để khởi tạo nằm ở `backend/db/init.sql`.

## 6. Frontend

### 6.1 Định tuyến (`App.jsx`)

| Path | Trang | Điều kiện |
|---|---|---|
| `/` | `ChatPage` | cần đăng nhập |
| `/profile` | `ProfilePage` | cần đăng nhập |
| `/signin`, `/signup` | `SignInPage`, `SignUpPage` | chỉ khi chưa đăng nhập |
| `/*` | `NotFoundPage` | — |

Khi app khởi động, `checkAuth()` gọi `/auth/check-auth` (trong lúc chờ thì hiện `LoadingPage`). Khi có `authUser`, app gọi `connectSocket()`; khi unmount hoặc đăng xuất thì `disconnectSocket()`.

### 6.2 Cây component

```
ChatPage
├── NavBar
├── ChatSideBar ── Section ── ConversationItem
├── ChatWindow
│   ├── ChatHeader
│   ├── MessageList ── Message
│   └── ChatInput
├── PersonalConversationModal
└── GroupConversationModal

ProfilePage
├── NavBar
├── FriendTabs
├── Friends
├── FriendRequests
└── FriendSearch
```

### 6.3 Quản lý state (Zustand)

| Store | Trách nhiệm |
|---|---|
| `useAuthStore` | `authUser`; signup, signin, signout, checkAuth, updateProfile |
| `useChatStore` | `conversations`, `selectedConversation`, `messages` + cursor/hasMore; tạo hội thoại, gửi/tải tin, xử lý sự kiện socket |
| `useFriendStore` | bạn bè, lời mời, tìm kiếm user, gửi/chấp nhận/từ chối lời mời |
| `useSocketStore` | kết nối Socket.IO, `onlineUsers`, đăng ký listener rồi chuyển sự kiện sang `useChatStore` |

Các store gọi API qua `lib/axios.js` (`baseURL = http://localhost:5000/api` ở chế độ development, `/api` ở production, `withCredentials: true`). Lỗi được hiển thị bằng toast từ `error.response.data.message`.

## 7. Môi trường dev

```
docker compose up -d --build
```

| Service | Vai trò |
|---|---|
| `db` | SQL Server 2022, volume `mssql-data` |
| `db-init` | Chạy `backend/db/init.sql` bằng `sqlcmd` rồi thoát |
| `backend` | `npm run dev` (nodemon), mount source, polling để hot reload trên Windows |
| `frontend` | `vite --host 0.0.0.0`, mount source, `VITE_USE_POLLING=true` |

Biến môi trường của backend (xem `backend/.env.example`): `NODE_ENV`, `PORT`, `CLIENT_URL`, `JWT_SECRET`, `DB_SERVER`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`.

## 8. Hạn chế và nợ kỹ thuật đã biết

**Bảo mật**
- Socket.IO xác định người dùng qua `handshake.query.userId` mà **không xác thực JWT**, nên client có thể tự khai `userId` bất kỳ để nhận `new-conversation` và join room của người khác.

**Khả năng mở rộng**
- `onlineUsers` chỉ lưu **một socket cho mỗi user**: mở nhiều tab thì tab sau ghi đè tab trước, và đóng một tab sẽ làm user bị coi là offline.
- `onlineUsers` lưu trong bộ nhớ một process, nên không chạy được nhiều instance nếu chưa có Redis adapter.

**Lỗi tiềm ẩn**
- So sánh id để sắp xếp `user1Id < user2Id` có chỗ so sánh **chuỗi** chứ không phải số. `acceptFriendRequest` dùng `.toString()`, còn `memberIds` gửi qua FormData cũng là chuỗi. Khi hai id khác số chữ số (ví dụ `"9"` và `"10"`), kết quả sắp xếp sai và vi phạm `CHECK`, hoặc kiểm tra quan hệ bạn bè trả về sai.
- Tạo hội thoại (tạo `Conversation` rồi thêm từng thành viên) chạy nhiều truy vấn riêng lẻ, không nằm trong một transaction.

**Cấu hình và code thừa**
- URL `http://localhost:5000` bị gắn cứng trong `getImageURL.js` và `useSocketStore.js`; cần đưa ra biến môi trường trước khi deploy.
- Ảnh lưu trên đĩa local của backend, nên khi chạy nhiều instance cần lưu trữ dùng chung.
- Code còn sót: `lib/cloudinary.js`, `Conversation.updateLastReadAt`, `Users.getAll`, `Friendship.delete` chưa được dùng.
- Dự án chưa có test tự động.
