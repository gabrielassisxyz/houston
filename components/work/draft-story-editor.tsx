"use client";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  NO_REFINEMENT_QUESTIONS,
  STORY_SECTIONS,
  evaluateStoryPreCheck,
  refinementQuestions,
  type StoryDraft,
  type StorySectionKey,
  type TestScenario,
} from "@/lib/work-draft";
import { cn } from "@/lib/utils";

const TEXTAREA_CLASS =
  "min-h-0 field-sizing-fixed resize-y rounded-[7px] border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-2 text-[13.5px] leading-[1.45] text-[var(--text)] focus-visible:border-[var(--brand)] dark:bg-[var(--surface)]";

const SCENARIO_TEXTAREA_CLASS =
  "min-h-0 field-sizing-fixed resize-y rounded-[7px] border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-[7px] text-[13px] leading-[1.45] text-[var(--text)] focus-visible:border-[var(--brand)] dark:bg-[var(--surface)]";

const SCENARIO_PARTS: readonly {
  key: keyof Pick<TestScenario, "condition" | "action" | "expected">;
  label: string;
}[] = [
  { key: "condition", label: "Condição" },
  { key: "action", label: "Ação" },
  { key: "expected", label: "Resultado esperado" },
];

function chipClass(active: boolean) {
  return cn(
    "h-auto rounded-[6px] border px-[9px] py-[3px] font-mono text-[11.5px] font-normal shadow-none",
    active
      ? "border-[var(--text)] bg-[var(--text)] text-[var(--bg)] hover:bg-[var(--text)] hover:text-[var(--bg)]"
      : "border-[var(--border-strong)] bg-transparent text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]",
  );
}

interface DraftStoryEditorProps {
  story: StoryDraft;
  previewText: string;
  previewRef: React.RefObject<HTMLPreElement | null>;
  copyMsg: string;
  exampleMsg: string;
  onSectionChange: (key: StorySectionKey, value: string) => void;
  onApplyExample: () => void;
  onAddCriterion: () => void;
  onUpdateCriterion: (id: string, text: string) => void;
  onRemoveCriterion: (id: string) => void;
  onAddScenario: () => void;
  onUpdateScenario: (
    id: string,
    patch: Partial<Pick<TestScenario, "criterionId" | "condition" | "action" | "expected">>,
  ) => void;
  onRemoveScenario: (id: string) => void;
  onCopyAll: () => void;
  onCopyDesc: () => void;
  onCopyCrit: () => void;
}

export function DraftStoryEditor({
  story,
  previewText,
  previewRef,
  copyMsg,
  exampleMsg,
  onSectionChange,
  onApplyExample,
  onAddCriterion,
  onUpdateCriterion,
  onRemoveCriterion,
  onAddScenario,
  onUpdateScenario,
  onRemoveScenario,
  onCopyAll,
  onCopyDesc,
  onCopyCrit,
}: DraftStoryEditorProps) {
  const preCheck = evaluateStoryPreCheck(story);
  const questions = refinementQuestions(story);
  const questionLines = questions.length > 0 ? questions : [NO_REFINEMENT_QUESTIONS];

  return (
    <div className="flex flex-wrap items-start gap-x-11 gap-y-7">
      <div className="flex min-w-0 flex-[1.4_1_400px] flex-col gap-[30px]">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5">
            <h2 className="text-base font-semibold tracking-[-0.01em]">Descrição</h2>
            <button
              type="button"
              onClick={onApplyExample}
              className="cursor-pointer border-0 bg-transparent p-0 text-[12.5px] text-[var(--text-2)] underline underline-offset-[3px] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]"
            >
              Modelo opcional: exportação de CSV filtrado
            </button>
          </div>
          {exampleMsg ? (
            <div
              role="status"
              aria-live="polite"
              data-example-message
              className="text-[12.5px] font-medium text-[var(--alert)]"
            >
              {exampleMsg}
            </div>
          ) : null}

          {STORY_SECTIONS.map((section) => {
            const value = story.sections[section.key];
            const isEmpty = value.trim().length === 0;
            const inputId = `draft-story-${section.key}`;
            return (
              <div key={section.key} className="flex flex-col gap-1.5">
                <div className="flex justify-between gap-3 text-[12.5px] font-semibold">
                  <label htmlFor={inputId}>{section.label}</label>
                  <span
                    data-section-flag={section.key}
                    className="font-mono text-[11px] font-normal text-[var(--text-2)]"
                  >
                    {isEmpty ? "vazia" : ""}
                  </span>
                </div>
                <Textarea
                  id={inputId}
                  rows={3}
                  value={value}
                  placeholder={section.placeholder}
                  onChange={(e) => onSectionChange(section.key, e.target.value)}
                  className={TEXTAREA_CLASS}
                />
              </div>
            );
          })}
        </div>

        <div>
          <h2 className="text-base font-semibold tracking-[-0.01em]">Critérios de aceite</h2>
          <div className="mb-2.5 mt-1 text-[12.5px] text-[var(--text-2)]">
            Um resultado observável por critério.
          </div>
          {story.criteria.map((ca) => (
            <div
              key={ca.id}
              data-criterion-id={ca.id}
              className="flex items-start gap-3 border-t border-border py-2.5"
            >
              <div className="flex-none pt-2 font-mono text-xs font-medium">{ca.id}</div>
              <Textarea
                rows={2}
                value={ca.text}
                aria-label={ca.id}
                onChange={(e) => onUpdateCriterion(ca.id, e.target.value)}
                className={cn(TEXTAREA_CLASS, "min-w-0 flex-1")}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Remover critério ${ca.id}`}
                onClick={() => onRemoveCriterion(ca.id)}
                className="mt-1 flex-none text-sm text-[var(--text-2)] hover:text-[var(--text)]"
              >
                ✕
              </Button>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            onClick={onAddCriterion}
            className="mt-1.5 h-auto rounded-lg border-[var(--border-strong)] bg-[var(--surface)] px-3 py-[7px] text-[13px] font-medium text-[var(--text)] hover:border-[var(--text-2)]"
          >
            Adicionar CA
          </Button>
        </div>

        <div>
          <h2 className="text-base font-semibold tracking-[-0.01em]">
            Cenários do Plano de testes
          </h2>
          <div className="mb-2.5 mt-1 text-[12.5px] text-[var(--text-2)]">
            Vincule cada cenário ao CA que ele cobre.
          </div>
          {story.scenarios.map((ct) => (
            <div
              key={ct.id}
              data-scenario-id={ct.id}
              className="flex flex-col gap-2.5 border-t border-border py-3"
            >
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <span className="font-mono text-xs font-medium">{ct.id}</span>
                <span className="text-[12.5px] text-[var(--text-2)]">cobre</span>
                {story.criteria.length > 0 ? (
                  <div
                    role="group"
                    aria-label={`Critério coberto por ${ct.id}`}
                    className="flex flex-wrap gap-1.5"
                  >
                    {story.criteria.map((ca) => {
                      const active = ct.criterionId === ca.id;
                      return (
                        <Button
                          key={ca.id}
                          type="button"
                          variant="outline"
                          aria-pressed={active}
                          onClick={() => onUpdateScenario(ct.id, { criterionId: ca.id })}
                          className={chipClass(active)}
                        >
                          {ca.id}
                        </Button>
                      );
                    })}
                  </div>
                ) : (
                  <span className="text-[12.5px] font-semibold">nenhum CA cadastrado</span>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remover cenário ${ct.id}`}
                  onClick={() => onRemoveScenario(ct.id)}
                  className="ml-auto text-sm text-[var(--text-2)] hover:text-[var(--text)]"
                >
                  ✕
                </Button>
              </div>
              <div className="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-2.5">
                {SCENARIO_PARTS.map((part) => {
                  const partId = `draft-${ct.id}-${part.key}`;
                  return (
                    <div key={part.key} className="flex flex-col gap-[5px]">
                      <label htmlFor={partId} className="text-xs text-[var(--text-2)]">
                        {part.label}
                      </label>
                      <Textarea
                        id={partId}
                        rows={2}
                        value={ct[part.key]}
                        onChange={(e) =>
                          onUpdateScenario(ct.id, { [part.key]: e.target.value })
                        }
                        className={SCENARIO_TEXTAREA_CLASS}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            onClick={onAddScenario}
            className="mt-1.5 h-auto rounded-lg border-[var(--border-strong)] bg-[var(--surface)] px-3 py-[7px] text-[13px] font-medium text-[var(--text)] hover:border-[var(--text-2)]"
          >
            Adicionar CT
          </Button>
        </div>
      </div>

      <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-[26px] min-[900px]:sticky min-[900px]:top-5">
        <div>
          <h2 className="text-base font-semibold tracking-[-0.01em]">
            Pré-checagem{" "}
            <span className="ml-1.5 text-[12.5px] font-normal text-[var(--text-2)]">
              {preCheck.meta}
            </span>
          </h2>
          <div className="mb-2 mt-1 text-[12.5px] text-[var(--text-2)]">
            Textual: não executa testes. Atualiza enquanto você escreve.
          </div>
          <ul data-precheck-list className="m-0 list-none p-0">
            {preCheck.lines.map((line, index) => (
              <li
                key={`${index}-${line}`}
                className="border-t border-border py-2 font-medium text-pretty"
              >
                {line}
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h2 className="text-base font-semibold tracking-[-0.01em]">Perguntas de refinamento</h2>
          <div className="mb-2 mt-1 text-[12.5px] text-[var(--text-2)]">
            Não entram no texto copiado.
          </div>
          <ul data-refinement-questions className="m-0 list-none p-0">
            {questionLines.map((line, index) => (
              <li
                key={`${index}-${line}`}
                className="border-t border-border py-2 text-[var(--text-2)] text-pretty"
              >
                {line}
              </li>
            ))}
          </ul>
        </div>

        <div className="flex flex-col gap-2.5">
          <h2 className="text-base font-semibold tracking-[-0.01em]">Copiar rascunho</h2>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              onClick={onCopyAll}
              className="h-auto rounded-lg border border-[var(--text)] bg-[var(--text)] px-3.5 py-[7px] text-[13px] font-medium text-[var(--bg)] hover:opacity-90"
            >
              Copiar história inteira
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={onCopyDesc}
              className="h-auto rounded-lg border-[var(--border-strong)] bg-[var(--surface)] px-3 py-[7px] text-[13px] font-medium text-[var(--text)] hover:border-[var(--text-2)]"
            >
              Copiar descrição
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={onCopyCrit}
              className="h-auto rounded-lg border-[var(--border-strong)] bg-[var(--surface)] px-3 py-[7px] text-[13px] font-medium text-[var(--text)] hover:border-[var(--text-2)]"
            >
              Copiar critérios
            </Button>
          </div>
          <div role="status" aria-live="polite" className="min-h-[18px] text-[12.5px] font-medium">
            {copyMsg}
          </div>
          <pre
            ref={previewRef}
            data-draft-preview
            tabIndex={0}
            className="m-0 max-h-[220px] overflow-auto rounded-[10px] border border-border bg-[var(--surface)] px-3.5 py-3 font-mono text-[11.5px] leading-[1.55] whitespace-pre-wrap break-words focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]"
          >
            {previewText}
          </pre>
        </div>
      </div>
    </div>
  );
}
