/** Keep an existing login path on the same upstream when editing its configuration. */
export function connectionEditorKind(connection) {
  if (connection?.driverKey === 'local-password') return 'password';
  if (connection?.driverKey === 'supabase-jwks') return 'supabase';
  if (connection?.driverKey !== 'generic-oidc') return 'unsupported';
  if (connection.methodKind !== 'google') return 'oidc';
  return connection.publicConfig?.connection === 'google-oauth2' ? 'auth0-google' : 'direct-google';
}

export function connectionMethodLabel(connection) {
  const kind = connectionEditorKind(connection);
  if (kind === 'auth0-google') return 'Google（Auth0 Social）';
  if (kind === 'direct-google') return 'Google（直连）';
  if (kind === 'password') return '用户名密码（内置）';
  return connection.driverKey;
}

export function bindingReadiness(binding) {
  if (!binding.enabled || !binding.connection?.enabled) return { status: 'default', text: '已关闭' };
  if (binding.connection.methodKind !== 'google') return { status: 'success', text: '已开放' };
  if (!binding.connection.readiness?.ready) {
    return { status: 'warning', text: binding.connection.readiness?.reason || '本地配置未就绪' };
  }
  return { status: 'processing', text: '本地配置就绪，待真实试登录' };
}

export function connectionEditPayload(connection, values) {
  const kind = connectionEditorKind(connection);
  const previous = connection.publicConfig || {};
  let publicConfig;
  if (kind === 'password') {
    publicConfig = {
      version: 1,
      loginIdentifiers: [values.allowUsername ? 'username' : null, values.allowEmail ? 'email' : null, values.allowPhone ? 'phone' : null].filter(Boolean),
      registrationEnabled: values.registrationEnabled === true,
      password: { minimumLength: values.minimumPasswordLength, maximumLength: values.maximumPasswordLength },
      recoveryEnabled: previous.recoveryEnabled === true,
      requireVerifiedIdentifier: previous.requireVerifiedIdentifier === true,
    };
  } else if (kind === 'direct-google') {
    publicConfig = {
      issuer: 'https://accounts.google.com',
      discoveryUrl: 'https://accounts.google.com/.well-known/openid-configuration',
      scope: 'openid profile email',
      clientId: values.clientId,
      redirectUri: values.redirectUri,
    };
  } else if (kind === 'auth0-google') {
    publicConfig = {
      issuer: values.issuer,
      ...(previous.discoveryUrl ? { discoveryUrl: previous.discoveryUrl } : {}),
      clientId: values.clientId,
      redirectUri: values.redirectUri,
      connection: 'google-oauth2',
      scope: 'openid profile email',
      ...(values.accessTokenAudience ? { accessTokenAudience: values.accessTokenAudience } : {}),
    };
  } else if (kind === 'oidc') {
    publicConfig = {
      issuer: values.issuer,
      clientId: values.clientId,
      redirectUri: values.redirectUri,
      ...(previous.discoveryUrl ? { discoveryUrl: previous.discoveryUrl } : {}),
      ...(previous.scope ? { scope: previous.scope } : {}),
      ...(values.connection ? { connection: values.connection } : {}),
      ...((values.jwksUrl || previous.jwksUrl) ? { jwksUrl: values.jwksUrl || previous.jwksUrl } : {}),
      ...(values.accessTokenAudience ? { accessTokenAudience: values.accessTokenAudience } : {}),
    };
  } else if (kind === 'supabase') {
    publicConfig = {
      issuer: values.issuer,
      jwksUrl: values.jwksUrl,
      audience: values.audience,
      ...(Array.isArray(previous.algorithms) ? { algorithms: previous.algorithms } : {}),
    };
  } else {
    throw new Error('Unsupported Connection editor kind');
  }
  return {
    publicConfig,
    ...(['direct-google', 'auth0-google', 'oidc'].includes(kind) && values.clientSecret
      ? { runtimeSecret: { clientSecret: values.clientSecret } } : {}),
  };
}
