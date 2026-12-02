"use client";
import * as React from "react";
import { ApiError } from "@/lib/api-client";
import type { FailedProject } from "@/lib/aggregate";
import {
  createSprintSchema,
  sprintLabel,
  type CreateSprintInput,
  type PatchSprintInput,
  type Sprint,
} from "@/lib/sprint-model";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { toastError } from "@/components/error-toast";
import { useCreateSprint, useDeleteSprint, useUpdateSprint } from "@/hooks/use-sprints";
import { plural } from "@/components/sprints/sprint-summary";

const inputClass =
  "h-[38px] rounded-[9px] border border-border bg-[var(--surface-2)] px-3 text-[12.5px] text-[var(--text)] outline-none focus:border-[var(--brand)] disabled:cursor-not-allowed disabled:opacity-60";

export type SprintFormField = "name" | "start" | "end" | "capacity";
export type SprintFormErrors = Partial<Record<SprintFormField | "form", string>>;
export type BeadCountState = "ready" | "loading" | "failed";

export interface SprintDraft {
  name: string;
  start: string;
  end: string;
  capacity: string;
}

function draftOf(sprint: Sprint | null): SprintDraft {
  if (!sprint) return { name: "", start: "", end: "", capacity: "" };
  return {
    name: sprint.name,
    start: sprint.start,
    end: sprint.end,
    capacity: sprint.capacity === null ? "" : String(sprint.capacity),
  };
}

// The capacity field is text so that "1.5" reaches the check instead of being coerced away,
// and an empty field means no capacity limit (null).
function parseCapacity(text: string): number | null {
  return text.trim() === "" ? null : Number(text);
}

/** The same rules the server applies, as one message per field. */
export function checkSprintDraft(draft: SprintDraft): { input?: CreateSprintInput; errors: SprintFormErrors } {
  const result = createSprintSchema.safeParse({
    name: draft.name,
    start: draft.start,
    end: draft.end,
    capacity: parseCapacity(draft.capacity),
  });
  if (result.success) return { input: result.data, errors: {} };
  const errors: SprintFormErrors = {};
  for (const issue of result.error.issues) {
    const field = issue.path[0] as SprintFormField | undefined;
    if (!field || errors[field]) continue;
    errors[field] = messageFor(field, issue.message);
  }
  return { errors };
}

function messageFor(field: SprintFormField, raw: string): string {
  if (field === "name") return "Give the sprint a name of 1 to 80 characters";
  if (field === "capacity") return "Capacity is a whole number from 0 to 9999";
  if (field === "end" && raw === "must be on or after start") return "The end date cannot be before the start date";
  return "Pick a real date";
}

/** Only what differs from the stored sprint: the server rejects an empty patch and a start. */
function changesOf(sprint: Sprint, input: CreateSprintInput): PatchSprintInput {
  const patch: PatchSprintInput = {};
  if (input.name !== sprint.name) patch.name = input.name;
  if (input.end !== sprint.end) patch.end = input.end;
  if (input.capacity !== sprint.capacity) patch.capacity = input.capacity;
  return patch;
}

function deleteReasonOf(beadState: BeadCountState, failedProjects: FailedProject[]): string | null {
  if (beadState === "loading") return "Beads are still loading, so members cannot be counted.";
  if (beadState === "failed") return "Beads could not be read, so members cannot be counted.";
  if (failedProjects.length === 1) {
    return `${failedProjects[0].name} failed to load, so its members cannot be counted.`;
  }
  if (failedProjects.length > 1) {
    return `${failedProjects.length} projects failed to load, so their members cannot be counted.`;
  }
  return null;
}

function FieldBox(props: { label: string; error?: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-[6px]">
      <span className="text-[12px] text-[var(--text-2)]">{props.label}</span>
      {props.children}
      {props.hint && <span className="text-[11px] text-[var(--text-3)]">{props.hint}</span>}
      {props.error && (
        <span role="alert" className="text-[11.5px] text-destructive">
          {props.error}
        </span>
      )}
    </label>
  );
}

interface SprintFormProps {
  /** The sprint being corrected, or null to create one. */
  sprint: Sprint | null;
  open: boolean;
  readOnly: boolean;
  memberCount?: number;
  beadState?: BeadCountState;
  failedProjects?: FailedProject[];
  onOpenChange: (open: boolean) => void;
}

export function SprintForm({
  sprint,
  open,
  readOnly,
  memberCount = 0,
  beadState = "ready",
  failedProjects = [],
  onOpenChange,
}: SprintFormProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {/* Remounted per opening so a closed form never keeps the last draft or confirmation. */}
        {open && (
          <FormBody
            sprint={sprint}
            readOnly={readOnly}
            memberCount={memberCount}
            beadState={beadState}
            failedProjects={failedProjects}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function FormBody({
  sprint,
  readOnly,
  memberCount,
  beadState,
  failedProjects,
  onDone,
}: {
  sprint: Sprint | null;
  readOnly: boolean;
  memberCount: number;
  beadState: BeadCountState;
  failedProjects: FailedProject[];
  onDone: () => void;
}) {
  const [draft, setDraft] = React.useState<SprintDraft>(() => draftOf(sprint));
  const [errors, setErrors] = React.useState<SprintFormErrors>({});
  const [confirmingDelete, setConfirmingDelete] = React.useState(false);
  const create = useCreateSprint();
  const update = useUpdateSprint();
  const remove = useDeleteSprint();
  const busy = create.isPending || update.isPending || remove.isPending;
  const canDelete = sprint !== null && sprint.state === "planned";
  const deleteReason = canDelete ? deleteReasonOf(beadState, failedProjects) : null;
  const deleteDisabled = readOnly || busy || deleteReason !== null;

  const set = (field: SprintFormField) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setDraft((d) => ({ ...d, [field]: e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (readOnly || busy) return;
    const { input, errors: found } = checkSprintDraft(draft);
    setErrors(found);
    if (!input) return;
    try {
      if (sprint) {
        const patch = changesOf(sprint, input);
        if (Object.keys(patch).length > 0) await update.mutateAsync({ id: sprint.id, patch });
      } else {
        await create.mutateAsync(input);
      }
      onDone();
    } catch (err) {
      // A refusal stays in the form, where the field it is about is still on screen.
      if (err instanceof ApiError && err.status !== 403) setErrors({ form: err.message });
      else toastError(err);
    }
  }

  async function confirmDelete() {
    if (!sprint || !canDelete || deleteDisabled) return;
    try {
      await remove.mutateAsync(sprint.id);
      onDone();
    } catch (err) {
      if (err instanceof ApiError && err.status !== 403) {
        setErrors({ form: err.message });
        setConfirmingDelete(false);
      } else {
        toastError(err);
      }
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
      <DialogTitle>{sprint ? "Edit sprint" : "New sprint"}</DialogTitle>
      <DialogDescription>
        {sprint ? "Correct the name, the end date or the capacity." : "A time box that holds beads from any project."}
      </DialogDescription>
      <FieldBox label="Name" error={errors.name}>
        <input aria-label="Name" className={inputClass} value={draft.name} onChange={set("name")} disabled={readOnly} />
      </FieldBox>
      <FieldBox
        label="Start date"
        error={errors.start}
        hint={sprint ? "The start date identifies the sprint, so it cannot be changed." : undefined}
      >
        <input
          aria-label="Start date"
          type="date"
          className={inputClass}
          value={draft.start}
          onChange={set("start")}
          disabled={readOnly || sprint !== null}
        />
      </FieldBox>
      <FieldBox label="End date" error={errors.end}>
        <input aria-label="End date" type="date" className={inputClass} value={draft.end} onChange={set("end")} disabled={readOnly} />
      </FieldBox>
      <FieldBox label="Capacity (points)" error={errors.capacity}>
        <input
          aria-label="Capacity"
          inputMode="decimal"
          className={inputClass}
          value={draft.capacity}
          onChange={set("capacity")}
          disabled={readOnly}
        />
      </FieldBox>
      {errors.form && (
        <p role="alert" className="text-[12.5px] text-destructive">
          {errors.form}
        </p>
      )}
      {confirmingDelete && canDelete && sprint ? (
        <div
          data-testid="delete-confirmation"
          className="flex flex-col gap-3 rounded-[10px] border border-destructive/40 bg-destructive/5 p-3"
        >
          <div className="flex flex-col gap-1">
            <p className="text-[13px] font-semibold text-[var(--text)]">Delete {sprint.name}?</p>
            <p className="text-[12px] text-[var(--text-2)]">
              {memberCount > 0
                ? `${plural(memberCount, "bead")} would keep the label ${sprintLabel(sprint.id)}, which matches no sprint.`
                : `0 beads would keep the label ${sprintLabel(sprint.id)}.`}
            </p>
            {deleteReason && (
              <p data-testid="delete-disabled-reason" className="text-[11.5px] text-destructive">
                {deleteReason}
              </p>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={remove.isPending}
              onClick={() => setConfirmingDelete(false)}
              className="h-[34px] rounded-[9px] border border-border bg-[var(--surface)] px-[12px] text-[12.5px] font-medium text-[var(--text-2)] hover:bg-[var(--surface-2)] disabled:opacity-50"
            >
              Keep sprint
            </button>
            <button
              type="button"
              disabled={deleteDisabled}
              onClick={confirmDelete}
              className="h-[34px] rounded-[9px] bg-destructive px-[12px] text-[12.5px] font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              Confirm delete
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            {canDelete && (
              <>
                <button
                  type="button"
                  disabled={deleteDisabled}
                  onClick={() => {
                    if (deleteDisabled) return;
                    setConfirmingDelete(true);
                  }}
                  className="h-[36px] shrink-0 rounded-[9px] border border-destructive/40 px-[12px] text-[13px] font-medium text-destructive hover:bg-destructive/10 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Delete sprint
                </button>
                {!readOnly && deleteReason && (
                  <span data-testid="delete-disabled-reason" className="text-[11.5px] text-[var(--text-3)]">
                    {deleteReason}
                  </span>
                )}
              </>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onDone}
              className="h-[36px] rounded-[9px] border border-border px-[14px] text-[13px] font-medium text-[var(--text-2)] hover:bg-[var(--surface-2)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={readOnly || busy}
              className="h-[36px] rounded-[9px] px-[14px] text-[13px] font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
              style={{ background: "var(--brand)" }}
            >
              {sprint ? "Save" : "Create sprint"}
            </button>
          </div>
        </div>
      )}
    </form>
  );
}
