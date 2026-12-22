import { BRAND_NAME } from '@mosaic-base/brand';
import { publicSiteText } from '@mosaic-base/site-kit/server';
import { safeReturnPath } from '@mosaic-base/site-kit';
import { AppLink } from '@mosaic-base/site-kit/ui';
import { getSitePresentation } from '../../lib/request-locale';
import { StandaloneLogin } from './LoginForms';

export default async function AuthPage({ searchParams }: {
  searchParams: Promise<{ redirect?: string; mode?: string; realm?: string; application?: string }>;
}) {
  const [{ site, language }, query] = await Promise.all([getSitePresentation(), searchParams]);
  const copy = await publicSiteText(language);
  const returnTo = safeReturnPath(typeof query.redirect === 'string' ? query.redirect : null);
  const realm = typeof query.realm === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(query.realm) ? query.realm : undefined;
  const application = typeof query.application === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(query.application) ? query.application : undefined;
  return <div className="site-container py-12 sm:py-20">
    <div className="site-account-panel">
      <p className="mb-5 text-sm font-semibold text-muted-foreground" lang={site?.language} dir="auto">{site?.name || BRAND_NAME}</p>
      <StandaloneLogin copy={copy} returnTo={returnTo} realmKey={realm} applicationKey={application} locale={language} mode={query.mode === 'register' ? 'register' : 'login'} />
      <AppLink href="/" className="site-account-back">{copy['auth.back']}</AppLink>
    </div>
  </div>;
}
