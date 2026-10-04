"use client";
import Link from "next/link";
import { Button } from "@optimus/design-system";
export default function ContentError({ reset }: { reset: () => void }) { return <section className="mx-auto max-w-3xl px-5 py-24"><h1 className="font-display text-4xl">Content is temporarily unavailable.</h1><p className="my-6 text-muted-foreground">Please try again in a moment.</p><div className="flex gap-3"><Button onClick={reset}>Try again</Button><Button asChild variant="outline"><Link href="/">Go home</Link></Button></div></section>; }
