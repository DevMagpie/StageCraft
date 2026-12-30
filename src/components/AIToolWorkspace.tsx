import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Edit3,
  Eye,
  EyeOff,
  FileEdit,
  FileOutput,
  History,
  RefreshCw,
  Send,
  Sparkles,
  User,
  XCircle,
} from 'lucide-react';
import { api } from '../api/client';
import {
  normalizeContextPaths,
  resolveAvailableContextPaths,
} from '../shared/contextPaths';
import {
  LAYER_NOTES_TOOL_ID,
  parseMissingInfoNotice,
  selectLayerNotesAutoContext,
} from '../shared/layerNotesContext';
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
import { RecommendedContextPanel } from './RecommendedContextPanel';
import { MessageContent } from './MessageContent';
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
  onRunMutated: (commitSuggestion: GitCommitSuggestion | null) => Promise<void>;
  onOpenParentStage?: (targetStagePath: string) => void;
  onOpenFileEditor?: (targetStagePath: string, fileName?: string) => void;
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
  onOpenFileEditor,
}) => {
  const isLayerNotesBuilder = toolId === LAYER_NOTES_TOOL_ID;
  const [projectContextFiles, setProjectContextFiles] = useState<ProjectContextFileEntry[]>([]);
  const [selectedContextFiles, setSelectedContextFiles] = useState<string[]>([]);
  const [missingContextFiles, setMissingContextFiles] = useState<string[]>([]);
  const [emptyContextFiles, setEmptyContextFiles] = useState<string[]>([]);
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
  const [expandedArtifact, setExpandedArtifact] = useState<string | null>(null);
  const [promotingArtifact, setPromotingArtifact] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const followUpRef = useRef<HTMLTextAreaElement | null>(null);
  const loadSeqRef = useRef(0);

  const refreshContextFiles = async () => {
    const seq = loadSeqRef.current;
    try {
      const res = await api.listContextFiles(projectName);
      if (seq === loadSeqRef.current) {
        setProjectContextFiles(res.files);
      }
      return res.files;
    } catch {
      return projectContextFiles;
    }
  };

  const loadInitialData = async () => {
    const seq = ++loadSeqRef.current;
    try {
      const [filesRes, runsRes, instRes] = await Promise.all([
        api.listContextFiles(projectName),
        api.listRuns(projectName, stagePath, toolId, prefix),
        api
          .getInstructions(projectName, stagePath, toolId, prefix, { interactiveMode })
          .catch(() => null),
      ]);
      if (seq !== loadSeqRef.current) return;
      setProjectContextFiles(filesRes.files);
      const currentStageFiles = filesRes.files.filter(
        (f) => f.sourceType === 'stage-file' && f.stagePath === stagePath
      );
      const availablePaths = filesRes.files.map((f) => f.relativePath);
      if (instRes?.instructions) {
        setInstructionDefaults(instRes.instructions);
        setBaseInstruction(instRes.instructions.baseInstruction);
        setTaskInstruction(instRes.instructions.taskInstruction);
      }
      setRuns(runsRes.runs);
      if (runsRes.runs.length > 0) {
        const latest = runsRes.runs[0];
        const restoredContext = resolveAvailableContextPaths(
          latest.contextFiles ?? [],
          availablePaths,
          stagePath
        );
        setSelectedContextFiles(
          restoredContext.length > 0
            ? restoredContext
            : currentStageFiles.slice(0, 3).map((f) => f.relativePath)
        );
        setActiveRun(latest);
        setManualDraft(latest.output);
        if (latest.systemInstruction !== undefined) {
          setBaseInstruction(latest.systemInstruction);
        }
        if (latest.taskInstruction !== undefined) {
          setTaskInstruction(latest.taskInstruction);
        }
      } else if (isLayerNotesBuilder) {
        const autoSelected = selectLayerNotesAutoContext(
          stagePath,
          instRes?.instructions?.recommendedContext ?? [],
          filesRes.files
        );
        setSelectedContextFiles(
          autoSelected.selectedPaths.length > 0
            ? autoSelected.selectedPaths
            : currentStageFiles.slice(0, 3).map((f) => f.relativePath)
        );
      } else {
        setSelectedContextFiles(currentStageFiles.slice(0, 3).map((f) => f.relativePath));
      }
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    setActiveRun(null);
    setRuns([]);
    setInstructionDefaults(null);
    setSelectedContextFiles([]);
    setMissingContextFiles([]);
    setProjectContextFiles([]);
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
        if (!cancelled) {
          onContextBreakdownChange(res.breakdown);
          setMissingContextFiles(res.missingFiles ?? []);
          setEmptyContextFiles(res.emptyFiles ?? []);
        }
      })
      .catch(() => {
        if (!cancelled) {
          onContextBreakdownChange(null);
          setMissingContextFiles([]);
          setEmptyContextFiles([]);
        }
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
          contextFiles: normalizeContextPaths(selectedContextFiles),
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

      if (completedRun) {
        const finalRun: SavedRunRecord = completedRun;
        setActiveRun(finalRun);
        setManualDraft(finalRun.output);
        setIsEditingManual(false);
        setFollowUpInput('');
        const [refreshed, latestFiles] = await Promise.all([
          api.listRuns(projectName, stagePath, toolId, prefix),
          refreshContextFiles(),
        ]);
        setRuns(refreshed.runs);
        if (finalRun.contextFiles && finalRun.contextFiles.length > 0) {
          const synced = resolveAvailableContextPaths(
            finalRun.contextFiles,
            latestFiles.map((f) => f.relativePath),
            stagePath
          );
          if (synced.length > 0) {
            setSelectedContextFiles(synced);
          }
        }
        // Refresh workspace silently; only prompt for a git commit once the user accepts or rejects the run.
        await onRunMutated(null);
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

  const handleToggleMessageExcluded = async (messageIndex: number, excluded: boolean) => {
    if (!activeRun) return;
    setError(null);
    try {
      const res = await api.setRunMessageExcluded(projectName, activeRun.runIndex, messageIndex, {
        stagePath,
        toolId,
        prefix,
        excluded,
      });
      setActiveRun(res.run);
      setRuns((prev) =>
        prev.map((r) => (r.runIndex === res.run.runIndex ? res.run : r))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleIncludeAllMessages = async () => {
    if (!activeRun) return;
    setError(null);
    try {
      const res = await api.setAllRunMessagesExcluded(projectName, activeRun.runIndex, {
        stagePath,
        toolId,
        prefix,
        excluded: false,
      });
      setActiveRun(res.run);
      setRuns((prev) =>
        prev.map((r) => (r.runIndex === res.run.runIndex ? res.run : r))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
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
      await refreshContextFiles();
      await onRunMutated(res.commitSuggestion);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const handlePromoteArtifact = async (fileName?: string) => {
    if (!activeRun) return;
    setPromotingArtifact(fileName ?? '__all__');
    setError(null);
    try {
      const res = await api.promoteRunArtifacts(projectName, activeRun.runIndex, {
        stagePath,
        toolId,
        prefix,
        fileName,
      });
      setActiveRun(res.run);
      const refreshed = await api.listRuns(projectName, stagePath, toolId, prefix);
      setRuns(refreshed.runs);
      await refreshContextFiles();
      await onRunMutated(res.commitSuggestion);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPromotingArtifact(null);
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
    const availablePaths = projectContextFiles.map((f) => f.relativePath);
    const restoredContext = resolveAvailableContextPaths(
      run.contextFiles ?? [],
      availablePaths,
      stagePath
    );
    if (restoredContext.length > 0) {
      setSelectedContextFiles(restoredContext);
    }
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

  const outputFolderName = toolId.startsWith(prefix) ? toolId : `${prefix}${toolId}`;

  return (
    <div className="h-full flex flex-col bg-slate-50 dark:bg-slate-950 overflow-hidden">
      {/* Tool Header */}
      <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {toolLabel}
          </h2>
          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            Stage: {stagePath || '/ (Project Root)'} · Output Folder: {outputFolderName}/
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
              const raw = e.target.value;
              if (raw === '') {
                setActiveRun(null);
                setPrompt('');
                setFollowUpInput('');
                setIsEditingManual(false);
                setError(null);
                if (instructionDefaults) {
                  setBaseInstruction(instructionDefaults.baseInstruction);
                  setTaskInstruction(instructionDefaults.taskInstruction);
                }
                return;
              }
              const idx = Number(raw);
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
              className="rounded-md border border-amber-200 dark:border-amber-900 bg-white dark:bg-slate-950/80 p-3.5 max-h-64 overflow-y-auto font-serif text-[15px] leading-relaxed text-slate-900 dark:text-slate-100"
            >
              <MessageContent content={partialTimeoutOutput.text} />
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

        {/* Expected Downstream Handoff Artifacts for Stage Steps */}
        {instructionDefaults?.expectedArtifacts && instructionDefaults.expectedArtifacts.length > 0 && (
          <section
            data-testid="step-expected-artifacts"
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs"
          >
            <div className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100 shrink-0">
              <FileOutput className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
              <span>Produces</span>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-600 dark:text-slate-300">
              {instructionDefaults.expectedArtifacts.map((spec) => (
                <span key={spec.fileName} className="inline-flex items-center gap-1.5">
                  <span className="font-mono text-slate-900 dark:text-slate-100">{spec.fileName}</span>
                  <span className="text-slate-400 dark:text-slate-500">→</span>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {spec.downstreamLayers.join(', ')}
                  </span>
                </span>
              ))}
            </div>
          </section>
        )}

        {/* Auto-context summary for Layer Notes Builder */}
        {isLayerNotesBuilder && (() => {
          const autoInfo = selectLayerNotesAutoContext(
            stagePath,
            instructionDefaults?.recommendedContext ?? [],
            projectContextFiles
          );
          const missingReq = autoInfo.missingExpected.filter((s) => !s.optional);
          return (
            <section
              data-testid="layer-notes-auto-bar"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 space-y-2 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5 min-w-0">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    Automatic Layer Context
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Selects expected files for this layer ({autoInfo.expectedMatchedPaths.length} matched) plus previous layer(s) <span className="font-mono">notes.md</span> ({autoInfo.ancestorNotesPaths.length} found).
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="layer-notes-reselect-btn"
                  onClick={() => setSelectedContextFiles(autoInfo.selectedPaths)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/70 transition-colors cursor-pointer shrink-0"
                >
                  <RefreshCw className="w-3 h-3" aria-hidden="true" />
                  Re-select expected files
                </button>
              </div>
              {missingReq.length > 0 && (
                <div
                  role="status"
                  data-testid="layer-notes-missing-expected"
                  className="rounded border border-amber-300 dark:border-amber-800/80 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-200"
                >
                  Missing expected files for this layer:{' '}
                  <span className="font-mono">
                    {missingReq.map((m) => m.fileName).join(', ')}
                  </span>
                  . Any gaps will be reported outside <span className="font-mono">notes.md</span> after running.
                </div>
              )}
            </section>
          );
        })()}

        {/* Recommended Context Files for Step / Layer */}
        {instructionDefaults?.recommendedContext &&
          instructionDefaults.recommendedContext.length > 0 && (
            <RecommendedContextPanel
              stagePath={stagePath}
              recommendations={instructionDefaults.recommendedContext}
              availableFiles={projectContextFiles}
              selectedPaths={selectedContextFiles}
              onChange={setSelectedContextFiles}
              testId="step-recommended-context"
            />
          )}

        {/* Cross-Project Context Files Picker */}
        <ContextFilesPicker
          projectName={projectName}
          stagePath={stagePath}
          availableFiles={projectContextFiles}
          selectedPaths={selectedContextFiles}
          missingPaths={missingContextFiles}
          emptyPaths={emptyContextFiles}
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
              {interactiveMode ? 'Initial Topic / Ambiguity Prompt' : 'Initial Prompt'}{' '}
              <span className="font-normal text-slate-500 dark:text-slate-400">(optional)</span>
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
                  ? 'Optional: describe what to brainstorm or clarify. Leave blank to start directly from instructions and context files...'
                  : 'Optional: add extra instructions for this run. Leave blank to run directly from instructions and context files...'
              }
              className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-3 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <div className="flex items-center justify-between gap-3">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {prompt.trim() ? (
                  <>
                    Each run is saved under <span className="font-mono">{outputFolderName}/&lt;n&gt;/</span>, preserving rejected drafts too.
                  </>
                ) : (
                  'Leave blank to run with only the instructions and attached context files.'
                )}
              </span>
              <button
                type="submit"
                disabled={running}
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

            {activeRun && activeRun.contextFiles && activeRun.contextFiles.length > 0 && (
              <div
                data-testid="ai-run-context-summary"
                className="text-[11px] text-slate-500 dark:text-slate-400 font-mono break-words"
                title={activeRun.contextFiles.join(', ')}
              >
                Context sent ({activeRun.contextFiles.length}): {activeRun.contextFiles.join(', ')}
              </div>
            )}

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

            {/* Conversation Log: always visible in Interactive mode, and shown in Single-Shot whenever messages exist */}
            {activeRun &&
              activeRun.messages.length > 0 &&
              (interactiveMode || activeRun.messages.length > 2) && (() => {
                const excludedCount = activeRun.messages.filter((m) => m.excludedFromHistory).length;
                return (
                  <div
                    data-testid="ai-chat-log"
                    className="space-y-2.5 max-h-80 overflow-y-auto rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        <span>Conversation Log ({activeRun.messages.length})</span>
                        {excludedCount > 0 && (
                          <span
                            data-testid="chat-excluded-count"
                            className="normal-case tracking-normal font-medium text-amber-700 dark:text-amber-400"
                          >
                            · {excludedCount} excluded from history
                          </span>
                        )}
                      </div>
                      {excludedCount > 0 && (
                        <button
                          type="button"
                          disabled={running}
                          onClick={handleIncludeAllMessages}
                          className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-50 cursor-pointer"
                        >
                          Include all
                        </button>
                      )}
                    </div>
                    {activeRun.messages.map((msg, idx) => {
                      const isHuman = msg.role === 'user';
                      const isExcluded = Boolean(msg.excludedFromHistory);
                      return (
                        <div
                          key={`${msg.timestamp}-${idx}`}
                          data-testid={isHuman ? 'chat-msg-human' : 'chat-msg-ai'}
                          data-excluded={isExcluded ? 'true' : 'false'}
                          className={`rounded-md border px-3 py-2.5 space-y-1.5 transition-opacity ${
                            isExcluded
                              ? 'border-dashed border-slate-300 dark:border-slate-700 bg-slate-100/70 dark:bg-slate-900/40 opacity-65'
                              : isHuman
                                ? 'border-blue-200 dark:border-blue-900/70 bg-blue-50/60 dark:bg-blue-950/30 border-l-2 border-l-blue-500'
                                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 border-l-2 border-l-slate-400 dark:border-l-slate-600'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                            <span
                              className={`inline-flex items-center gap-1.5 font-semibold ${
                                isExcluded
                                  ? 'text-slate-500 dark:text-slate-400'
                                  : isHuman
                                    ? 'text-blue-800 dark:text-blue-300'
                                    : 'text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {isHuman ? (
                                <User className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              ) : (
                                <Bot className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              )}
                              <span>{isHuman ? 'Human (Author)' : 'AI Collaborator'}</span>
                              {isExcluded && (
                                <span className="text-[10px] font-normal italic text-slate-500 dark:text-slate-400">
                                  · Not sent to AI
                                </span>
                              )}
                            </span>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                data-testid={`toggle-history-msg-${idx}`}
                                aria-pressed={isExcluded}
                                aria-label={
                                  isExcluded
                                    ? `Include message ${idx + 1} in AI history`
                                    : `Exclude message ${idx + 1} from AI history`
                                }
                                title={
                                  isExcluded
                                    ? 'Excluded from AI history — click to include again'
                                    : 'Included in AI history — click to exclude from future turns'
                                }
                                disabled={running}
                                onClick={() => handleToggleMessageExcluded(idx, !isExcluded)}
                                className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium transition-colors disabled:opacity-50 cursor-pointer ${
                                  isExcluded
                                    ? 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50'
                                    : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-600 hover:text-slate-800 dark:hover:text-slate-200'
                                }`}
                              >
                                {isExcluded ? (
                                  <>
                                    <EyeOff className="w-3 h-3" aria-hidden="true" />
                                    <span>Excluded</span>
                                  </>
                                ) : (
                                  <>
                                    <Eye className="w-3 h-3" aria-hidden="true" />
                                    <span>In history</span>
                                  </>
                                )}
                              </button>
                              {msg.timestamp && (
                                <span className="font-mono text-[10px] text-slate-400 dark:text-slate-500 tabular-nums">
                                  {new Date(msg.timestamp).toLocaleTimeString([], {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </span>
                              )}
                            </div>
                          </div>
                          <div
                            className={`font-serif text-sm leading-relaxed ${
                              isExcluded
                                ? 'text-slate-500 dark:text-slate-400'
                                : 'text-slate-800 dark:text-slate-200'
                            }`}
                          >
                            <MessageContent content={msg.content} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}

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
              activeRun && (() => {
                const isManualOutput = activeRun.prompt.startsWith('[Author-written');
                return (
                  <div className="space-y-2.5">
                    {!interactiveMode &&
                      activeRun.messages.length <= 2 &&
                      !isManualOutput &&
                      activeRun.prompt.trim().length > 0 && (
                        <div
                          data-testid="chat-msg-human"
                          className="rounded-md border border-blue-200 dark:border-blue-900/70 bg-blue-50/50 dark:bg-blue-950/25 border-l-2 border-l-blue-500 px-3.5 py-2.5 space-y-1"
                        >
                          <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-blue-800 dark:text-blue-300">
                            <User className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>Human (Author) Prompt</span>
                          </div>
                          <div className="text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                            {activeRun.prompt}
                          </div>
                        </div>
                      )}
                    <div
                      data-testid="ai-output-display"
                      className={`rounded-md border p-4 space-y-2 ${
                        isManualOutput
                          ? 'border-blue-200 dark:border-blue-900/70 bg-blue-50/40 dark:bg-blue-950/20 border-l-2 border-l-blue-500'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 border-l-2 border-l-slate-400 dark:border-l-slate-600'
                      }`}
                    >
                      <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                        {isManualOutput ? (
                          <>
                            <User className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                            <span className="text-blue-800 dark:text-blue-300">Human (Author) Output</span>
                          </>
                        ) : (
                          <>
                            <Bot className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>AI Response ({activeRun.model})</span>
                          </>
                        )}
                      </div>
                      <div className="font-serif text-[15px] text-slate-900 dark:text-slate-100 leading-relaxed">
                        <MessageContent content={activeRun.output} />
                      </div>
                    </div>
                  </div>
                );
              })()
            )}

            {/* External Missing Information Notice (strictly outside generated notes.md) */}
            {activeRun && !isEditingManual && (() => {
              const missingNotice = parseMissingInfoNotice(activeRun.output);
              if (missingNotice.items.length === 0) return null;
              const draftRevision = [
                'Address the missing information below and emit an updated clean notes.md:',
                ...missingNotice.items.map((item) => `- ${item}: `),
              ].join('\n');
              return (
                <div
                  role="alert"
                  data-testid="layer-notes-missing-info"
                  className="rounded-md border border-amber-300 dark:border-amber-800/80 bg-amber-50 dark:bg-amber-950/40 p-3.5 space-y-2.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-0.5 min-w-0">
                      <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-900 dark:text-amber-200">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>Missing Information (not written to notes.md)</span>
                      </div>
                      <p className="text-[11px] text-amber-800/90 dark:text-amber-300/90">
                        Add these details directly to <span className="font-mono">notes.md</span> or send them to the AI below to generate a revised file.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {onOpenFileEditor && (
                        <button
                          type="button"
                          onClick={() => onOpenFileEditor(stagePath, 'notes.md')}
                          className="inline-flex items-center gap-1 rounded border border-amber-300 dark:border-amber-700 bg-white/80 dark:bg-slate-900 px-2 py-1 text-[11px] font-medium text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50 cursor-pointer"
                        >
                          <FileEdit className="w-3 h-3" aria-hidden="true" />
                          Edit notes.md
                        </button>
                      )}
                      {interactiveMode && (
                        <button
                          type="button"
                          data-testid="layer-notes-revise-btn"
                          onClick={() => {
                            setFollowUpInput(draftRevision);
                            requestAnimationFrame(() => followUpRef.current?.focus());
                          }}
                          className="inline-flex items-center gap-1 rounded bg-amber-700 dark:bg-amber-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-amber-800 dark:hover:bg-amber-500 cursor-pointer"
                        >
                          Revise with AI
                        </button>
                      )}
                    </div>
                  </div>
                  <ul className="list-disc pl-5 space-y-1 text-xs text-amber-900 dark:text-amber-100">
                    {missingNotice.items.map((item, idx) => (
                      <li key={`${idx}-${item.slice(0, 24)}`}>{item}</li>
                    ))}
                  </ul>
                </div>
              );
            })()}

            {/* Generated Handoff Artifacts */}
            {activeRun?.artifacts && activeRun.artifacts.length > 0 && !isEditingManual && (
              <div
                data-testid="ai-run-artifacts"
                className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 overflow-hidden"
              >
                <div className="px-3.5 py-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                    <FileOutput className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                    <span>Handoff Artifacts ({activeRun.artifacts.length})</span>
                  </div>
                  {activeRun.artifacts.some((a) => !a.promoted) && activeRun.artifacts.length > 1 && (
                    <button
                      type="button"
                      disabled={running || promotingArtifact !== null}
                      onClick={() => handlePromoteArtifact()}
                      className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                    >
                      {promotingArtifact === '__all__' ? 'Promoting...' : 'Promote All to Stage'}
                    </button>
                  )}
                </div>
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {activeRun.artifacts.map((art) => {
                    const isOpen = expandedArtifact === art.fileName;
                    return (
                      <div key={art.fileName} className="px-3.5 py-2.5 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
                              {art.fileName}
                            </span>
                            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                              → {art.downstreamLayers.join(', ')}
                            </span>
                            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                              {art.sizeBytes.toLocaleString()} B
                            </span>
                            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                            <span
                              className={
                                art.promoted
                                  ? 'text-[11px] font-medium text-emerald-700 dark:text-emerald-400'
                                  : 'text-[11px] text-slate-500 dark:text-slate-400'
                              }
                            >
                              {art.promoted ? 'Promoted to stage' : 'Saved in run'}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => setExpandedArtifact(isOpen ? null : art.fileName)}
                              className="text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                            >
                              {isOpen ? 'Hide' : 'Preview'}
                            </button>
                            <button
                              type="button"
                              disabled={running || promotingArtifact !== null}
                              onClick={() => handlePromoteArtifact(art.fileName)}
                              className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                            >
                              {promotingArtifact === art.fileName
                                ? 'Promoting...'
                                : art.promoted
                                  ? 'Re-promote'
                                  : 'Promote to Stage'}
                            </button>
                          </div>
                        </div>
                        {isOpen && art.content && (
                          <pre className="rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-3 max-h-56 overflow-auto font-mono text-[11px] leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
                            {art.content}
                          </pre>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Take / Reject Actions */}
            {activeRun && !isEditingManual && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {activeRun.artifacts && activeRun.artifacts.length > 0
                    ? `Accepting promotes ${activeRun.artifacts.length} artifact(s) into this stage folder for downstream layers.`
                    : <>Rejected outputs remain saved in <span className="font-mono">{activeRun.folderName}</span> if you want to return to them later.</>}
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
                      ref={followUpRef}
                      id="interactive-followup-input"
                      rows={isLayerNotesBuilder ? 3 : 2}
                      value={followUpInput}
                      onChange={(e) => setFollowUpInput(e.target.value)}
                      placeholder={
                        isLayerNotesBuilder
                          ? 'Provide missing details or revision instructions to update notes.md...'
                          : "Answer the AI's questions, resolve ambiguities, or add author notes..."
                      }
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
