-- SonChat: schema khởi tạo (xem docs/MESSENGER_DESIGN.md mục 3)
-- Quy ước: thời gian lưu UTC (DATETIME2 + SYSUTCDATETIME), con trỏ tin nhắn mặc định 0 = "chưa có"

CREATE TABLE Users (
	id BIGINT IDENTITY(1, 1) CONSTRAINT PK_Users PRIMARY KEY,
	fullName NVARCHAR(60) NOT NULL,
	email NVARCHAR(120) NOT NULL CONSTRAINT UQ_Users_email UNIQUE,
	hashedPassword NVARCHAR(100) NOT NULL,
	avatarUrl NVARCHAR(300) NULL,
	lastActiveAt DATETIME2(3) NULL,
	createdAt DATETIME2(3) NOT NULL CONSTRAINT DF_Users_createdAt DEFAULT SYSUTCDATETIME(),
	updatedAt DATETIME2(3) NOT NULL CONSTRAINT DF_Users_updatedAt DEFAULT SYSUTCDATETIME()
);

CREATE TABLE Friendship (
	user1Id BIGINT NOT NULL CONSTRAINT FK_Friendship_user1 REFERENCES Users(id),
	user2Id BIGINT NOT NULL CONSTRAINT FK_Friendship_user2 REFERENCES Users(id),
	createdAt DATETIME2(3) NOT NULL CONSTRAINT DF_Friendship_createdAt DEFAULT SYSUTCDATETIME(),
	CONSTRAINT PK_Friendship PRIMARY KEY (user1Id, user2Id),
	CONSTRAINT CK_Friendship_order CHECK (user1Id < user2Id)
);
CREATE INDEX IX_Friendship_user2 ON Friendship (user2Id) INCLUDE (user1Id);

CREATE TABLE FriendRequest (
	id BIGINT IDENTITY(1, 1) CONSTRAINT PK_FriendRequest PRIMARY KEY,
	senderId BIGINT NOT NULL CONSTRAINT FK_FriendRequest_sender REFERENCES Users(id),
	receiverId BIGINT NOT NULL CONSTRAINT FK_FriendRequest_receiver REFERENCES Users(id),
	message NVARCHAR(300) NULL,
	createdAt DATETIME2(3) NOT NULL CONSTRAINT DF_FriendRequest_createdAt DEFAULT SYSUTCDATETIME(),
	CONSTRAINT UQ_FriendRequest_pair UNIQUE (senderId, receiverId),
	CONSTRAINT CK_FriendRequest_self CHECK (senderId <> receiverId)
);
CREATE INDEX IX_FriendRequest_receiver ON FriendRequest (receiverId, createdAt DESC);

CREATE TABLE UserBlock (
	blockerId BIGINT NOT NULL CONSTRAINT FK_UserBlock_blocker REFERENCES Users(id),
	blockedId BIGINT NOT NULL CONSTRAINT FK_UserBlock_blocked REFERENCES Users(id),
	createdAt DATETIME2(3) NOT NULL CONSTRAINT DF_UserBlock_createdAt DEFAULT SYSUTCDATETIME(),
	CONSTRAINT PK_UserBlock PRIMARY KEY (blockerId, blockedId),
	CONSTRAINT CK_UserBlock_self CHECK (blockerId <> blockedId)
);
CREATE INDEX IX_UserBlock_blocked ON UserBlock (blockedId);

CREATE TABLE Conversation (
	id BIGINT IDENTITY(1, 1) CONSTRAINT PK_Conversation PRIMARY KEY,
	type VARCHAR(10) NOT NULL CONSTRAINT CK_Conversation_type CHECK (type IN ('personal', 'group')),
	name NVARCHAR(100) NULL,
	avatarUrl NVARCHAR(300) NULL,
	creatorId BIGINT NULL CONSTRAINT FK_Conversation_creator REFERENCES Users(id),
	-- "<idNhỏ>:<idLớn>" cho chat 1-1, đảm bảo mỗi cặp chỉ có một hội thoại
	personalKey VARCHAR(41) NULL,
	lastMessageId BIGINT NULL,
	lastMessageAt DATETIME2(3) NULL,
	createdAt DATETIME2(3) NOT NULL CONSTRAINT DF_Conversation_createdAt DEFAULT SYSUTCDATETIME()
);
CREATE UNIQUE INDEX UX_Conversation_personalKey ON Conversation (personalKey) WHERE personalKey IS NOT NULL;
CREATE INDEX IX_Conversation_lastMessageAt ON Conversation (lastMessageAt DESC);

CREATE TABLE ConversationMember (
	conversationId BIGINT NOT NULL CONSTRAINT FK_ConversationMember_conversation REFERENCES Conversation(id),
	userId BIGINT NOT NULL CONSTRAINT FK_ConversationMember_user REFERENCES Users(id),
	role VARCHAR(10) NOT NULL CONSTRAINT CK_ConversationMember_role CHECK (role IN ('admin', 'member')),
	status VARCHAR(10) NOT NULL CONSTRAINT CK_ConversationMember_status CHECK (status IN ('active', 'request', 'left', 'removed')),
	nickname NVARCHAR(60) NULL,
	lastReadMessageId BIGINT NOT NULL CONSTRAINT DF_ConversationMember_lastRead DEFAULT 0,
	lastDeliveredMessageId BIGINT NOT NULL CONSTRAINT DF_ConversationMember_lastDelivered DEFAULT 0,
	clearedBeforeMessageId BIGINT NOT NULL CONSTRAINT DF_ConversationMember_cleared DEFAULT 0,
	mutedUntil DATETIME2(3) NULL,
	archivedAt DATETIME2(3) NULL,
	joinedAt DATETIME2(3) NOT NULL CONSTRAINT DF_ConversationMember_joinedAt DEFAULT SYSUTCDATETIME(),
	leftAt DATETIME2(3) NULL,
	CONSTRAINT PK_ConversationMember PRIMARY KEY (conversationId, userId)
);
CREATE INDEX IX_ConversationMember_user ON ConversationMember (userId, status)
	INCLUDE (lastReadMessageId, clearedBeforeMessageId, mutedUntil, archivedAt);

CREATE TABLE Message (
	id BIGINT IDENTITY(1, 1) CONSTRAINT PK_Message PRIMARY KEY,
	conversationId BIGINT NOT NULL CONSTRAINT FK_Message_conversation REFERENCES Conversation(id),
	senderId BIGINT NOT NULL CONSTRAINT FK_Message_sender REFERENCES Users(id),
	clientMessageId UNIQUEIDENTIFIER NULL,
	type VARCHAR(10) NOT NULL CONSTRAINT CK_Message_type CHECK (type IN ('text', 'media', 'file', 'system')),
	content NVARCHAR(MAX) NULL,
	systemPayload NVARCHAR(MAX) NULL,
	replyToMessageId BIGINT NULL CONSTRAINT FK_Message_replyTo REFERENCES Message(id),
	createdAt DATETIME2(3) NOT NULL CONSTRAINT DF_Message_createdAt DEFAULT SYSUTCDATETIME(),
	editedAt DATETIME2(3) NULL,
	deletedAt DATETIME2(3) NULL
);
CREATE INDEX IX_Message_conversation ON Message (conversationId, id DESC) INCLUDE (senderId, type, deletedAt);
CREATE UNIQUE INDEX UX_Message_clientId ON Message (senderId, clientMessageId) WHERE clientMessageId IS NOT NULL;

CREATE TABLE MessageAttachment (
	id BIGINT IDENTITY(1, 1) CONSTRAINT PK_MessageAttachment PRIMARY KEY,
	messageId BIGINT NULL CONSTRAINT FK_MessageAttachment_message REFERENCES Message(id),
	conversationId BIGINT NULL CONSTRAINT FK_MessageAttachment_conversation REFERENCES Conversation(id),
	uploaderId BIGINT NOT NULL CONSTRAINT FK_MessageAttachment_uploader REFERENCES Users(id),
	kind VARCHAR(10) NOT NULL CONSTRAINT CK_MessageAttachment_kind CHECK (kind IN ('image', 'video', 'audio', 'file')),
	storageKey NVARCHAR(300) NOT NULL,
	mimeType VARCHAR(150) NOT NULL,
	sizeBytes BIGINT NOT NULL,
	width INT NULL,
	height INT NULL,
	originalName NVARCHAR(260) NOT NULL,
	createdAt DATETIME2(3) NOT NULL CONSTRAINT DF_MessageAttachment_createdAt DEFAULT SYSUTCDATETIME()
);
CREATE INDEX IX_MessageAttachment_message ON MessageAttachment (messageId);
CREATE INDEX IX_MessageAttachment_conversation ON MessageAttachment (conversationId, kind, id DESC);

CREATE TABLE MessageReaction (
	messageId BIGINT NOT NULL CONSTRAINT FK_MessageReaction_message REFERENCES Message(id),
	userId BIGINT NOT NULL CONSTRAINT FK_MessageReaction_user REFERENCES Users(id),
	emoji NVARCHAR(16) NOT NULL,
	createdAt DATETIME2(3) NOT NULL CONSTRAINT DF_MessageReaction_createdAt DEFAULT SYSUTCDATETIME(),
	CONSTRAINT PK_MessageReaction PRIMARY KEY (messageId, userId)
);

CREATE TABLE MessageHidden (
	messageId BIGINT NOT NULL CONSTRAINT FK_MessageHidden_message REFERENCES Message(id),
	userId BIGINT NOT NULL CONSTRAINT FK_MessageHidden_user REFERENCES Users(id),
	createdAt DATETIME2(3) NOT NULL CONSTRAINT DF_MessageHidden_createdAt DEFAULT SYSUTCDATETIME(),
	CONSTRAINT PK_MessageHidden PRIMARY KEY (userId, messageId)
);
