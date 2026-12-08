// Id từ API là chuỗi (BIGINT). So sánh bằng BigInt để tránh "9" > "10".
export const sameId = (a, b) => a != null && b != null && String(a) === String(b);

export const compareIds = (a, b) => {
  const x = BigInt(a ?? 0);
  const y = BigInt(b ?? 0);
  return x < y ? -1 : x > y ? 1 : 0;
};

export const maxId = (a, b) => (compareIds(a, b) >= 0 ? a : b);

export const newClientId = () =>
  crypto.randomUUID?.() ??
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
