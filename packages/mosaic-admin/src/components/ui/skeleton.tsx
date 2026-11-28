import type { ReactNode } from "react";
import { cn } from "./utils";

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" data-slot="skeleton" className={cn("rounded-md bg-muted motion-safe:animate-pulse", className)} />;
}

export function SkeletonRegion({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div role="status" aria-label={label} data-slot="loading-skeleton" className={className}>
      <span className="sr-only">{label}</span>
      <div aria-hidden="true">{children}</div>
    </div>
  );
}

export function SkeletonRows({ rows = 2 }: { rows?: number }) {
  return (
    <div aria-hidden="true" className="overflow-hidden rounded-lg border">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="grid h-14 grid-cols-[1.4fr_1fr] items-center gap-4 border-b px-4 last:border-b-0 sm:grid-cols-[1.4fr_1fr_1fr]">
          <Skeleton className="h-3 w-4/5 max-w-32" />
          <Skeleton className="h-3 w-3/4 max-w-24" />
          <Skeleton className="hidden h-3 w-3/5 max-w-20 sm:block" />
        </div>
      ))}
    </div>
  );
}
