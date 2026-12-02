import * as React from "react";

/** The note Rules table A puts under the status line of a state that is not complete. */
export function WorkNoteBox({ children }: { children: React.ReactNode }) {
  return (
    <div data-work-note className="rounded-[8px] bg-[var(--surface-2)] px-3 py-2.5 text-[var(--text)]">
      {children}
    </div>
  );
}
