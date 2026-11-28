import type { InterfaceKey } from "./interface-text";
import type { EditableContentText } from "./content-references";

export const HOME_COPY_PATH = "/site/home-copy";
export const HOME_COPY_CORE_ROUTE = "system/content/home-copy";
export const HOME_COPY_READ = "platform:dictionary:read";
export const HOME_COPY_WRITE = "platform:dictionary:write";

export function homeCopyPilotEnabled(): boolean {
  return extendedHomeCopyEnabled() || (process.env.NODE_ENV === "development" && process.env.MOSAIC_ADMIN_PAYLOAD_PILOT === "1");
}

export function extendedHomeCopyEnabled(): boolean {
  return process.env.MOSAIC_ADMIN_BUILTIN_CONTENT === "true";
}

type CopyField = { key: string; label: InterfaceKey };
export const heroCopyFields: CopyField[] = [
  { key: "home.hero.title", label: "admin.homecopy.herotitle" },
  { key: "home.hero.subtitle", label: "admin.homecopy.herosubtitle" },
  { key: "home.hero.ctaLabel", label: "admin.homecopy.ctalabel" },
];
export const extendedHomeCopyFields: Array<CopyField & { maxLength: number }> = [
  { key: "home.hero.ctaHref", label: "admin.homecopy.ctahref", maxLength: 500 },
  { key: "home.hero.image", label: "admin.homecopy.heroimage", maxLength: 500 },
  { key: "home.intro.html", label: "admin.homecopy.introhtml", maxLength: 65536 },
];
export const highlightCopyFields: { index: number; fields: CopyField[] }[] = Array.from({ length: 4 }, (_, index) => ({
  index: index + 1,
  fields: [
    { key: `home.highlights.${index + 1}.title`, label: "admin.homecopy.highlighttitle" },
    { key: `home.highlights.${index + 1}.description`, label: "admin.homecopy.highlightdescription" },
  ],
}));
export const homeCopyKeys = new Set([...heroCopyFields, ...highlightCopyFields.flatMap(group => group.fields)].map(field => field.key));
export type HomeCopyRow = { key: string; value: EditableContentText };

