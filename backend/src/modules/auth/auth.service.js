import bcrypt from 'bcryptjs';
import { isUniqueViolation } from '../../db/pool.js';
import { badRequest, conflict } from '../../shared/errors.js';
import { readImageSize, removeFile } from '../../shared/storage.js';
import { usersRepo } from '../users/users.repository.js';
import { emitter } from '../../realtime/emitter.js';

export const toMeDto = (user) => ({
  id: user.id,
  fullName: user.fullName,
  email: user.email,
  avatarUrl: user.avatarUrl ?? null,
  createdAt: user.createdAt,
});

// Hash giả để so sánh khi email không tồn tại (tránh lộ email nào đã đăng ký qua thời gian phản hồi)
const DUMMY_HASH = bcrypt.hashSync('sonchat-dummy-password', 10);

const avatarKeyFromUrl =(url) => (url?.startsWith('/api/files/') ? url.slice('/api/files/'.length) : null);

export const authService = {
  async signup({ fullName, email, password }) {
    const hashedPassword = await bcrypt.hash(password, 10);
    try {
      const user = await usersRepo.create({ fullName, email, hashedPassword });
      return toMeDto(user);
    } catch (error) {
      if (isUniqueViolation(error)) throw conflict('EMAIL_TAKEN', 'Email này đã được đăng ký');
      throw error;
    }
  },

  async signin({ email, password }) {
    const user = await usersRepo.findByEmailWithPassword(email);
    const ok = await bcrypt.compare(password, user?.hashedPassword ?? DUMMY_HASH);
    if (!user || !ok) throw badRequest('INVALID_CREDENTIALS', 'Email hoặc mật khẩu không chính xác');
    return toMeDto(user);
  },

  async updateProfile(user, { fullName }) {
    const updated = await usersRepo.update(user.id, { fullName });
    emitter.toUser(user.id, 'me:updated', toMeDto(updated));
    return toMeDto(updated);
  },

  async updateAvatar(user, file) {
    if (!file) throw badRequest('NO_FILE', 'Chưa chọn ảnh');
    if (!(await readImageSize(file.path))) {
      await removeFile(file.storageKey);
      throw badRequest('INVALID_IMAGE', 'File không phải ảnh hợp lệ');
    }
    const updated = await usersRepo.update(user.id, { avatarUrl: `/api/files/${file.storageKey}` });
    await removeFile(avatarKeyFromUrl(user.avatarUrl));
    emitter.toUser(user.id, 'me:updated', toMeDto(updated));
    return toMeDto(updated);
  },
};
