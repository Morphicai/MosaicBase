import { AppLink } from '@mosaic-base/site-kit/ui';
import { Home } from 'lucide-react';
import { cmsText, resolvePortalText } from '@mosaic-base/site-kit/server';
import { uiText } from '@mosaic-base/site-kit';
import { getSitePresentation } from '../lib/request-locale';

export default async function NotFound() {
  const { preference, language } = await getSitePresentation();
  const builtIn = uiText(language);
  const text = preference.locale === language && preference.supportedLocales.includes(language)
    ? resolvePortalText(await cmsText(language), builtIn) : builtIn;

  return (
    <div className="min-h-screen flex items-center justify-center px-6">
      <div className="max-w-lg w-full text-center">
        {/* 404 Number */}
        <h1 className="text-8xl font-bold text-neutral-900 dark:text-white mb-4">
          404
        </h1>

        {/* Title */}
        <h2 className="text-2xl font-semibold text-neutral-700 dark:text-neutral-300 mb-3">
          {text.notFoundTitle}
        </h2>

        {/* Description */}
        <p className="text-neutral-500 dark:text-neutral-400 mb-8">
          {text.notFoundDescription}
        </p>

        {/* Back to Home Button */}
        <AppLink
          href="/"
          className="inline-flex items-center gap-2 px-6 py-3 bg-neutral-900 hover:bg-neutral-800 dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-neutral-900 rounded-lg transition-colors"
        >
          <Home className="w-4 h-4" />
          {text.backToHome}
        </AppLink>
      </div>
    </div>
  );
}

