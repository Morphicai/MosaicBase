import { redirect } from 'next/navigation';
import { publicSiteText } from '@mosaic-base/site-kit/server';
import { AppLink, SiteButton } from '@mosaic-base/site-kit/ui';
import { getSitePresentation } from '../../lib/request-locale';
import { getSiteAuth } from '../../lib/request-auth';
import ProfileClient from './ProfileClient';

export const dynamic = 'force-dynamic';

export default async function ProfilePage() {
  const [{ session }, { language }] = await Promise.all([getSiteAuth(false), getSitePresentation()]);
  if (!session.error && !session.data.user) redirect('/auth?redirect=/profile');
  const copy = await publicSiteText(language);

  if (session.error) return <section className="site-container py-12 sm:py-20" aria-labelledby="profile-title">
    <h1 id="profile-title" className="site-title">{copy['profile.title']}</h1>
    <p role="alert" className="site-lead mt-4">{copy[session.error.status === 403 ? 'auth.permission' : 'auth.sessionUnavailable']}</p>
    <div className="mt-6 flex flex-wrap gap-2">
      {session.error.status !== 403 && <SiteButton asChild><a href="/profile">{copy['site.retry']}</a></SiteButton>}
      <SiteButton asChild variant="outline"><AppLink href="/">{copy['auth.back']}</AppLink></SiteButton>
    </div>
  </section>;

  return <ProfileClient copy={copy} locale={language} />;
}
