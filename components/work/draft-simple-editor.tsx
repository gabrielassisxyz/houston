"use client";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  BUG_ENVIRONMENTS,
  CONTEXT_STATUSES,
  LOCAL_CONFIRMATION_NOTE,
  canConfirmContextRow,
  resolveTaskTitle,
  type BugDraft,
  type ContextKey,
  type ContextRow,
  type ContextStatus,
  type TaskDraft,
} from "@/lib/work-draft";
import { cn } from "@/lib/utils";

const TEXTAREA_CLASS =
  "min-h-0 field-sizing-fixed resize-y rounded-[7px] border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-2 text-[13.5px] leading-[1.45] text-[var(--text)] focus-visible:border-[var(--brand)] dark:bg-[var(--surface)]";

const CONTEXT_TEXTAREA_CLASS =
  "min-h-0 flex-[1_1_150px] field-sizing-fixed resize-y rounded-[7px] border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1.5 text-[13px] leading-[1.45] text-[var(--text)] focus-visible:border-[var(--brand)] dark:bg-[var(--surface)]";

const BUG_TEXT_ROWS: readonly {
  key: keyof Omit<BugDraft, "title" | "env">;
  label: string;
  rows: number;
}[] = [
  { key: "pre", label: "Precondições", rows: 2 },
  { key: "steps", label: "Passos para reproduzir", rows: 4 },
  { key: "seen", label: "Resultado observado", rows: 2 },
  { key: "expected", label: "Resultado esperado", rows: 2 },
  { key: "freq", label: "Frequência", rows: 1 },
  { key: "impact", label: "Impacto", rows: 2 },
  { key: "evidence", label: "Evidência", rows: 2 },
  { key: "regression", label: "Regressão", rows: 1 },
];

function chipButtonClass(active: boolean) {
  return cn(
    "h-auto rounded-[6px] border px-2.5 py-1 text-[12px] font-normal shadow-none",
    active
      ? "border-[var(--text)] bg-[var(--text)] text-[var(--bg)] hover:bg-[var(--text)] hover:text-[var(--bg)]"
      : "border-[var(--border-strong)] bg-transparent text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]",
  );
}

interface DraftSimpleEditorProps {
  kind: "Tarefa" | "Bug";
  task: TaskDraft;
  bug: BugDraft;
  context: readonly ContextRow[];
  previewText: string;
  previewRef: React.RefObject<HTMLPreElement | null>;
  copyMsg: string;
  onTaskDescChange: (value: string) => void;
  onTaskTitleChange: (value: string) => void;
  onTaskResultChange: (value: string) => void;
  onBugFieldChange: <K extends keyof BugDraft>(key: K, value: BugDraft[K]) => void;
  onContextValueChange: (key: ContextKey, value: string) => void;
  onContextStatusChange: (key: ContextKey, status: ContextStatus) => void;
  onCopy: () => void;
}

export function DraftSimpleEditor({
  kind,
  task,
  bug,
  context,
  previewText,
  previewRef,
  copyMsg,
  onTaskDescChange,
  onTaskTitleChange,
  onTaskResultChange,
  onBugFieldChange,
  onContextValueChange,
  onContextStatusChange,
  onCopy,
}: DraftSimpleEditorProps) {
  const isBug = kind === "Bug";
  const resolvedTitle = resolveTaskTitle(task);

  return (
    <div className="flex flex-wrap items-start gap-x-11 gap-y-7">
      <div className="flex min-w-0 flex-[1_1_380px] flex-col gap-[18px]">
        {isBug ? (
          <>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="draft-bug-title" className="text-[12.5px] font-semibold">
                Título
              </label>
              <Textarea
                id="draft-bug-title"
                rows={1}
                value={bug.title}
                onChange={(e) => onBugFieldChange("title", e.target.value)}
                className={TEXTAREA_CLASS}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <span id="draft-bug-env-label" className="text-[12.5px] font-semibold">
                Ambiente
              </span>
              <div
                role="group"
                aria-labelledby="draft-bug-env-label"
                className="flex flex-wrap gap-1.5"
              >
                {BUG_ENVIRONMENTS.map((env) => {
                  const active = bug.env === env;
                  return (
                    <Button
                      key={env}
                      type="button"
                      variant="outline"
                      aria-pressed={active}
                      onClick={() => onBugFieldChange("env", env)}
                      className={cn(chipButtonClass(active), "text-[12.5px]")}
                    >
                      {env}
                    </Button>
                  );
                })}
              </div>
            </div>

            {BUG_TEXT_ROWS.map((field) => (
              <div key={field.key} className="flex flex-col gap-1.5">
                <label htmlFor={`draft-bug-${field.key}`} className="text-[12.5px] font-semibold">
                  {field.label}
                </label>
                <Textarea
                  id={`draft-bug-${field.key}`}
                  rows={field.rows}
                  value={bug[field.key]}
                  onChange={(e) => onBugFieldChange(field.key, e.target.value)}
                  className={TEXTAREA_CLASS}
                />
              </div>
            ))}
          </>
        ) : (
          <>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="draft-task-desc" className="text-[12.5px] font-semibold">
                Descrição
              </label>
              <Textarea
                id="draft-task-desc"
                rows={5}
                value={task.desc}
                onChange={(e) => onTaskDescChange(e.target.value)}
                className={TEXTAREA_CLASS}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="draft-task-title" className="text-[12.5px] font-semibold">
                Título
              </label>
              <Textarea
                id="draft-task-title"
                rows={1}
                value={resolvedTitle}
                onChange={(e) => onTaskTitleChange(e.target.value)}
                className={TEXTAREA_CLASS}
              />
              <div className="text-xs text-[var(--text-2)]">
                Sugerido a partir da primeira linha da descrição até você editá-lo.
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="draft-task-result" className="text-[12.5px] font-semibold">
                Resultado esperado
              </label>
              <Textarea
                id="draft-task-result"
                rows={3}
                value={task.result}
                onChange={(e) => onTaskResultChange(e.target.value)}
                className={TEXTAREA_CLASS}
              />
            </div>
          </>
        )}

        <div className="mt-1.5">
          <h2 className="mb-1 text-base font-semibold tracking-[-0.01em]">
            {isBug ? "Contexto do bug" : "Contexto da tarefa"}
          </h2>
          <div className="mb-2.5 text-[12.5px] text-[var(--text-2)]">
            {LOCAL_CONFIRMATION_NOTE}
          </div>
          {context.map((row) => {
            const canConfirm = canConfirmContextRow(row);
            const isSprint = row.key === "Sprint";
            const inputId = `draft-ctx-${row.key.toLowerCase()}`;
            return (
              <div
                key={row.key}
                data-context-row={row.key}
                className="flex flex-wrap items-start gap-x-3 gap-y-2 border-t border-border py-2.5"
              >
                <label
                  htmlFor={inputId}
                  className="flex-[0_0_78px] pt-[7px] text-[12.5px] font-medium"
                >
                  {row.key}
                </label>
                <Textarea
                  id={inputId}
                  rows={isSprint ? 2 : 1}
                  value={row.value}
                  placeholder={isSprint ? "Uma candidata por linha" : undefined}
                  onChange={(e) => onContextValueChange(row.key, e.target.value)}
                  className={CONTEXT_TEXTAREA_CLASS}
                />
                <div
                  role="group"
                  aria-label={`Estado de ${row.key}`}
                  className="flex flex-[1_1_100%] flex-wrap gap-1.5 min-[540px]:pl-[90px]"
                >
                  {CONTEXT_STATUSES.map((status) => {
                    const active = row.status === status;
                    const disabled = status === "Confirmado no rascunho" && !canConfirm;
                    return (
                      <Button
                        key={status}
                        type="button"
                        variant="outline"
                        disabled={disabled}
                        aria-pressed={active}
                        title={
                          disabled
                            ? "Com mais de uma sprint candidata, não é possível confirmar no rascunho."
                            : undefined
                        }
                        onClick={() => onContextStatusChange(row.key, status)}
                        className={cn(chipButtonClass(active), "px-[9px] py-[3px]")}
                      >
                        {status}
                      </Button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex min-w-0 flex-[1_1_340px] flex-col gap-2.5 min-[900px]:sticky min-[900px]:top-5">
        <h2 className="text-base font-semibold tracking-[-0.01em]">Prévia em texto</h2>
        <pre
          ref={previewRef}
          data-draft-preview
          tabIndex={0}
          className="m-0 max-h-[560px] overflow-auto rounded-[10px] border border-border bg-[var(--surface)] px-4 py-3.5 font-mono text-xs leading-[1.55] whitespace-pre-wrap break-words focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]"
        >
          {previewText}
        </pre>
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
          <Button
            type="button"
            onClick={onCopy}
            className="h-auto rounded-lg border border-[var(--text)] bg-[var(--text)] px-3.5 py-[7px] text-[13px] font-medium text-[var(--bg)] hover:opacity-90"
          >
            Copiar rascunho
          </Button>
          <span role="status" aria-live="polite" className="text-[12.5px] font-medium">
            {copyMsg}
          </span>
        </div>
      </div>
    </div>
  );
}
