-- Phase 4: gọi thoại/video (xem docs/MESSENGER_DESIGN.md mục 6)

CREATE TABLE Call (
	id BIGINT IDENTITY(1, 1) CONSTRAINT PK_Call PRIMARY KEY,
	conversationId BIGINT NOT NULL CONSTRAINT FK_Call_conversation REFERENCES Conversation(id),
	initiatorId BIGINT NOT NULL CONSTRAINT FK_Call_initiator REFERENCES Users(id),
	mediaType VARCHAR(10) NOT NULL CONSTRAINT CK_Call_mediaType CHECK (mediaType IN ('audio', 'video')),
	status VARCHAR(10) NOT NULL CONSTRAINT CK_Call_status CHECK (status IN ('ringing', 'ongoing', 'ended', 'missed', 'declined', 'cancelled')),
	roomName VARCHAR(80) NOT NULL CONSTRAINT UQ_Call_roomName UNIQUE,
	createdAt DATETIME2(3) NOT NULL CONSTRAINT DF_Call_createdAt DEFAULT SYSUTCDATETIME(),
	startedAt DATETIME2(3) NULL,
	endedAt DATETIME2(3) NULL
);
-- Mỗi hội thoại chỉ có tối đa một cuộc gọi đang diễn ra
CREATE UNIQUE INDEX UX_Call_activePerConversation ON Call (conversationId) WHERE status IN ('ringing', 'ongoing');
CREATE INDEX IX_Call_conversation ON Call (conversationId, status);

CREATE TABLE CallParticipant (
	callId BIGINT NOT NULL CONSTRAINT FK_CallParticipant_call REFERENCES Call(id),
	userId BIGINT NOT NULL CONSTRAINT FK_CallParticipant_user REFERENCES Users(id),
	status VARCHAR(10) NOT NULL CONSTRAINT CK_CallParticipant_status CHECK (status IN ('invited', 'joined', 'left', 'declined', 'missed')),
	joinedAt DATETIME2(3) NULL,
	leftAt DATETIME2(3) NULL,
	CONSTRAINT PK_CallParticipant PRIMARY KEY (callId, userId)
);
CREATE INDEX IX_CallParticipant_user ON CallParticipant (userId, status);
