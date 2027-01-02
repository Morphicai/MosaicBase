import { notFound } from 'next/navigation';
import { publicSiteText } from '@mosaic-base/site-kit/server';
import { safeReturnPath } from '@mosaic-base/site-kit';
import { getSitePresentation } from '../../lib/request-locale';
import { StandaloneLogin } from './LoginForms';

export default async function AuthPage({ searchParams }: {
  searchParams: Promise<{ redirect?: string; mode?: string; realm?: string; application?: string; auth_link?: string }>;
}) {
  if (process.env.MOSAIC_ENABLE_AUTH_PAGE !== '1') notFound();
  const [{ language }, query] = await Promise.all([getSitePresentation(), searchParams]);
  const copy = await publicSiteText(language);
  const returnTo = safeReturnPath(typeof query.redirect === 'string' ? query.redirect : null);
  const realm = typeof query.realm === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(query.realm) ? query.realm : undefined;
  const application = typeof query.application === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(query.application) ? query.application : undefined;
  const siteInteraction = Boolean(realm && application && /^\/api\/site-oidc\/interaction\/[A-Za-z0-9_-]{1,128}$/.test(returnTo));
  return <div className="site-container py-12 sm:py-20">
    <div className="site-auth-page">
      <StandaloneLogin copy={copy} returnTo={returnTo} realmKey={realm} applicationKey={application}
        locale={language} requireFreshSignIn={siteInteraction} mode={query.mode === 'register' ? 'register' : 'login'} linkRequired={query.auth_link === 'required'} />
    </div>
  </div>;
}
