import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createDatabase } from '../src/db/database.js';
import { initializeSchema, SCHEMA_VERSION, schemaVersion } from '../src/db/schema.js';

const pragma = (db: DatabaseSync, name: string): unknown => Object.values(db.prepare(`PRAGMA ${name}`).get() as Record<string, unknown>)[0];

describe('SQLite connection settings', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'logiroute-db-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  it('uses WAL, normal sync, a 5 second busy timeout and foreign keys on a file database', () => {
    const db = createDatabase(path.join(dir, 'fleet.db'));
    try {
      expect(pragma(db, 'journal_mode')).toBe('wal');
      expect(pragma(db, 'synchronous')).toBe(1);
      expect(pragma(db, 'busy_timeout')).toBe(5000);
      expect(pragma(db, 'foreign_keys')).toBe(1);
    } finally {
      db.close();
    }
  });

  it('keeps foreign keys and the busy timeout on an in-memory database', () => {
    const db = createDatabase(':memory:');
    expect(pragma(db, 'foreign_keys')).toBe(1);
    expect(pragma(db, 'busy_timeout')).toBe(5000);
    db.close();
  });

  it('refuses a ping for a vehicle that does not exist', () => {
    const db = createDatabase(':memory:');
    initializeSchema(db);
    expect(() => db.exec(
      "INSERT INTO telemetry_pings (id, vehicle_id, lat, lng, speed_kmh, battery_percent, heading_deg, created_at) VALUES ('p', 'missing', 1, 1, 1, 1, 1, 'now')",
    )).toThrow(/FOREIGN KEY/);
    db.close();
  });
});

describe('schema versions', () => {
  // The schema as it was before versions and the cursor index existed.
  const OLD_SCHEMA = `
    CREATE TABLE vehicles (id TEXT PRIMARY KEY, plate_number TEXT UNIQUE NOT NULL, model TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'idle',
      battery_percent INTEGER NOT NULL DEFAULT 100, current_lat REAL NOT NULL, current_lng REAL NOT NULL, speed_kmh REAL NOT NULL DEFAULT 0,
      heading_deg REAL NOT NULL DEFAULT 0, updated_at TEXT NOT NULL);
    CREATE TABLE telemetry_pings (id TEXT PRIMARY KEY, vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE, lat REAL NOT NULL,
      lng REAL NOT NULL, speed_kmh REAL NOT NULL, battery_percent INTEGER NOT NULL, heading_deg REAL NOT NULL, created_at TEXT NOT NULL);
    INSERT INTO vehicles VALUES ('v1', 'TLN-1', 'Van', 'idle', 90, 59.4, 24.7, 0, 0, '2026-01-01T00:00:00Z');
    INSERT INTO telemetry_pings VALUES ('p1', 'v1', 59.4, 24.7, 10, 90, 0, '2026-01-01T00:00:00Z');
  `;
  const indexNames = (db: DatabaseSync) => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all() as Array<{ name: string }>).map((row) => row.name);

  it('upgrades a database from before versions were tracked and keeps its rows', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(OLD_SCHEMA);
    expect(schemaVersion(db)).toBe(0);
    expect(indexNames(db)).not.toContain('idx_telemetry_vehicle_cursor');

    initializeSchema(db);
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    expect(indexNames(db)).toContain('idx_telemetry_vehicle_cursor');
    expect(db.prepare('SELECT id FROM telemetry_pings').all()).toEqual([{ id: 'p1' }]);
    expect(db.prepare('SELECT id FROM vehicles').all()).toEqual([{ id: 'v1' }]);
    db.close();
  });

  it('applies each version once and stays at the same version when run again', () => {
    const db = new DatabaseSync(':memory:');
    initializeSchema(db);
    db.exec("INSERT INTO vehicles VALUES ('v1', 'TLN-1', 'Van', 'idle', 90, 59.4, 24.7, 0, 0, 'now')");
    initializeSchema(db);
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    expect(db.prepare('SELECT COUNT(*) AS n FROM vehicles').get()).toEqual({ n: 1 });
    db.close();
  });

  it('refuses a database written by a newer server and leaves it untouched', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
    expect(() => initializeSchema(db)).toThrow(/newer|only knows/i);
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION + 1);
    expect(indexNames(db)).toEqual([]);
    db.close();
  });
});
