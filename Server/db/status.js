import dotenv from 'dotenv';
import mysql from 'mysql2/promise';
import { readdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, '../../.env') });
const db = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME,
});

try {
  const [rows] = await db.query('SELECT version, checksum, applied_at FROM schema_migrations ORDER BY version');
  const applied = new Map(rows.map((row) => [row.version, row]));
  const files = (await readdir(path.join(here, 'migrations'))).filter((file) => /^\d+_[a-z0-9_-]+\.sql$/.test(file)).sort();
  for (const file of files) {
    const row = applied.get(file);
    if (!row) console.log(`PENDING  ${file}`);
    else {
      const sql = await readFile(path.join(here, 'migrations', file), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      console.log(`${checksum === row.checksum ? 'APPLIED' : 'CHANGED '}  ${file}${row.applied_at ? `  ${row.applied_at.toISOString()}` : ''}`);
    }
  }
} catch (error) {
  if (error.code === 'ER_NO_SUCH_TABLE') console.log('Migration tracking table is not present; all migrations are pending.');
  else { console.error(`Could not read migration status: ${error.message}`); process.exitCode = 1; }
} finally { await db.end(); }
