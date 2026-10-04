import Link from "next/link";
import { BrandMark } from "@optimus/design-system";

export default function Footer() {
    return (
        <footer className="mt-auto border-t border-border bg-background">
            <div className="mx-auto flex max-w-7xl flex-col gap-8 px-5 py-10 sm:px-8 md:flex-row md:items-start md:justify-between">
                <div className="max-w-sm">
                    <Link
                        href="/"
                        className="inline-flex items-center gap-2.5 text-lg font-bold"
                    >
                        <BrandMark
                            className="size-8 text-primary"
                            aria-hidden
                        />
                        Morphix
                    </Link>
                    <p className="mt-3 text-sm text-muted-foreground">
                        Your content. Your identity. A platform you can make
                        your own.
                    </p>
                </div>
                <nav
                    aria-label="Footer navigation"
                    className="flex flex-wrap gap-x-7 gap-y-4 text-sm text-muted-foreground"
                >
                    <Link href="/blog" className="hover:text-foreground">
                        Blog
                    </Link>
                    <Link href="/docs" className="hover:text-foreground">
                        Documentation
                    </Link>
                    <a
                        href="https://github.com/Morphicai/morphixai-cms"
                        className="hover:text-foreground"
                    >
                        GitHub
                    </a>
                </nav>
            </div>
            <div className="mx-auto flex max-w-7xl flex-wrap justify-between gap-3 px-5 pb-7 text-xs text-muted-foreground sm:px-8">
                <span>© {new Date().getFullYear()} Morphicai</span>
                <span>Built for self-hosting.</span>
            </div>
        </footer>
    );
}
