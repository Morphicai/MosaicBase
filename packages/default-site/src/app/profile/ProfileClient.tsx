'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@mosaic-base/auth-ui';
import { LogOut, RefreshCw, UserRound } from 'lucide-react';
import { Card } from '../../components/card';
import { Button } from '../../components/site-controls';

const signInPath = '/auth?redirect=/profile';

export default function ProfileClient({ locale = 'en-US' }: { locale?: string }) {
  const { client, state } = useAuth();
  const router = useRouter();
  const user = state.status === 'authenticated' ? state.user : null;
  useEffect(() => { if (state.status === 'anonymous') router.replace(signInPath); }, [state.status, router]);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const t = locale === 'zh-CN' ? {
    title: '个人资料', description: '查看当前登录账号与身份信息。', nickname: '昵称', username: '用户名',
    email: '邮箱地址', phone: '手机号', created: '注册时间', id: '用户 ID', reload: '重新读取',
    logout: '退出登录', error: '身份服务暂不可用，请重试。', verifying: '正在验证登录状态…',
  } : {
    title: 'Profile', description: 'View your current account and identity.', nickname: 'Nickname', username: 'Username',
    email: 'Email', phone: 'Phone', created: 'Registered', id: 'User ID', reload: 'Reload profile',
    logout: 'Sign out', error: 'The identity service is unavailable. Try again.', verifying: 'Verifying platform session…',
  };

  async function run(signOut = false) {
    if (!client || pending.current) return;
    pending.current = true;
    setBusy(true);
    setFailed(false);
    try {
      if (signOut) {
        const result = await client.signOut();
        if (result.error) setFailed(true);
        else router.replace(signInPath);
      } else {
        const result = await client.getUser();
        if (result.error) setFailed(true);
        else if (!result.data.user) router.replace(signInPath);
      }
    } catch {
      setFailed(true);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  if (!user) return <section className="mx-auto max-w-4xl px-4 py-8 sm:px-6" role="status">
    {state.status === 'unavailable' || failed ? t.error : t.verifying}
  </section>;

  const values = [
    [t.username, user.username], [t.nickname, user.nickname], [t.email, user.email], [t.phone, user.phone],
    [t.created, user.createdAt ? new Date(user.createdAt).toLocaleDateString(locale, { timeZone: 'UTC' }) : null],
    [t.id, user.userId],
  ];
  const name = user.nickname || user.username || user.email || user.phone || t.title;
  return <section className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-12" aria-labelledby="profile-title">
    <h1 id="profile-title" className="text-3xl font-semibold tracking-tight">{t.title}</h1>
    <p className="mt-2 text-sm text-muted-foreground">{t.description}</p>
    {failed && <p role="alert" className="mt-4 text-sm text-muted-foreground">{t.error}</p>}
    <Card className="mt-6 gap-5 p-5 sm:p-8">
      <h2 className="flex items-center gap-2 break-all text-xl font-semibold"><UserRound className="size-5 shrink-0 text-muted-foreground" />{name}</h2>
      <dl className="grid gap-3 sm:grid-cols-2">
        {values.map(([label, value]) => <div key={label} className="rounded-lg border border-border bg-muted/50 p-3">
          <dt className="mb-1 text-sm text-muted-foreground">{label}</dt>
          <dd className="break-all text-sm">{value || '—'}</dd>
        </div>)}
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={busy || !client} onClick={() => void run()}><RefreshCw />{t.reload}</Button>
        <Button type="button" variant="ghost" disabled={busy || !client} onClick={() => void run(true)}><LogOut />{t.logout}</Button>
      </div>
    </Card>
  </section>;
}
