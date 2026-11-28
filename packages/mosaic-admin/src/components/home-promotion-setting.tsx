"use client";

import Link from "next/link";
import { useState } from "react";
import { useInterfaceLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export function HomePromotionSetting({ keys, initial, canWrite }: { keys: string[]; initial: string | null; canWrite: boolean }) {
  const zh = useInterfaceLocale() === "zh-CN";
  const [key, setKey] = useState(initial ?? "_none");
  const [saved, setSaved] = useState(initial ?? "_none");
  const [state, setState] = useState<"idle" | "pending" | "saved" | "error">("idle");

  async function save() {
    setState("pending");
    try {
      const response = await fetch("/api/content/promotions/home", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: key === "_none" ? null : key }),
      });
      if (!response.ok) throw new Error();
      setSaved(key);
      setState("saved");
    } catch {
      setState("error");
    }
  }

  return <Card><CardContent className="space-y-3 pt-5">
    <Label htmlFor="home-promotion">{zh ? "首页推广说明" : "Homepage promotion"}</Label>
    <div className="flex flex-wrap gap-2">
      <Select value={key} onValueChange={setKey} disabled={!canWrite || state === "pending"}>
        <SelectTrigger id="home-promotion" className="w-60"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="_none">{zh ? "无" : "None"}</SelectItem>
          {keys.map(value => <SelectItem key={value} value={value}>{value}</SelectItem>)}
        </SelectContent>
      </Select>
      {canWrite && <Button type="button" disabled={state === "pending" || key === saved} onClick={() => void save()}>{zh ? "保存引用" : "Save reference"}</Button>}
      <Button asChild variant="ghost"><Link href="/content-models/promotions">{zh ? "管理推广说明" : "Manage promotions"}</Link></Button>
    </div>
    {state === "saved" && <p role="status">{zh ? "引用已保存" : "Reference saved"}</p>}
    {state === "error" && <p role="alert">{zh ? "保存引用失败" : "Could not save the reference"}</p>}
  </CardContent></Card>;
}
