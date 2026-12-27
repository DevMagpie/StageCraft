import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Bot,
  Check,
  Edit3,
  FileText,
  History,
  Layers,
  RefreshCw,
  RotateCcw,
  Sparkles,
  User,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../api/client';
import {
  extractUserContextPaths,
  normalizeContextPaths,
} from '../shared/contextPaths';
import type {
  BeatSlotState,
  BeatWorkspaceState,
  ContextBreakdown,
  DownstreamChangeMode,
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

interface BeatProseWorkspaceProps {
  projectName: string;
  stagePath: string;
  onContextBreakdownChange: (breakdown: ContextBreakdown | null) => void;
  onMutated: (commitSuggestion: GitCommitSuggestion | null) => Promise<void>;
  onOpenParentStage: (targetStagePath: string) => void;
}

const DOWNSTREAM_OPTIONS: Array<{
  mode: DownstreamChangeMode;
  title: string;
  description: string;
  recommended?: boolean;
}> = [
  {
    mode: 'reset_later',
    title: 'Delete later beats for re-generation',
    description:
      'Archives active runs on later beats as rejected so drafts remain recoverable in Saved Runs, resetting those slots to empty.',
    recommended: true,
  },
  {
    mode: 'mark_stale',
    title: 'Mark later beats as stale for review',
    description:
      'Keeps all later beat drafts intact and flags them as stale so you can review or rewrite only what drifted.',
  },
  {
    mode: 'resummarize_only',
    title: 'Only re-run summarization',
    description:
      'Refreshes scene_delta.md from the current beats without altering or flagging later beat prose.',
  },
  {
    mode: 'ignore',
    title: '“Trust me” — ignore change',
    description:
      'Leaves later beats untouched and clears any stale flags on them.',
  },
];

function formatBeatStatus(status: BeatSlotState['status']): string {
  switch (status) {
    case 'accepted':
      return 'Accepted';
    case 'manual':
      return 'Manual';
    case 'pending':
      return 'Pending';
    case 'rejected':
      return 'Rejected';
    default:
      return 'Empty';
  }
}

export const BeatProseWorkspace: React.FC<BeatProseWorkspaceProps> = ({
  projectName,
  stagePath,
  onContextBreakdownChange,
  onMutated,
  onOpenParentStage,
}) => {
  const [state, setState] = useState<BeatWorkspaceState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyBeatIndex, setBusyBeatIndex] = useState<number | null>(null);
  const [assembling, setAssembling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [projectContextFiles, setProjectContextFiles] = useState<ProjectContextFileEntry[]>([]);
  const [selectedContextFiles, setSelectedContextFiles] = useState<string[]>([]);
  const [missingContextFiles, setMissingContextFiles] = useState<string[]>([]);
  const [emptyContextFiles, setEmptyContextFiles] = useState<string[]>([]);
  const [instructionDefaults, setInstructionDefaults] = useState<InstructionDefaults | null>(null);
  const [baseInstruction, setBaseInstruction] = useState('');
  const [taskInstruction, setTaskInstruction] = useState('');
  const [savingInstructionOverride, setSavingInstructionOverride] = useState(false);

  const [selectedRunByBeat, setSelectedRunByBeat] = useState<Record<number, number | null>>({});
  const [promptByBeat, setPromptByBeat] = useState<Record<number, string>>({});
  const [editingBeatIndex, setEditingBeatIndex] = useState<number | null>(null);
  const [manualDraftByBeat, setManualDraftByBeat] = useState<Record<number, string>>({});

  const [showAssembledPanel, setShowAssembledPanel] = useState(false);
  const [downstreamModalBeat, setDownstreamModalBeat] = useState<number | null>(null);
  const [applyingDownstream, setApplyingDownstream] = useState(false);
  const [activeBeatFocus, setActiveBeatFocus] = useState<number>(0);
  const [liveBeatStream, setLiveBeatStream] = useState<{
    beatIndex: number;
    state: LiveStreamState;
  } | null>(null);
  const [partialBeatTimeout, setPartialBeatTimeout] = useState<{
    beatIndex: number;
    message: string;
    text: string;
    tokens: number;
    tokensPerSecond?: number;
    elapsedMs: number;
  } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const scrollToTop = () => {
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const refreshContextFiles = async () => {
    try {
      const filesRes = await api.listContextFiles(projectName);
      setProjectContextFiles(filesRes.files);
    } catch {
      // Non-fatal: beats workspace still functions with automatic beat spec + previous beat tail
    }
  };

  const loadBeats = async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, filesRes, instRes] = await Promise.all([
        api.getBeats(projectName, stagePath),
        api.listContextFiles(projectName).catch(() => ({ files: [] as ProjectContextFileEntry[] })),
        api
          .getInstructions(projectName, stagePath, 'Sp_12_DraftBeat', 'Sp_', { isBeatProse: true })
          .catch(() => null),
      ]);
      setState(res.state);
      setProjectContextFiles(filesRes.files);
      const availablePaths = filesRes.files.map((f) => f.relativePath);
      const seedRun =
        res.state.beats.find((s) => s.activeRun?.contextFiles?.length)?.activeRun ??
        res.state.beats.find((s) => s.runs.some((r) => r.contextFiles?.length))?.runs.find(
          (r) => r.contextFiles?.length
        ) ??
        null;
      if (seedRun) {
        const restored = extractUserContextPaths(
          seedRun.contextFiles ?? [],
          availablePaths,
          stagePath
        );
        if (restored.length > 0) {
          setSelectedContextFiles((prev) => (prev.length > 0 ? prev : restored));
        }
      }
      if (instRes?.instructions) {
        setInstructionDefaults(instRes.instructions);
        setBaseInstruction(instRes.instructions.baseInstruction);
        setTaskInstruction(instRes.instructions.taskInstruction);
      }
      setSelectedRunByBeat((prev) => {
        const next: Record<number, number | null> = { ...prev };
        for (const slot of res.state.beats) {
          const currentSelected = prev[slot.beat.index];
          const stillExists =
            currentSelected != null &&
            slot.runs.some((r) => r.runIndex === currentSelected);
          if (!stillExists) {
            next[slot.beat.index] =
              slot.activeRun?.runIndex ?? slot.runs[0]?.runIndex ?? null;
          }
        }
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setEditingBeatIndex(null);
    setNotice(null);
    setShowAssembledPanel(false);
    setDownstreamModalBeat(null);
    setPartialBeatTimeout(null);
    setSelectedContextFiles([]);
    setMissingContextFiles([]);
    loadBeats();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectName, stagePath]);

  const focusedSlot = useMemo(
    () => state?.beats.find((b) => b.beat.index === activeBeatFocus) ?? state?.beats[0] ?? null,
    [state, activeBeatFocus]
  );

  useEffect(() => {
    if (!focusedSlot) return;
    let cancelled = false;
    const customPrompt = promptByBeat[focusedSlot.beat.index] ?? '';
    const promptText =
      customPrompt ||
      `Beat ${focusedSlot.beat.index} (${focusedSlot.beat.title}): ${focusedSlot.beat.intent}`;
    api
      .estimateContext(projectName, stagePath, selectedContextFiles, promptText, [], {
        systemInstruction: baseInstruction,
        taskInstruction,
        beatIndex: focusedSlot.beat.index,
      })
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
    focusedSlot,
    promptByBeat,
    selectedContextFiles,
    baseInstruction,
    taskInstruction,
    onContextBreakdownChange,
  ]);

  const getDisplayedRun = (slot: BeatSlotState): SavedRunRecord | null => {
    const selectedIdx = selectedRunByBeat[slot.beat.index];
    if (selectedIdx != null) {
      const found = slot.runs.find((r) => r.runIndex === selectedIdx);
      if (found) return found;
    }
    return slot.activeRun ?? slot.runs[0] ?? null;
  };

  const hasLaterActiveBeats = (beatIndex: number): boolean => {
    if (!state) return false;
    return state.beats.some((s) => s.beat.index > beatIndex && s.activeRun !== null);
  };

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleStopStream = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusyBeatIndex(null);
    setLiveBeatStream(null);
  };

  const executeBeatStream = async (beatIndex: number) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setPartialBeatTimeout((prev) => (prev?.beatIndex === beatIndex ? null : prev));
    setLiveBeatStream({
      beatIndex,
      state: {
        phase: 'checking',
        message: 'Checking model status...',
        text: '',
        tokens: 0,
        tokensPerSecond: 0,
        elapsedMs: 0,
      },
    });

    let completedRun: SavedRunRecord | null = null;
    let completedState: BeatWorkspaceState | null = null;
    let completedCommit: GitCommitSuggestion | null = null;
    let streamError: string | null = null;
    let streamPartial: {
      beatIndex: number;
      message: string;
      text: string;
      tokens: number;
      tokensPerSecond?: number;
      elapsedMs: number;
    } | null = null;

    await api.streamBeatRun(
      projectName,
      beatIndex,
      {
        stagePath,
        prompt: promptByBeat[beatIndex]?.trim() || undefined,
        contextFiles: normalizeContextPaths(selectedContextFiles),
        systemInstruction: baseInstruction,
        taskInstruction,
      },
      (event) => {
        if (event.type === 'status') {
          setLiveBeatStream((prev) => ({
            beatIndex,
            state: {
              phase: event.phase,
              message: event.message,
              model: event.model,
              previousModel: event.previousModel,
              text: prev?.beatIndex === beatIndex ? prev.state.text : '',
              tokens: prev?.beatIndex === beatIndex ? prev.state.tokens : 0,
              tokensPerSecond:
                prev?.beatIndex === beatIndex ? prev.state.tokensPerSecond : 0,
              elapsedMs: event.elapsedMs,
              loadDurationMs:
                prev?.beatIndex === beatIndex ? prev.state.loadDurationMs : undefined,
            },
          }));
        } else if (event.type === 'chunk') {
          setLiveBeatStream({
            beatIndex,
            state: {
              phase: 'generating',
              message: `Drafting Beat ${beatIndex}...`,
              text: event.text,
              tokens: event.tokens,
              tokensPerSecond: event.tokensPerSecond,
              elapsedMs: event.elapsedMs,
              loadDurationMs: event.loadDurationMs,
            },
          });
        } else if (event.type === 'done') {
          completedRun = event.run;
          completedState = event.state ?? null;
          completedCommit = event.commitSuggestion;
        } else if (event.type === 'error') {
          streamError = event.error;
          if (event.partialOutput && event.partialOutput.trim().length > 0) {
            streamPartial = {
              beatIndex,
              message: event.error,
              text: event.partialOutput,
              tokens: event.tokens ?? 0,
              tokensPerSecond: event.tokensPerSecond,
              elapsedMs: event.elapsedMs ?? 0,
            };
          }
        }
      },
      controller.signal
    );

    if (abortRef.current === controller) {
      abortRef.current = null;
    }

    if (streamPartial) {
      setPartialBeatTimeout(streamPartial);
      return null;
    }

    if (streamError) {
      throw new Error(streamError);
    }

    if (!completedRun || !completedState) {
      return null;
    }

    return {
      run: completedRun as SavedRunRecord,
      state: completedState as BeatWorkspaceState,
      commitSuggestion: completedCommit as GitCommitSuggestion | null,
    };
  };

  const handleDraftBeat = async (beatIndex: number) => {
    setBusyBeatIndex(beatIndex);
    setActiveBeatFocus(beatIndex);
    setError(null);
    setNotice(null);
    try {
      const res = await executeBeatStream(beatIndex);
      if (!res) return;
      setState(res.state);
      setSelectedRunByBeat((prev) => ({ ...prev, [beatIndex]: res.run.runIndex }));
      setEditingBeatIndex(null);
      // Refresh workspace silently; only prompt for a git commit once the user accepts or rejects the beat.
      await onMutated(null);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyBeatIndex(null);
      setLiveBeatStream(null);
    }
  };

  const handleFailAndRetry = async (slot: BeatSlotState, run: SavedRunRecord) => {
    const beatIndex = slot.beat.index;
    setBusyBeatIndex(beatIndex);
    setActiveBeatFocus(beatIndex);
    setError(null);
    setNotice(null);
    try {
      await api.updateBeatRun(projectName, beatIndex, run.runIndex, {
        stagePath,
        status: 'rejected',
      });
      const res = await executeBeatStream(beatIndex);
      if (!res) return;
      setState(res.state);
      setSelectedRunByBeat((prev) => ({ ...prev, [beatIndex]: res.run.runIndex }));
      setNotice(
        `Rejected run #${run.runIndex} (preserved in Saved Runs) and drafted run #${res.run.runIndex} for Beat ${beatIndex}.`
      );
      // Refresh workspace silently; the newly drafted retry has not been reviewed yet.
      await onMutated(null);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyBeatIndex(null);
      setLiveBeatStream(null);
    }
  };

  const handleUpdateRunStatus = async (
    beatIndex: number,
    runIndex: number,
    status: 'accepted' | 'rejected'
  ) => {
    setBusyBeatIndex(beatIndex);
    setActiveBeatFocus(beatIndex);
    setError(null);
    setNotice(null);
    try {
      const res = await api.updateBeatRun(projectName, beatIndex, runIndex, {
        stagePath,
        status,
      });
      setState(res.state);
      setSelectedRunByBeat((prev) => ({ ...prev, [beatIndex]: res.run.runIndex }));
      if (status === 'accepted') {
        const nextSlot = res.state.beats.find((b) => b.beat.index === beatIndex + 1);
        if (nextSlot) setActiveBeatFocus(nextSlot.beat.index);
      }
      await onMutated(res.commitSuggestion);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyBeatIndex(null);
    }
  };

  const handleDismissWarning = async (beatIndex: number, runIndex: number) => {
    setBusyBeatIndex(beatIndex);
    setError(null);
    try {
      const res = await api.updateBeatRun(projectName, beatIndex, runIndex, {
        stagePath,
        dismissWarning: true,
      });
      setState(res.state);
      setNotice(`Ignored upward Delta Sync warning on Beat ${beatIndex} run #${runIndex}.`);
      await onMutated(res.commitSuggestion);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyBeatIndex(null);
    }
  };

  const handleSaveManual = async (beatIndex: number) => {
    const text = (manualDraftByBeat[beatIndex] ?? '').trim();
    if (!text) return;
    setBusyBeatIndex(beatIndex);
    setActiveBeatFocus(beatIndex);
    setError(null);
    setNotice(null);
    try {
      const res = await api.saveManualBeat(projectName, beatIndex, {
        stagePath,
        output: text,
      });
      setState(res.state);
      setSelectedRunByBeat((prev) => ({ ...prev, [beatIndex]: res.run.runIndex }));
      setEditingBeatIndex(null);
      setNotice(`Saved manual prose as run #${res.run.runIndex} for Beat ${beatIndex}.`);
      await onMutated(res.commitSuggestion);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyBeatIndex(null);
    }
  };

  const handleApplyDownstreamMode = async (
    beatIndex: number,
    mode: DownstreamChangeMode
  ) => {
    setApplyingDownstream(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.applyDownstreamBeats(projectName, beatIndex, {
        stagePath,
        mode,
      });
      setState(res.state);
      setDownstreamModalBeat(null);
      if (mode === 'reset_later') {
        setSelectedRunByBeat((prev) => {
          const next = { ...prev };
          for (const slot of res.state.beats) {
            if (slot.beat.index > beatIndex) {
              next[slot.beat.index] = null;
            }
          }
          return next;
        });
      }
      if (mode === 'resummarize_only') {
        setShowAssembledPanel(true);
        scrollToTop();
      }
      setNotice(res.result.summary);
      await onMutated(res.commitSuggestion);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setApplyingDownstream(false);
    }
  };

  const handleAssembleScene = async () => {
    setAssembling(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.assembleScene(projectName, stagePath);
      setState(res.state);
      setShowAssembledPanel(true);
      scrollToTop();
      setNotice(
        res.assembled.missingOrStaleIndices.length > 0
          ? `Assembled scene prose (note: beats ${res.assembled.missingOrStaleIndices.join(', ')} are missing or stale).`
          : 'Assembled scene_assembled.md and updated scene_delta.md.'
      );
      await onMutated(res.commitSuggestion);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setAssembling(false);
    }
  };

  const openManualEditor = (slot: BeatSlotState) => {
    const displayed = getDisplayedRun(slot);
    setManualDraftByBeat((prev) => ({
      ...prev,
      [slot.beat.index]: prev[slot.beat.index] ?? displayed?.output ?? '',
    }));
    setEditingBeatIndex(editingBeatIndex === slot.beat.index ? null : slot.beat.index);
    setActiveBeatFocus(slot.beat.index);
  };

  const handleSaveBaseAsStageOverride = async () => {
    setSavingInstructionOverride(true);
    setError(null);
    try {
      const res = await api.saveOverride(projectName, stagePath, stagePath, {
        system_prompt: baseInstruction.trim(),
      });
      const instRes = await api.getInstructions(
        projectName,
        stagePath,
        'Sp_12_DraftBeat',
        'Sp_',
        { isBeatProse: true }
      );
      setInstructionDefaults(instRes.instructions);
      setBaseInstruction(instRes.instructions.baseInstruction);
      await onMutated(res.commitSuggestion);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingInstructionOverride(false);
    }
  };

  const acceptedCount =
    state?.beats.filter((b) => b.status === 'accepted' || b.status === 'manual').length ?? 0;
  const totalBeats = state?.beats.length ?? 0;

  return (
    <div className="h-full flex flex-col bg-slate-50 dark:bg-slate-950 overflow-hidden">
      {/* Header */}
      <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Beat-to-Prose Studio
            </h2>
          </div>
          <p
            title={`${stagePath} · ${state?.beatsSourcePath ?? ''}`}
            className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums truncate max-w-[460px]"
          >
            {stagePath.split('/').slice(-4).join('/')} · story_beats.yaml · {acceptedCount}/{totalBeats} accepted
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              const next = !showAssembledPanel;
              setShowAssembledPanel(next);
              if (next) scrollToTop();
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" aria-hidden="true" />
            {showAssembledPanel ? 'Hide Assembled' : 'View Assembled'}
          </button>
          <button
            type="button"
            disabled={assembling || loading}
            onClick={handleAssembleScene}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            {assembling ? 'Assembling...' : 'Assemble Scene'}
          </button>
        </div>
      </div>

      {/* Main scroll area */}
      <div ref={scrollContainerRef} className="flex-1 overflow-y-auto p-5 space-y-4">
        {error && (
          <div
            role="alert"
            className="rounded-md border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/70 px-4 py-3 text-xs text-red-800 dark:text-red-200 flex items-start gap-2.5"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <div className="font-semibold">Beat Studio Error</div>
              <div className="mt-0.5">{error}</div>
            </div>
          </div>
        )}

        {notice && (
          <div
            role="status"
            className="rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-2.5 text-xs text-slate-700 dark:text-slate-300 flex items-center justify-between gap-3"
          >
            <span>{notice}</span>
            <button
              type="button"
              aria-label="Dismiss notice"
              onClick={() => setNotice(null)}
              className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Ignorable Upward Delta Sync Warnings */}
        {state && state.upwardWarnings.length > 0 && (
          <section
            aria-label="Upward Delta Sync Warnings"
            data-testid="upward-warnings-banner"
            className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 p-4 space-y-3"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-900 dark:text-amber-200">
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                Upward Delta Sync Warnings ({state.upwardWarnings.length}) — non-blocking
              </span>
            </div>
            <div className="space-y-2">
              {state.upwardWarnings.map((item) => (
                <div
                  key={`${item.beatIndex}-${item.runIndex}`}
                  className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-amber-200/70 dark:border-amber-800/70 text-xs text-amber-900 dark:text-amber-200"
                >
                  <div className="min-w-0 flex-1">
                    <span className="font-mono font-semibold">
                      Beat {item.beatIndex} · Run #{item.runIndex}
                    </span>
                    <span aria-hidden="true" className="mx-1.5 text-amber-600 dark:text-amber-400">
                      ·
                    </span>
                    <span>Target: </span>
                    <span className="font-mono">{item.warning.targetLabel}</span>
                    <p className="mt-0.5 text-amber-800 dark:text-amber-300">
                      {item.warning.summary}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenParentStage(item.warning.targetStagePath)}
                      className="inline-flex items-center gap-1 rounded-md border border-amber-400 dark:border-amber-700 bg-white/80 dark:bg-slate-900 px-2.5 py-1 text-xs font-medium text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50 cursor-pointer"
                    >
                      <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                      Open Parent Sync
                    </button>
                    <button
                      type="button"
                      disabled={busyBeatIndex === item.beatIndex}
                      onClick={() => handleDismissWarning(item.beatIndex, item.runIndex)}
                      className="rounded-md bg-amber-700 dark:bg-amber-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-amber-800 dark:hover:bg-amber-500 disabled:opacity-50 cursor-pointer"
                    >
                      Ignore Warning
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Assembled Scene & Delta Summary Drawer */}
        {showAssembledPanel && state && (
          <section
            data-testid="assembled-scene-panel"
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4"
          >
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 font-mono">
                  scene_assembled.md
                </h3>
                <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 max-h-72 overflow-y-auto font-serif text-[14px] leading-relaxed text-slate-900 dark:text-slate-100 whitespace-pre-wrap">
                  {state.assembledProse || 'No assembled prose yet. Click Assemble Scene after drafting beats.'}
                </div>
              </div>
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 font-mono">
                  scene_delta.md
                </h3>
                <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 max-h-72 overflow-y-auto font-mono text-xs leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
                  {state.deltaSummary || 'No scene delta summary generated yet.'}
                </div>
              </div>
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
          testId="beat-instructions-panel"
        />

        {/* Recommended Context Files for Beat-to-Prose Layer */}
        {instructionDefaults?.recommendedContext &&
          instructionDefaults.recommendedContext.length > 0 && (
            <RecommendedContextPanel
              stagePath={stagePath}
              recommendations={instructionDefaults.recommendedContext}
              availableFiles={projectContextFiles}
              selectedPaths={selectedContextFiles}
              onChange={setSelectedContextFiles}
              testId="beat-recommended-context"
            />
          )}

        {/* Extra Cross-Project Context Files */}
        <ContextFilesPicker
          projectName={projectName}
          stagePath={stagePath}
          availableFiles={projectContextFiles}
          selectedPaths={selectedContextFiles}
          missingPaths={missingContextFiles}
          emptyPaths={emptyContextFiles}
          onChange={setSelectedContextFiles}
          onFilesUploaded={refreshContextFiles}
          title="Extra Context Files"
          autoNote="Current beat spec and the tail of the previous active beat are always attached automatically."
          testId="beat-context-files-picker"
        />

        {loading && !state ? (
          <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
            Loading story beats...
          </div>
        ) : (
          state?.beats.map((slot) => {
            const idx = slot.beat.index;
            const displayedRun = getDisplayedRun(slot);
            const isBusy = busyBeatIndex === idx;
            const isEditing = editingBeatIndex === idx;
            const isFocused = activeBeatFocus === idx;

            return (
              <section
                key={idx}
                data-testid={`beat-card-${idx}`}
                onClick={() => setActiveBeatFocus(idx)}
                className={`rounded-lg border bg-white dark:bg-slate-900 p-4 space-y-3 ${
                  isFocused
                    ? 'border-blue-500 dark:border-blue-600'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                {/* Beat Header */}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Beat {idx}: {slot.beat.title}
                      </h3>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                        ·
                      </span>
                      <span
                        data-testid={`beat-status-${idx}`}
                        className={`font-medium ${
                          slot.status === 'accepted' || slot.status === 'manual'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : slot.status === 'rejected'
                            ? 'text-red-700 dark:text-red-400'
                            : slot.status === 'pending'
                            ? 'text-blue-700 dark:text-blue-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {formatBeatStatus(slot.status)}
                      </span>
                      {slot.stale && (
                        <>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                            ·
                          </span>
                          <span
                            data-testid={`beat-stale-${idx}`}
                            className="font-semibold text-amber-700 dark:text-amber-400"
                          >
                            Stale
                          </span>
                        </>
                      )}
                      {slot.beat.targetWords ? (
                        <>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                            ·
                          </span>
                          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            ~{slot.beat.targetWords}w
                          </span>
                        </>
                      ) : null}
                      {(() => {
                        const telemetryText = formatTelemetrySummary(displayedRun?.telemetry);
                        return telemetryText ? (
                          <>
                            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                              ·
                            </span>
                            <span
                              data-testid={`beat-telemetry-${idx}`}
                              className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400 tabular-nums"
                            >
                              {telemetryText}
                            </span>
                          </>
                        ) : null;
                      })()}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      {slot.beat.intent}
                    </p>
                    {(slot.beat.activeCharacters?.length || slot.beat.cues?.length) ? (
                      <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        {slot.beat.activeCharacters?.length
                          ? `Cast: ${slot.beat.activeCharacters.join(', ')}`
                          : ''}
                        {slot.beat.activeCharacters?.length && slot.beat.cues?.length
                          ? ' · '
                          : ''}
                        {slot.beat.cues?.length
                          ? `Cues: ${slot.beat.cues.join('; ')}`
                          : ''}
                      </p>
                    ) : null}
                    {slot.stale && slot.staleReason && (
                      <p className="text-xs text-amber-700 dark:text-amber-400">
                        {slot.staleReason}
                      </p>
                    )}
                  </div>

                  {/* Saved Runs Dropdown */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <History className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                    <label
                      htmlFor={`beat-runs-${idx}`}
                      className="text-[11px] text-slate-500 dark:text-slate-400"
                    >
                      Runs ({slot.runs.length})
                    </label>
                    <select
                      id={`beat-runs-${idx}`}
                      aria-label={`Saved runs for Beat ${idx}`}
                      value={displayedRun ? String(displayedRun.runIndex) : ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSelectedRunByBeat((prev) => ({
                          ...prev,
                          [idx]: val === '' ? null : Number(val),
                        }));
                        setEditingBeatIndex(null);
                      }}
                      className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-[11px] font-mono text-slate-900 dark:text-slate-100"
                    >
                      {slot.runs.length === 0 && <option value="">None</option>}
                      {slot.runs.map((r) => (
                        <option key={r.runIndex} value={String(r.runIndex)}>
                          #{r.runIndex} [{r.status}] · {r.model}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Optional Per-Beat Prompt Directive */}
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    aria-label={`Custom directive for Beat ${idx}`}
                    value={promptByBeat[idx] ?? ''}
                    onChange={(e) =>
                      setPromptByBeat((prev) => ({ ...prev, [idx]: e.target.value }))
                    }
                    placeholder="Optional tone/detail directive (include [warn] to test upward Delta Sync warning)..."
                    className="flex-1 min-w-[220px] rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                {/* Live Model Load/Swap Notice & Streaming Tokens/Sec */}
                {liveBeatStream && liveBeatStream.beatIndex === idx && (
                  <GenerationStatusBar
                    stream={liveBeatStream.state}
                    onStop={handleStopStream}
                    testId={`beat-generation-status-${idx}`}
                  />
                )}

                {/* Preserved Partial Output on Beat Timeout */}
                {partialBeatTimeout && partialBeatTimeout.beatIndex === idx && (
                  <div
                    role="alert"
                    data-testid={`beat-timeout-partial-${idx}`}
                    className="rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/40 p-3.5 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2 text-xs text-amber-900 dark:text-amber-200">
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                        <div>
                          <div className="font-semibold">
                            Beat {idx} Timed Out — Partial Output Preserved
                          </div>
                          <p className="mt-0.5 text-amber-800 dark:text-amber-300">
                            {partialBeatTimeout.message}
                          </p>
                        </div>
                      </div>
                      <span className="text-[11px] font-mono tabular-nums text-amber-800 dark:text-amber-300">
                        {partialBeatTimeout.tokens > 0 && `${partialBeatTimeout.tokens} tok · `}
                        {partialBeatTimeout.tokensPerSecond
                          ? `${partialBeatTimeout.tokensPerSecond.toFixed(1)} tok/s · `
                          : ''}
                        {(partialBeatTimeout.elapsedMs / 1000).toFixed(1)}s
                      </span>
                    </div>
                    <div className="rounded border border-amber-200 dark:border-amber-900 bg-white dark:bg-slate-950/80 p-3 max-h-56 overflow-y-auto font-serif text-[14px] leading-relaxed text-slate-900 dark:text-slate-100">
                      <MessageContent content={partialBeatTimeout.text} />
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setPartialBeatTimeout(null)}
                        className="rounded border border-amber-300 dark:border-amber-800 px-2.5 py-1 text-xs font-medium text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50 cursor-pointer"
                      >
                        Dismiss
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setManualDraftByBeat((prev) => ({
                            ...prev,
                            [idx]: partialBeatTimeout.text,
                          }));
                          setEditingBeatIndex(idx);
                          setPartialBeatTimeout(null);
                        }}
                        className="inline-flex items-center gap-1 rounded bg-amber-700 dark:bg-amber-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-amber-800 dark:hover:bg-amber-500 cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" aria-hidden="true" />
                        Open in Manual Editor
                      </button>
                    </div>
                  </div>
                )}

                {/* Prose Output or Manual Editor */}
                {isEditing ? (
                  <div className="space-y-2">
                    <textarea
                      aria-label={`Manual prose editor for Beat ${idx}`}
                      rows={6}
                      value={manualDraftByBeat[idx] ?? ''}
                      onChange={(e) =>
                        setManualDraftByBeat((prev) => ({ ...prev, [idx]: e.target.value }))
                      }
                      placeholder="Write or rewrite this beat manually..."
                      className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-3 font-serif text-[15px] leading-relaxed text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingBeatIndex(null)}
                        className="rounded-md border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={isBusy || !(manualDraftByBeat[idx] ?? '').trim()}
                        onClick={() => handleSaveManual(idx)}
                        className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        Save Manual Beat
                      </button>
                    </div>
                  </div>
                ) : displayedRun ? (() => {
                  const isHumanBeat =
                    displayedRun.backend === 'manual' ||
                    displayedRun.prompt.startsWith('[Author-written');
                  const customDirective =
                    !isHumanBeat && displayedRun.prompt.trim()
                      ? displayedRun.prompt.trim()
                      : null;

                  return (
                    <div className="space-y-2">
                      {displayedRun.contextFiles && displayedRun.contextFiles.length > 0 && (
                        <div
                          data-testid={`beat-context-summary-${idx}`}
                          className="text-[11px] text-slate-500 dark:text-slate-400 font-mono break-words"
                          title={displayedRun.contextFiles.join(', ')}
                        >
                          Context sent ({displayedRun.contextFiles.length}): {displayedRun.contextFiles.join(', ')}
                        </div>
                      )}
                      {customDirective && (
                        <div
                          data-testid={`beat-prompt-human-${idx}`}
                          className="rounded-md border border-blue-200/80 dark:border-blue-900/70 border-l-4 border-l-blue-500 bg-blue-50/60 dark:bg-blue-950/25 px-3 py-2 text-xs text-slate-800 dark:text-slate-200 space-y-1"
                        >
                          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-blue-700 dark:text-blue-300">
                            <User className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>Human (Author) Directive</span>
                          </div>
                          <div className="whitespace-pre-wrap leading-relaxed">
                            {customDirective}
                          </div>
                        </div>
                      )}
                      <div
                        data-testid={`beat-prose-${idx}`}
                        className={`rounded-md border border-l-4 overflow-hidden ${
                          isHumanBeat
                            ? 'border-blue-200 dark:border-blue-900/70 border-l-blue-500 bg-blue-50/40 dark:bg-blue-950/20'
                            : 'border-slate-200 dark:border-slate-800 border-l-slate-400 dark:border-l-slate-600 bg-slate-50/70 dark:bg-slate-950/60'
                        }`}
                      >
                        <div
                          className={`flex items-center justify-between gap-2 px-3 py-1.5 border-b text-[11px] font-semibold ${
                            isHumanBeat
                              ? 'border-blue-200/70 dark:border-blue-900/50 text-blue-700 dark:text-blue-300'
                              : 'border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <span className="inline-flex items-center gap-1.5">
                            {isHumanBeat ? (
                              <>
                                <User className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                <span>Human (Author) Output</span>
                              </>
                            ) : (
                              <>
                                <Bot className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                <span>AI Response ({displayedRun.model})</span>
                              </>
                            )}
                          </span>
                          <span className="font-mono text-[10px] font-normal text-slate-500 dark:text-slate-400">
                            Run #{displayedRun.runIndex}
                          </span>
                        </div>
                        <div className="p-3.5 font-serif text-[15px] text-slate-900 dark:text-slate-100">
                          <MessageContent content={displayedRun.output} />
                        </div>
                      </div>
                    </div>
                  );
                })() : (
                  <div className="rounded-md border border-dashed border-slate-200 dark:border-slate-800 px-3.5 py-4 text-xs text-slate-500 dark:text-slate-400">
                    Not drafted yet. Draft with AI or write this beat manually before continuing.
                  </div>
                )}

                {/* Per-Beat Controls */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleDraftBeat(idx)}
                      className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                      {isBusy ? 'Working...' : displayedRun ? 'Draft New Attempt' : `Draft Beat ${idx}`}
                    </button>

                    {displayedRun && displayedRun.status !== 'rejected' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleFailAndRetry(slot, displayedRun)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                        Fail &amp; Retry
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => openManualEditor(slot)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                      {isEditing ? 'Close Editor' : 'Manual Write'}
                    </button>

                    {displayedRun && hasLaterActiveBeats(idx) && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setDownstreamModalBeat(idx)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-amber-400 dark:border-amber-700 px-2.5 py-1.5 text-xs font-medium text-amber-900 dark:text-amber-200 hover:bg-amber-50 dark:hover:bg-amber-950/60 disabled:opacity-50 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                        Regenerate from Beat {idx}
                      </button>
                    )}
                  </div>

                  {displayedRun && !isEditing && (
                    <div className="flex items-center gap-2">
                      {displayedRun.status !== 'rejected' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleUpdateRunStatus(idx, displayedRun.runIndex, 'rejected')}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5 text-red-500" aria-hidden="true" />
                          Reject
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleUpdateRunStatus(idx, displayedRun.runIndex, 'accepted')}
                        className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        {displayedRun.status === 'accepted' ? 'Accepted' : 'Accept & Next'}
                      </button>
                    </div>
                  )}
                </div>
              </section>
            );
          })
        )}
      </div>

      {/* 4-Mode Downstream Change Modal */}
      {downstreamModalBeat !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="downstream-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <div className="w-full max-w-lg rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3
                id="downstream-modal-title"
                className="text-sm font-semibold text-slate-900 dark:text-slate-100"
              >
                Regenerate from Beat {downstreamModalBeat}
              </h3>
              <button
                type="button"
                aria-label="Cancel downstream action"
                onClick={() => setDownstreamModalBeat(null)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Later beats after Beat {downstreamModalBeat} already contain drafted prose. Choose how Stagecraft should handle those downstream beats:
              </p>
              <div className="space-y-2">
                {DOWNSTREAM_OPTIONS.map((opt) => (
                  <button
                    key={opt.mode}
                    type="button"
                    disabled={applyingDownstream}
                    data-testid={`downstream-mode-${opt.mode}`}
                    onClick={() => handleApplyDownstreamMode(downstreamModalBeat, opt.mode)}
                    className="w-full text-left rounded-md border border-slate-200 dark:border-slate-700 hover:border-blue-500 dark:hover:border-blue-500 bg-slate-50/70 dark:bg-slate-950/60 p-3 space-y-0.5 disabled:opacity-50 cursor-pointer"
                  >
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {opt.title}
                      {opt.recommended ? (
                        <span className="ml-2 font-mono text-[10px] font-medium text-blue-600 dark:text-blue-400">
                          Recommended
                        </span>
                      ) : null}
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      {opt.description}
                    </p>
                  </button>
                ))}
              </div>
              <div className="pt-2 flex justify-end">
                <button
                  type="button"
                  disabled={applyingDownstream}
                  onClick={() => setDownstreamModalBeat(null)}
                  className="rounded-md border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
