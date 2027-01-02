import { notFound } from 'next/navigation';
import { CenterLogin } from './CenterLogin';

export const dynamic = 'force-dynamic';

export default function MorphixLoginPage() {
  const connectionKey = process.env.MORPHIX_MOSAIC_LOGIN_CONNECTION;
  if (process.env.MORPHIX_MOSAIC_LOGIN_ENABLED !== '1' ||
      process.env.MORPHIX_MOSAIC_LOGIN_CENTER !== 'https://cms.dev.morphix.app' || !connectionKey) notFound();
  return <CenterLogin connectionKey={connectionKey} />;
}
