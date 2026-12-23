import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Edit3,
  History,
  Send,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  ChatMessage,
  ContextBreakdown,
  GitCommitSuggestion,
  InstructionDefaults,
  ProjectContextFileEntry,
  SavedRunRecord,
} from '../shared/types';
import { ContextFilesPicker } from './ContextFilesPicker';
import { InstructionsPanel } from './InstructionsPanel';
import {
  formatTelemetrySummary,
  GenerationStatusBar,
  type LiveStreamState,
} from './GenerationStatusBar';

interface AIToolWorkspaceProps {
  projectName: string;
  stagePath: string;
  toolId: string;
  toolLabel: string;
  prefix: 'To_' | 'Sp_';
  interactiveMode: boolean; // false = Single-Shot (Tool 2), true = Interactive Notes (Tool 3)
  onContextBreakdownChange: (breakdown: ContextBreakdown | null) => void;
  onRunMutated: (commitSuggestion: GitCommitSuggestion) => Promise<void>;
  onOpenParentStage?: (targetStagePath: string) => void;
}

export const AIToolWorkspace: React.FC<AIToolWorkspaceProps> = ({
  projectName,
  stagePath,
  toolId,
  toolLabel,
  prefix,
  interactiveMode,
  onContextBreakdownChange,
  onRunMutated,
  onOpenParentStage,
}) => {
  const [projectContextFiles, setProjectContextFiles] = useState<ProjectContextFileEntry[]>([]);
  const [selectedContextFiles, setSelectedContextFiles] = useState<string[]>([]);
  const [instructionDefaults, setInstructionDefaults] = useState<InstructionDefaults | null>(null);
  const [baseInstruction, setBaseInstruction] = useState('');
  const [taskInstruction, setTaskInstruction] = useState('');
  const [savingInstructionOverride, setSavingInstructionOverride] = useState(false);
  const [runs, setRuns] = useState<SavedRunRecord[]>([]);
  const [activeRun, setActiveRun] = useState<SavedRunRecord | null>(null);
  const [prompt, setPrompt] = useState('');
  const [followUpInput, setFollowUpInput] = useState('');
  const [manualDraft, setManualDraft] = useState('');
  const [isEditingManual, setIsEditingManual] = useState(false);
  const [showCollapsedReply, setShowCollapsedReply] = useState(false);
  const [running, setRunning] = useState(false);
  const [liveStream, setLiveStream] = useState<LiveStreamState | null>(null);
  const [partialTimeoutOutput, setPartialTimeoutOutput] = useState<{
    message: string;
    text: string;
    model?: string;
    tokens: number;
    tokensPerSecond?: number;
    elapsedMs: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const refreshContextFiles = async () => {
    try {
      const res = await api.listContextFiles(projectName);
      setProjectContextFiles(res.files);
      return res.files;
    } catch {
      return projectContextFiles;
    }
  };

  const loadInitialData = async () => {
    try {
      const [filesRes, runsRes, instRes] = await Promise.all([
        api.listContextFiles(projectName),
        api.listRuns(projectName, stagePath, toolId, prefix),
        api
          .getInstructions(projectName, stagePath, toolId, prefix, { interactiveMode })
          .catch(() => null),
      ]);
      setProjectContextFiles(filesRes.files);
      const currentStageFiles = filesRes.files.filter(
        (f) => f.sourceType === 'stage-file' && f.stagePath === stagePath
      );
      setSelectedContextFiles(currentStageFiles.slice(0, 3).map((f) => f.relativePath));
      if (instRes?.instructions) {
        setInstructionDefaults(instRes.instructions);
        setBaseInstruction(instRes.instructions.baseInstruction);
        setTaskInstruction(instRes.instructions.taskInstruction);
      }
      setRuns(runsRes.runs);
      if (runsRes.runs.length > 0 && !activeRun) {
        const latest = runsRes.runs[0];
        setActiveRun(latest);
        setManualDraft(latest.output);
        if (latest.systemInstruction !== undefined) {
          setBaseInstruction(latest.systemInstruction);
        }
        if (latest.taskInstruction !== undefined) {
          setTaskInstruction(latest.taskInstruction);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    setActiveRun(null);
    setPrompt('');
    setFollowUpInput('');
    setManualDraft('');
    setIsEditingManual(false);
    setPartialTimeoutOutput(null);
    setError(null);
    loadInitialData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectName, stagePath, toolId, prefix]);

  useEffect(() => {
    let cancelled = false;
    const activePromptText = interactiveMode
      ? prompt || followUpInput
      : prompt || followUpInput;
    const history: ChatMessage[] = activeRun?.messages ?? [];

    api
      .estimateContext(
        projectName,
        stagePath,
        selectedContextFiles,
        activePromptText,
        history,
        {
          systemInstruction: baseInstruction,
          taskInstruction,
        }
      )
      .then((res) => {
        if (!cancelled) onContextBreakdownChange(res.breakdown);
      })
      .catch(() => {
        if (!cancelled) onContextBreakdownChange(null);
      });

    return () => {
      cancelled = true;
    };
  }, [
    projectName,
    stagePath,
    selectedContextFiles,
    prompt,
    followUpInput,
    activeRun,
    interactiveMode,
    baseInstruction,
    taskInstruction,
    onContextBreakdownChange,
  ]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleStopStream = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setRunning(false);
    setLiveStream(null);
  };

  const runPrompt = async (opts: {
    promptText: string;
    history: ChatMessage[];
    forceContinue?: boolean;
    existingRunIndex?: number;
  }) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setRunning(true);
    setError(null);
    setPartialTimeoutOutput(null);
    setLiveStream({
      phase: 'checking',
      message: 'Checking model status...',
      text: '',
      tokens: 0,
      tokensPerSecond: 0,
      elapsedMs: 0,
    });

    let completedRun: SavedRunRecord | null = null;
    let completedCommit: GitCommitSuggestion | null = null;
    let streamError: string | null = null;
    let streamTimeoutPartial: {
      message: string;
      text: string;
      model?: string;
      tokens: number;
      tokensPerSecond?: number;
      elapsedMs: number;
    } | null = null;

    try {
      await api.streamAiRun(
        projectName,
        {
          stagePath,
          toolId,
          prefix,
          prompt: opts.promptText,
          contextFiles: selectedContextFiles,
          history: opts.history,
          forceContinue: opts.forceContinue,
          runIndex: opts.existingRunIndex,
          systemInstruction: baseInstruction,
          taskInstruction,
        },
        (event) => {
          if (event.type === 'status') {
            setLiveStream((prev) => ({
              phase: event.phase,
              message: event.message,
              model: event.model,
              previousModel: event.previousModel,
              text: prev?.text ?? '',
              tokens: prev?.tokens ?? 0,
              tokensPerSecond: prev?.tokensPerSecond ?? 0,
              elapsedMs: event.elapsedMs,
              loadDurationMs: prev?.loadDurationMs,
            }));
          } else if (event.type === 'chunk') {
            setLiveStream({
              phase: 'generating',
              message: 'Generating response...',
              text: event.text,
              tokens: event.tokens,
              tokensPerSecond: event.tokensPerSecond,
              elapsedMs: event.elapsedMs,
              loadDurationMs: event.loadDurationMs,
            });
          } else if (event.type === 'done') {
            completedRun = event.run;
            completedCommit = event.commitSuggestion;
          } else if (event.type === 'error') {
            streamError = event.error;
            if (event.partialOutput && event.partialOutput.trim().length > 0) {
              streamTimeoutPartial = {
                message: event.error,
                text: event.partialOutput,
                model: event.model,
                tokens: event.tokens ?? 0,
                tokensPerSecond: event.tokensPerSecond,
                elapsedMs: event.elapsedMs ?? 0,
              };
            }
          }
        },
        controller.signal
      );

      if (streamError) {
        if (streamTimeoutPartial) {
          setPartialTimeoutOutput(streamTimeoutPartial);
        } else {
          setError(streamError);
        }
        return;
      }

      if (completedRun && completedCommit) {
        const finalRun: SavedRunRecord = completedRun;
        setActiveRun(finalRun);
        setManualDraft(finalRun.output);
        setIsEditingManual(false);
        setFollowUpInput('');
        const refreshed = await api.listRuns(projectName, stagePath, toolId, prefix);
        setRuns(refreshed.runs);
        await onRunMutated(completedCommit);
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setRunning(false);
      setLiveStream(null);
    }
  };

  const handleInitialSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim()) return;
    await runPrompt({
      promptText: prompt.trim(),
      history: [],
    });
  };

  const handleFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!followUpInput.trim()) return;
    await runPrompt({
      promptText: followUpInput.trim(),
      history: activeRun?.messages ?? [],
      existingRunIndex: activeRun?.runIndex,
    });
  };

  const handleContinueAction = async (continueAnyway: boolean) => {
    if (!activeRun) return;
    const directive = continueAnyway
      ? 'Continue anyway using your best judgement despite the missing information.'
      : 'Please continue and expand on your response with the context provided.';
    await runPrompt({
      promptText: directive,
      history: activeRun.messages,
      forceContinue: continueAnyway,
      existingRunIndex: activeRun.runIndex,
    });
  };

  const handleSetRunStatus = async (status: 'accepted' | 'rejected') => {
    if (!activeRun) return;
    setRunning(true);
    setError(null);
    try {
      const res = await api.updateRunStatus(projectName, activeRun.runIndex, {
        stagePath,
        toolId,
        prefix,
        status,
        output: isEditingManual ? manualDraft : undefined,
      });
      setActiveRun(res.run);
      const refreshed = await api.listRuns(projectName, stagePath, toolId, prefix);
      setRuns(refreshed.runs);
      await onRunMutated(res.commitSuggestion);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const handleSaveManualBypass = async () => {
    if (!manualDraft.trim()) return;
    setRunning(true);
    setError(null);
    try {
      if (activeRun) {
        const res = await api.updateRunStatus(projectName, activeRun.runIndex, {
          stagePath,
          toolId,
          prefix,
          status: 'accepted',
          output: manualDraft,
        });
        setActiveRun(res.run);
        setIsEditingManual(false);
        const refreshed = await api.listRuns(projectName, stagePath, toolId, prefix);
        setRuns(refreshed.runs);
        await onRunMutated(res.commitSuggestion);
      } else {
        // Human skips AI and writes output manually directly into a saved run
        const res = await api.executeAiRun(projectName, {
          stagePath,
          toolId,
          prefix,
          prompt: '[Author-written output]',
          contextFiles: selectedContextFiles,
          history: [],
          systemInstruction: baseInstruction,
          taskInstruction,
        });
        const updated = await api.updateRunStatus(projectName, res.run.runIndex, {
          stagePath,
          toolId,
          prefix,
          status: 'accepted',
          output: manualDraft,
        });
        setActiveRun(updated.run);
        setIsEditingManual(false);
        const refreshed = await api.listRuns(projectName, stagePath, toolId, prefix);
        setRuns(refreshed.runs);
        await onRunMutated(updated.commitSuggestion);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const handleDismissUpwardWarning = async () => {
    if (!activeRun?.upwardWarning) return;
    setRunning(true);
    setError(null);
    try {
      const res = await api.dismissRunWarning(projectName, activeRun.runIndex, {
        stagePath,
        toolId,
        prefix,
      });
      setActiveRun(res.run);
      const refreshed = await api.listRuns(projectName, stagePath, toolId, prefix);
      setRuns(refreshed.runs);
      await onRunMutated(res.commitSuggestion);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const selectSavedRun = (run: SavedRunRecord) => {
    setActiveRun(run);
    setManualDraft(run.output);
    setPrompt(run.prompt);
    if (run.systemInstruction !== undefined) {
      setBaseInstruction(run.systemInstruction);
    } else if (instructionDefaults) {
      setBaseInstruction(instructionDefaults.baseInstruction);
    }
    if (run.taskInstruction !== undefined) {
      setTaskInstruction(run.taskInstruction);
    } else if (instructionDefaults) {
      setTaskInstruction(instructionDefaults.taskInstruction);
    }
    setIsEditingManual(false);
    setError(null);
  };

  const handleSaveBaseAsStageOverride = async () => {
    setSavingInstructionOverride(true);
    setError(null);
    try {
      const res = await api.saveOverride(projectName, stagePath, stagePath, {
        system_prompt: baseInstruction.trim(),
      });
      const instRes = await api.getInstructions(projectName, stagePath, toolId, prefix, {
        interactiveMode,
      });
      setInstructionDefaults(instRes.instructions);
      setBaseInstruction(instRes.instructions.baseInstruction);
      await onRunMutated(res.commitSuggestion);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingInstructionOverride(false);
    }
  };

  return (
    <div className="h-full flex flex-col bg-slate-50 dark:bg-slate-950 overflow-hidden">
      {/* Tool Header */}
      <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {toolLabel}
          </h2>
          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            Stage: {stagePath || '/ (Project Root)'} · Output Folder: {prefix}
            {toolId}/
          </p>
        </div>

        {/* Saved Run History selector (includes rejected outputs so user can restore them as a base) */}
        <div className="flex items-center gap-2">
          <History className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
          <label htmlFor="saved-runs-select" className="text-xs text-slate-600 dark:text-slate-300">
            Saved Runs ({runs.length}):
          </label>
          <select
            id="saved-runs-select"
            value={activeRun ? String(activeRun.runIndex) : ''}
            onChange={(e) => {
              const idx = Number(e.target.value);
              const found = runs.find((r) => r.runIndex === idx);
              if (found) selectSavedRun(found);
            }}
            className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 text-xs font-mono text-slate-900 dark:text-slate-100"
          >
            <option value="">New Run</option>
            {runs.map((r) => (
              <option key={r.runIndex} value={String(r.runIndex)}>
                #{r.runIndex} [{r.status}] · {r.model}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-5">
        {/* Error Banner (e.g. Ollama unreachable) */}
        {error && (
          <div
            role="alert"
            className="rounded-md border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/70 px-4 py-3 text-xs text-red-800 dark:text-red-200 flex items-start gap-2.5"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <div className="font-semibold">Execution Error</div>
              <div className="mt-0.5">{error}</div>
            </div>
          </div>
        )}

        {/* Preserved Partial Output on Idle Timeout */}
        {partialTimeoutOutput && (
          <section
            role="alert"
            data-testid="ai-timeout-partial"
            className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/40 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <div className="font-semibold">Generation Timed Out — Partial Output Preserved</div>
                  <p className="mt-0.5 text-amber-800 dark:text-amber-300">
                    {partialTimeoutOutput.message}
                  </p>
                </div>
              </div>
              <div className="text-[11px] font-mono tabular-nums text-amber-800 dark:text-amber-300">
                {partialTimeoutOutput.tokens > 0 && `${partialTimeoutOutput.tokens} tok · `}
                {partialTimeoutOutput.tokensPerSecond
                  ? `${partialTimeoutOutput.tokensPerSecond.toFixed(1)} tok/s · `
                  : ''}
                {(partialTimeoutOutput.elapsedMs / 1000).toFixed(1)}s
              </div>
            </div>
            <div
              data-testid="ai-timeout-partial-text"
              className="rounded-md border border-amber-200 dark:border-amber-900 bg-white dark:bg-slate-950/80 p-3.5 max-h-64 overflow-y-auto font-serif text-[15px] leading-relaxed text-slate-900 dark:text-slate-100 whitespace-pre-wrap"
            >
              {partialTimeoutOutput.text}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPartialTimeoutOutput(null)}
                className="rounded-md border border-amber-300 dark:border-amber-800 px-3 py-1.5 text-xs font-medium text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50 cursor-pointer"
              >
                Dismiss
              </button>
              <button
                type="button"
                onClick={() => {
                  setManualDraft(partialTimeoutOutput.text);
                  setIsEditingManual(true);
                  setPartialTimeoutOutput(null);
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-amber-700 dark:bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-800 dark:hover:bg-amber-500 cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                Open in Manual Editor
              </button>
            </div>
          </section>
        )}

        {/* Base System + Task Instructions */}
        <InstructionsPanel
          defaults={instructionDefaults}
          baseInstruction={baseInstruction}
          taskInstruction={taskInstruction}
          onBaseChange={setBaseInstruction}
          onTaskChange={setTaskInstruction}
          onSaveBaseAsOverride={handleSaveBaseAsStageOverride}
          savingOverride={savingInstructionOverride}
          testId="ai-instructions-panel"
        />

        {/* Cross-Project Context Files Picker */}
        <ContextFilesPicker
          projectName={projectName}
          stagePath={stagePath}
          availableFiles={projectContextFiles}
          selectedPaths={selectedContextFiles}
          onChange={setSelectedContextFiles}
          onFilesUploaded={async () => {
            await refreshContextFiles();
          }}
          title="Context Files"
          testId="ai-context-files-picker"
        />

        {/* Initial Prompt Input */}
        <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="ai-initial-prompt"
              className="text-xs font-semibold text-slate-900 dark:text-slate-100"
            >
              {interactiveMode ? 'Initial Topic / Ambiguity Prompt' : 'Initial Prompt'}
            </label>
            <button
              type="button"
              onClick={() => {
                setIsEditingManual((prev) => !prev);
                if (!manualDraft && activeRun) setManualDraft(activeRun.output);
              }}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
              {isEditingManual ? 'Close Manual Editor' : 'Write / Edit Output Manually'}
            </button>
          </div>
          <form onSubmit={handleInitialSubmit} className="space-y-3">
            <textarea
              id="ai-initial-prompt"
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={
                interactiveMode
                  ? 'Describe what you want to brainstorm or clarify (include [warn] in testing mode to simulate an AI warning)...'
                  : 'Enter instructions for this single-shot run (include [warn] in testing mode to test AI warnings)...'
              }
              className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-3 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <div className="flex items-center justify-between gap-3">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Each run is saved under <span className="font-mono">{prefix}{toolId}/&lt;n&gt;/</span>, preserving rejected drafts too.
              </span>
              <button
                type="submit"
                disabled={running || !prompt.trim()}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                {running ? 'Generating...' : activeRun ? 'Run New Attempt' : 'Run AI'}
              </button>
            </div>
          </form>
        </section>

        {/* Live Model Load/Swap Notice & Streaming Tokens/Sec */}
        {running && liveStream && (
          <GenerationStatusBar
            stream={liveStream}
            onStop={handleStopStream}
            testId="ai-generation-status"
          />
        )}

        {/* Active Output / Warning / Manual Override Area */}
        {(activeRun || isEditingManual) && (
          <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                {activeRun
                  ? `Run #${activeRun.runIndex} (${activeRun.folderName})`
                  : 'Manual Author Output'}
              </div>
              {activeRun && (() => {
                const telemetryText = formatTelemetrySummary(activeRun.telemetry);
                return (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    <span>Status: <strong className="text-slate-800 dark:text-slate-200">{activeRun.status}</strong></span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{activeRun.model}</span>
                    <span aria-hidden="true">·</span>
                    <span>{activeRun.tokenUsage.totalTokens} tokens</span>
                    {telemetryText && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span
                          data-testid="ai-run-telemetry"
                          className="font-mono text-emerald-700 dark:text-emerald-400"
                        >
                          {telemetryText}
                        </span>
                      </>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* Warning Banner with Quick Continue Actions */}
            {activeRun?.hasWarning && (
              <div
                role="status"
                className="rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/60 p-3.5 space-y-2.5"
              >
                <div className="flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <div className="font-semibold">AI Requested Additional Information</div>
                    <p className="mt-0.5">
                      {activeRun.warningReason || 'The AI paused to ask for clarification.'}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => handleContinueAction(false)}
                    className="rounded-md bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                  >
                    Ask AI to Continue
                  </button>
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => handleContinueAction(true)}
                    className="rounded-md border border-amber-400 dark:border-amber-700 px-3 py-1.5 text-xs font-medium text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50 disabled:opacity-50 cursor-pointer"
                  >
                    Continue Anyway
                  </button>
                </div>
              </div>
            )}

            {/* Ignorable Upward Delta Sync Warning */}
            {activeRun?.upwardWarning && !activeRun.upwardWarning.dismissed && (
              <div
                role="status"
                data-testid="ai-upward-warning"
                className="rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/40 p-3.5 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1 text-xs text-amber-900 dark:text-amber-200">
                  <div className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      Upward Delta Sync Warning · Target:{' '}
                      <span className="font-mono">{activeRun.upwardWarning.targetLabel}</span>
                    </span>
                  </div>
                  <p className="mt-0.5 text-amber-800 dark:text-amber-300">
                    {activeRun.upwardWarning.summary}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {onOpenParentStage && (
                    <button
                      type="button"
                      onClick={() => onOpenParentStage(activeRun.upwardWarning!.targetStagePath)}
                      className="inline-flex items-center gap-1 rounded-md border border-amber-400 dark:border-amber-700 bg-white/80 dark:bg-slate-900 px-2.5 py-1 text-xs font-medium text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50 cursor-pointer"
                    >
                      <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                      Open Parent Sync
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={running}
                    onClick={handleDismissUpwardWarning}
                    className="rounded-md bg-amber-700 dark:bg-amber-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-amber-800 dark:hover:bg-amber-500 disabled:opacity-50 cursor-pointer"
                  >
                    Ignore Warning
                  </button>
                </div>
              </div>
            )}

            {/* Conversation History in Interactive Mode */}
            {interactiveMode && activeRun && activeRun.messages.length > 0 && (
              <div className="space-y-2.5 max-h-64 overflow-y-auto rounded-md border border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 p-3">
                {activeRun.messages.map((msg, idx) => (
                  <div key={`${msg.timestamp}-${idx}`} className="text-xs space-y-0.5">
                    <div className="font-semibold text-slate-700 dark:text-slate-300">
                      {msg.role === 'user' ? 'Author' : 'AI Collaborator'}
                    </div>
                    <div className="whitespace-pre-wrap font-serif text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
                      {msg.content}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Output Viewer or Manual Editor */}
            {isEditingManual ? (
              <div className="space-y-2">
                <label htmlFor="manual-output-editor" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Author-edited / manual output
                </label>
                <textarea
                  id="manual-output-editor"
                  rows={10}
                  value={manualDraft}
                  onChange={(e) => setManualDraft(e.target.value)}
                  className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-3.5 font-serif text-[15px] text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={running || !manualDraft.trim()}
                    onClick={handleSaveManualBypass}
                    className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    Save Manual Output
                  </button>
                </div>
              </div>
            ) : (
              activeRun && (
                <div
                  data-testid="ai-output-display"
                  className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 p-4 font-serif text-[15px] text-slate-900 dark:text-slate-100 whitespace-pre-wrap leading-relaxed"
                >
                  {activeRun.output}
                </div>
              )
            )}

            {/* Take / Reject Actions */}
            {activeRun && !isEditingManual && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Rejected outputs remain saved in <span className="font-mono">{activeRun.folderName}</span> if you want to return to them later.
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => handleSetRunStatus('rejected')}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                  >
                    <XCircle className="w-3.5 h-3.5 text-red-500" aria-hidden="true" />
                    Leave / Reject
                  </button>
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => handleSetRunStatus('accepted')}
                    className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    Take &amp; Accept
                  </button>
                </div>
              </div>
            )}

            {/* Follow-up Response Interface: always visible in Tool 3, collapsed disclosure in Tool 2 */}
            {activeRun &&
              (interactiveMode ? (
                <form onSubmit={handleFollowUp} className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                  <label
                    htmlFor="interactive-followup-input"
                    className="block text-xs font-semibold text-slate-800 dark:text-slate-200"
                  >
                    Author Notes &amp; Reply
                  </label>
                  <div className="flex gap-2">
                    <textarea
                      id="interactive-followup-input"
                      rows={2}
                      value={followUpInput}
                      onChange={(e) => setFollowUpInput(e.target.value)}
                      placeholder="Answer the AI's questions, resolve ambiguities, or add author notes..."
                      className="flex-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <button
                      type="submit"
                      disabled={running || !followUpInput.trim()}
                      className="self-end inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" aria-hidden="true" />
                      Send Reply
                    </button>
                  </div>
                </form>
              ) : (
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    aria-expanded={showCollapsedReply}
                    onClick={() => setShowCollapsedReply((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer"
                  >
                    {showCollapsedReply ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                    <span>Free-form follow-up response (optional)</span>
                  </button>

                  {showCollapsedReply && (
                    <form onSubmit={handleFollowUp} className="mt-2.5 flex gap-2">
                      <textarea
                        aria-label="Free-form follow-up response"
                        rows={2}
                        value={followUpInput}
                        onChange={(e) => setFollowUpInput(e.target.value)}
                        placeholder="Provide follow-up guidance to refine this single-shot run..."
                        className="flex-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                      <button
                        type="submit"
                        disabled={running || !followUpInput.trim()}
                        className="self-end inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" aria-hidden="true" />
                        Reply
                      </button>
                    </form>
                  )}
                </div>
              ))}
          </section>
        )}
      </div>
    </div>
  );
};
