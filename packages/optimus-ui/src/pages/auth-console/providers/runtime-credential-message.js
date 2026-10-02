export function runtimeCredentialMessage(reason) {
  if (reason === 'publishable_key_missing') return 'Supabase 已连接。当前项目还没有 Publishable Key，请在该项目的 API Keys 页面创建后重新授权自动导入，或在连接配置中填写。';
  if (reason === 'scope_insufficient') return 'Supabase 已连接，但读取 API Keys 的权限不足。请确认 Secrets Read 已授权给当前连接，再重新授权。';
  if (reason === 'reauthorization_required') return 'Supabase 已连接，但读取 API Keys 的授权已失效，请重新授权。';
  return 'Supabase 已连接，但自动读取 Publishable Key 暂未成功。请稍后重新授权重试，或在连接配置中填写。';
}
