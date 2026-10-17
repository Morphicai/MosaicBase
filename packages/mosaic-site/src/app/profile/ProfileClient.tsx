"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@mosaic-base/auth-ui";
import type { AuthUser } from "@mosaic-base/auth-sdk";

export type ProfileUser = AuthUser;

export default function ProfileClient({
    initialUser,
    locale = "en-US",
}: {
    initialUser: ProfileUser;
    locale?: string;
}) {
    const { client, state } = useAuth();
    const router = useRouter();
    const user = state.status === 'authenticated' ? state.user : null;
    useEffect(() => { if (state.status === 'anonymous') router.replace('/auth?redirect=/profile'); }, [state.status, router]);
    const [busy, setBusy] = useState(false);
    const pending = useRef(false);
    const [failed, setFailed] = useState(false);
    const zh = locale === "zh-CN";
    const t = zh
        ? {
              title: "个人资料",
              description: "查看当前登录账号与身份信息。",
              nickname: "昵称",
              username: "用户名",
              email: "邮箱地址",
              phone: "手机号",
              created: "注册时间",
              id: "用户 ID",
              reload: "重新读取",
              logout: "退出登录",
              docs: "查看文档",
              error: "身份服务暂不可用，请重试。",
          }
        : {
              title: "Profile",
              description: "View your current account and identity.",
              nickname: "Nickname",
              username: "Username",
              email: "Email",
              phone: "Phone",
              created: "Registered",
              id: "User ID",
              reload: "Reload profile",
              logout: "Sign out",
              docs: "Read the documentation",
              error: "The identity service is unavailable. Try again.",
          };

    async function run(signOut = false) {
        if (pending.current) return;
        pending.current = true;
        setBusy(true);
        setFailed(false);
        try {
            if (!client) throw new Error("Identity not ready");
            if (signOut) {
                const result = await client.signOut();
                if (result.error) throw result.error;
                router.replace("/auth?redirect=/profile");
                router.refresh();
            } else {
                const result = await client.getUser();
                if (result.error) throw result.error;
                if (!result.data.user) {
                    router.replace("/auth?redirect=/profile");
                    return;
                }

            }
        } catch {
            setFailed(true);
        } finally {
            pending.current = false;
            setBusy(false);
        }
    }
    if (!user) return <section className="mx-auto max-w-4xl px-6 py-12" role="status">{state.status === 'unavailable' ? t.error : 'Verifying platform session…'}</section>;
    const values = [
        [t.username, user.username],
        [t.nickname, user.nickname],
        [t.email, user.email],
        [t.phone, user.phone],
        [
            t.created,
            user.createdAt
                ? new Date(user.createdAt).toLocaleDateString(locale)
                : null,
        ],
        [t.id, user.userId],
    ];
    const name =
        user.nickname || user.username || user.email || user.phone || "User";
    return (
        <section
            className="mx-auto w-full max-w-4xl space-y-6 px-4 py-12 sm:px-6"
            aria-labelledby="profile-title"
        >
            <div className="space-y-2">
                <h1 id="profile-title" className="text-3xl font-bold">
                    {t.title}
                </h1>
                <p className="text-gray-600 dark:text-gray-400">
                    {t.description}
                </p>
            </div>
            {failed && (
                <p
                    role="alert"
                    className="text-sm text-red-700 dark:text-red-300"
                >
                    {t.error}
                </p>
            )}
            <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-700 dark:bg-gray-800 sm:p-8">
                <h2 className="mb-6 break-all text-xl font-semibold">{name}</h2>
                <dl className="grid gap-6 sm:grid-cols-2">
                    {values.map(([label, value]) => (
                        <div key={label}>
                            <dt className="mb-2 text-sm text-gray-500 dark:text-gray-400">
                                {label}
                            </dt>
                            <dd className="break-all rounded-md border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-600 dark:bg-gray-700">
                                {value || "—"}
                            </dd>
                        </div>
                    ))}
                </dl>
                <div className="mt-8 flex flex-wrap gap-3">
                    <button
                        disabled={busy || !client}
                        onClick={() => void run()}
                        className="rounded-lg border px-4 py-2 text-sm disabled:opacity-50"
                    >
                        {t.reload}
                    </button>
                    <button
                        disabled={busy || !client}
                        onClick={() => void run(true)}
                        className="rounded-lg bg-gray-900 px-4 py-2 text-sm text-white disabled:opacity-50 dark:bg-gray-100 dark:text-gray-900"
                    >
                        {t.logout}
                    </button>
                    <Link
                        href="/docs"
                        className="rounded-lg px-4 py-2 text-sm underline"
                    >
                        {t.docs}
                    </Link>
                </div>
            </div>
        </section>
    );
}
