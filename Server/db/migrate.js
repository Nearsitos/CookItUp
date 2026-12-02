import dotenv from 'dotenv';
import { createHash } from 'node:crypto';
import mysql from 'mysql2/promise';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, '../../.env') });
const migrationsDir = path.join(here, 'migrations');
const db = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 2,
  multipleStatements: true,
});

function assertConfig() {
  const missing = ['DB_USER', 'DB_PASSWORD', 'DB_NAME'].filter((key) => !process.env[key]);
  if (missing.length) throw new Error(`Missing database settings: ${missing.join(', ')}. Configure them in the repository .env.`);
}

async function initializeTrackingTable(connection) {
  await connection.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version VARCHAR(190) NOT NULL,
    checksum CHAR(64) NOT NULL,
    applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (version)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`);
}

async function main() {
  assertConfig();
  const connection = await db.getConnection();
  try {
    await initializeTrackingTable(connection);
    const files = (await readdir(migrationsDir)).filter((file) => /^\d+_[a-z0-9_-]+\.sql$/.test(file)).sort();
    const sqlByFile = new Map();
    const checksumByFile = new Map();
    for (const file of files) {
      const sql = await readFile(path.join(migrationsDir, file), 'utf8');
      sqlByFile.set(file, sql);
      checksumByFile.set(file, createHash('sha256').update(sql).digest('hex'));
    }

    const [appliedRows] = await connection.query('SELECT version, checksum FROM schema_migrations');
    const applied = new Map(appliedRows.map((row) => [row.version, row.checksum]));
    for (const [version, storedChecksum] of applied) {
      const currentChecksum = checksumByFile.get(version);
      if (!currentChecksum || currentChecksum !== storedChecksum) {
        throw new Error(`Applied migration ${version} is missing or has changed. Restore its original SQL file or investigate manually; migration history was not modified.`);
      }
    }

    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = sqlByFile.get(file);
      const checksum = checksumByFile.get(file);
      console.log(`Applying ${file}`);
      await connection.query(sql);
      await connection.execute('INSERT INTO schema_migrations (version, checksum) VALUES (?, ?)', [file, checksum]);
      console.log(`Applied ${file}`);
    }
  } finally {
    connection.release();
    await db.end();
  }
}

main().catch((error) => {
  console.error(`Migration failed: ${error.message}`);
  process.exitCode = 1;
});
