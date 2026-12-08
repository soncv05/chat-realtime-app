// Áp dụng các file db/migrations/NNN_*.sql chưa chạy, mỗi file trong một transaction.
// Tự tạo database nếu chưa tồn tại. Chạy: npm run migrate
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sql from 'mssql';
import { dbConfig } from './config.js';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

// Tách script theo dòng "GO" (giống sqlcmd): CREATE TRIGGER/PROCEDURE phải đứng đầu batch
const splitBatches = (script) =>
  script
    .split(/^\s*GO\s*$/im)
    .map((batch) => batch.trim())
    .filter(Boolean);

async function ensureDatabase() {
  const master = await new sql.ConnectionPool({ ...dbConfig, database: 'master' }).connect();
  try {
    await master
      .request()
      .input('name', sql.NVarChar(128), dbConfig.database)
      .query(`
        IF DB_ID(@name) IS NULL
        BEGIN
          DECLARE @sql NVARCHAR(400) = N'CREATE DATABASE ' + QUOTENAME(@name);
          EXEC (@sql);
        END
      `);
  } finally {
    await master.close();
  }
}

async function migrate() {
  await ensureDatabase();
  const pool = await new sql.ConnectionPool(dbConfig).connect();

  try {
    await pool.request().query(`
      IF OBJECT_ID('dbo.SchemaVersion', 'U') IS NULL
      CREATE TABLE SchemaVersion (
        version VARCHAR(100) NOT NULL PRIMARY KEY,
        appliedAt DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
      );
    `);

    const applied = new Set(
      (await pool.request().query('SELECT version FROM SchemaVersion')).recordset.map((r) => r.version),
    );
    const files = (await fs.readdir(MIGRATIONS_DIR)).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
    const pending = files.filter((f) => !applied.has(f));

    if (pending.length === 0) {
      console.log('✅ Database đã ở phiên bản mới nhất');
      return;
    }

    for (const file of pending) {
      const script = await fs.readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
      const tx = new sql.Transaction(pool);
      await tx.begin();
      try {
        for (const batch of splitBatches(script)) {
          await new sql.Request(tx).batch(batch);
        }
        await new sql.Request(tx)
          .input('version', sql.VarChar(100), file)
          .query('INSERT INTO SchemaVersion (version) VALUES (@version)');
        await tx.commit();
        console.log(`✅ Đã áp dụng migration ${file}`);
      } catch (error) {
        await tx.rollback().catch(() => {});
        throw new Error(`Migration ${file} thất bại: ${error.message}`);
      }
    }
  } finally {
    await pool.close();
  }
}

migrate().catch((error) => {
  console.error('❌', error.message);
  process.exit(1);
});
