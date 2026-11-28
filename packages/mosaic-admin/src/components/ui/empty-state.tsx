import type { ReactNode } from "react";
import { cn } from "./utils";

export function EmptyState({ icon, title, description, action, compact, className }: {
  icon: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  compact?: boolean;
  className?: string;
}) {
  return (
    <div
      data-slot="empty-state"
      className={cn(
        "flex min-w-0 gap-3 rounded-lg border border-dashed bg-muted/25",
        compact ? "items-start px-4 py-4" : "flex-col items-center px-6 py-8 text-center sm:py-10",
        className,
      )}
    >
      <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-background text-muted-foreground [&_svg]:size-[18px]">
        {icon}
      </span>
      <div className="min-w-0 max-w-md space-y-1.5">
        <p className="text-sm font-semibold leading-snug">{title}</p>
        {description && <p className="text-sm leading-relaxed text-muted-foreground">{description}</p>}
        {action && <div className="flex flex-wrap justify-center gap-2 pt-2">{action}</div>}
      </div>
    </div>
  );
}
