import { publicSiteText } from '@mosaic-base/site-kit/server';
import { getSitePresentation } from '../../../lib/request-locale';
import { EmbeddedLogin } from '../LoginForms';

export default async function LoginEmbedPage() {
  const { language } = await getSitePresentation();
  return <div className="mx-auto w-full max-w-md px-4 py-8">
    <EmbeddedLogin copy={await publicSiteText(language)} />
  </div>;
}
