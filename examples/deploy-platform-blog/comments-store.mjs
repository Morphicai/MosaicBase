import { DatabaseSync } from 'node:sqlite';
import { chmodSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export class CommentError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}
const statuses = ['pending', 'approved', 'hidden'];

export function openComments(filename) {
  if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(filename);
  if (filename !== ':memory:') chmodSync(filename, 0o600);
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');

  function transaction(work) {
    db.exec('BEGIN IMMEDIATE');
    try { const result = work(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  try {
    transaction(() => {
      const { user_version: version } = db.prepare('PRAGMA user_version').get();
      if (version > 1) throw new Error('Comment database requires a newer application');
      if (version === 0) db.exec(`
        CREATE TABLE comments (
          id INTEGER PRIMARY KEY AUTOINCREMENT, article_id TEXT NOT NULL, article_title TEXT NOT NULL, locale TEXT NOT NULL,
          realm_key TEXT NOT NULL, author_id TEXT NOT NULL, author_name TEXT NOT NULL, body TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','hidden')),
          revision INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL,
          reviewed_by TEXT, reviewed_at INTEGER
        ) STRICT;
        CREATE INDEX comments_article_public ON comments(article_id, status, created_at DESC, id DESC);
        CREATE INDEX comments_queue ON comments(status, created_at DESC, id DESC);
        CREATE INDEX comments_author_rate ON comments(realm_key, author_id, created_at);
        PRAGMA user_version = 1;
      `);
    });
  } catch (error) { db.close(); throw error; }
  return {
    listPublic(articleId) {
      return db.prepare(`SELECT author_name, body, created_at FROM comments WHERE article_id=? AND status='approved'
        ORDER BY created_at DESC, id DESC LIMIT 100`).all(String(articleId));
    },
    submit({ article, locale, user, realmKey, body, now = Date.now() }) {
      const text = typeof body === 'string' ? body.trim() : '';
      if (!text || [...text].length > 1000) throw new CommentError(400, 'INVALID_BODY');
      if (!user?.userId || !realmKey) throw new CommentError(401, 'SIGN_IN_REQUIRED');
      return transaction(() => {
        const count = db.prepare('SELECT count(*) AS n FROM comments WHERE realm_key=? AND author_id=? AND created_at>=?')
          .get(realmKey, String(user.userId), now - 600_000).n;
        if (count >= 10) throw new CommentError(429, 'COMMENT_RATE_LIMIT');
        const display = typeof user.nickname === 'string' ? [...user.nickname.trim()].slice(0, 60).join('') : '';
        const result = db.prepare(`INSERT INTO comments(article_id,article_title,locale,realm_key,author_id,author_name,body,created_at)
          VALUES(?,?,?,?,?,?,?,?)`).run(String(article.id), article.title, locale, realmKey, String(user.userId), display, text, now);
        return { id: Number(result.lastInsertRowid), status: 'pending' };
      });
    },
    list(status, before) {
      if (status !== 'all' && !statuses.includes(status)) throw new CommentError(400, 'INVALID_STATUS');
      if (before !== null && (!Number.isSafeInteger(before) || before < 1)) throw new CommentError(400, 'INVALID_CURSOR');
      const cursor = before ?? Number.MAX_SAFE_INTEGER;
      const fields = 'id,article_id,article_title,locale,author_name,body,status,revision,created_at,reviewed_at';
      const rows = status === 'all'
        ? db.prepare(`SELECT ${fields} FROM comments WHERE id<? ORDER BY id DESC LIMIT 41`).all(cursor)
        : db.prepare(`SELECT ${fields} FROM comments WHERE status=? AND id<? ORDER BY id DESC LIMIT 41`).all(status,cursor);
      const items = rows.slice(0, 40);
      return { items, next: rows.length > 40 ? items.at(-1).id : null };
    },
    moderate({ id, revision, action, moderator, now = Date.now() }) {
      if (!Number.isSafeInteger(id) || id < 1 || !Number.isSafeInteger(revision) || revision < 1
        || !['approve','hide','delete'].includes(action) || !moderator) throw new CommentError(400, 'INVALID_ACTION');
      return transaction(() => {
        const row = db.prepare('SELECT revision,status FROM comments WHERE id=?').get(id);
        if (!row) throw new CommentError(404, 'COMMENT_NOT_FOUND');
        if (row.revision !== revision) throw new CommentError(409, 'STALE_COMMENT');
        if (action === 'delete') db.prepare('DELETE FROM comments WHERE id=?').run(id);
        else db.prepare('UPDATE comments SET status=?,revision=revision+1,reviewed_by=?,reviewed_at=? WHERE id=?')
          .run(action === 'approve' ? 'approved' : 'hidden', String(moderator), now, id);
      });
    },
    close() { db.close(); },
  };
}
