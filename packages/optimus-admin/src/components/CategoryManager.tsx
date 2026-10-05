"use client";
import { useState } from "react";
import {
    Badge,
    Button,
    Input,
    Label,
    Notice,
    Table,
    Textarea,
} from "@optimus/design-system";
import { api } from "../lib/browser";
import { useAdminLanguage } from "../lib/i18n/client";
import { resolveMessage } from "../lib/i18n";
import type { Category } from "../lib/content";

export default function CategoryManager({
    initial,
    canWrite,
}: {
    initial: Category[];
    canWrite: boolean;
}) {
    const { t } = useAdminLanguage();
    const [items, setItems] = useState(initial),
        [editing, setEditing] = useState<number | null>(null);
    const [form, setForm] = useState({ name: "", code: "", description: "" }),
        [busy, setBusy] = useState(false),
        [error, setError] = useState("");
    async function refresh() {
        setItems(
            (
                await api<{ categories: Category[] }>(
                    "/core/category?tree=false&limit=100",
                    { preservePage: true },
                )
            ).categories,
        );
    }
    async function save(event: React.FormEvent) {
        event.preventDefault();
        setBusy(true);
        setError("");
        try {
            await api(
                editing ? `/core/category/${editing}` : "/core/category",
                {
                    method: editing ? "PUT" : "POST",
                    body: JSON.stringify(form),
                    preservePage: true,
                },
            );
            await refresh();
            setEditing(null);
            setForm({ name: "", code: "", description: "" });
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setBusy(false);
        }
    }
    async function remove(item: Category) {
        if (!window.confirm(t("category.confirm.delete", { name: item.name }))) return;
        setBusy(true);
        setError("");
        try {
            await api(`/core/category/${item.id}`, {
                method: "DELETE",
                preservePage: true,
            });
            await refresh();
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setBusy(false);
        }
    }
    return (
        <div className="max-w-5xl">
            <h1 className="text-3xl font-bold">{t("category.title.text")}</h1>
            <p className="mt-2 text-muted-foreground">{t("category.subtitle.text")}</p>
            {error && (
                <Notice role="alert" className="mt-5">
                    {error}
                </Notice>
            )}
            {canWrite && (
                <form
                    onSubmit={save}
                    className="my-7 border-y border-border py-6"
                >
                    <fieldset
                        disabled={busy}
                        className="grid min-w-0 gap-4 border-0 p-0 sm:grid-cols-2"
                    >
                        <div>
                            <Label htmlFor="category-name">{t("category.label.name")}</Label>
                            <Input
                                id="category-name"
                                required
                                maxLength={100}
                                value={form.name}
                                onChange={(e) =>
                                    setForm({ ...form, name: e.target.value })
                                }
                            />
                        </div>
                        <div>
                            <Label htmlFor="category-code">{t("category.label.code")}</Label>
                            <Input
                                id="category-code"
                                required
                                maxLength={100}
                                value={form.code}
                                onChange={(e) =>
                                    setForm({ ...form, code: e.target.value })
                                }
                                placeholder="news"
                            />
                        </div>
                        <div className="sm:col-span-2">
                            <Label htmlFor="category-description">{t("category.label.description")}</Label>
                            <Textarea
                                id="category-description"
                                value={form.description}
                                onChange={(e) =>
                                    setForm({
                                        ...form,
                                        description: e.target.value,
                                    })
                                }
                                rows={2}
                            />
                        </div>
                        <div className="flex gap-2">
                            <Button type="submit">
                                {busy
                                    ? t("category.action.saving")
                                    : editing
                                    ? t("category.action.update")
                                    : t("category.action.create")}
                            </Button>
                            {editing && (
                                <Button
                                    variant="ghost"
                                    onClick={() => {
                                        setEditing(null);
                                        setForm({
                                            name: "",
                                            code: "",
                                            description: "",
                                        });
                                    }}
                                >
                                    {t("category.action.canceledit")}
                                </Button>
                            )}
                        </div>
                    </fieldset>
                </form>
            )}
            <div className="overflow-x-auto">
                <Table>
                    <thead>
                        <tr>
                            <th>{t("category.table.name")}</th>
                            <th>{t("category.table.code")}</th>
                            <th>{t("category.table.kind")}</th>
                            <th>
                                <span className="sr-only">{t("category.table.actions")}</span>
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        {items.map((item) => (
                            <tr key={item.id}>
                                <td className="font-semibold">{item.name}</td>
                                <td>{item.code}</td>
                                <td>
                                    <Badge>
                                        {item.isBuiltIn ? t("category.kind.builtin") : t("category.kind.custom")}
                                    </Badge>
                                </td>
                                <td>
                                    {canWrite && !item.isBuiltIn && (
                                        <div className="flex gap-1">
                                            <Button
                                                size="sm"
                                                variant="ghost"
                                                disabled={busy}
                                                onClick={() => {
                                                    setEditing(item.id);
                                                    setForm({
                                                        name: item.name,
                                                        code: item.code,
                                                        description:
                                                            item.description ||
                                                            "",
                                                    });
                                                }}
                                            >
                                                {t("category.action.edit")}
                                            </Button>
                                            <Button
                                                size="sm"
                                                variant="ghost"
                                                disabled={busy}
                                                onClick={() =>
                                                    void remove(item)
                                                }
                                            >
                                                {t("category.action.delete")}
                                            </Button>
                                        </div>
                                    )}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </Table>
            </div>
        </div>
    );
}
