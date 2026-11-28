import type { ReactNode } from "react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton, SkeletonRegion, SkeletonRows } from "@/components/ui/skeleton";

type Heading = { title: string; description?: string; actions?: ReactNode };

export function WorkspacePageHeading({ title, description, actions, children }: Heading & { children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0 space-y-2">
        <h1 className="text-2xl font-semibold leading-snug tracking-tight [overflow-wrap:anywhere]">{title}</h1>
        {description && <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">{description}</p>}
        {children}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function WorkspaceSectionHeading({ title, description, actions }: Heading) {
  return (
    <CardHeader className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 space-y-1.5">
        <h2 className="font-semibold leading-snug [overflow-wrap:anywhere]">{title}</h2>
        {description && <p className="max-w-prose text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </CardHeader>
  );
}

export function WorkspacePageSkeleton({ label, panels = 1 }: { label: string; panels?: number }) {
  return (
    <SkeletonRegion label={label}>
      <div className="space-y-6">
        <div className="space-y-3">
          <Skeleton className="h-7 w-32" />
          <Skeleton className="h-3.5 w-3/4 max-w-96" />
        </div>
        {Array.from({ length: panels }, (_, index) => (
          <Card key={index}>
            <CardHeader>
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-3 w-4/5 max-w-64" />
            </CardHeader>
            <CardContent><SkeletonRows /></CardContent>
          </Card>
        ))}
      </div>
    </SkeletonRegion>
  );
}
