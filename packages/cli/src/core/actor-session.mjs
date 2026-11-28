import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, unlink, chmod, open } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { CookieJar } from 'tough-cookie';

const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

export class ActorSession {
  jar = new CookieJar();
  bearer = null;
  cleared = false;
  expiresAt = Date.now() + SESSION_TTL_MS;

  constructor(target, actor, redactor) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(actor)) throw new Error('Actor must contain 1–64 letters, digits, _ or -');
    this.target = target;
    this.actor = actor;
    this.redactor = redactor;
    const key = createHash('sha256').update(JSON.stringify([target.name, target.origin])).digest('hex').slice(0, 24);
    this.file = join(target.stateDirectory, `${key}.${actor}.json`);
  }

  async load() {
    let value;
    try { value = JSON.parse(await readFile(this.file, 'utf8')); }
    catch (error) {
      if (error.code === 'ENOENT') return;
      throw new Error('Local actor session cannot be read; use session clear to reset it');
    }
    if (value.version !== 1 || value.origin !== this.target.origin || value.actor !== this.actor) throw new Error('Local actor session does not match the requested context');
    if (!Number.isFinite(value.expiresAt) || value.expiresAt <= Date.now()) { await unlink(this.file); return; }
    this.expiresAt = value.expiresAt;
    this.jar = CookieJar.deserializeSync(value.cookies);
    this.bearer = typeof value.bearer === 'string' ? value.bearer : null;
    this.redactor.remember(this.bearer);
    for (const cookie of this.jar.serializeSync().cookies) this.redactor.remember(cookie.value);
  }

  setBearer(token) {
    this.bearer = token.replace(/^Bearer\s+/i, '');
    this.redactor.remember(this.bearer);
  }

  async save() {
    if (this.cleared) {
      await unlink(this.file).catch((error) => { if (error.code !== 'ENOENT') throw error; });
      return;
    }
    const cookies = this.jar.serializeSync();
    if (!cookies.cookies.length && !this.bearer) {
      await unlink(this.file).catch((error) => { if (error.code !== 'ENOENT') throw error; });
      return;
    }
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify({ version: 1, origin: this.target.origin, actor: this.actor,
        expiresAt: this.expiresAt, cookies, bearer: this.bearer }), { mode: 0o600, flag: 'wx' });
      await rename(temporary, this.file);
      await chmod(this.file, 0o600);
    } finally { await unlink(temporary).catch((error) => { if (error.code !== 'ENOENT') throw error; }); }
  }

  clear() { this.cleared = true; this.jar = new CookieJar(); this.bearer = null; }

  summary() {
    return { stored: this.jar.serializeSync().cookies.length > 0 || !!this.bearer,
      expiresAt: new Date(this.expiresAt).toISOString(),
      hasBearer: !!this.bearer, cookies: this.jar.getCookiesSync(`${this.target.origin}/api/auth/session`).map((cookie) => ({
        name: cookie.key, domain: cookie.domain, path: cookie.path, httpOnly: cookie.httpOnly, secure: cookie.secure,
      })) };
  }

  async run(operation, { load = true } = {}) {
    if (this.actor === 'anonymous') return operation(this);
    await mkdir(this.target.stateDirectory, { recursive: true, mode: 0o700 });
    await chmod(this.target.stateDirectory, 0o700);
    const lockFile = `${this.file}.lock`;
    let lock;
    const deadline = Date.now() + 3000;
    while (!lock) {
      try { lock = await open(lockFile, 'wx', 0o600); }
      catch (error) {
        if (error.code !== 'EEXIST') throw error;
        if (Date.now() >= deadline) throw new Error('Actor is in use by another command; retry later (if its process exited, remove its .lock file)');
        await delay(50);
      }
    }
    try {
      await lock.writeFile(String(process.pid));
      if (load) await this.load();
      try { return await operation(this); }
      finally { await this.save(); }
    } finally { await lock.close(); await unlink(lockFile); }
  }
}
