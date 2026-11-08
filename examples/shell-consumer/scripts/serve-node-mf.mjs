import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
const root = resolve(import.meta.dirname, '../../..');
export async function serveNodeMf({ port = 0, notesRoot = resolve(root, 'examples/mosaic-notes') } = {}) {
  const requests = [];
  const server = createServer(async (req, res) => {
    try {
      const path = new URL(req.url, 'http://localhost').pathname;
      requests.push(path);
      const match = /^\/mf\/(shell|i18n|custom|auth|auth-test-provider|notes)\/(.+)$/.exec(path);
      if (!match) { res.writeHead(404); return res.end(); }
      const base = match[1] === 'notes' ? resolve(notesRoot, 'dist/mf/node') : match[1] === 'auth-test-provider' ? resolve(root, 'examples/shell-consumer/federation/auth-test-provider/dist/mf/node') : match[1] === 'custom' ? resolve(root, 'examples/shell-consumer/dist/mf/node') : resolve(root, 'packages', match[1] === 'shell' ? 'shell' : match[1] === 'auth' ? 'auth-sdk' : 'client-sdk', 'dist/mf/node');
      const file = resolve(base, decodeURIComponent(match[2]));
      if (!file.startsWith(base + sep)) { res.writeHead(404); return res.end(); }
      const content = await readFile(file);
      res.writeHead(200, { 'Content-Type': extname(file) === '.json' ? 'application/json' : 'text/javascript', 'Cache-Control': 'no-store' });
      res.end(content);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  return { origin: `http://127.0.0.1:${server.address().port}`, requests, close: async () => {
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  } };
}
if (process.argv[1] && resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  const server = await serveNodeMf({ port: Number(process.env.MOSAIC_SHELL_NODE_MF_PORT || 0) });
  console.log(`Node MF (loopback only): ${server.origin}`);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void server.close().then(() => process.exit(0)));
}
