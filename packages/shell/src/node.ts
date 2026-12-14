import { createModuleLoader } from './bootstrap';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { LoadModule } from './contracts';
// The federation runtime loads CommonJS containers in Node. The Node webpack plugin
// belongs to producer builds, not an unbundled host (it expects __webpack_require__).
export function createNodeModuleLoader(options: {
  timeoutMs?: number;
  privateAssets?: { origin: string; credential: string };
} = {}): { load: LoadModule; close: () => void } {
  const loader = createModuleLoader({ target: 'node', timeoutMs: options.timeoutMs });
  const privateAssets = options.privateAssets;
  const prefixes = new Map<string, string>();
  const nonce = randomBytes(24).toString('hex');
  const relay = privateAssets && createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const match = /^\/([a-f0-9]{48})\/([a-f0-9]{64})\/(.+)$/.exec(url.pathname);
    if (!match || match[1] !== nonce || url.search || !['GET', 'HEAD'].includes(req.method || '') ||
        !/^(?:[\w][\w.-]*\/){0,6}[\w][\w.-]*\.(?:js|json|css)$/.test(match[3])) {
      res.writeHead(404).end(); return;
    }
    const base = prefixes.get(match[2]);
    if (!base) { res.writeHead(404).end(); return; }
    try {
      const response = await fetch(base + match[3], {
        method: req.method, cache: 'no-store', redirect: 'error',
        headers: { 'x-mosaic-mf-credential': privateAssets.credential },
        signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
      });
      const content = response.headers.get('content-type') || 'application/octet-stream';
      const body = req.method === 'HEAD' || !response.ok ? undefined : Buffer.from(await response.arrayBuffer());
      res.writeHead(response.status, { 'Cache-Control': 'no-store', 'Content-Type': content }).end(body);
    } catch { res.writeHead(502).end(); }
  });
  let listening: Promise<number> | undefined;
  const load: LoadModule = async definition => {
    if (!definition.producer?.startsWith('app.')) return loader.load(definition);
    if (!relay || !privateAssets) throw new Error('Private Node MF needs an authorized asset transport');
    const entry = new URL(definition.entry);
    const match = /^\/_mosaic\/mf\/asset\/node\/([a-f0-9]{64})\/mf-manifest\.json$/.exec(entry.pathname);
    if (!match || entry.origin !== new URL(privateAssets.origin).origin || entry.username || entry.password || entry.search || entry.hash)
      throw new Error('Untrusted private Node MF source');
    const [, digest] = match;
    prefixes.set(digest, new URL('.', entry).href);
    listening ??= new Promise<number>((resolve, reject) => {
      relay.once('error', reject);
      relay.listen(0, '127.0.0.1', () => resolve((relay.address() as AddressInfo).port));
      relay.unref();
    });
    const port = await listening;
    return loader.load({ ...definition, entry: `http://127.0.0.1:${port}/${nonce}/${digest}/mf-manifest.json` });
  };
  return { load, close: () => { relay?.close(); relay?.closeAllConnections(); } };
}
