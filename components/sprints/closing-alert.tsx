"use client";
import type { Sprint } from "@/lib/sprint-model";
import { cn } from "@/lib/utils";
import { useCloseSprint } from "@/hooks/use-sprints";
import { toastError } from "@/components/error-toast";

const retryButton =
  "h-[34px] rounded-[9px] border border-border px-[14px] text-[13px] font-medium text-[var(--text-2)] hover:bg-[var(--surface-2)] disabled:cursor-not-allowed disabled:opacity-50";

/** A close that stopped halfway: the sprint is `closing` and these beads still carry its label. */
export function ClosingAlert({
  sprint,
  readOnly,
  className,
}: {
  sprint: Sprint;
  readOnly: boolean;
  className?: string;
}) {
  const close = useCloseSprint();
  return (
    <div
      role="alert"
      data-testid="closing-alert"
      className={cn(
        "rounded-[13px] border border-destructive/40 bg-destructive/5 p-[14px_18px] text-[12.5px] text-destructive",
        className,
      )}
    >
      <p className="font-semibold">The close did not finish. These beads still carry the sprint’s label:</p>
      <ul className="my-2 flex flex-col gap-[3px]">
        {sprint.pending.map((b) => (
          <li key={`${b.projectId}:${b.id}`} data-testid="pending-bead">
            <span className="font-semibold">{b.projectName}</span> <span className="font-mono">{b.id}</span> {b.title}
          </li>
        ))}
      </ul>
      {!readOnly && (
        <button
          type="button"
          disabled={close.isPending}
          onClick={() => close.mutate(sprint.id, { onError: toastError })}
          className={retryButton}
        >
          Try again
        </button>
      )}
    </div>
  );
}
