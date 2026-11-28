import 'server-only';
import { cache } from 'react';
import { headers } from 'next/headers';
import { readRequestAuth } from '@mosaic-base/site-kit/server';

// Layout and profile independently enforce session state but share the same request-scoped read.
export const getSiteAuth = cache(async (includeConfig = false) =>
  readRequestAuth(new Headers(await headers()), includeConfig),
);
