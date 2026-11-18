import type { ComponentProps } from 'react';
import { cn } from '@mosaic-base/site-kit';

// shadcn/ui New York card; can render in the server tree.
export function Card({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="card" className={cn('flex flex-col rounded-xl border border-border bg-card text-card-foreground shadow-xs', className)} {...props} />;
}
