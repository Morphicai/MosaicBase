'use client';

import { AuthPanel } from '@mosaic-base/auth-ui';

/** Local debug route uses the same real Realm configuration as production. */
export default function DebugLoginPage() {
  return <main className="min-h-screen bg-[#f6f8fc] px-4 py-14"><AuthPanel title="Authentication debug" /></main>;
}
