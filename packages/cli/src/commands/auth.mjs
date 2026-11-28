import { solveChallenge } from 'altcha-lib';
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2';
import sdk from '@mosaic-base/auth-sdk';
import { envValue } from '../core/target.mjs';

const { createAuthClient } = sdk;

function required(options, key) {
  const value = options[key];
  if (!value) throw new Error(`--${key} is required`);
  return value;
}

export async function authCommand(client, command, options, env, redactor) {
  const realmKey = options.realm || 'default-client';
  if (options['identifier-kind'] && !['username', 'email', 'phone'].includes(options['identifier-kind'])) {
    throw new Error('--identifier-kind must be username, email or phone');
  }
  if (options.account && options['account-env']) throw new Error('Choose --account or --account-env');
  if (['password', 'logout', 'refresh', 'admin-login'].includes(command) && client.session.actor === 'anonymous') {
    throw new Error('This command requires a named actor: --as <name>');
  }
  // Session reads return the actual server response, including realmKey and
  // authenticated:false, rather than reducing it to the SDK's user snapshot.
  if (command === 'session') return client.request('GET', '/api/auth/session');
  if (command === 'begin') return client.request('POST', `/api/auth/realms/${encodeURIComponent(realmKey)}/begin`,
    options.connection ? { connectionKey: options.connection } : {});
  if (command === 'admin-login') {
    const account = options.account || envValue(env, required(options, 'account-env'), redactor);
    const password = envValue(env, required(options, 'password-env'), redactor);
    let call = await client.request('POST', '/api/login', { account, password });
    if (call.businessCode === 200005) {
      const issued = await client.request('POST', '/api/login/challenge', { account });
      if (issued.businessCode !== 200) return issued;
      const solution = await solveChallenge({ challenge: issued.data, deriveKey });
      if (!solution) throw new Error('Login calculation verification timed out');
      const altcha = Buffer.from(JSON.stringify({ challenge: issued.data, solution })).toString('base64');
      call = await client.request('POST', '/api/login', { account, password, altcha });
    }
    if (call.transportOk && call.businessCode === 200 && typeof call.data?.accessToken === 'string') {
      client.session.setBearer(call.data.accessToken);
    }
    return call;
  }
  const auth = createAuthClient({ realmKey, transport: client.authTransport() });
  try {
    let result;
    if (command === 'methods') result = await auth.getConfig();
    else if (command === 'password') result = await auth.signInWithPassword({
      connectionKey: options.connection,
      identifier: { kind: options['identifier-kind'] || 'username', value: required(options, 'identifier') },
      password: envValue(env, required(options, 'password-env'), redactor),
    });
    else if (command === 'refresh') result = await auth.refreshSession();
    else if (command === 'logout') result = await auth.signOut();
    else throw new Error('Unknown auth command');
    return { target: client.target.name, origin: client.target.origin, actor: client.session.actor, command: `auth ${command}`,
      transportOk: client.calls.every((call) => call.transportOk),
      httpStatus: client.calls.at(-1)?.httpStatus ?? null,
      businessCode: client.calls.at(-1)?.businessCode ?? null,
      data: result.data, error: result.error, calls: client.calls };
  } finally { auth.dispose(); }
}
