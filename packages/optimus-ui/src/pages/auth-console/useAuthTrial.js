import { useEffect, useRef, useState } from 'react';
import { message } from 'antd';
import { authConsoleApi } from '../../apis/auth';

export function requireSuccess(result) {
  if (!result?.success) throw new Error(result?.msg || '操作未完成，请重试');
  return result.data;
}

/** One shared administrator trial flow for the source wizard, detail and project publisher. */
export default function useAuthTrial(onVerified) {
  const [pending, setPending] = useState(null);
  const timer = useRef(null);
  const verified = useRef(onVerified);
  verified.current = onVerified;
  useEffect(() => () => clearInterval(timer.current), []);
  const begin = async (connection, realmKey) => {
    if (!realmKey) { message.info('先选择用于验证的项目；验证不会发布登录方式'); return; }
    const popup = window.open('about:blank', '_blank');
    if (popup) popup.opener = null;
    try {
      clearInterval(timer.current);
      setPending(connection.connectionKey);
      const summary = requireSuccess(await authConsoleApi.summary());
      const realm = summary.realms.find(item => item.realmKey === realmKey);
      if (!realm) throw new Error('项目认证入口不存在');
      if (!summary.bindings.some(item => String(item.realmId) === String(realm.realmId) && String(item.connectionId) === String(connection.connectionId))) {
        requireSuccess(await authConsoleApi.bindConnection(realmKey, { connectionId: String(connection.connectionId), enabled: false }));
      }
      const result = requireSuccess(await authConsoleApi.beginTrial(realmKey, connection.connectionKey));
      if (result.kind !== 'redirect') { popup?.close(); setPending(null); message.info('此方式无需供应商跳转，请执行配置检查'); return; }
      if (!popup) throw new Error('浏览器阻止了试登录窗口，请允许本站弹出窗口后重试');
      popup.location.href = result.authorizationUrl;
      const deadline = Date.now() + 15 * 60 * 1000;
      let checking = false;
      timer.current = setInterval(async () => {
        if (checking) return;
        checking = true;
        try {
          const check = requireSuccess(await authConsoleApi.checkConnection(connection.connectionKey));
          if (check.signIn === 'passed') {
            clearInterval(timer.current); setPending(null); message.success('试登录已通过，可以发布到项目');
            await verified.current?.();
          } else if (popup.closed || Date.now() > deadline) {
            clearInterval(timer.current); setPending(null); await verified.current?.();
          }
        } catch { clearInterval(timer.current); setPending(null); message.error('读取验证结果失败，请刷新后重试'); }
        finally { checking = false; }
      }, 2500);
    } catch (error) { popup?.close(); setPending(null); message.error(error.message); }
  };
  return { begin, pending };
}
