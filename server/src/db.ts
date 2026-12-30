import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type Db = DatabaseSync;

const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    city TEXT NOT NULL DEFAULT '',
    currency TEXT NOT NULL DEFAULT 'ILS',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE circles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organizer_id INTEGER NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    code TEXT NOT NULL UNIQUE,
    contribution_minor INTEGER NOT NULL,
    currency TEXT NOT NULL DEFAULT 'ILS',
    frequency TEXT NOT NULL DEFAULT 'monthly',
    start_date TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'fixed',
    grace_days INTEGER NOT NULL DEFAULT 5,
    fee_percent REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'draft',
    draw_seed TEXT,
    draw_hash TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organizer_id INTEGER NOT NULL REFERENCES users(id),
    circle_id INTEGER NOT NULL REFERENCES circles(id),
    name TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    position INTEGER,
    need_note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active',
    joined_at TEXT NOT NULL DEFAULT (date('now'))
  );
  CREATE TABLE rounds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organizer_id INTEGER NOT NULL REFERENCES users(id),
    circle_id INTEGER NOT NULL REFERENCES circles(id),
    idx INTEGER NOT NULL,
    due_date TEXT NOT NULL,
    recipient_member_id INTEGER REFERENCES members(id),
    payout_minor INTEGER NOT NULL,
    fee_minor INTEGER NOT NULL DEFAULT 0,
    payout_status TEXT NOT NULL DEFAULT 'pending',
    payout_date TEXT,
    payout_method TEXT NOT NULL DEFAULT '',
    UNIQUE(circle_id, idx)
  );
  CREATE TABLE payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organizer_id INTEGER NOT NULL REFERENCES users(id),
    circle_id INTEGER NOT NULL REFERENCES circles(id),
    round_id INTEGER NOT NULL REFERENCES rounds(id),
    member_id INTEGER NOT NULL REFERENCES members(id),
    amount_minor INTEGER NOT NULL,
    paid_date TEXT NOT NULL,
    method TEXT NOT NULL DEFAULT 'cash',
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organizer_id INTEGER NOT NULL REFERENCES users(id),
    circle_id INTEGER NOT NULL REFERENCES circles(id),
    seq INTEGER NOT NULL,
    type TEXT NOT NULL,
    payload TEXT NOT NULL,
    prev_hash TEXT NOT NULL,
    hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(circle_id, seq)
  );
  CREATE TABLE swaps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organizer_id INTEGER NOT NULL REFERENCES users(id),
    circle_id INTEGER NOT NULL REFERENCES circles(id),
    member_a INTEGER NOT NULL REFERENCES members(id),
    member_b INTEGER NOT NULL REFERENCES members(id),
    status TEXT NOT NULL DEFAULT 'done',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organizer_id INTEGER NOT NULL REFERENCES users(id),
    channel TEXT NOT NULL DEFAULT 'log',
    recipient TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'logged',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organizer_id INTEGER NOT NULL REFERENCES users(id),
    actor TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_members_circle ON members(circle_id, position);
  CREATE INDEX idx_rounds_circle ON rounds(circle_id, idx);
  CREATE INDEX idx_payments_round ON payments(round_id, member_id);
  CREATE INDEX idx_ledger_circle ON ledger(circle_id, seq);
  `,
];

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path) || '.', { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY)');
  const row = db.prepare('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations').get() as { v: number };
  for (let i = row.v; i < MIGRATIONS.length; i++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[i]);
      db.prepare('INSERT INTO schema_migrations (version) VALUES (?)').run(i + 1);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  return db;
}
