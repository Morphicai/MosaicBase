import React, { useState } from "react";
import { CalendarDays } from "lucide-react";
import { DayPicker, TZDate } from "react-day-picker";
import { enUS, zhCN } from "react-day-picker/locale";
import { Button } from "@mosaic-admin/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@mosaic-admin/ui/popover";

export function DatePicker({ id, name, t, defaultValue, "aria-describedby": describedBy }) {
  const [date, setDate] = useState(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(defaultValue ?? "")) return undefined;
    const initial = new TZDate(defaultValue + "T00:00:00Z", "UTC");
    return Number.isNaN(initial.valueOf()) ? undefined : initial;
  });
  const [open, setOpen] = useState(false);
  const value = date?.toISOString().slice(0, 10) ?? "";

  function selectDate(day) {
    setDate(day);
    setOpen(false);
  }

  return <>
    <input type="hidden" name={name} value={value} />
    <Popover open={open} onOpenChange={setOpen}>
      <Button asChild variant="outline" className="min-w-36 justify-between">
        <PopoverTrigger id={id} aria-describedby={describedBy} type="button">
          <span className={value ? "tabular-nums" : "text-muted-foreground"}>{value || t("选择日期", "Select date")}</span>
          <CalendarDays aria-hidden="true" />
        </PopoverTrigger>
      </Button>
      <PopoverContent aria-label={t("UTC 日历", "UTC calendar")} align="start" collisionPadding={8}
        className="max-h-(--radix-popover-content-available-height) w-auto overflow-y-auto p-3">
        <DayPicker className="commerce-calendar text-sm" mode="single" timeZone="UTC" locale={t(zhCN, enUS)}
          selected={date} defaultMonth={date} onSelect={selectDate} autoFocus showOutsideDays />
        <div className="mt-2 flex justify-between gap-2 border-t pt-2">
          <Button type="button" size="sm" variant="ghost" disabled={!value} onClick={() => selectDate(undefined)}>
            {t("清除", "Clear")}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => selectDate(TZDate.tz("UTC"))}>
            {t("今天", "Today")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  </>;
}
