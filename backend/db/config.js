// Cấu hình kết nối SQL Server dùng chung cho server, migrate và seed
import dotenv from 'dotenv';

dotenv.config({ quiet: true });

export const dbConfig = {
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  server: process.env.DB_SERVER || 'localhost',
  port: Number(process.env.DB_PORT) || 1433,
  database: process.env.DB_NAME || 'SONCHAT',
  options: {
    encrypt: true,
    trustServerCertificate: true, // chứng chỉ tự ký của SQL Server dev
    useUTC: true,
  },
  pool: { max: 20, min: 0, idleTimeoutMillis: 30000 },
};
