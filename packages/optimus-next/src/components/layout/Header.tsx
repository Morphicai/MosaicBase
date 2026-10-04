"use client";

import Link from "next/link";
import { useState } from "react";
import { Menu, X, LogOut, UserRound } from "lucide-react";
import { BrandMark, Button } from "@optimus/design-system";
import { useAuth } from "@optimus/auth-ui";
import AuthDialog from "./AuthDialog";

export default function Header({ site }: { site: import("@optimus/site-contract").SiteConfig }) {
    const navigation = site.navigation;
    const [menuOpen, setMenuOpen] = useState(false);
    const [authMode, setAuthMode] = useState<"login" | "register" | null>(null);
    const [error, setError] = useState("");
    const { client, state, config } = useAuth();
    const user = state.user;
    const name =
        user?.nickname ||
        user?.username ||
        user?.email?.split("@")[0] ||
        user?.phone ||
        "Account";
    const canRegister =
        config?.methods.some(
            (method) =>
                method.form?.operations?.includes("signUp") ||
                method.credentialRequest?.registrationEnabled,
        ) === true;
    const signOut = async () => {
        const result = await client?.signOut();
        setError(result?.error ? "Sign out failed. Please try again." : "");
    };
    const open = (mode: "login" | "register") => {
        setMenuOpen(false);
        setAuthMode(mode);
    };
    const accountActions = (
        <>
            {state.status === "authenticated" && user ? (
                <>
                    <Button asChild variant="ghost">
                        <Link href="/profile">
                  {user.avatar ? <img src={user.avatar} alt="" className="size-7 rounded-full object-cover" /> : <UserRound aria-hidden />}{" "}
                            <span className="max-w-40 truncate">{name}</span>
                        </Link>
                    </Button>
                    <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Sign out"
                        onClick={() => void signOut()}
                    >
                        <LogOut aria-hidden />
                    </Button>
                </>
            ) : (
                <>
                    <Button
                        variant="ghost"
                        disabled={state.status === "initializing"}
                        onClick={() => open("login")}
                    >
                        Sign in
                    </Button>
                    {canRegister && (
                        <Button onClick={() => open("register")}>
                            Create account
                        </Button>
                    )}
                </>
            )}
        </>
    );
    return (
        <header className="sticky top-0 z-40 border-b border-border bg-background">
            <div className="mx-auto flex h-18 max-w-7xl items-center justify-between gap-6 px-5 sm:px-8">
                <Link
                    href="/"
                    aria-label={`${site.name} home`}
                    className="flex shrink-0 items-center gap-2.5 text-xl font-bold tracking-tight"
                >
                    {site.logoUrl ? <img src={site.logoUrl} alt="" className="size-9 object-contain" /> : <BrandMark className="size-9 text-primary" aria-hidden />}
                    <span className="max-w-40 truncate sm:max-w-52">{site.name}</span>
                </Link>
                <nav
                    aria-label="Main navigation"
                    className="hidden items-center gap-7 text-sm font-medium md:flex"
                >
                    {navigation.map((item) => (
                        <Link
                            key={navigation.indexOf(item)}
                            href={item.href}
                            className="text-muted-foreground hover:text-foreground"
                        >
                            {item.label}
                        </Link>
                    ))}
                </nav>
                <div className="hidden items-center gap-2 md:flex">
                    {accountActions}
                </div>
                <Button
                    variant="ghost"
                    size="icon"
                    className="md:hidden"
                    aria-label={
                        menuOpen ? "Close navigation" : "Open navigation"
                    }
                    aria-expanded={menuOpen}
                    aria-controls="mobile-navigation"
                    onClick={() => setMenuOpen(!menuOpen)}
                >
                    {menuOpen ? <X aria-hidden /> : <Menu aria-hidden />}
                </Button>
            </div>
            {menuOpen && (
                <nav
                    id="mobile-navigation"
                    aria-label="Mobile navigation"
                    className="border-t border-border px-5 py-4 md:hidden"
                >
                    <div className="flex flex-col gap-1">
                        {navigation.map((item) => (
                            <Link
                                key={navigation.indexOf(item)}
                                href={item.href}
                                onClick={() => setMenuOpen(false)}
                                className="rounded-md px-3 py-3 text-sm hover:bg-accent"
                            >
                                {item.label}
                            </Link>
                        ))}
                    </div>
                    <div className="mt-4 flex flex-wrap items-center gap-2">
                        {accountActions}
                    </div>
                </nav>
            )}
            {error && (
                <p
                    role="alert"
                    className="mx-auto max-w-7xl px-5 py-2 text-sm text-destructive"
                >
                    {error}
                </p>
            )}
            {authMode && (
                <AuthDialog mode={authMode} onClose={() => setAuthMode(null)} />
            )}
        </header>
    );
}
