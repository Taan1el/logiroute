import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export function createDatabase(dbPath?: string): DatabaseSync {
  const finalPath = dbPath || process.env.DATABASE_URL || './data/logiroute.db';

  if (finalPath !== ':memory:') {
    const dir = path.dirname(path.resolve(finalPath));
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new DatabaseSync(finalPath);

  // Set on every connection: these do not persist, except the WAL mode itself.
  db.exec('PRAGMA busy_timeout = 5000;');
  if (finalPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  return db;
}
