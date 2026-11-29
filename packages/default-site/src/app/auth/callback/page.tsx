import { publicSiteText } from '@mosaic-base/site-kit/server';
import { getSitePresentation } from '../../../lib/request-locale';
import { CallbackResult } from './CallbackResult';

export default async function AuthCallbackPage({ searchParams }: {
  searchParams: Promise<{ error?: string; auth_link?: string; auth_result?: string }>;
}) {
  const [{ language }, query] = await Promise.all([getSitePresentation(), searchParams]);
  const failure = query.auth_result === 'cancelled' || query.error === 'access_denied' ? 'cancelled'
    : query.auth_result === 'denied' ? 'denied'
    : query.auth_result === 'unavailable' || typeof query.error === 'string' ? 'unavailable' : undefined;
  return <CallbackResult copy={await publicSiteText(language)} failure={failure} linkRequired={query.auth_link === 'required'} />;
}
