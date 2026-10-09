"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger, DialogClose } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import type { CategoryInput, CategoryRow } from "@/lib/contracts";

type Flat = CategoryRow & { depth: number; articlesLabel?: string };

const EMPTY: CategoryInput = { name: "", code: "", description: "", parentId: null, sortWeight: 0, config: { maxCoverImages: 3, maxVersions: 10 } };

function toEdit(c: CategoryRow): CategoryInput {
  return { name: c.name, code: c.code, description: c.description || "", parentId: c.parentId ?? null, sortWeight: c.sortWeight ?? 0, config: { maxCoverImages: c.config?.maxCoverImages ?? 3, maxVersions: c.config?.maxVersions ?? 10 } };
}

function ApiError({ message }: { message: string }) {
  if (!message) return null;
  return <Alert variant="destructive"><AlertDescription>{message}</AlertDescription></Alert>;
}

/* ── 新建 / 编辑分类 Dialog（共用表单） ───────────────────────────── */
export function CategoryFormDialog({ mode, category, flat, canWrite, triggerLabel }: {
  mode: "create" | "edit";
  category?: CategoryRow;
  flat: Flat[];
  canWrite: boolean;
  triggerLabel?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<CategoryInput>(mode === "edit" && category ? toEdit(category) : EMPTY);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  useEffect(() => {
    if (open) {
      setForm(mode === "edit" && category ? toEdit(category) : EMPTY);
      setError("");
    }
  }, [open, mode, category]);

  const parentOptions = flat.filter(f => f.id !== category?.id).map(f => ({ id: f.id, name: "　".repeat(f.depth) + f.name }));
  const isBuiltIn = category?.isBuiltIn;

  function set<K extends keyof CategoryInput>(k: K, v: CategoryInput[K]) {
    setForm(f => ({ ...f, [k]: v }));
  }
  function setCfg(k: "maxCoverImages" | "maxVersions", v: number) {
    setForm(f => ({ ...f, config: { ...f.config, [k]: v } }));
  }

  async function submit() {
    setError("");
    const url = mode === "create" ? "/api/categories" : `/api/categories/${category!.id}`;
    const method = mode === "create" ? "POST" : "PUT";
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json", Origin: window.location.origin },
      body: JSON.stringify(form),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setError(data.message || data.error || "保存失败"); return; }
    setOpen(false);
    start(() => router.refresh());
  }

  if (!canWrite) return null;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {mode === "create"
          ? <Button size="sm"><Plus className="size-4" />{triggerLabel || "新建分类"}</Button>
          : <Button size="icon" variant="ghost" aria-label={`编辑 ${category!.name}`}><Pencil className="size-4" /></Button>}
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{mode === "create" ? "新建分类" : `编辑分类`}</DialogTitle>
          <DialogDescription>
            {mode === "create" ? "新分类会立即可以在文章编辑器中被选择。" : "内置分类的标识不可修改。"}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="cat-name">名称</Label>
            <Input id="cat-name" value={form.name} maxLength={100} onChange={e => set("name", e.target.value)} placeholder="如：技术笔记" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cat-code">标识 code</Label>
            <Input id="cat-code" value={form.code} maxLength={100} disabled={isBuiltIn} onChange={e => set("code", e.target.value.toLowerCase())} placeholder="如：tech-notes（小写字母、数字、连字符）" />
            {isBuiltIn && <p className="text-xs text-muted-foreground">内置分类不允许修改标识。</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cat-desc">描述（可选）</Label>
            <Input id="cat-desc" value={form.description || ""} maxLength={500} onChange={e => set("description", e.target.value)} placeholder="这个分类放什么" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label>父分类</Label>
              <Select value={form.parentId ? String(form.parentId) : "none"} onValueChange={v => set("parentId", v === "none" ? null : Number(v))}>
                <SelectTrigger aria-label="父分类"><SelectValue placeholder="顶层（不归组）" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">顶层（不归组）</SelectItem>
                  {parentOptions.map(o => <SelectItem key={o.id} value={String(o.id)}>{o.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cat-weight">排序权重</Label>
              <Input id="cat-weight" type="number" min={0} max={999} value={form.sortWeight ?? 0} onChange={e => set("sortWeight", Number(e.target.value) || 0)} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="cat-cover">封面上限</Label>
              <Input id="cat-cover" type="number" min={1} max={10} value={form.config?.maxCoverImages ?? 3} onChange={e => setCfg("maxCoverImages", Number(e.target.value) || 3)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cat-versions">版本上限</Label>
              <Input id="cat-versions" type="number" min={1} max={50} value={form.config?.maxVersions ?? 10} onChange={e => setCfg("maxVersions", Number(e.target.value) || 10)} />
            </div>
          </div>
          <ApiError message={error} />
        </div>
        <DialogFooter>
          <DialogClose asChild><Button variant="outline" disabled={pending}>取消</Button></DialogClose>
          <Button onClick={submit} disabled={pending || !form.name.trim() || !form.code.trim()}>{pending ? "保存中…" : mode === "create" ? "创建" : "保存"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ── 删除确认（含二次输入 code） ───────────────────────────────────── */
export function DeleteCategoryDialog({ category, canWrite }: { category: CategoryRow; canWrite: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [confirmCode, setConfirmCode] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const isBuiltIn = category.isBuiltIn;

  async function remove() {
    setError("");
    const res = await fetch(`/api/categories/${category.id}`, { method: "DELETE", headers: { Origin: window.location.origin } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setError(data.message || data.error || "删除失败"); return; }
    setOpen(false);
    start(() => router.refresh());
  }

  if (!canWrite || isBuiltIn) return null;
  return (
    <Dialog open={open} onOpenChange={v => { setOpen(v); if (!v) { setConfirmCode(""); setError(""); } }}>
      <DialogTrigger asChild>
        <Button size="icon" variant="ghost" aria-label={`删除 ${category.name}`}><Trash2 className="size-4" /></Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>删除分类</DialogTitle>
          <DialogDescription>
            删除「{category.name}」后，其标识 {category.code} 将被释放。服务端会在存在文章或子分类时拒绝删除。
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">输入分类标识 <code className="rounded bg-muted px-1.5 py-0.5 text-xs">{category.code}</code> 确认删除。</p>
          <Input value={confirmCode} onChange={e => setConfirmCode(e.target.value)} placeholder={category.code} aria-label="确认标识" />
          <ApiError message={error} />
        </div>
        <DialogFooter>
          <DialogClose asChild><Button variant="outline" disabled={pending}>取消</Button></DialogClose>
          <Button variant="destructive" onClick={remove} disabled={pending || confirmCode.trim() !== category.code}>{pending ? "删除中…" : "删除"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
