import { createAuthClient } from 'better-auth/client';
import { passkeyClient } from '@better-auth/passkey/client';
const client = createAuthClient({ plugins: [passkeyClient()] });
const content = document.querySelector('#content'), error = document.querySelector('#error'), status = document.querySelector('#status');
const params = new URLSearchParams(location.search), selected = params.get('optimus_method');
const authorizationParams = new URLSearchParams(params); authorizationParams.delete('error'); authorizationParams.delete('error_description');
const signedQuery = location.pathname === '/login' && params.has('client_id') && params.has('response_type') ? authorizationParams.toString() : '';
let directory;
const node = (tag, text, attrs = {}) => { const element = document.createElement(tag); if (text) element.textContent = text; Object.assign(element, attrs); return element; };
const continuation = () => location.origin + (signedQuery ? '/continue?' + signedQuery : '/account');
function setTitle(title, intro) { document.querySelector('#title').textContent = title; document.querySelector('#intro').textContent = intro; }
async function api(path, body) {
  const response = await fetch('/api/auth/' + path, { method: body === undefined ? 'GET' : 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const messages = { INVALID_EMAIL_OR_PASSWORD: '邮箱或密码不正确', INVALID_USERNAME_OR_PASSWORD: '用户名或密码不正确', EMAIL_NOT_VERIFIED: '请先验证邮箱，可在下方重新发送验证邮件', INVALID_OTP: '验证码不正确或已过期', OTP_EXPIRED: '验证码已过期，请重新获取', USER_NOT_FOUND: '账号不存在或此方式未开放注册', USER_ALREADY_EXISTS: '此邮箱已注册，请登录或找回密码', INVALID_TOKEN: '链接已失效，请重新申请', TOO_MANY_ATTEMPTS: '尝试次数过多，请稍后重试' };
    throw Error(response.status === 429 ? '操作过于频繁，请稍后再试' : messages[result.code] || '操作未完成，请检查输入或稍后重试');
  }
  return result;
}
async function run(button, operation) {
  button.disabled = true; error.textContent = ''; status.textContent = '';
  try { await operation(); } catch (e) { error.textContent = e.message || '操作未完成'; } finally { button.disabled = false; }
}
function finish(result) {
  if (result?.url) {
    const target = new URL(result.url, location.origin);
    // Only the supplier's signed OAuth response can name the fixed Broker callback.
    if (!['https:', 'http:'].includes(target.protocol)) throw Error('登录回跳无效');
    location.assign(target.href);
  } else location.assign(continuation());
}
function input(form, label, name, type = 'text', extra = {}) {
  const wrapper = node('label', label), element = node('input', '', { name, type, required: true, ...extra });
  wrapper.append(element); form.append(wrapper); return element;
}
function formButton(form, text) { const button = node('button', text, { type: 'submit' }); form.append(button); return button; }
function renderMethod(method, parent) {
  if (method.interaction === 'passkey') {
    const button = node('button', '使用通行密钥登录', { type: 'button' });
    button.onclick = () => run(button, async () => { const result = await client.signIn.passkey(); if (result.error) throw Error('通行密钥验证未完成，请重试或选择其它方式'); finish(); });
    parent.append(button, node('p', '还没有通行密钥？先用其它方式登录，在账号安全页面添加。', { className: 'muted' })); return;
  }
  const form = node('form', '', { id: 'login' }); parent.append(form);
  const kind = method.interaction;
  if (['email', 'username'].includes(kind)) {
    let signup = false;
    const identifier = input(form, kind === 'username' ? '用户名' : '邮箱', kind === 'username' ? 'username' : 'email', kind === 'username' ? 'text' : 'email', { autocomplete: 'username' });
    if (kind === 'username') { identifier.pattern = '[a-zA-Z0-9_.]{3,30}'; identifier.title = '3–30 位字母、数字、下划线或点'; }
    const registrationEmail = kind === 'username' ? input(form, '邮箱', 'email', 'email', { autocomplete: 'email', disabled: true }) : null;
    if (registrationEmail) registrationEmail.parentElement.hidden = true;
    const password = input(form, '密码', 'password', 'password', { autocomplete: 'current-password', minLength: 8 });
    const name = input(form, '昵称', 'name', 'text', { autocomplete: 'nickname', required: false, disabled: true }); name.parentElement.hidden = true;
    const button = formButton(form, '登录');
    form.onsubmit = event => { event.preventDefault(); run(button, async () => {
      const data = Object.fromEntries(new FormData(form));
      if (signup) data.name = data.name || identifier.value;
      const result = await api(signup ? 'sign-up/email' : 'sign-in/' + kind, { ...data, callbackURL: signup ? location.href : continuation(), ...(signedQuery ? { oauth_query: signedQuery } : {}) });
      if (result.token === null) { status.textContent = '注册请求已受理，请查看验证邮件；未收到可重新发送。验证后返回登录。'; return; }
      finish(result);
    }); };
    if (method.capabilities.signUp) {
      const toggle = node('button', '创建新账号', { id: 'mode', type: 'button', className: 'secondary' });
      toggle.onclick = () => { signup = !signup; name.parentElement.hidden = !signup; name.disabled = !signup;
        if (registrationEmail) { registrationEmail.parentElement.hidden = !signup; registrationEmail.disabled = !signup; }
        password.autocomplete = signup ? 'new-password' : 'current-password'; button.textContent = signup ? '注册并继续' : '登录'; toggle.textContent = signup ? '已有账号，去登录' : '创建新账号';
      }; parent.append(toggle);
    }
    const actions = node('div', '', { className: 'actions' });
    if (directory.recovery) actions.append(node('a', '忘记密码', { href: '/recover' }));
    if (directory.emailVerification) {
      const link = node('a', '重新发送验证邮件', { href: '/verify-email' }); actions.append(link);
    }
    parent.append(actions); return;
  }
  const phone = kind === 'phone-otp';
  const identifier = input(form, phone ? '手机号（含国家码）' : '邮箱', phone ? 'phoneNumber' : 'email', phone ? 'tel' : 'email', {
    autocomplete: phone ? 'tel' : 'email', ...(phone ? { pattern: '\\+[1-9][0-9]{6,14}', placeholder: '+8613800138000' } : {}),
  });
  const button = formButton(form, kind === 'magic-link' ? '发送登录链接' : '发送验证码');
  let code, resend;
  const send = async () => {
    if (kind === 'magic-link') {
      await api('sign-in/magic-link', { email: identifier.value, callbackURL: continuation(), errorCallbackURL: location.href });
      status.textContent = '若此邮箱可登录，将收到登录链接。请在此浏览器中打开链接。'; return;
    }
    await api(phone ? 'phone-number/send-otp' : 'email-otp/send-verification-otp', phone ? { phoneNumber: identifier.value } : { email: identifier.value, type: 'sign-in' });
    if (!code) {
      code = input(form, '验证码', 'otp', 'text', { autocomplete: 'one-time-code', inputMode: 'numeric', pattern: '[0-9]{6}', maxLength: 6 });
      form.append(button); button.textContent = '验证并登录'; identifier.readOnly = true;
      resend = node('button', '重新发送验证码', { type: 'button', className: 'secondary' }); resend.onclick = () => run(resend, send); parent.append(resend);
      const change = node('button', phone ? '更换手机号' : '更换邮箱', { type: 'button', className: 'secondary' });
      change.onclick = () => { parent.replaceChildren(); renderMethod(method, parent); }; parent.append(change);
    }
    status.textContent = phone ? '验证码请求已提交，请检查短信。验证码有效期为 5 分钟。' : '验证码请求已提交，请检查收件箱。验证码有效期为 5 分钟。';
  };
  form.onsubmit = event => { event.preventDefault(); run(button, async () => {
    if (!code) { await send(); return; }
    const data = phone ? { phoneNumber: identifier.value, code: code.value } : { email: identifier.value, otp: code.value };
    const result = await api(phone ? 'phone-number/verify' : 'sign-in/email-otp', { ...data, ...(signedQuery ? { oauth_query: signedQuery } : {}) }); finish(result);
  }); };
}
function renderLogin() {
  const methods = directory.methods.filter(method => !selected || method.methodKey === selected);
  if (!methods.length) throw Error('此登录方式尚未开启，请返回项目重新选择');
  const social = node('div', '', { className: 'social' });
  for (const method of methods.filter(item => item.interaction === 'social')) {
    const button = node('button', '使用 ' + method.name + ' 登录', { type: 'button' });
    button.onclick = () => run(button, async () => {
      const result = await api('sign-in/social', { provider: method.methodKey, callbackURL: continuation(), errorCallbackURL: location.href, ...(signedQuery ? { oauth_query: signedQuery } : {}) });
      if (!result.url) throw Error('第三方登录暂时不可用'); finish(result);
    }); social.append(button);
  }
  content.append(social);
  const local = methods.filter(item => item.interaction !== 'social');
  if (social.children.length && local.length) content.append(node('hr', '', { className: 'divider' }));
  const current = node('div');
  if (local.length > 1) {
    const label = node('label', '选择登录方式'), select = node('select', '', { id: 'method-select' });
    for (const method of local) select.append(node('option', method.name, { value: method.methodKey }));
    select.onchange = () => { current.replaceChildren(); error.textContent = ''; status.textContent = ''; renderMethod(local.find(item => item.methodKey === select.value), current); };
    label.append(select); content.append(label);
  }
  content.append(current); if (local.length) renderMethod(local[0], current);
}
async function renderAccount() {
  setTitle('账号安全', '管理此认证来源的账号和通行密钥。');
  const session = await api('get-session');
  if (!session?.user) { location.replace('/login'); return; }
  content.append(node('p', session.user.name || '已登录'), node('p', session.user.email?.endsWith('.invalid') ? (session.user.phoneNumber || '') : session.user.email, { className: 'muted' }));
  const capabilityResponse = await fetch('/auth/account', { credentials: 'include', cache: 'no-store' });
  if (!capabilityResponse.ok) throw Error('无法读取账号安全能力，请重新登录');
  const capabilities = await capabilityResponse.json();
  const passwordAvailable = directory.methods.some(item => ['email','username'].includes(item.methodKey));
  if (!capabilities.hasPassword && passwordAvailable) {
    if (capabilities.canEstablishPassword) {
      const form = node('form'), usernameEnabled = directory.methods.some(item => item.methodKey === 'username');
      if (usernameEnabled) input(form, '用户名', 'username', 'text', { value: session.user.username || '', autocomplete: 'username', pattern: '[a-zA-Z0-9_.]{3,30}', title: '3–30 位字母、数字、下划线或点' });
      const password = input(form, '设置密码', 'password', 'password', { autocomplete: 'new-password', minLength: 8, maxLength: 128 });
      const confirmation = input(form, '确认密码', 'confirmation', 'password', { autocomplete: 'new-password', minLength: 8, maxLength: 128 });
      const button = formButton(form, '设置密码并重新登录');
      form.onsubmit = event => { event.preventDefault(); run(button, async () => {
        if (password.value !== confirmation.value) throw Error('两次密码输入不一致');
        const data = Object.fromEntries(new FormData(form)); delete data.confirmation;
        const response = await fetch('/auth/account/password', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
        if (!response.ok) throw Error(response.status === 403 ? '需要近期身份验证，请重新登录后设置密码' : '密码未建立，请检查用户名和密码格式');
        await api('sign-out', {}); location.assign('/login?optimus_method=' + (usernameEnabled ? 'username' : 'email'));
      }); }; content.append(node('p', '当前账号尚未设置密码。完成设置后即可使用密码登录。', { className: 'muted' }), form);
    } else {
      content.append(node('p', '当前账号尚未设置密码，请先通过邮箱验证码、登录链接或其它可信方式重新验证。', { className: 'muted' }), node('a', '重新验证身份', { href: '/login' }));
    }
  }
  if (capabilities.hasPassword && directory.methods.some(item => item.methodKey === 'username')) {
    const form = node('form'), username = input(form, '用户名', 'username', 'text', { value: session.user.username || '', autocomplete: 'username' }), button = formButton(form, '保存用户名');
    form.onsubmit = event => { event.preventDefault(); run(button, async () => { await api('update-user', { username: username.value }); status.textContent = '用户名已保存。'; }); }; content.append(form);
  }
  if (directory.methods.some(item => item.methodKey === 'passkey')) {
    const list = node('ul'), refresh = async () => {
      const keys = await api('passkey/list-user-passkeys'); list.replaceChildren();
      for (const key of keys) {
        const row = node('li', key.name || '通行密钥'), remove = node('button', '删除', { type: 'button', className: 'secondary' });
        remove.onclick = () => run(remove, async () => { await api('passkey/delete-passkey', { id: key.id }); await refresh(); }); row.append(remove); list.append(row);
      }
      if (!keys.length) list.append(node('li', '尚未添加通行密钥', { className: 'muted' }));
    };
    const add = node('button', '添加通行密钥', { type: 'button' });
    add.onclick = () => run(add, async () => { const result = await client.passkey.addPasskey({ name: '我的通行密钥' }); if (result.error) throw Error('通行密钥添加未完成，请确认浏览器支持后重试'); await refresh(); status.textContent = '通行密钥已添加。'; });
    content.append(node('hr', '', { className: 'divider' }), list, add); await refresh();
  }
  const logout = node('button', '退出此认证来源', { type: 'button', className: 'secondary' });
  logout.onclick = () => run(logout, async () => { await api('sign-out', {}); location.assign('/login'); }); content.append(logout);
}
function renderMailAction() {
  const reset = location.pathname === '/reset-password', verify = location.pathname === '/verify-email';
  setTitle(reset ? '设置新密码' : verify ? '验证邮箱' : '找回密码', reset ? '设置完成后，使用新密码登录。' : '请输入注册时使用的邮箱。');
  const form = node('form'), field = input(form, reset ? '新密码' : '邮箱', reset ? 'newPassword' : 'email', reset ? 'password' : 'email', { autocomplete: reset ? 'new-password' : 'email', ...(reset ? { minLength: 8 } : {}) }), button = formButton(form, reset ? '保存新密码' : '发送邮件');
  form.onsubmit = event => { event.preventDefault(); run(button, async () => {
    if (reset) { await api('reset-password', { newPassword: field.value, token: params.get('token') }); status.textContent = '密码已重设，请返回登录。'; form.hidden = true; }
    else { await api(verify ? 'send-verification-email' : 'request-password-reset', verify ? { email: field.value, callbackURL: location.origin + '/login' } : { email: field.value, redirectTo: location.origin + '/reset-password' }); status.textContent = '若此账号符合条件，邮件已发送，请检查收件箱。'; }
  }); }; content.append(form, node('div', '', { className: 'actions' })); content.lastChild.append(node('a', '返回登录', { href: '/login' }));
}
try {
  const response = await fetch('/auth/methods', { cache: 'no-store' }); if (!response.ok) throw Error('无法读取登录方式，请稍后重试'); directory = await response.json();
  if (location.pathname === '/account') await renderAccount();
  else if (['/recover', '/reset-password', '/verify-email'].includes(location.pathname)) renderMailAction();
  else { renderLogin(); if (params.has('error')) error.textContent = '登录链接或第三方授权未完成，请重新发起登录。'; }
} catch (e) { error.textContent = e.message; }
