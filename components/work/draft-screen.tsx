"use client";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { useFrameCapabilities } from "@/components/shell/frame-capabilities";
import { DraftSimpleEditor } from "@/components/work/draft-simple-editor";
import { DraftStoryEditor } from "@/components/work/draft-story-editor";
import {
  DRAFT_KINDS,
  addCriterion,
  addScenario,
  applyStoryExample,
  createInitialBugDraft,
  createInitialContextRows,
  createInitialStoryDraft,
  createInitialTaskDraft,
  editTaskDescription,
  editTaskResult,
  editTaskTitle,
  formatBugPreview,
  formatStoryCriteria,
  formatStoryDescription,
  formatStoryFull,
  formatTaskPreview,
  removeCriterion,
  removeScenario,
  setContextRowStatus,
  setContextRowValue,
  setStorySection,
  updateCriterion,
  updateScenario,
  type BugDraft,
  type ContextKey,
  type ContextStatus,
  type DraftKind,
  type StorySectionKey,
  type TestScenario,
} from "@/lib/work-draft";
import { cn } from "@/lib/utils";

const CHECKING = "Verificando a configuração…";
const CAPS_FAILED = "Não foi possível verificar a configuração.";
const UNCONFIGURED_TITLE = "A área de trabalho não está configurada.";
const UNCONFIGURED_HINT =
  "Defina snapshotPath no arquivo de configuração e reinicie o Houston.";
const COPY_FAILED_MSG =
  "Não foi possível copiar. O texto foi selecionado para cópia manual.";

function kindButtonClass(active: boolean) {
  return cn(
    "h-auto rounded-[7px] border px-3.5 py-1.5 text-[13px] font-medium shadow-none",
    active
      ? "border-[var(--text)] bg-[var(--text)] text-[var(--bg)] hover:bg-[var(--text)] hover:text-[var(--bg)]"
      : "border-[var(--border-strong)] bg-transparent text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]",
  );
}

function DraftEditor() {
  const [kind, setKind] = React.useState<DraftKind>("Tarefa");
  const [task, setTask] = React.useState(createInitialTaskDraft);
  const [bug, setBug] = React.useState(createInitialBugDraft);
  const [context, setContext] = React.useState(createInitialContextRows);
  const [story, setStory] = React.useState(createInitialStoryDraft);
  const [copyMsg, setCopyMsg] = React.useState("");
  const [exampleMsg, setExampleMsg] = React.useState("");
  const previewRef = React.useRef<HTMLPreElement | null>(null);

  const taskPreview = formatTaskPreview(task, context);
  const bugPreview = formatBugPreview(bug, context);
  const storyPreview = formatStoryFull(story);

  const selectPreviewForManualCopy = React.useCallback(() => {
    setCopyMsg(COPY_FAILED_MSG);
    const el = previewRef.current;
    if (!el) return;
    const range = document.createRange();
    range.selectNodeContents(el);
    const selection = window.getSelection();
    if (!selection) return;
    selection.removeAllRanges();
    selection.addRange(range);
  }, []);

  const copyText = React.useCallback(
    async (text: string, okMessage: string) => {
      if (!navigator.clipboard?.writeText) {
        selectPreviewForManualCopy();
        return;
      }
      try {
        await navigator.clipboard.writeText(text);
        setCopyMsg(okMessage);
      } catch {
        selectPreviewForManualCopy();
      }
    },
    [selectPreviewForManualCopy],
  );

  const handleKindPick = (nextKind: DraftKind) => {
    setKind(nextKind);
    setCopyMsg("");
    setExampleMsg("");
  };

  const handleTaskDescChange = (value: string) => {
    setTask((prev) => editTaskDescription(prev, value));
    setCopyMsg("");
  };

  const handleTaskTitleChange = (value: string) => {
    setTask((prev) => editTaskTitle(prev, value));
    setCopyMsg("");
  };

  const handleTaskResultChange = (value: string) => {
    setTask((prev) => editTaskResult(prev, value));
    setCopyMsg("");
  };

  const handleBugFieldChange = <K extends keyof BugDraft>(key: K, value: BugDraft[K]) => {
    setBug((prev) => ({ ...prev, [key]: value }));
    setCopyMsg("");
  };

  const handleContextValueChange = (key: ContextKey, value: string) => {
    setContext((prev) => setContextRowValue(prev, key, value));
    setCopyMsg("");
  };

  const handleContextStatusChange = (key: ContextKey, status: ContextStatus) => {
    setContext((prev) => setContextRowStatus(prev, key, status));
    setCopyMsg("");
  };

  const handleSectionChange = (key: StorySectionKey, value: string) => {
    setStory((prev) => setStorySection(prev, key, value));
    setCopyMsg("");
    setExampleMsg("");
  };

  const handleApplyExample = () => {
    const result = applyStoryExample(story);
    setCopyMsg("");
    if (!result.applied) {
      setExampleMsg(result.message);
      return;
    }
    setStory(result.story);
    setExampleMsg("");
  };

  const handleAddCriterion = () => {
    setStory((prev) => addCriterion(prev));
    setCopyMsg("");
    setExampleMsg("");
  };

  const handleUpdateCriterion = (id: string, text: string) => {
    setStory((prev) => updateCriterion(prev, id, text));
    setCopyMsg("");
  };

  const handleRemoveCriterion = (id: string) => {
    setStory((prev) => removeCriterion(prev, id));
    setCopyMsg("");
    setExampleMsg("");
  };

  const handleAddScenario = () => {
    setStory((prev) => addScenario(prev));
    setCopyMsg("");
    setExampleMsg("");
  };

  const handleUpdateScenario = (
    id: string,
    patch: Partial<Pick<TestScenario, "criterionId" | "condition" | "action" | "expected">>,
  ) => {
    setStory((prev) => updateScenario(prev, id, patch));
    setCopyMsg("");
  };

  const handleRemoveScenario = (id: string) => {
    setStory((prev) => removeScenario(prev, id));
    setCopyMsg("");
    setExampleMsg("");
  };

  return (
    <section data-screen-label="Preparar item" className="flex flex-col gap-[22px]">
      <div role="group" aria-label="Tipo de rascunho" className="flex flex-wrap gap-1.5">
        {DRAFT_KINDS.map((itemKind) => {
          const active = kind === itemKind;
          return (
            <Button
              key={itemKind}
              type="button"
              variant="outline"
              aria-pressed={active}
              onClick={() => handleKindPick(itemKind)}
              className={kindButtonClass(active)}
            >
              {itemKind}
            </Button>
          );
        })}
      </div>

      {kind === "História" ? (
        <DraftStoryEditor
          story={story}
          previewText={storyPreview}
          previewRef={previewRef}
          copyMsg={copyMsg}
          exampleMsg={exampleMsg}
          onSectionChange={handleSectionChange}
          onApplyExample={handleApplyExample}
          onAddCriterion={handleAddCriterion}
          onUpdateCriterion={handleUpdateCriterion}
          onRemoveCriterion={handleRemoveCriterion}
          onAddScenario={handleAddScenario}
          onUpdateScenario={handleUpdateScenario}
          onRemoveScenario={handleRemoveScenario}
          onCopyAll={() => void copyText(storyPreview, "História copiada.")}
          onCopyDesc={() => void copyText(formatStoryDescription(story), "Descrição copiada.")}
          onCopyCrit={() => void copyText(formatStoryCriteria(story), "Critérios copiados.")}
        />
      ) : (
        <DraftSimpleEditor
          kind={kind}
          task={task}
          bug={bug}
          context={context}
          previewText={kind === "Bug" ? bugPreview : taskPreview}
          previewRef={previewRef}
          copyMsg={copyMsg}
          onTaskDescChange={handleTaskDescChange}
          onTaskTitleChange={handleTaskTitleChange}
          onTaskResultChange={handleTaskResultChange}
          onBugFieldChange={handleBugFieldChange}
          onContextValueChange={handleContextValueChange}
          onContextStatusChange={handleContextStatusChange}
          onCopy={() =>
            void copyText(kind === "Bug" ? bugPreview : taskPreview, "Rascunho copiado.")
          }
        />
      )}
    </section>
  );
}

export function DraftScreen() {
  const { caps, isPending, isError } = useFrameCapabilities();

  return (
    <main
      lang="pt-BR"
      aria-label="Preparar item"
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-[26px] overflow-y-auto px-4 py-5 pb-6 text-[13.5px] leading-[1.45] min-[900px]:px-11 min-[900px]:pb-[26px] min-[900px]:pt-[30px]"
    >
      <div className="font-mono text-[11px] uppercase tracking-[0.06em] text-[var(--text-2)]">
        Trabalho · rascunho local
      </div>

      <div>
        <h1 className="m-0 text-[30px] font-semibold leading-[1.1] tracking-[-0.025em]">
          Preparar item
        </h1>
        <p className="mt-2 max-w-[74ch] text-[var(--text-2)] text-pretty">
          Rascunho local, só em texto. Nada é salvo nem enviado ao work tracker: copie e cole lá.
          Recarregar a página apaga o rascunho.
        </p>
      </div>

      {isPending ? (
        <p role="status" className="text-[var(--text-2)]">
          {CHECKING}
        </p>
      ) : !caps.work ? (
        isError ? (
          <p role="status" className="text-[var(--text-2)]">
            {CAPS_FAILED}
          </p>
        ) : (
          <div role="status" className="border-t border-border py-6">
            <p className="text-base font-semibold">{UNCONFIGURED_TITLE}</p>
            <p className="mt-1.5 max-w-[64ch] text-[var(--text-2)]">{UNCONFIGURED_HINT}</p>
          </div>
        )
      ) : (
        <DraftEditor />
      )}
    </main>
  );
}
