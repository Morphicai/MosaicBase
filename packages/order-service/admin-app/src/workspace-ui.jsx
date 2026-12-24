import { SkeletonRegion, SkeletonRows } from "@mosaic-admin/ui/skeleton";
import React, { cloneElement, useEffect, useId } from "react";
import { Alert, AlertDescription } from "@mosaic-admin/ui/alert";
import { Button } from "@mosaic-admin/ui/button";
import { Label } from "@mosaic-admin/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@mosaic-admin/ui/select";
import { Table, TableBody, TableHead, TableHeader, TableRow } from "@mosaic-admin/ui/table";

export const panel = "rounded-lg border p-4";
export const heading = "mb-3 text-base font-semibold";
export const billingIntervalLabels = {
  month: ["每月", "Monthly"],
  quarter: ["每季度", "Quarterly"],
  year: ["每年", "Annual"],
};

export function Field({ label, help, error, children }) {
  const id = useId();
  const helpId = help ? id + "-help" : undefined;
  const errorId = error ? id + "-error" : undefined;
  useEffect(() => {
    if (error) document.getElementById(id)?.focus();
  }, [error, id]);
  return <div className="grid min-w-0 gap-2">
    <Label htmlFor={id}>{label}</Label>
    {cloneElement(children, { id, "aria-describedby": [helpId, errorId].filter(Boolean).join(" ") || undefined,
      ...(error && { "aria-invalid": true }) })}
    {help && <p id={helpId} className="text-sm text-muted-foreground">{help}</p>}
    {error && <p id={errorId} role="alert" className="text-sm text-destructive">{error}</p>}
  </div>;
}

export function Choice({ options, label, id, placeholder, "aria-describedby": describedBy, "aria-invalid": invalid, ...props }) {
  return <Select {...props}>
    <SelectTrigger id={id} aria-label={label} aria-describedby={describedBy} aria-invalid={invalid} className="w-full min-w-28">
      <SelectValue placeholder={placeholder} />
    </SelectTrigger>
    <SelectContent>
      {options.map(({ value, label }) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
    </SelectContent>
  </Select>;
}

export function Records({ labels, children, title }) {
  return <Table scrollLabel={title}>
    <TableHeader><TableRow>{labels.map(label => <TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader>
    <TableBody>{children}</TableBody>
  </Table>;
}

export function LoadingRows({ label }) {
  return <SkeletonRegion label={label}><SkeletonRows /></SkeletonRegion>;
}

export function Failure({ error, retry, t }) {
  return error && <Alert variant="destructive">
    <AlertDescription className="flex flex-wrap items-center gap-2">
      <span>{error}</span>{retry && <Button type="button" variant="outline" onClick={retry}>{t("重试", "Retry")}</Button>}
    </AlertDescription>
  </Alert>;
}
