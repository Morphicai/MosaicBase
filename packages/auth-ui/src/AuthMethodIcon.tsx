'use client';
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { AuthMethod } from '@mosaic-base/auth-sdk';
import {
  siApple, siGithub, siFacebook, siDiscord, siKakao, siX, siWechat, siKeycloak,
  siBitbucket, siGitlab, siNotion, siSpotify, siZoom, siTiktok, siLine, siTwitch, siReddit,
} from 'simple-icons';

export type AuthMethodIconRenderer = (method: AuthMethod) => ReactNode | undefined;
const brands: Record<string, { path: string }> = {
  apple: siApple, github: siGithub, facebook: siFacebook, discord: siDiscord, kakao: siKakao,
  twitter: siX, wechat: siWechat, keycloak: siKeycloak, bitbucket: siBitbucket, gitlab: siGitlab,
  notion: siNotion, spotify: siSpotify, zoom: siZoom, tiktok: siTiktok, line: siLine, twitch: siTwitch, reddit: siReddit,
};

function StandardIcon({ slug }: { slug: string }) {
  const common = { width: 20, height: 20, 'aria-hidden': true as const, focusable: false as const };
  if (slug === 'google') return <svg {...common} viewBox="0 0 18 18">
    <path fill="#4285F4" d="M17.64 9.205c0-.638-.057-1.252-.164-1.841H9v3.481h4.844a4.14 4.14 0 0 1-1.797 2.716v2.258h2.909c1.702-1.567 2.684-3.875 2.684-6.614Z" />
    <path fill="#34A853" d="M9 18c2.43 0 4.468-.806 5.956-2.181l-2.909-2.258c-.806.54-1.837.859-3.047.859-2.344 0-4.328-1.583-5.036-3.711H.957v2.332A9 9 0 0 0 9 18Z" />
    <path fill="#FBBC05" d="M3.964 10.709a5.41 5.41 0 0 1 0-3.418V4.959H.957a9 9 0 0 0 0 8.082l3.007-2.332Z" />
    <path fill="#EA4335" d="M9 3.58c1.321 0 2.507.454 3.441 1.346l2.582-2.582C13.463.892 11.426 0 9 0A9 9 0 0 0 .957 4.959l3.007 2.332C4.672 5.163 6.656 3.58 9 3.58Z" />
  </svg>;
  if (slug === 'microsoft') return <svg {...common} viewBox="0 0 24 24">
    <path fill="#F25022" d="M1 1h10v10H1z" /><path fill="#7FBA00" d="M13 1h10v10H13z" />
    <path fill="#00A4EF" d="M1 13h10v10H1z" /><path fill="#FFB900" d="M13 13h10v10H13z" />
  </svg>;
  if (slug === 'linkedin') return <svg {...common} viewBox="0 0 24 24" fill="currentColor"><path d="M20.45 20.45h-3.56v-5.57c0-1.33-.03-3.04-1.85-3.04-1.86 0-2.14 1.45-2.14 2.94v5.67H9.34V9h3.42v1.56h.05c.48-.9 1.64-1.85 3.37-1.85 3.6 0 4.27 2.37 4.27 5.45v6.29ZM5.32 7.43a2.07 2.07 0 1 1 0-4.14 2.07 2.07 0 0 1 0 4.14ZM7.1 20.45H3.54V9H7.1v11.45Z" /></svg>;
  if (slug === 'slack') return <svg {...common} viewBox="0 0 24 24">
    <path fill="#36C5F0" d="M8.5 1a2 2 0 0 1 2 2v5h-2a2 2 0 0 1-2-2V3a2 2 0 0 1 2-2ZM3 6.5a2 2 0 1 1 0 4H1v-2a2 2 0 0 1 2-2Z" />
    <path fill="#2EB67D" d="M23 8.5a2 2 0 0 1-2 2h-5v-2a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2ZM17.5 3a2 2 0 1 1-4 0V1h2a2 2 0 0 1 2 2Z" />
    <path fill="#ECB22E" d="M15.5 23a2 2 0 0 1-2-2v-5h2a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2ZM21 17.5a2 2 0 1 1 0-4h2v2a2 2 0 0 1-2 2Z" />
    <path fill="#E01E5A" d="M1 15.5a2 2 0 0 1 2-2h5v2a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2ZM6.5 21a2 2 0 1 1 4 0v2h-2a2 2 0 0 1-2-2Z" />
  </svg>;
  const brand = brands[slug];
  if (brand) return <svg {...common} viewBox="0 0 24 24" fill="currentColor"><path d={brand.path} /></svg>;
  const paths: Record<string, ReactNode> = {
    email: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 6 9 7 9-7" /></>,
    phone: <><rect x="6" y="2" width="12" height="20" rx="3" /><path d="M10 18h4" /></>,
    'username-password': <><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3" /></>,
    passkey: <><circle cx="8" cy="9" r="5" /><path d="m12 13 8 8m-3-3 3-3m-6 0 3-3" /></>,
    anonymous: <><circle cx="12" cy="7" r="4" /><path d="M4 21v-2a8 8 0 0 1 16 0v2" /></>,
  };
  return <svg {...common} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    {paths[slug] || <><path d="M12 3 4 6v6c0 5 8 9 8 9s8-4 8-9V6l-8-3Z" /><path d="m8 12 3 3 5-6" /></>}
  </svg>;
}

/** Images remain data; executable provider markup is never mounted. */
export function AuthMethodIcon({ method, render, theme = 'system' }: {
  method: AuthMethod; render?: AuthMethodIconRenderer; theme?: 'light' | 'dark' | 'system';
}) {
  const imageKey = [method.logo?.url, method.logo?.darkUrl, theme].join('|');
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const custom = render?.(method);
  if (custom === null) return null;
  const knownSlug = method.slug === 'google' || method.slug === 'microsoft' || method.slug === 'linkedin' || method.slug === 'slack' || brands[method.slug] || ['email', 'phone', 'username-password', 'passkey', 'anonymous'].includes(method.slug);
  const fallback = <StandardIcon slug={knownSlug ? method.slug : method.icon} />;
  const src = theme === 'dark' ? method.logo?.darkUrl || method.logo?.url : method.logo?.url;
  return <span className="auth-method-icon" data-auth-slug={method.slug} aria-hidden="true" style={{ display: 'inline-flex', width: 20, height: 20, flexShrink: 0, alignItems: 'center', justifyContent: 'center' }}>
    {custom !== undefined ? custom : src && failedImage !== imageKey ? <picture>
      {theme === 'system' && method.logo?.darkUrl && <source media="(prefers-color-scheme: dark)" srcSet={method.logo.darkUrl} />}
      <img src={src} alt="" width={20} height={20} referrerPolicy="no-referrer" style={{ display: 'block', objectFit: 'contain' }} onError={() => setFailedImage(imageKey)} />
    </picture> : fallback}
  </span>;
}
