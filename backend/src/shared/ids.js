// Id trong API luôn là chuỗi (BIGINT của SQL Server vượt Number.MAX_SAFE_INTEGER).
// Mọi phép so sánh id đi qua các helper này để tránh lỗi so sánh chuỗi ("9" > "10").
import { z } from 'zod';

const ID_PATTERN = /^[1-9]\d{0,18}$/;

export const idSchema = z
  .union([z.string(), z.number().int()])
  .transform(String)
  .refine((value) => ID_PATTERN.test(value), { message: 'Mã không hợp lệ' });

export const compareIds = (a, b) => {
  const x = BigInt(a);
  const y = BigInt(b);
  return x < y ? -1 : x > y ? 1 : 0;
};

export const sameId = (a, b) => a != null && b != null && String(a) === String(b);

export const orderPair = (a, b) => (compareIds(a, b) <= 0 ? [String(a), String(b)] : [String(b), String(a)]);

export const maxId = (a, b) => (compareIds(a, b) >= 0 ? String(a) : String(b));

export const personalKeyOf = (a, b) => orderPair(a, b).join(':');
