import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { api } from '../../api/client.js';
import { Modal } from '../../components/ui/Modal.jsx';
import { conversationPath } from '../../lib/conversation.js';
import { useConversations } from '../../stores/conversationsStore.js';
import { UserPicker } from './UserPicker.jsx';

// Chọn 1 người → chat 1-1; chọn từ 2 người → tạo nhóm
export function NewChatDialog({ open, onClose }) {
  const navigate = useNavigate();
  const [selected, setSelected] = useState([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const isGroup = selected.length >= 2;
  const hasStranger = isGroup && selected.some((u) => u.relationship !== 'friend');

  const close = () => {
    setSelected([]);
    setName('');
    onClose();
  };

  const submit = async () => {
    setBusy(true);
    try {
      const conversation = isGroup
        ? await api.createGroup({ name: name.trim(), memberIds: selected.map((u) => u.id) })
        : await api.openPersonal(selected[0].id);
      useConversations.getState().upsert(conversation);
      close();
      navigate(conversationPath(conversation));
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title="Tin nhắn mới"
      width={480}
      footer={
        <>
          <button className="btn btn-secondary" onClick={close}>
            Hủy
          </button>
          <button className="btn btn-primary" onClick={submit} disabled={busy || selected.length === 0 || hasStranger}>
            {isGroup ? `Tạo nhóm (${selected.length + 1})` : 'Nhắn tin'}
          </button>
        </>
      }
    >
      {isGroup && (
        <div className="field" style={{ marginBottom: 12 }}>
          <label htmlFor="group-name">Tên nhóm (không bắt buộc)</label>
          <input id="group-name" className="input" maxLength={100} placeholder="Ví dụ: Team dự án 🚀" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
      )}
      {hasStranger && <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>Nhóm chỉ gồm bạn bè. Hãy bỏ chọn người chưa là bạn bè.</p>}
      <UserPicker selected={selected} onChange={setSelected} autoFocus={open} />
    </Modal>
  );
}
