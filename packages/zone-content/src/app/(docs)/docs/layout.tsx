import { Suspense } from 'react';
import { DocumentationShell } from '@/components/docs/DocumentationShell';

export default function DocsLayout({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={<div className="mx-auto max-w-5xl px-6 py-12">Mosaic Base · Documentation</div>}>
    <DocumentationShell>{children}</DocumentationShell>
  </Suspense>;
}
