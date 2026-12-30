import type { Shell, Subject } from '@mosaic-base/shell';
import type { AuthClient } from '../client';
import type { AuthState } from '../types';

export interface AuthShellHostOptions {
  realmKey: string;
  authCapability?: 'auth.client' | 'mosaic.auth';
  /** The host's server-verified subject, used only as the initial scope. The browser still verifies it. */
  initialUserId?: string;
  restoreSiteSession?: boolean;
  start(subject: Subject): Promise<Shell>;
  onReady(shell: Shell, auth: AuthClient): void;
  onPending(reason?: 'identity-changed'): void;
  onError(error: unknown): void;
}

/** Domain adapter: the Shell remains unaware of Auth and its session protocol. */
export function createAuthShellHost(options: AuthShellHostOptions) {
  let current: { shell: Shell; auth: AuthClient; subject: Subject } | undefined;
  let stop: (() => void) | undefined;
  let desired: Subject = { realmKey: options.realmKey, userId: options.initialUserId ?? null };
  let closed = false, revision = 0;
  let job: Promise<void> = Promise.resolve();
  const same = (a: Subject, b: Subject) => a.realmKey === b.realmKey && a.userId === b.userId;

  function observe(state: Readonly<AuthState>) {
    if (closed) return;
    if (state.status === 'unavailable' || state.status === 'initializing') {
      options.onPending();
      if (state.status === 'unavailable') options.onError(new Error('Platform session is temporarily unavailable'));
      return;
    }
    const next = { realmKey: state.realmKey || options.realmKey, userId: state.status === 'authenticated' ? state.user!.userId : null };
    if (same(next, desired)) {
      if (current && same(current.subject, next)) options.onReady(current.shell, current.auth);
      return;
    }
    desired = next;
    schedule('identity-changed');
  }

  function schedule(reason?: 'identity-changed') {
    const attempt = ++revision;
    options.onPending(reason);
    job = job.then(async () => {
      if (closed || attempt !== revision) return;
      const subject = { ...desired }, previous = current;
      current = undefined;
      stop?.(); stop = undefined;
      await previous?.shell.dispose({ forgetUser: !same(previous.subject, subject) });
      if (closed || attempt !== revision) return;
      const shell = await options.start(subject);
      if (closed || attempt !== revision) { await shell.dispose(); return; }
      try {
        const auth = await (shell.getSdk as (key: string) => Promise<AuthClient>)(options.authCapability ?? 'auth.client');
        if (closed || attempt !== revision) { await shell.dispose(); return; }
        current = { shell, auth, subject };
        const result = await (options.restoreSiteSession && !subject.userId ? auth.restoreSession() : auth.getUser());
        if (closed || attempt !== revision) return;
        stop = auth.onAuthStateChange((_event, state) => observe(state));
        if (result.error) options.onPending();
      } catch (error) { if (current?.shell === shell) current = undefined; await shell.dispose(); throw error; }
    }).catch(error => { if (!closed && attempt === revision) options.onError(error); });
    return job;
  }
  return {
    start: schedule,
    restart: schedule,
    async dispose() {
      if (closed) return;
      closed = true; revision++; stop?.(); stop = undefined;
      await job;
      await current?.shell.dispose(); current = undefined;
    },
  };
}
