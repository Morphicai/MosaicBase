import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createBetterAuthProvider } from './service.mjs';

export function providerHttpServer(provider, options) {
  const login = readFileSync(new URL('../public/login.html', import.meta.url), 'utf8').replace('__BROKER_CALLBACK__', JSON.stringify(options.redirectUri || 'http://localhost:8084/api/auth/callback'));
  const continuation = readFileSync(new URL('../public/continue.html', import.meta.url), 'utf8').replace('__BROKER_CALLBACK__', JSON.stringify(options.redirectUri || 'http://localhost:8084/api/auth/callback'));
  return createServer(async (incoming, outgoing) => {
    const url = new URL(incoming.url, options.baseURL);
    if (url.pathname === '/auth/methods' && incoming.method === 'GET') {
      outgoing.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(provider.publicMethods())); return;
    }
    if (url.pathname === '/internal/auth/account-state' && incoming.method === 'GET') {
      if (!provider.authorizeBroker(incoming.headers.authorization)) { outgoing.writeHead(401).end(); return; }
      try { const state = await provider.accountState(url.searchParams.get('subject')); outgoing.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(state)); }
      catch { outgoing.writeHead(404).end(); } return;
    }
    if (url.pathname === '/auth/account' || url.pathname === '/auth/account/password') {
      try {
        const headers = new Headers(); for (const [key, value] of Object.entries(incoming.headers)) if (typeof value === 'string') headers.set(key, value);
        let result;
        if (url.pathname === '/auth/account' && incoming.method === 'GET') result = await provider.accountCapabilities(headers);
        else if (url.pathname === '/auth/account/password' && incoming.method === 'POST') {
          if (incoming.headers.origin !== new URL(options.baseURL).origin) { outgoing.writeHead(403).end(); return; }
          const chunks = []; let bytes = 0; for await (const chunk of incoming) { bytes += chunk.length; if (bytes > 8192) throw Error('Input too large'); chunks.push(chunk); }
          const body = JSON.parse(Buffer.concat(chunks).toString()); if (!body || Object.keys(body).some(key => !['password','username'].includes(key))) throw Error('Invalid input');
          result = await provider.establishPassword(headers, body.password, body.username);
        } else { outgoing.writeHead(405).end(); return; }
        outgoing.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(result));
      } catch (error) { outgoing.writeHead([401, 403].includes(error.status) ? error.status : 400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'account_operation_rejected' })); } return;
    }
    if (url.pathname === '/internal/auth/settings') {
      if (!provider.authorizeManagement(incoming.headers.authorization)) {
        outgoing.writeHead(401, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ error: 'management_authorization_required' })); return;
      }
      try {
        let result;
        if (incoming.method === 'GET') result = await provider.readSettings();
        else if (incoming.method === 'POST') {
          const chunks = []; let bytes = 0;
          for await (const chunk of incoming) { bytes += chunk.length; if (bytes > 65536) throw Error('Input exceeds limit'); chunks.push(chunk); }
          const change = JSON.parse(Buffer.concat(chunks).toString());
          if (!change || Object.keys(change).some(key => !['operationKey', 'input', 'expectedRevision'].includes(key))) throw Error('Invalid change');
          result = await provider.updateSettings(change);
        } else { outgoing.writeHead(405).end(); return; }
        outgoing.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(result));
      } catch (error) {
        outgoing.writeHead(error.status === 409 ? 409 : 400, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ error: error.status === 409 ? 'settings_revision_conflict' : 'invalid_auth_settings', message: error.status === 409 ? '设置已更新，请刷新后重试' : '配置未保存，请检查必填项与字段格式' }));
      }
      return;
    }
    if (incoming.method === 'GET' && url.pathname === '/health') { outgoing.writeHead(200, {'content-type':'application/json'}).end(JSON.stringify({ok:true,service:'auth-provider-better-auth',protocol:'oidc'}));return; }
    if (incoming.method === 'GET' && ['/login', '/account', '/recover', '/reset-password', '/verify-email'].includes(url.pathname)) { outgoing.writeHead(200, {'content-type':'text/html;charset=utf-8','cache-control':'no-store','referrer-policy':'no-referrer'}).end(login);return; }
    if (incoming.method === 'GET' && url.pathname === '/assets/auth-client.js') {
      try { const script = readFileSync(new URL('../dist/auth-client.js', import.meta.url)); outgoing.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }).end(script); }
      catch { outgoing.writeHead(503).end('Build the supplier client assets first'); } return;
    }
    if (incoming.method === 'GET' && url.pathname === '/continue') { outgoing.writeHead(200, {'content-type':'text/html;charset=utf-8','cache-control':'no-store'}).end(continuation);return; }
    // Standard server metadata can be requested at the issuer's configured discovery path.
    if (incoming.method === 'GET' && url.pathname === '/api/auth/.well-known/openid-configuration') {
      outgoing.writeHead(200, {'content-type':'application/json'}).end(JSON.stringify(await provider.auth.api.getOpenIdConfig()));return;
    }
    if (!url.pathname.startsWith('/api/auth/')) {outgoing.writeHead(404).end();return;}
    try {
      await provider.prepareRuntime();
      const chunks=[];let bytes=0;
      for await(const chunk of incoming){bytes+=chunk.length;if(bytes>65536)throw Error('request exceeds limit');chunks.push(chunk);}
      const headers = new Headers();for(const[key,value]of Object.entries(incoming.headers))if(value!==undefined)headers.set(key,Array.isArray(value)?value.join(','):value);
      headers.set('x-optimus-client-ip', incoming.socket.remoteAddress || 'unknown');
      const response = await provider.handle(new Request(url,{method:incoming.method,headers,
        ...(!['GET','HEAD'].includes(incoming.method)?{body:Buffer.concat(chunks)}:{})}));
      if (incoming.method === 'GET' && url.pathname === '/api/auth/oauth2/authorize' && response.status === 200) {
        const body = await response.clone().json().catch(() => null);
        if (body?.redirect && typeof body.url === 'string') {
          outgoing.writeHead(302, { location: body.url, 'cache-control': 'no-store' }).end(); return;
        }
      }
      outgoing.statusCode=response.status;
      for(const[key,value]of response.headers)if(key!=='set-cookie')outgoing.setHeader(key,value);
      const cookies=response.headers.getSetCookie();if(cookies.length)outgoing.setHeader('set-cookie',cookies);
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    } catch {outgoing.writeHead(400,{'content-type':'application/json'}).end(JSON.stringify({error:'provider_request_rejected'}));}
  });
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  const baseURL=process.env.BETTER_AUTH_BASE_URL||'http://127.0.0.1:8106';
  const options={baseURL,secret:process.env.BETTER_AUTH_SECRET,managementKey:process.env.BETTER_AUTH_MANAGEMENT_KEY,clientId:process.env.BETTER_AUTH_BROKER_CLIENT_ID||'optimus-broker',clientSecret:process.env.BETTER_AUTH_BROKER_CLIENT_SECRET,
    redirectUri:process.env.BETTER_AUTH_BROKER_REDIRECT_URI||'http://localhost:8084/api/auth/callback',databaseProvider:process.env.DATABASE_PROVIDER||'sqlite',
    sqlitePath:process.env.SQLITE_DATABASE_PATH||'./data/better-auth.sqlite',mysql:{host:process.env.DATABASE_HOST,port:Number(process.env.DATABASE_PORT||3306),user:process.env.DATABASE_USERNAME,password:process.env.DATABASE_PASSWORD,database:process.env.DATABASE_NAME}};
  const provider=await createBetterAuthProvider(options);const server=providerHttpServer(provider,options);
  server.listen(Number(process.env.APP_PORT||8106),'0.0.0.0',()=>console.log('Better Auth OIDC provider started; port slot 8106'));
  const stop=()=>server.close(async()=>{await provider.close();process.exit(0)});process.on('SIGTERM',stop);process.on('SIGINT',stop);
}
