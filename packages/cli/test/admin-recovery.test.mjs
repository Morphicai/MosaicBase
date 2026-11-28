import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import { resetAdminPassword } from '../src/commands/admin-recovery.mjs';

test('local recovery honors the actual database path, uses random temporary credentials and revokes old identities', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mosaic-recovery-'));
  const database = join(directory, 'actual.sqlite');
  const db = new Database(database);
  try {
    db.exec('CREATE TABLE op_sys_user (id INTEGER PRIMARY KEY, account TEXT, password TEXT, salt TEXT, is_deleted INTEGER, status INTEGER DEFAULT 1, credential_version INTEGER DEFAULT 0, must_change_password INTEGER DEFAULT 0, temporary_password_expires_at BIGINT)');
    db.prepare('INSERT INTO op_sys_user (id, account, password, salt, is_deleted) VALUES (?, ?, ?, ?, ?)').run(1, 'owner', 'previous-hash', 'previous-salt', 1);
    const env = { DATABASE_PROVIDER: 'sqlite', SQLITE_DATABASE_PATH: database, DATA_DIR: join(directory, 'wrong-place') };
    const first = await resetAdminPassword(['owner'], { env });
    assert.equal(typeof first.temporaryPassword === 'string' && /^[A-Za-z0-9_-]{32}$/.test(first.temporaryPassword), true);
    const saved = db.prepare('SELECT * FROM op_sys_user WHERE id = 1').get();
    assert.equal(saved.credential_version, 1);
    assert.equal(saved.must_change_password, 1);
    assert.equal(saved.temporary_password_expires_at, first.expiresAt);
    assert.equal(first.requiresPasswordChange, true);
    assert(first.expiresAt > Date.now() && first.expiresAt <= Date.now() + 3600000);
    assert.equal(await bcrypt.compare(first.temporaryPassword, saved.password), true);
    assert.equal(saved.password === first.temporaryPassword, false);
    const second = await resetAdminPassword(['owner'], { env });
    assert.equal(second.temporaryPassword === first.temporaryPassword, false);
    assert.equal(db.prepare('SELECT credential_version FROM op_sys_user WHERE id = 1').get().credential_version, 2);
    assert.equal(await bcrypt.compare(first.temporaryPassword, db.prepare('SELECT password FROM op_sys_user WHERE id = 1').get().password), false);
    await assert.rejects(resetAdminPassword(['missing'], { env }), /No admin user/);
    await assert.rejects(resetAdminPassword(['owner'], { env: { DATABASE_PROVIDER: 'sqlite', SQLITE_DATABASE_PATH: join(directory, 'missing.sqlite') } }));
  } finally { db.close(); await rm(directory, { recursive: true, force: true }); }
});
