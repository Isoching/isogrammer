import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { RequestError } from './errors.js';

const currentMonth = () => new Date().toISOString().slice(0, 7);

export function openStore(path, limit) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS generation (
      id TEXT PRIMARY KEY, month TEXT NOT NULL, completed INTEGER NOT NULL, created INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS generation_month ON generation(month);
    CREATE TABLE IF NOT EXISTS scan (
      id TEXT PRIMARY KEY, secret TEXT NOT NULL, status TEXT NOT NULL, sandbox INTEGER NOT NULL,
      report TEXT, created INTEGER NOT NULL
    );
  `);
  const counts = db.prepare('SELECT COUNT(*) AS total, COALESCE(SUM(completed), 0) AS used FROM generation WHERE month = ?');
  const getScan = db.prepare('SELECT * FROM scan WHERE id = ?');
  const cleanScans = db.prepare('DELETE FROM scan WHERE created < ?');
  const clearPending = db.prepare('DELETE FROM generation WHERE completed = 0 AND created < ?');

  return {
    close: () => db.close(),
    usage() {
      const month = currentMonth();
      const { used } = counts.get(month);
      return { month, used, limit };
    },
    reserve() {
      const id = randomUUID();
      const month = currentMonth();
      db.exec('BEGIN IMMEDIATE');
      try {
        clearPending.run(Date.now() - 5 * 60 * 1000);
        if (counts.get(month).total >= limit) throw new RequestError(429, 'The monthly generation allowance is used up or currently reserved.');
        db.prepare('INSERT INTO generation VALUES (?, ?, 0, ?)').run(id, month, Date.now());
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return id;
    },
    settle(id, success) {
      if (success) db.prepare('UPDATE generation SET completed = 1 WHERE id = ?').run(id);
      else db.prepare('DELETE FROM generation WHERE id = ? AND completed = 0').run(id);
    },
    startScan(id, secret, sandbox) {
      cleanScans.run(Date.now() - 7 * 86400000);
      db.prepare("INSERT INTO scan VALUES (?, ?, 'pending', ?, NULL, ?)").run(id, secret, Number(sandbox), Date.now());
    },
    getScan(id) {
      cleanScans.run(Date.now() - 7 * 86400000);
      return getScan.get(id);
    },
    finishScan(id, status, report) {
      db.prepare("UPDATE scan SET status = ?, report = ? WHERE id = ? AND status = 'pending'").run(status, JSON.stringify(report), id);
    }
  };
}
