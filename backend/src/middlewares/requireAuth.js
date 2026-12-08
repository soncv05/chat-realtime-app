import { usersRepo } from '../modules/users/users.repository.js';
import { AUTH_COOKIE, clearAuthCookie, verifyToken } from '../shared/authToken.js';
import { unauthorized } from '../shared/errors.js';

// Xác thực bằng cookie jwt; gắn user hiện tại vào req.user
export const requireAuth = async (req, res, next) => {
  const userId = verifyToken(req.cookies?.[AUTH_COOKIE]);
  if (!userId) throw unauthorized();

  const user = await usersRepo.findById(userId);
  if (!user) {
    clearAuthCookie(res);
    throw unauthorized('Tài khoản không còn tồn tại');
  }

  req.user = user;
  next();
};
