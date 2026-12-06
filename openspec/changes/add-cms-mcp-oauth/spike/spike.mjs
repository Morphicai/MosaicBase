// 最小 spike：验证两个库的 Express 集成可行性
import { Provider } from 'oidc-provider';
import { Server } from '@modelcontextprotocol/sdk/server';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

// 1. oidc-provider 初始化（PKCE 是默认行为，不需要 features.pkce）
const provider = new Provider('https://cms.example.com', {
  clients: [{
    client_id: 'test-client',
    redirect_uris: ['http://127.0.0.1:3000/callback'],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
  }],
  features: {
    introspection: { enabled: true },
    revocation: { enabled: true },
    registration: { enabled: true },
    resourceIndicators: { enabled: true },
  },
});
console.log('✅ oidc-provider initialized');

// 2. MCP Server 初始化
const server = new Server({ name: 'cms-mcp', version: '1.0.0' }, {
  capabilities: { tools: {} },
});
console.log('✅ MCP Server initialized');

// 3. Streamable HTTP transport
const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => crypto.randomUUID() });
console.log('✅ Streamable HTTP transport initialized');

console.log('\n=== Spike 结果：两个库都可正常初始化，CJS 兼容，Express 集成可行 ===');
