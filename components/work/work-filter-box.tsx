"use client";
import * as React from "react";
import { Input } from "@/components/ui/input";

/** The text filter of a work screen; the screen keeps its value in `?q=`. */
export function WorkFilterBox({
  value,
  placeholder,
  onChange,
}: {
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
}) {
  return (
    <Input
      type="text"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      aria-label="Filtrar registros"
      placeholder={placeholder}
      autoComplete="off"
      spellCheck={false}
      className="h-auto w-[280px] max-w-full rounded-[7px] border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-2 text-[13px] text-[var(--text)] focus-visible:border-[var(--brand)] md:text-[13px] dark:bg-[var(--surface)]"
    />
  );
}
