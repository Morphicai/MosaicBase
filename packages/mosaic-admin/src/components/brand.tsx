import { BRAND_NAME } from "@mosaic-base/brand";
export function Brand({ compact = false, subtitle }: { compact?: boolean; subtitle?: string }) {
  return <span className="flex min-w-0 items-center gap-2.5">
    <img src="/logo.svg" alt="" width={36} height={36} className="shrink-0" />
    <span className="truncate text-lg font-semibold tracking-tight">{BRAND_NAME}{!compact && subtitle && <span className="block text-xs font-normal text-muted-foreground">{subtitle}</span>}</span>
  </span>;
}
