-- Script khởi tạo database cho môi trường dev (chạy tự động bởi service db-init trong docker-compose)
-- Chạy lại nhiều lần vẫn an toàn: chỉ tạo những gì chưa tồn tại

IF DB_ID('CHAT_REALTIME_APP') IS NULL
	CREATE DATABASE CHAT_REALTIME_APP;
GO

USE CHAT_REALTIME_APP;
GO

-- Tạo Table
IF OBJECT_ID('dbo.Users', 'U') IS NULL
CREATE TABLE Users(
	id BIGINT IDENTITY(1, 1) PRIMARY KEY,
	fullName NVARCHAR(50) NOT NULL,
	email NVARCHAR(50) NOT NULL UNIQUE,
	hashedPassword NVARCHAR(100) NOT NULL,
	profilePic VARCHAR(MAX) NULL DEFAULT(''),
	createdAt DATETIME NOT NULL DEFAULT GETDATE(),
	updatedAt DATETIME NOT NULL DEFAULT GETDATE()
);

IF OBJECT_ID('dbo.Friendship', 'U') IS NULL
CREATE TABLE Friendship (
	user1Id BIGINT NOT NULL,
	user2Id BIGINT NOT NULL,
	createdAt DATETIME NOT NULL DEFAULT GETDATE(),

	CHECK (user1Id < user2Id),
	CONSTRAINT PK_friendship PRIMARY KEY (user1Id, user2Id),
	CONSTRAINT FK_friendship_user1 FOREIGN KEY (user1Id) REFERENCES Users(id),
	CONSTRAINT FK_friendship_user2 FOREIGN KEY (user2Id) REFERENCES Users(id)
);

IF OBJECT_ID('dbo.FriendRequest', 'U') IS NULL
CREATE TABLE FriendRequest (
	id BIGINT IDENTITY(1, 1) PRIMARY KEY,
	senderId BIGINT NOT NULL,
	receiverId BIGINT NOT NULL,
	message NVARCHAR(300),
	createdAt DATETIME NOT NULL DEFAULT GETDATE(),

	CONSTRAINT FK_fr_sender FOREIGN KEY (senderId) REFERENCES Users(id),
	CONSTRAINT FK_fr_receiver FOREIGN KEY (receiverId) REFERENCES Users(id),
	CHECK(senderId <> receiverId)
);

IF OBJECT_ID('dbo.Conversation', 'U') IS NULL
CREATE TABLE Conversation (
	id BIGINT IDENTITY(1, 1) PRIMARY KEY,
	type VARCHAR(20) NOT NULL CHECK (type IN ('personal', 'group')),
	name NVARCHAR(100),
	creatorId BIGINT,
	createdAt DATETIME NOT NULL DEFAULT GETDATE(),
	groupPic VARCHAR(MAX) NULL DEFAULT(''),

	CONSTRAINT FK_converation_creator FOREIGN KEY (creatorId) REFERENCES Users(id)
);

IF OBJECT_ID('dbo.ConversationMember', 'U') IS NULL
CREATE TABLE ConversationMember (
	conversationId BIGINT NOT NULL,
	userId BIGINT NOT NULL,
	role VARCHAR(20) NOT NULL CHECK (role IN ('admin', 'member')),
	joinedAt DATETIME NOT NULL DEFAULT GETDATE(),

	CONSTRAINT PK_conversationMember PRIMARY KEY (conversationId, userId),
	CONSTRAINT FK_conversation_conversation FOREIGN KEY (conversationId) REFERENCES Conversation(id),
	CONSTRAINT FK_conversation_user FOREIGN KEY (userId) REFERENCES Users(id)
);

IF OBJECT_ID('dbo.Message', 'U') IS NULL
CREATE TABLE Message (
	id BIGINT IDENTITY(1, 1) PRIMARY KEY,
	conversationId BIGINT NOT NULL,
	senderId BIGINT NOT NULL,
	content NVARCHAR(MAX),
	image VARCHAR(MAX),
	createdAt DATETIME DEFAULT GETDATE(),
	isDeleted BIT DEFAULT 0,

	CHECK (NOT (content IS NULL AND image IS NULL)),
	CONSTRAINT FK_message_conversation FOREIGN KEY (conversationId) REFERENCES Conversation(id),
	CONSTRAINT FK_message_sender FOREIGN KEY (senderId) REFERENCES Users(id)
);

IF OBJECT_ID('dbo.ConversationRead', 'U') IS NULL
CREATE TABLE ConversationRead (
	conversationId BIGINT NOT NULL,
	userId BIGINT NOT NULL,
	lastReadAt DATETIME DEFAULT GETDATE(),

	CONSTRAINT PK_read PRIMARY KEY (conversationId, userId),
	CONSTRAINT FK_read_conversation FOREIGN KEY (conversationId) REFERENCES Conversation(id),
	CONSTRAINT FK_read_user FOREIGN KEY (userId) REFERENCES Users(id)
);
GO

-- Đánh INDEX cho các bảng
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'idx_friendRequest_receiver_status')
CREATE NONCLUSTERED INDEX idx_friendRequest_receiver_status
ON FriendRequest (receiverId, createdAt DESC)
INCLUDE (senderId);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'idx_friendRequest_sender')
CREATE NONCLUSTERED INDEX idx_friendRequest_sender
ON FriendRequest (senderId, createdAt DESC)
INCLUDE (receiverId);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'idx_conversationMember_user')
CREATE NONCLUSTERED INDEX idx_conversationMember_user
ON ConversationMember (userId)
INCLUDE (conversationId, role, joinedAt);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'idx_message_Message_created')
CREATE NONCLUSTERED INDEX idx_message_Message_created
ON Message (conversationId, createdAt DESC, id DESC)
INCLUDE (senderId, content, image, isDeleted);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'idx_conversationRead_user')
CREATE NONCLUSTERED INDEX idx_conversationRead_user
ON ConversationRead (userId)
INCLUDE (conversationId, lastReadAt);
GO

-- Tạo Trigger
CREATE OR ALTER TRIGGER updateTimestamp
ON dbo.Users
AFTER UPDATE
AS
BEGIN
	UPDATE Users
	SET updatedAt = GETDATE()
	WHERE id IN (SELECT id FROM inserted);
END;
GO
