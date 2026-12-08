import { useEffect, useState } from 'react';
import {
  LiveKitRoom, MediaDeviceMenu, RoomAudioRenderer, VideoTrack, useConnectionState, useIsMuted, useIsSpeaking,
  useLocalParticipant, useRemoteParticipants, useTracks,
} from '@livekit/components-react';
import { ConnectionState, Track } from 'livekit-client';
import '@livekit/components-styles';
import { ChevronDown, Maximize2, Mic, MicOff, Minimize2, PhoneOff, Video, VideoOff } from 'lucide-react';
import toast from 'react-hot-toast';
import { Avatar } from '../../components/ui/Avatar.jsx';
import { conversationTitle, otherMembers } from '../../lib/conversation.js';
import { formatDuration } from '../../lib/format.js';
import { useAuth } from '../../stores/authStore.js';
import { useCalls } from '../../stores/callStore.js';
import { useConversations } from '../../stores/conversationsStore.js';
import { playRingback } from './ringtone.js';
import styles from './Calls.module.css';

const parseMeta = (participant) => {
  try {
    return JSON.parse(participant.metadata || '{}');
  } catch {
    return {};
  }
};

function useElapsed(startedAt) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!startedAt) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [startedAt]);
  return startedAt ? Math.max(0, (now - new Date(startedAt).getTime()) / 1000) : 0;
}

// Một ô người tham gia: video nếu đang bật camera, ngược lại là avatar; viền sáng khi đang nói
function Tile({ trackRef }) {
  const participant = trackRef.participant;
  const speaking = useIsSpeaking(participant);
  const micMuted = useIsMuted({ participant, source: Track.Source.Microphone });
  const cameraOn = trackRef.publication && !trackRef.publication.isMuted && trackRef.publication.track;
  const meta = parseMeta(participant);
  const user = { id: participant.identity, fullName: participant.name || 'Thành viên', avatarUrl: meta.avatarUrl };

  return (
    <div className={`${styles.tile} ${speaking ? styles.speaking : ''}`}>
      {cameraOn ? (
        <VideoTrack trackRef={trackRef} className={`${styles.video} ${participant.isLocal ? styles.mirror : ''}`} />
      ) : (
        <div className={styles.avatarStage}>
          <Avatar user={user} size={96} />
        </div>
      )}
      <span className={styles.nameTag}>
        {micMuted && <MicOff size={13} />}
        {participant.isLocal ? 'Bạn' : user.fullName}
      </span>
    </div>
  );
}

function Controls({ onHangup }) {
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled } = useLocalParticipant();
  const toggle = async (fn, label) => {
    try {
      await fn();
    } catch {
      toast.error(`Không bật được ${label}. Hãy kiểm tra quyền truy cập của trình duyệt.`);
    }
  };
  return (
    <div className={styles.controls}>
      <div className={styles.controlGroup}>
        <button
          className={`${styles.ctrl} ${!isMicrophoneEnabled ? styles.ctrlOff : ''}`}
          onClick={() => toggle(() => localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled), 'micro')}
          aria-label={isMicrophoneEnabled ? 'Tắt micro' : 'Bật micro'}
          title={isMicrophoneEnabled ? 'Tắt micro' : 'Bật micro'}
        >
          {isMicrophoneEnabled ? <Mic size={22} /> : <MicOff size={22} />}
        </button>
        <MediaDeviceMenu kind="audioinput" className={styles.deviceMenu} title="Chọn micro">
          <ChevronDown size={14} />
        </MediaDeviceMenu>
      </div>
      <div className={styles.controlGroup}>
        <button
          className={`${styles.ctrl} ${!isCameraEnabled ? styles.ctrlOff : ''}`}
          onClick={() => toggle(() => localParticipant.setCameraEnabled(!isCameraEnabled), 'camera')}
          aria-label={isCameraEnabled ? 'Tắt camera' : 'Bật camera'}
          title={isCameraEnabled ? 'Tắt camera' : 'Bật camera'}
        >
          {isCameraEnabled ? <Video size={22} /> : <VideoOff size={22} />}
        </button>
        <MediaDeviceMenu kind="videoinput" className={styles.deviceMenu} title="Chọn camera">
          <ChevronDown size={14} />
        </MediaDeviceMenu>
      </div>
      <button className={`${styles.ctrl} ${styles.hangup}`} onClick={onHangup} aria-label="Kết thúc cuộc gọi" title="Kết thúc cuộc gọi">
        <PhoneOff size={24} />
      </button>
    </div>
  );
}

function Stage({ current, conversation }) {
  const me = useAuth((s) => s.user);
  const remotes = useRemoteParticipants();
  const connection = useConnectionState();
  const tracks = useTracks([{ source: Track.Source.Camera, withPlaceholder: true }], { onlySubscribed: false });
  const elapsed = useElapsed(current.call.startedAt);
  const waiting = remotes.length === 0;
  const title = conversation ? conversationTitle(conversation, me.id) : 'Cuộc gọi';
  const others = conversation ? otherMembers(conversation, me.id) : [];
  const minimized = current.minimized;

  // Chuông chờ khi đang gọi đi và chưa ai bắt máy
  useEffect(() => {
    if (!waiting || current.call.status !== 'ringing' || connection !== ConnectionState.Connected) return;
    return playRingback();
  }, [waiting, current.call.status, connection]);

  const status =
    connection === ConnectionState.Connecting
      ? 'Đang kết nối…'
      : connection === ConnectionState.Reconnecting
        ? 'Đang kết nối lại…'
        : waiting
          ? current.call.status === 'ringing'
            ? 'Đang đổ chuông…'
            : 'Đang chờ người khác tham gia…'
          : formatDuration(elapsed);

  const hangup = () => useCalls.getState().hangup();
  const count = Math.max(tracks.length, 1);

  return (
    <>
      <header className={styles.top}>
        <div>
          <strong>{title}</strong>
          <span>{status}</span>
        </div>
        <button className={styles.topBtn} onClick={() => useCalls.getState().toggleMinimized()} aria-label={minimized ? 'Phóng to' : 'Thu nhỏ'}>
          {minimized ? <Maximize2 size={18} /> : <Minimize2 size={18} />}
        </button>
      </header>

      {waiting && !minimized ? (
        <div className={styles.waiting}>
          <div className={styles.pulse}>
            {others[0] ? <Avatar user={others[0]} size={120} /> : <Avatar user={me} size={120} />}
          </div>
          <h2>{title}</h2>
          <p>{status}</p>
          {tracks[0] && (
            <div className={styles.selfPreview}>
              <Tile trackRef={tracks.find((t) => t.participant.isLocal) ?? tracks[0]} />
            </div>
          )}
        </div>
      ) : (
        <div className={styles.grid} data-count={Math.min(count, 9)}>
          {(minimized ? tracks.filter((t) => !t.participant.isLocal).slice(0, 1) : tracks).map((trackRef) => (
            <Tile key={`${trackRef.participant.identity}-${trackRef.source}`} trackRef={trackRef} />
          ))}
        </div>
      )}

      <Controls onHangup={hangup} />
    </>
  );
}

export function CallRoom({ current }) {
  const conversation = useConversations((s) => s.byId[current.call.conversationId]);
  const video = current.call.mediaType === 'video';

  return (
    <div className={`${styles.room} ${current.minimized ? styles.minimized : ''}`} data-lk-theme="default">
      <LiveKitRoom
        serverUrl={current.livekitUrl}
        token={current.token}
        connect
        audio
        video={video}
        options={{ adaptiveStream: true, dynacast: true }}
        onDisconnected={() => {
          // Bị ngắt không do mình bấm kết thúc (mất mạng lâu, bị xóa khỏi nhóm) → rời cuộc gọi
          if (useCalls.getState().current?.call.id === current.call.id) useCalls.getState().hangup();
        }}
        onError={(error) => toast.error(`Lỗi kết nối cuộc gọi: ${error.message}`)}
        onMediaDeviceFailure={() => toast.error('Không truy cập được micro/camera. Hãy cấp quyền cho trình duyệt.')}
        className={styles.lkRoom}
      >
        <Stage current={current} conversation={conversation} />
        <RoomAudioRenderer />
      </LiveKitRoom>
    </div>
  );
}
