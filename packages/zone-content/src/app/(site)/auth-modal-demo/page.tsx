'use client';

import { AuthPanel } from '@mosaic-base/auth-ui';

/** Local preview of the same configuration-driven login panel used by Portal. */
export default function AuthDemoPage() {
  return <main className="min-h-screen bg-[#f6f8fc] px-4 py-14"><AuthPanel title="Authentication preview" /></main>;
}
