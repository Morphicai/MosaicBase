'use client';

import { useRouter } from 'next/navigation';
import { resolvePublicSiteCopy } from '@mosaic-base/site-contract';
import { redirectSiteAuth } from '../../lib/auth-return-path';
import { SiteAuthDialog } from './SiteAuthDialog';

export default function AuthDialog({ mode, language = 'en-US', onClose }: {
  mode: 'login' | 'register'; language?: string; onClose: () => void;
}) {
  const router = useRouter();
  return <SiteAuthDialog open onOpenChange={open => { if (!open) onClose(); }}
    copy={resolvePublicSiteCopy(language)} initialMode={mode} identifierFirst={mode === 'login'}
    onSuccess={() => router.refresh()} onRedirect={(url, realm) => redirectSiteAuth(url, realm)} />;
}
