import { readFile } from 'node:fs/promises';
import { envValue } from '../core/target.mjs';

function resolveEnvironment(value, env, redactor) {
  if (Array.isArray(value)) return value.map((item) => resolveEnvironment(item, env, redactor));
  if (!value || typeof value !== 'object') return value;
  if (Object.hasOwn(value, '$env')) {
    if (Object.keys(value).length !== 1 || typeof value.$env !== 'string') throw new Error('Template $env reference must contain only an environment key name');
    return envValue(env, value.$env, redactor, /password|secret|token|api.?key|credential/i.test(value.$env));
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolveEnvironment(item, env, redactor)]));
}

export async function callApi(client, args, options, readStdin, env, redactor) {
  const [method, path] = args;
  if (args.length !== 2 || !['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(method)) {
    throw new Error('Usage: optimus api call <GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS> /path');
  }
  const sources = ['body-file', 'body-stdin', 'body-env', 'body-template'].filter((key) => options[key]);
  if (sources.length > 1) throw new Error('Choose one request body source');
  let body;
  if (sources.length) {
    if (['GET', 'HEAD'].includes(method)) throw new Error('GET and HEAD do not accept a request body');
    const source = sources[0];
    let text;
    if (source === 'body-file' || source === 'body-template') text = await readFile(options[source], 'utf8');
    if (source === 'body-stdin') text = await readStdin();
    if (source === 'body-env') {
      text = env[options[source]];
      if (!text) throw new Error(`Environment variable ${options[source]} is required`);
      redactor.remember(text);
    }
    try { body = JSON.parse(text); } catch { throw new Error('Request body must be valid JSON'); }
    if (source === 'body-template') body = resolveEnvironment(body, env, redactor);
  }
  return client.request(method, path, body);
}
