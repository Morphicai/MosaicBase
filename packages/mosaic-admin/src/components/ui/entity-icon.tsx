import {
  BookOpen, Box, BriefcaseBusiness, CalendarDays, ChartNoAxesColumn, CodeXml, Compass,
  Database, Eye, FilePenLine, FileText, FlaskConical, Globe, KeyRound, Languages, Megaphone,
  Newspaper, Rocket, Server, ServerCog, Shapes, Shield, ShieldCheck, ShoppingCart, Tags, UserRound, Users,
} from "lucide-react";
import { cn } from "./utils";

export const entityIcons = {
  "shield-check": { Icon: ShieldCheck, label: "admin.icons.shield", tone: "bg-blue-50 text-blue-800 dark:bg-blue-950 dark:text-blue-200" },
  "server-cog": { Icon: ServerCog, label: "admin.icons.servercog", tone: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200" },
  "code-xml": { Icon: CodeXml, label: "admin.icons.code", tone: "bg-violet-50 text-violet-800 dark:bg-violet-950 dark:text-violet-200" },
  compass: { Icon: Compass, label: "admin.icons.compass", tone: "bg-teal-50 text-teal-800 dark:bg-teal-950 dark:text-teal-200" },
  megaphone: { Icon: Megaphone, label: "admin.icons.megaphone", tone: "bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200" },
  "file-pen-line": { Icon: FilePenLine, label: "admin.icons.document", tone: "bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" },
  eye: { Icon: Eye, label: "admin.icons.eye", tone: "bg-sky-50 text-sky-800 dark:bg-sky-950 dark:text-sky-200" },
  "user-round": { Icon: UserRound, label: "admin.icons.person" },
  users: { Icon: Users, label: "admin.icons.team" },
  "key-round": { Icon: KeyRound, label: "admin.icons.key" },
  "book-open": { Icon: BookOpen, label: "admin.icons.book", tone: "bg-indigo-50 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200" },
  rocket: { Icon: Rocket, label: "admin.icons.rocket", tone: "bg-violet-50 text-violet-800 dark:bg-violet-950 dark:text-violet-200" },
  "flask-conical": { Icon: FlaskConical, label: "admin.icons.flask", tone: "bg-teal-50 text-teal-800 dark:bg-teal-950 dark:text-teal-200" },
  "briefcase-business": { Icon: BriefcaseBusiness, label: "admin.icons.briefcase" },
  newspaper: { Icon: Newspaper, label: "admin.icons.newspaper", tone: "bg-indigo-50 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200" },
  "calendar-days": { Icon: CalendarDays, label: "admin.icons.calendar", tone: "bg-teal-50 text-teal-800 dark:bg-teal-950 dark:text-teal-200" },
  box: { Icon: Box, label: "admin.icons.package" },
  chart: { Icon: ChartNoAxesColumn, label: "admin.icons.chart" },
  database: { Icon: Database, label: "admin.icons.database" },
  "file-text": { Icon: FileText, label: "admin.icons.file" },
  globe: { Icon: Globe, label: "admin.icons.globe" },
  languages: { Icon: Languages, label: "admin.icons.languages" },
  tags: { Icon: Tags, label: "admin.icons.tags" },
  server: { Icon: Server, label: "admin.icons.server" },
  shield: { Icon: Shield, label: "admin.icons.shieldplain" },
  "shopping-cart": { Icon: ShoppingCart, label: "admin.icons.cart" },
} as const;

type IconKey = keyof typeof entityIcons;
// Previously registered service manifests can still carry these names.
const aliases = new Map<string, IconKey>([
  ["notificationoutlined", "megaphone"],
  ["shoppingcartoutlined", "shopping-cart"],
  ["teamoutlined", "users"],
]);

export function resolveIconName(icon?: string | null): IconKey | null {
  if (!icon?.trim()) return null;
  const key = icon.trim().toLowerCase();
  return aliases.get(key) ?? (Object.hasOwn(entityIcons, key) ? key as IconKey : null);
}

const sizes = {
  xs: { badge: "size-6 rounded", glyph: "size-3.5" },
  sm: { badge: "size-8 rounded-md", glyph: "size-4" },
  md: { badge: "size-9 rounded-lg text-sm", glyph: "size-[18px]" },
};

const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
function takeCharacters(text: string, count: number): string {
  if (!segmenter) return Array.from(text).slice(0, count).join("");
  let result = "";
  for (const { segment } of segmenter.segment(text)) {
    if (count-- === 0) break;
    result += segment;
  }
  return result;
}

/** Decorative identity mark. Put the visible name next to it. */
export function EntityIcon({ icon, name, fallbackText, size = "sm", className }: {
  icon?: string | null;
  name?: string | null;
  /** Optional text (up to two characters) to use before falling back to the name. */
  fallbackText?: string;
  size?: keyof typeof sizes;
  className?: string;
}) {
  const key = resolveIconName(icon);
  const entry = key ? entityIcons[key] : undefined;
  const Icon = entry?.Icon;
  const fallback = takeCharacters(fallbackText?.trim() || "", 2) || takeCharacters(name?.trim() || "", 1).toUpperCase();
  const tone = entry && "tone" in entry && typeof entry.tone === "string" ? entry.tone : "bg-muted text-foreground";
  return (
    <span aria-hidden="true" className={cn("flex shrink-0 items-center justify-center text-xs font-semibold", sizes[size].badge, tone, className)}>
      {Icon ? <Icon className={sizes[size].glyph} /> : fallback || <Shapes className={sizes[size].glyph} />}
    </span>
  );
}
