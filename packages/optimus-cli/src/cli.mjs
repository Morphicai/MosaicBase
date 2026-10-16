import { parseArgs } from 'node:util';
import { envValue, loadTarget } from './core/target.mjs';
import { ActorSession } from './core/actor-session.mjs';
import { ApiClient } from './core/request.mjs';
import { Redactor, renderOutput } from './core/output.mjs';
import { callApi } from './commands/api.mjs';
import { authCommand } from './commands/auth.mjs';
import { importBrowserSession } from './commands/browser-session.mjs';
import { resetAdminPassword } from './commands/admin-recovery.mjs';

const help = `Optimus CLI — call the current dev Gateway; agents choose and compare API calls.

Commands:
  api call METHOD /path      Generic Gateway request (HTTP errors are returned as facts)
  auth methods              Read enabled Realm methods
  auth begin                Begin a named/default Connection
  auth password             Password login through @mosaic-base/auth-sdk
  auth session              Read the server session
  auth refresh | logout     Refresh/logout a C-end Cookie session
  auth admin-login          Login via /api/login and store a local admin Bearer
  session show | clear      Inspect safe local metadata / clear local credentials
  session import-browser    Borrow a logged-in browser's platform Cookie and verify it with the Gateway
  admin reset-password ACCT Controlled admin recovery: reset an admin account to a one-time random password
                             (local-only; requires access to the API data directory; no shared default password)

Options:
  --as NAME                 Named actor; default anonymous
  --realm KEY               Auth Realm; default default-client
  --connection KEY          Explicit login Connection
  --identifier VALUE        Password login identifier
  --identifier-kind KIND    username | email | phone (default username)
  --password-env KEY        Environment key containing the password (no literal passwords)
  --account NAME | --account-env KEY   Admin account
  --captcha-id ID --verify-code CODE   Administrator login captcha input
  --bearer-env KEY           Inject a Bearer for this named actor request only
  --header NAME=VALUE        Repeatable non-sensitive HTTP header
  --header-env NAME=KEY      Repeatable header read from environment; credential headers use --bearer-env
  --body-file FILE | --body-stdin | --body-env KEY   JSON body source
  --body-template FILE      JSON with {"$env":"KEY"} references to injected environment values
  --cdp-env KEY             Local browser CDP endpoint environment key; default OPTIMUS_BROWSER_CDP_URL
  --context-index N         Explicit browser context when multiple contexts exist
  --timeout-ms N            Network deadline, default 10000
  --expect-status N         Return exit code 3 on HTTP status mismatch
  --json                    Structured output (default output is a concise readable summary)

Environment:
  OPTIMUS_CLI_ORIGIN         Gateway origin; defaults to OPTIMUS_API_URL or http://localhost:8084
  OPTIMUS_CLI_TARGET         Target label; default dev
  OPTIMUS_CLI_STATE_DIR      Private local actor storage; default ~/.optimus-cli

Exit codes: 0 completed HTTP exchange, 1 arguments/local state, 2 network, 3 expectation mismatch.
Redirects are not followed. No automatic write retries, environment creation or CI scenarios.
`;

const optionTypes = {
  help: { type: 'boolean', short: 'h' }, json: { type: 'boolean' }, 'body-stdin': { type: 'boolean' },
  ...Object.fromEntries(['as', 'realm', 'connection', 'identifier', 'identifier-kind', 'password-env', 'account',
    'account-env', 'captcha-id', 'verify-code', 'bearer-env', 'body-file', 'body-env', 'body-template', 'cdp-env', 'context-index', 'timeout-ms', 'expect-status'].map((key) => [key, { type: 'string' }])),
  header: { type: 'string', multiple: true }, 'header-env': { type: 'string', multiple: true },
};
const shared = ['help', 'json', 'as', 'bearer-env', 'header', 'header-env', 'timeout-ms', 'expect-status'];
const commandOptions = {
  'api call': ['body-file', 'body-stdin', 'body-env', 'body-template'],
  'auth methods': ['realm'], 'auth begin': ['realm', 'connection'],
  'auth password': ['realm', 'connection', 'identifier', 'identifier-kind', 'password-env'],
  'auth session': [], 'auth refresh': ['realm'], 'auth logout': ['realm'],
  'auth admin-login': ['account', 'account-env', 'password-env', 'captcha-id', 'verify-code'],
  'session show': [], 'session clear': [],
  'session import-browser': ['cdp-env', 'context-index'],
  'admin reset-password': [],
};

async function stdinText(stream) {
  let text = '';
  for await (const chunk of stream) text += chunk;
  return text;
}

function positiveInteger(value, fallback, max, name) {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > max) throw new Error(`--${name} must be an integer between 1 and ${max}`);
  return Number(value);
}

function parseHeaders(options, env, redactor) {
  const headers = {};
  for (const [source, fromEnv] of [['header', false], ['header-env', true]]) {
    for (const item of options[source] || []) {
      const index = item.indexOf('=');
      if (index < 1) throw new Error(`--${source} must be NAME=${fromEnv ? 'ENV_KEY' : 'VALUE'}`);
      const key = item.slice(0, index);
      if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(key) || /^(authorization|cookie|host|proxy-authorization|content-length|connection)$/i.test(key)) {
        throw new Error('Credential and routing headers are managed by the actor context');
      }
      const value = fromEnv ? envValue(env, item.slice(index + 1), redactor) : item.slice(index + 1);
      if (!fromEnv && /token|secret|api.?key/i.test(key)) throw new Error('Sensitive headers must use --header-env');
      if (/[\r\n]/.test(value)) throw new Error('Headers cannot contain line breaks');
      headers[key] = value;
    }
  }
  return headers;
}

export async function runCli(argv, { env = process.env, stdout = process.stdout, stdin = process.stdin } = {}) {
  const redactor = new Redactor();
  let target, actor;
  let json = argv.includes('--json');
  try {
    const { values: options, positionals } = parseArgs({ args: argv, options: optionTypes, allowPositionals: true, strict: true });
    json = !!options.json;
    if (options.help || !positionals.length) { stdout.write(help); return 0; }
    const [group, command, ...args] = positionals;
    const key = `${group} ${command}`;
    if (!commandOptions[key]) throw new Error('Unknown command; run optimus --help');
    for (const flag of Object.keys(options)) {
      if (![...shared, ...commandOptions[key]].includes(flag)) throw new Error(`--${flag} is not supported by ${key}`);
    }
    if (group === 'admin') {
      // admin 组是本机直连数据库的运维命令, 不走 Gateway 或 actor session
      if (key === 'admin reset-password') {
        const result = await resetAdminPassword(args, { env });
        if (options.json) {
          stdout.write(JSON.stringify(result, null, 2) + "\n");
        } else {
          stdout.write(`Admin account "${result.account}" password reset.\n`);
          stdout.write(`Temporary password: ${result.temporaryPassword}\n`);
          stdout.write(`${result.hint}\n`);
        }
        return 0;
      }
    }
    if (group !== 'api' && args.length) throw new Error('Unexpected positional arguments');
    target = loadTarget(env);
    actor = options.as || 'anonymous';
    if (group === 'session' && actor === 'anonymous') throw new Error('Session commands require --as <name>');
    if (options['bearer-env'] && actor === 'anonymous') throw new Error('--bearer-env requires a named actor');
    const timeoutMs = positiveInteger(options['timeout-ms'], 10000, 300000, 'timeout-ms');
    const expected = options['expect-status'] === undefined ? null : positiveInteger(options['expect-status'], null, 599, 'expect-status');
    if (expected !== null && expected < 100) throw new Error('--expect-status must be between 100 and 599');
    const headers = parseHeaders(options, env, redactor);
    const bearer = options['bearer-env'] ? envValue(env, options['bearer-env'], redactor) : undefined;
    const session = new ActorSession(target, actor, redactor);
    const report = await session.run(async () => {
      if (group === 'session' && command !== 'import-browser') {
        if (command === 'clear') session.clear();
        return { target: target.name, origin: target.origin, actor, command: key, transportOk: true,
          data: command === 'clear' ? { cleared: true, remoteSessionRevoked: false } : session.summary() };
      }
      const client = new ApiClient({ target, session, redactor, timeoutMs, bearer, headers });
      if (key === 'session import-browser') return importBrowserSession(client, options, env, redactor);
      if (group === 'api') return callApi(client, args, options, () => stdinText(stdin), env, redactor);
      return authCommand(client, command, options, env, redactor);
    }, { load: key !== 'session clear' });
    let exitCode = report.transportOk ? 0 : 2;
    if (expected !== null) {
      report.expectation = { expected, actual: report.httpStatus ?? null, matched: report.httpStatus === expected };
      if (exitCode === 0 && !report.expectation.matched) exitCode = 3;
    }
    stdout.write(renderOutput(redactor.sanitize(report), json));
    return exitCode;
  } catch (error) {
    // Parser errors can quote unsupported option values: redact them rather
    // than echo an accidentally supplied password or token into agent logs.
    const message = error?.code?.startsWith('ERR_PARSE_ARGS') ? 'Invalid arguments; run optimus --help' : error.message;
    stdout.write(renderOutput(redactor.sanitize({ target: target?.name || 'dev', origin: target?.origin || null,
      actor: actor || 'anonymous', transportOk: false, error: { code: 'cli_error', message } }), json));
    return 1;
  }
}
