import Link from "next/link";
import { BrandMark } from "@optimus/design-system";
import type { ResolvedSiteConfig } from "@optimus/site-contract";
import { localHref } from "../../lib/locale";
export default function Footer({ site, language }: { site: ResolvedSiteConfig; language: string }) {
    return <footer className="mt-auto border-t border-border bg-background"><div className="mx-auto flex max-w-7xl flex-col gap-8 px-5 py-10 sm:px-8 md:flex-row md:items-start md:justify-between"><div className="max-w-sm"><Link href={`/${language}`} className="inline-flex items-center gap-2.5 text-lg font-bold">{site.logoUrl ? <img src={site.logoUrl} alt="" className="size-8 object-contain" /> : <BrandMark className="size-8 text-primary" aria-hidden />}{site.name}</Link><p className="mt-3 whitespace-pre-line text-sm text-muted-foreground">{site.footer.text}</p></div><nav aria-label="Footer navigation" className="flex flex-wrap gap-x-7 gap-y-4 text-sm text-muted-foreground">{site.footer.links.map((link, index) => <Link key={index} href={localHref(link.href, language)} className="hover:text-foreground">{link.label}</Link>)}</nav></div><div className="mx-auto flex max-w-7xl flex-wrap justify-between gap-3 px-5 pb-7 text-xs text-muted-foreground sm:px-8"><span>© {new Date().getFullYear()} {site.name}</span><span>Powered by Morphix</span></div></footer>;
}
