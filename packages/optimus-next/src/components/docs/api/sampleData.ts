import { ApiEndpoint } from './types';

/**
 * 示例 API 数据
 * 用于测试和演示 API 文档组件
 */
export const sampleApiEndpoints: ApiEndpoint[] = [
  {
    id: 'auth-public-config',
    method: 'GET',
    path: '/auth/realms/default-client/public-config',
    summary: '读取当前登录方式',
    description: '只返回此 Realm 中已启用且就绪的 Google 与密码方式；不包含密钥或上游协议地址。',
    tags: ['认证'],
    authentication: false,
    responses: [{ statusCode: 200, description: '返回 Realm 名称、配置版本和 methods' }],
    examples: [{ name: '公开方式', value: { realmKey: 'default-client', methods: [{ connectionKey: 'google-main', kind: 'google', interaction: 'redirect' }] } }],
  },
  {
    id: 'user-profile',
    method: 'GET',
    path: '/client-user/profile',
    summary: '获取用户信息',
    description: '获取当前登录用户的详细信息。需要提供有效的访问令牌。',
    tags: ['用户'],
    authentication: true,
    parameters: [
      {
        name: 'Authorization',
        in: 'header',
        description: 'Bearer 令牌',
        required: true,
        type: 'string',
        example: 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
      },
    ],
    responses: [
      {
        statusCode: 200,
        description: '获取成功',
        contentType: 'application/json',
        schema: {
          type: 'object',
          example: {
            code: 200,
            message: '获取成功',
            data: {
              id: 1,
              username: 'demo',
              email: 'demo@example.com',
              nickname: '演示用户',
              avatar: 'https://example.com/avatar.jpg',
              createdAt: '2024-01-01T00:00:00Z',
              updatedAt: '2024-01-15T12:00:00Z',
            },
          },
        },
      },
      {
        statusCode: 401,
        description: '未授权访问',
        contentType: 'application/json',
        schema: {
          type: 'object',
          example: {
            code: 401,
            message: '访问令牌无效或已过期',
            data: null,
          },
        },
      },
    ],
    examples: [
      {
        name: '获取用户信息',
        summary: '使用有效令牌获取用户信息',
        value: {},
      },
    ],
  },
  {
    id: 'auth-register',
    method: 'POST',
    path: '/auth/realms/default-client/connections/username-password/register',
    summary: '内置密码注册',
    description: '仅当公开 Policy 允许注册时创建账号，并以 HttpOnly 平台 Cookie 建立会话。',
    tags: ['认证'],
    authentication: false,
    requestBody: {
      description: '用户名或邮箱等允许的标识与密码',
      required: true,
      contentType: 'application/json',
      schema: { type: 'object', properties: { username: { type: 'string' }, email: { type: 'string' }, password: { type: 'string' } }, required: ['password'] },
    },
    responses: [{ statusCode: 200, description: '返回安全用户资料，Cookie 保存平台会话' }],
    examples: [{ name: '邮箱注册', value: { email: 'new@example.com', password: 'a-long-password' } }],
  },
  {
    id: 'partner-list',
    method: 'GET',
    path: '/partner',
    summary: '获取合伙人列表',
    description: '获取当前用户的合伙人列表，支持分页和筛选。',
    tags: ['合伙人'],
    authentication: true,
    parameters: [
      {
        name: 'Authorization',
        in: 'header',
        description: 'Bearer 令牌',
        required: true,
        type: 'string',
        example: 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
      },
      {
        name: 'page',
        in: 'query',
        description: '页码（从1开始）',
        required: false,
        type: 'number',
        example: 1,
        default: 1,
      },
      {
        name: 'pageSize',
        in: 'query',
        description: '每页数量',
        required: false,
        type: 'number',
        example: 10,
        default: 10,
      },
      {
        name: 'status',
        in: 'query',
        description: '合伙人状态',
        required: false,
        type: 'string',
        enum: ['active', 'inactive', 'pending'],
        example: 'active',
      },
    ],
    responses: [
      {
        statusCode: 200,
        description: '获取成功',
        contentType: 'application/json',
        schema: {
          type: 'object',
          example: {
            code: 200,
            message: '获取成功',
            data: {
              list: [
                {
                  id: 1,
                  name: '张三',
                  email: 'zhangsan@example.com',
                  status: 'active',
                  level: 1,
                  commission: 0.1,
                  createdAt: '2024-01-01T00:00:00Z',
                },
              ],
              pagination: {
                page: 1,
                pageSize: 10,
                total: 1,
                totalPages: 1,
              },
            },
          },
        },
      },
    ],
    examples: [
      {
        name: '获取合伙人列表',
        summary: '获取第一页的合伙人数据',
        value: {},
      },
    ],
  },
];