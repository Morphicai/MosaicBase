"use client";

import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { cva, type VariantProps } from "class-variance-authority";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { ThemeProvider as NextThemeProvider, useTheme } from "next-themes";

export { useTheme };
export function ThemeProvider({ children }: { children: React.ReactNode }) {
    return (
        <NextThemeProvider
            attribute="class"
            storageKey="morphix-theme"
            defaultTheme="system"
            enableSystem
            disableTransitionOnChange
        >
            {children}
        </NextThemeProvider>
    );
}

export function cn(...inputs: ClassValue[]) {
    return twMerge(clsx(inputs));
}

export function BrandMark({
    title = "Morphix",
    ...props
}: React.SVGProps<SVGSVGElement> & { title?: string }) {
    return (
        <svg
            viewBox="0 0 40 40"
            fill="none"
            role="img"
            aria-label={title}
            {...props}
        >
            <path
                d="M7 30V10L20 21L33 10V30M20 21V30"
                stroke="currentColor"
                strokeWidth="5"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

// Based on shadcn/ui's open component composition; project owns the variants.
const buttonVariants = cva(
    "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4",
    {
        variants: {
            variant: {
                default:
                    "bg-primary text-primary-foreground hover:bg-primary/90",
                secondary:
                    "bg-secondary text-secondary-foreground hover:bg-accent",
                outline:
                    "border border-input bg-card text-foreground hover:bg-accent",
                ghost: "text-foreground hover:bg-accent",
                destructive:
                    "bg-destructive text-destructive-foreground hover:bg-destructive/90",
            },
            size: { default: "h-11 px-4", sm: "h-9 px-3", icon: "size-11" },
        },
        defaultVariants: { variant: "default", size: "default" },
    },
);
export type ButtonProps = React.ComponentProps<"button"> &
    VariantProps<typeof buttonVariants> & { asChild?: boolean };
export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
    (
        {
            className,
            variant,
            size,
            asChild = false,
            type = "button",
            ...props
        },
        ref,
    ) => {
        const Comp = asChild ? Slot : "button";
        return (
            <Comp
                data-slot="button"
                ref={ref}
                {...(asChild ? {} : { type })}
                className={cn(buttonVariants({ variant, size }), className)}
                {...props}
            />
        );
    },
);
Button.displayName = "Button";

export const Input = React.forwardRef<
    HTMLInputElement,
    React.ComponentProps<"input">
>(({ className, ...props }, ref) => (
    <input
        ref={ref}
        data-slot="input"
        className={cn(
            "h-11 min-w-0 w-full rounded-md border border-input bg-card px-3 text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 aria-invalid:border-destructive",
            className,
        )}
        {...props}
    />
));
Input.displayName = "Input";
export const Textarea = React.forwardRef<
    HTMLTextAreaElement,
    React.ComponentProps<"textarea">
>(({ className, ...props }, ref) => (
    <textarea
        ref={ref}
        data-slot="textarea"
        className={cn(
            "min-h-28 w-full resize-y rounded-md border border-input bg-card px-3 py-2 text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            className,
        )}
        {...props}
    />
));
Textarea.displayName = "Textarea";
export function Label({ className, ...props }: React.ComponentProps<"label">) {
    return (
        <label
            className={cn(
                "block text-sm font-semibold text-foreground",
                className,
            )}
            {...props}
        />
    );
}
export function Select({
    className,
    ...props
}: React.ComponentProps<"select">) {
    return (
        <select
            className={cn(
                "h-11 w-full min-w-0 rounded-md border border-input bg-card px-3 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                className,
            )}
            {...props}
        />
    );
}
export function Badge({
    className,
    tone = "neutral",
    ...props
}: React.ComponentProps<"span"> & {
    tone?: "neutral" | "positive" | "negative";
}) {
    return (
        <span
            className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold",
                tone === "positive"
                    ? "bg-success-surface text-success"
                    : tone === "negative"
                    ? "bg-destructive/10 text-destructive"
                    : "bg-muted text-muted-foreground",
                className,
            )}
            {...props}
        />
    );
}
export function Card({ className, ...props }: React.ComponentProps<"section">) {
    return (
        <section
            className={cn(
                "rounded-lg border border-border bg-card text-card-foreground",
                className,
            )}
            {...props}
        />
    );
}
export function Table({ className, ...props }: React.ComponentProps<"table">) {
    return (
        <div className="min-w-0 overflow-x-auto">
            <table
                className={cn(
                    "w-full text-left text-sm [&_th]:whitespace-nowrap [&_th]:px-5 [&_th]:py-3 [&_th]:font-medium [&_th]:text-muted-foreground [&_td]:px-5 [&_td]:py-4 [&_tr]:border-b [&_tr]:border-border",
                    className,
                )}
                {...props}
            />
        </div>
    );
}
export function Notice({ className, ...props }: React.ComponentProps<"div">) {
    return (
        <div
            role="status"
            className={cn(
                "rounded-md border border-border bg-muted px-4 py-3 text-sm text-foreground",
                className,
            )}
            {...props}
        />
    );
}

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;
export const DialogTitle = DialogPrimitive.Title;
export const DialogDescription = DialogPrimitive.Description;
export function DialogContent({
    className,
    children,
    ...props
}: React.ComponentProps<typeof DialogPrimitive.Content>) {
    return (
        <DialogPrimitive.Portal>
            <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-foreground/35" />
            <DialogPrimitive.Content
                className={cn(
                    "fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-lg border border-border bg-popover p-6 font-sans text-popover-foreground shadow-xl focus:outline-none",
                    className,
                )}
                {...props}
            >
                {children}
                <DialogPrimitive.Close
                    className="absolute right-3 top-3 grid size-9 place-items-center rounded-md text-muted-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                    aria-label="关闭对话框"
                >
                    ×
                </DialogPrimitive.Close>
            </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
    );
}
