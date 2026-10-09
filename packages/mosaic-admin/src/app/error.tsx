"use client";
import { Button } from "@/components/ui/button";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return <main className="mx-auto flex min-h-96 max-w-xl flex-col items-center justify-center gap-4 p-6"><h1 className="text-xl font-semibold">Mosaic Base</h1><p>页面暂时无法加载 / Unable to load this page</p><Button onClick={reset}>重试 / Try again</Button></main>;
}
