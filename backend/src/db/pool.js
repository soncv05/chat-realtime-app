import sql from 'mssql';
import { dbConfig } from '../../db/config.js';

export { sql };

let poolPromise;

// Pool dùng chung cho cả process; lỗi kết nối thì lần gọi sau thử lại
export function getPool() {
  if (!poolPromise) {
    poolPromise = new sql.ConnectionPool(dbConfig)
      .connect()
      .then((pool) => {
        console.log('✅ Đã kết nối SQL Server');
        return pool;
      })
      .catch((error) => {
        poolPromise = undefined;
        throw error;
      });
  }
  return poolPromise;
}

// Tạo request chạy trong transaction (nếu có) hoặc trên pool
export async function request(tx) {
  return tx ? new sql.Request(tx) : (await getPool()).request();
}

// Chạy fn trong một transaction; lỗi thì rollback và ném lại
export async function withTransaction(fn) {
  const tx = new sql.Transaction(await getPool());
  await tx.begin();
  try {
    const result = await fn(tx);
    await tx.commit();
    return result;
  } catch (error) {
    await tx.rollback().catch(() => {});
    throw error;
  }
}

export const isUniqueViolation = (error) => error?.number === 2627 || error?.number === 2601;

export async function closePool() {
  if (poolPromise) {
    const pool = await poolPromise.catch(() => null);
    poolPromise = undefined;
    await pool?.close();
  }
}
