export function runtimeCredentialMessage(reason, requiredScope) {
  if (reason === 'scope_insufficient' && requiredScope === 'secrets:write') return 'Supabase 已连接。项目还没有 Publishable Key，自动创建需要 Secrets Write。请为 OAuth App 开启该权限并重新授权，平台会自动创建和保存。';
  if (reason === 'scope_insufficient') return 'Supabase 已连接，但读取 API Keys 的权限不足。请确认 Secrets Read 已授权给当前连接，再重新授权。';
  if (reason === 'reauthorization_required') return 'Supabase 已连接，但读取 API Keys 的授权已失效，请重新授权。';
  return 'Supabase 已连接，但自动准备 Publishable Key 暂未成功。请在上游设置中点击“自动准备运行凭据”重试，平台会读取或创建并保存。';
}
