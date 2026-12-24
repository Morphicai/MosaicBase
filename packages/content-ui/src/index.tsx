"use client";

import { Fragment, type ComponentType, type InputHTMLAttributes, type ReactNode } from "react";

type Field = { key: string; type: string; localized?: boolean };

export function ContentFields<T extends Field>({ fields, locales, render }: {
    fields: readonly T[];
    locales?: readonly string[];
    render: (field: T, locale: string, index: number) => ReactNode;
}) {
    return fields.flatMap((field, index) => {
        const languages = locales && field.localized ? locales : [""];
        return languages.map(locale => <Fragment key={locales ? field.key + ":" + locale : index}>
            {render(field, locale, index)}
        </Fragment>);
    });
}

export function ContentScalarInput({ Input, fieldType, limit, ...props }: {
    Input: ComponentType<InputHTMLAttributes<HTMLInputElement>>;
    fieldType: string;
    limit?: number;
} & Pick<InputHTMLAttributes<HTMLInputElement>, "id" | "name" | "value" | "onChange" | "disabled" | "aria-describedby" | "aria-invalid">) {
    const type = fieldType === "link" ? "url" : fieldType === "date" || fieldType === "number" ? fieldType : "text";
    return <Input {...props} type={type} step={type === "number" ? "any" : undefined}
        maxLength={type === "text" ? limit : undefined} placeholder={type === "url" ? "https://" : undefined} />;
}

export function ContentGallery<T>({ items, itemKey, render }: {
    items: readonly T[];
    itemKey: (item: T, index: number) => string | number;
    render: (item: T, index: number) => ReactNode;
}) {
    return <ol className="grid gap-2">
        {items.map((item, index) => <li key={itemKey(item, index)}
            className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border p-2">
            {render(item, index)}
        </li>)}
    </ol>;
}

export function moveContentItem<T>(items: readonly T[], index: number, direction: -1 | 1) {
    const target = index + direction;
    if (index < 0 || index >= items.length || target < 0 || target >= items.length) return [...items];
    const next = [...items];
    [next[index], next[target]] = [next[target], next[index]];
    return next;
}

export function ContentFieldOrder({ index, length, labels, onMove, onRemove, canRemove = true }: {
    index: number;
    length: number;
    labels: { up: string; down: string; remove: string };
    onMove: (direction: -1 | 1) => void;
    onRemove: () => void;
    canRemove?: boolean;
}) {
    const style = "rounded border px-2 py-1 text-sm hover:bg-muted disabled:opacity-40";
    return <div className="flex shrink-0 gap-1">
        <button type="button" className={style} aria-label={labels.up} disabled={index === 0} onClick={() => onMove(-1)}>↑</button>
        <button type="button" className={style} aria-label={labels.down} disabled={index === length - 1} onClick={() => onMove(1)}>↓</button>
        <button type="button" className={style} aria-label={labels.remove} disabled={!canRemove} onClick={onRemove}>×</button>
    </div>;
}

type EditCommands = {
    focus(): EditCommands;
    toggleBold(): EditCommands;
    toggleItalic(): EditCommands;
    toggleBulletList(): EditCommands;
    run(): boolean;
};

export function ContentRichText({ children, labels, chain }: {
    children: ReactNode;
    labels: { bold: string; italic: string; list: string };
    chain?: () => EditCommands;
}) {
    return <div className="grid min-w-0 gap-2">
        {chain && <div className="flex flex-wrap gap-1">
            <button type="button" className="rounded border px-2 py-1 font-bold" aria-label={labels.bold} onClick={() => chain().focus().toggleBold().run()}>B</button>
            <button type="button" className="rounded border px-2 py-1 italic" aria-label={labels.italic} onClick={() => chain().focus().toggleItalic().run()}>I</button>
            <button type="button" className="rounded border px-2 py-1" aria-label={labels.list} onClick={() => chain().focus().toggleBulletList().run()}>☷</button>
        </div>}
        {children}
    </div>;
}
