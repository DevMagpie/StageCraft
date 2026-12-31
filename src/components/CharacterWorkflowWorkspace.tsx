import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileText,
  GitCompareArrows,
  Loader2,
  MessageSquareText,
  Play,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Square,
  Users,
} from 'lucide-react';
import { api } from '../api/client';
import {
  appendCoreCharacterMarkdown,
  buildCharacterPairs,
  CORE_CHARACTERS_FILE,
  getCharacterFileName,
} from '../shared/characterWorkflow';
import type {
  CharacterIntegrationReviewEntry,
  CharacterReviewStatus,
  CharacterWorkflowState,
  GitCommitSuggestion,
  ToolKind,
} from '../shared/types';

interface CharacterWorkflowWorkspaceProps {
  projectName: string;
  stagePath: string;
  onMutated?: (suggestion?: GitCommitSuggestion | null) => void | Promise<void>;
  onOpenTool?: (params: {
    stagePath: string;
    toolId: string;
    toolLabel: string;
    kind: ToolKind;
    prefix?: 'To_' | 'Sp_';
  }) => void;
}

type WorkflowStepTab = 'core' | 'expand' | 'review';
type ReviewMode = 'semi-auto' | 'auto';
type StatusFilter = 'all' | CharacterReviewStatus;

const REVIEW_STATUS_META: Record<
  CharacterReviewStatus,
  { label: string; className: string }
> = {
  conflict: {
    label: 'Conflict',
    className:
      'text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800/70',
  },
  clear: {
    label: 'Clear',
    className:
      'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800/70',
  },
  resolved: {
    label: 'Resolved',
    className:
      'text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700',
  },
};

export const CharacterWorkflowWorkspace: React.FC<CharacterWorkflowWorkspaceProps> = ({
  projectName,
  stagePath,
  onMutated,
  onOpenTool,
}) => {
  const [state, setState] = useState<CharacterWorkflowState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [stepTab, setStepTab] = useState<WorkflowStepTab>('core');

  // Step 1: Core Character List
  const [coreDraft, setCoreDraft] = useState('');
  const [coreDirty, setCoreDirty] = useState(false);
  const [savingCore, setSavingCore] = useState(false);
  const [newCharName, setNewCharName] = useState('');
  const [newCharBlurb, setNewCharBlurb] = useState('');

  // Step 2: Character Expansion
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [selectedName, setSelectedName] = useState('');
  const [selectedBlurb, setSelectedBlurb] = useState('');
  const [dossierDraft, setDossierDraft] = useState('');
  const [dossierDirty, setDossierDirty] = useState(false);
  const [expandInstructions, setExpandInstructions] = useState('');
  const [saveOnExpand, setSaveOnExpand] = useState(true);
  const [expanding, setExpanding] = useState(false);
  const [savingDossier, setSavingDossier] = useState(false);
  const [customCharName, setCustomCharName] = useState('');

  // Step 3: 1-to-1 Integration Review
  const [reviewMode, setReviewMode] = useState<ReviewMode>('semi-auto');
  const [focusFile, setFocusFile] = useState<string>('');
  const [pairCursor, setPairCursor] = useState(0);
  const [runningPairKey, setRunningPairKey] = useState<string | null>(null);
  const [autoRunning, setAutoRunning] = useState(false);
  const [autoProgress, setAutoProgress] = useState<{
    done: number;
    total: number;
    label: string;
  } | null>(null);
  const stopAutoRef = useRef(false);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [savingReviewKey, setSavingReviewKey] = useState<string | null>(null);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
  }, []);

  const loadWorkflow = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getCharacterWorkflow(projectName, stagePath);
      setState(res.state);
      setCoreDraft(res.state.coreMarkdown);
      setCoreDirty(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [projectName, stagePath]);

  useEffect(() => {
    void loadWorkflow();
  }, [loadWorkflow]);

  // Unified roster combining Core Character List entries + any standalone char_*.md files
  const roster = useMemo(() => {
    if (!state) return [];
    const byFile = new Map(state.characterFiles.map((f) => [f.fileName, f]));
    const items: Array<{
      fileName: string;
      name: string;
      blurb: string;
      fileRecord: CharacterWorkflowState['characterFiles'][number] | null;
      inCore: boolean;
    }> = [];
    const seen = new Set<string>();

    for (const c of state.coreCharacters) {
      seen.add(c.fileName);
      items.push({
        fileName: c.fileName,
        name: c.name,
        blurb: c.blurb,
        fileRecord: byFile.get(c.fileName) ?? null,
        inCore: true,
      });
    }
    for (const f of state.characterFiles) {
      if (seen.has(f.fileName)) continue;
      items.push({
        fileName: f.fileName,
        name: f.characterName,
        blurb: '',
        fileRecord: f,
        inCore: false,
      });
    }
    return items;
  }, [state]);

  // Keep selected character synchronized when roster loads initially
  useEffect(() => {
    if (roster.length === 0) return;
    if (!selectedFile) {
      const first = roster[0];
      setSelectedFile(first.fileName);
      setSelectedName(first.name);
      setSelectedBlurb(first.blurb);
      setDossierDraft(first.fileRecord?.content ?? '');
      setDossierDirty(false);
    }
  }, [roster, selectedFile]);

  const handleSelectCharacterForExpansion = useCallback(
    (item: {
      fileName: string;
      name: string;
      blurb: string;
      fileRecord: CharacterWorkflowState['characterFiles'][number] | null;
    }) => {
      setSelectedFile(item.fileName);
      setSelectedName(item.name);
      setSelectedBlurb(item.blurb);
      setDossierDraft(item.fileRecord?.content ?? '');
      setDossierDirty(false);
      setStepTab('expand');
      setError(null);
      setNotice(null);
    },
    []
  );

  // Sync note drafts with loaded reviews
  useEffect(() => {
    if (!state) return;
    setNoteDrafts((prev) => {
      const next = { ...prev };
      for (const r of state.reviews) {
        if (next[r.pairKey] === undefined) {
          next[r.pairKey] = r.note;
        }
      }
      return next;
    });
  }, [state]);

  // Step 1 Handlers
  const handleSaveCoreList = async (overrideContent?: string) => {
    const contentToSave = overrideContent ?? coreDraft;
    setSavingCore(true);
    setError(null);
    try {
      const res = await api.saveCoreCharacters(projectName, stagePath, contentToSave);
      setState(res.state);
      setCoreDraft(res.state.coreMarkdown);
      setCoreDirty(false);
      showNotice(`Saved ${CORE_CHARACTERS_FILE} (${res.state.coreCharacters.length} characters).`);
      await onMutated?.(res.commitSuggestion);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingCore(false);
    }
  };

  const handleAddCoreCharacter = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newCharName.trim();
    if (!cleanName) return;
    const nextMarkdown = appendCoreCharacterMarkdown(coreDraft, {
      name: cleanName,
      blurb: newCharBlurb,
    });
    setCoreDraft(nextMarkdown);
    setNewCharName('');
    setNewCharBlurb('');
    await handleSaveCoreList(nextMarkdown);
  };

  // Step 2 Handlers
  const handleStartCustomDossier = () => {
    const clean = customCharName.trim();
    if (!clean) return;
    const fileName = getCharacterFileName(clean);
    const existing = roster.find((r) => r.fileName === fileName);
    setCustomCharName('');
    if (existing) {
      handleSelectCharacterForExpansion(existing);
      return;
    }
    setSelectedFile(fileName);
    setSelectedName(clean);
    setSelectedBlurb('');
    setDossierDraft(`# ${clean}\n\n## Role & Relationships\n\n## Background\n\n## Motivation & Conflict\n`);
    setDossierDirty(true);
    setError(null);
    setNotice(null);
  };

  const handleExpandWithAi = async () => {
    const targetName = selectedName.trim();
    if (!targetName) {
      setError('Select or add a character before expanding.');
      return;
    }
    setExpanding(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.expandCharacter(projectName, {
        stagePath,
        characterName: targetName,
        blurb: selectedBlurb,
        instructions: expandInstructions.trim() || undefined,
        saveToDisk: saveOnExpand,
      });
      setState(res.state);
      setSelectedFile(res.fileName);
      setDossierDraft(res.content);
      setDossierDirty(!res.saved);
      if (res.saved) {
        showNotice(`Expanded and saved ${res.fileName} using ${res.model}.`);
        await onMutated?.(res.commitSuggestion);
      } else {
        showNotice(`Drafted expansion for ${targetName} using ${res.model}. Click Save File to persist.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setExpanding(false);
    }
  };

  const handleSaveDossier = async () => {
    if (!selectedFile && !selectedName.trim()) return;
    setSavingDossier(true);
    setError(null);
    try {
      const res = await api.saveCharacterDossier(projectName, {
        stagePath,
        characterName: selectedName.trim() || undefined,
        fileName: selectedFile ?? undefined,
        content: dossierDraft,
      });
      setState(res.state);
      setSelectedFile(res.fileName);
      setDossierDirty(false);
      showNotice(`Saved ${res.fileName}.`);
      await onMutated?.(res.commitSuggestion);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingDossier(false);
    }
  };

  // Step 3 Derived Data (strictly non-empty char_*.md files for 1-to-1 comparison)
  const comparableFiles = useMemo(
    () => (state?.characterFiles ?? []).filter((f) => f.content.trim().length > 0),
    [state]
  );

  const fileNameToDisplayName = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of state?.characterFiles ?? []) {
      map.set(f.fileName, f.characterName);
    }
    return map;
  }, [state]);

  const activePairs = useMemo(() => {
    return buildCharacterPairs(
      comparableFiles.map((f) => f.fileName),
      focusFile || undefined
    );
  }, [comparableFiles, focusFile]);

  const reviewsByKey = useMemo(() => {
    const map = new Map<string, CharacterIntegrationReviewEntry>();
    for (const r of state?.reviews ?? []) {
      map.set(r.pairKey, r);
    }
    return map;
  }, [state]);

  const clampedCursor = activePairs.length > 0 ? Math.min(pairCursor, activePairs.length - 1) : 0;
  const currentPair = activePairs[clampedCursor] ?? null;
  const currentPairReview = currentPair ? reviewsByKey.get(currentPair.pairKey) ?? null : null;

  const uncheckedPairs = useMemo(
    () => activePairs.filter((p) => !reviewsByKey.has(p.pairKey)),
    [activePairs, reviewsByKey]
  );

  const visibleTableRows = useMemo(() => {
    const all = (state?.reviews ?? []).filter((r) => {
      if (focusFile && r.fileA !== focusFile && r.fileB !== focusFile) return false;
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      return true;
    });
    return all.sort((a, b) => {
      const statusOrder: Record<CharacterReviewStatus, number> = {
        conflict: 0,
        clear: 1,
        resolved: 2,
      };
      const cmpStatus = statusOrder[a.status] - statusOrder[b.status];
      if (cmpStatus !== 0) return cmpStatus;
      return a.nameA.localeCompare(b.nameA) || a.nameB.localeCompare(b.nameB);
    });
  }, [state, focusFile, statusFilter]);

  const conflictCount = useMemo(
    () => (state?.reviews ?? []).filter((r) => r.status === 'conflict').length,
    [state]
  );

  const runSinglePair = useCallback(
    async (
      pair: { fileA: string; fileB: string; pairKey: string },
      options?: { suppressCommitPrompt?: boolean }
    ) => {
      setRunningPairKey(pair.pairKey);
      setError(null);
      try {
        const res = await api.reviewCharacterPair(projectName, {
          stagePath,
          fileA: pair.fileA,
          fileB: pair.fileB,
        });
        setState(res.state);
        setNoteDrafts((prev) => ({ ...prev, [res.entry.pairKey]: res.entry.note }));
        if (!options?.suppressCommitPrompt) {
          await onMutated?.(res.commitSuggestion);
        }
        return res;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return null;
      } finally {
        setRunningPairKey(null);
      }
    },
    [projectName, stagePath, onMutated]
  );

  const handleRunAutomaticBatch = async (onlyUnchecked: boolean) => {
    const queue = onlyUnchecked ? uncheckedPairs : activePairs;
    if (queue.length === 0) return;
    stopAutoRef.current = false;
    setAutoRunning(true);
    setError(null);
    setNotice(null);
    let completed = 0;
    const changedPaths = new Set<string>();

    for (const pair of queue) {
      if (stopAutoRef.current) break;
      const nameA = fileNameToDisplayName.get(pair.fileA) ?? pair.fileA;
      const nameB = fileNameToDisplayName.get(pair.fileB) ?? pair.fileB;
      setAutoProgress({
        done: completed,
        total: queue.length,
        label: `Comparing ${nameA} vs ${nameB}`,
      });
      const res = await runSinglePair(pair, { suppressCommitPrompt: true });
      if (!res) break;
      for (const p of res.commitSuggestion.changedPaths) {
        changedPaths.add(p);
      }
      completed += 1;
    }

    setAutoRunning(false);
    setAutoProgress(null);
    if (completed > 0) {
      await onMutated?.({
        recommendedMessage: `Run ${completed} character integration review(s) in ${stagePath || 'Project Root'}`,
        summary: `Completed ${completed} 1-to-1 character comparison(s).`,
        changedPaths: Array.from(changedPaths),
      });
    }
    showNotice(
      stopAutoRef.current
        ? `Stopped after ${completed} of ${queue.length} 1-to-1 comparison(s).`
        : `Completed ${completed} 1-to-1 comparison(s). Review notes in the table below.`
    );
  };

  const handleUpdateReview = async (
    pairKey: string,
    updates: { status?: CharacterReviewStatus; note?: string }
  ) => {
    setSavingReviewKey(pairKey);
    setError(null);
    try {
      const res = await api.updateCharacterReview(projectName, {
        stagePath,
        pairKey,
        ...updates,
      });
      setState(res.state);
      setNoteDrafts((prev) => ({ ...prev, [pairKey]: res.entry.note }));
      await onMutated?.(res.commitSuggestion);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingReviewKey(null);
    }
  };

  const stepTabs: Array<{ id: WorkflowStepTab; label: string; count: string; icon: React.ElementType }> = [
    {
      id: 'core',
      label: '1. Core Character List',
      count: `${state?.coreCharacters.length ?? 0}`,
      icon: Users,
    },
    {
      id: 'expand',
      label: '2. Character Expansion',
      count: `${state?.characterFiles.length ?? 0}`,
      icon: FileText,
    },
    {
      id: 'review',
      label: '3. Integration Review',
      count: `${state?.reviews.length ?? 0}/${state?.totalUniquePairs ?? 0}`,
      icon: GitCompareArrows,
    },
  ];

  if (loading && !state) {
    return (
      <div className="h-full flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400">
        <Loader2 className="w-5 h-5 animate-spin mr-2" />
        <span className="text-sm">Loading Character Studio...</span>
      </div>
    );
  }

  const expandedCountForFocus = activePairs.length;
  const checkedCountForFocus = activePairs.filter((p) => reviewsByKey.has(p.pairKey)).length;

  return (
    <div className="h-full flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Header */}
      <header className="px-5 pt-4 pb-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <h1 className="text-base font-semibold tracking-tight">Character Studio</h1>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {stagePath || 'Project Root'}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Minimal roster → dedicated character files → 1-to-1 discrepancy review.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span
              className="text-[11px] text-slate-400 dark:text-slate-500 hidden sm:inline"
              title="Planned future step for automated character revision"
            >
              Step 4: Character Revision (Future)
            </span>
            <button
              type="button"
              onClick={() => void loadWorkflow()}
              disabled={loading || autoRunning}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Step Navigation */}
        <nav
          aria-label="Character workflow steps"
          className="flex flex-wrap items-center gap-1 mt-3 -mb-3"
        >
          {stepTabs.map((tab) => {
            const Icon = tab.icon;
            const active = stepTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setStepTab(tab.id);
                  setError(null);
                  setNotice(null);
                }}
                className={`inline-flex items-center gap-2 px-3 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                  active
                    ? 'border-blue-600 text-blue-700 dark:text-blue-400'
                    : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{tab.label}</span>
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                  {tab.count}
                </span>
              </button>
            );
          })}
        </nav>
      </header>

      {/* Alerts */}
      {(error || notice) && (
        <div className="px-5 pt-3 shrink-0 space-y-2">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span className="flex-1">{error}</span>
            </div>
          )}
          {notice && (
            <div className="flex items-start gap-2 rounded-md border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span className="flex-1">{notice}</span>
            </div>
          )}
        </div>
      )}

      {/* Workspace Body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-5">
        {/* STEP 1: CORE CHARACTER LIST */}
        {stepTab === 'core' && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 max-w-6xl">
            <section className="xl:col-span-7 flex flex-col gap-4">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold">Core Character List</h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Only essentials (name, role, core ties). Aim for 1–2 sentences per character.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {onOpenTool && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenTool({
                            stagePath,
                            toolId: 'Sp_3_CoreCharacterList',
                            toolLabel: 'Core Character List',
                            kind: 'interactive-notes-ai',
                            prefix: 'Sp_',
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <MessageSquareText className="w-3.5 h-3.5" aria-hidden="true" />
                        AI Chat Step
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleSaveCoreList()}
                      disabled={savingCore || !coreDirty}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                    >
                      {savingCore ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Save className="w-3.5 h-3.5" />
                      )}
                      Save List
                    </button>
                  </div>
                </div>

                <textarea
                  aria-label="Core character list markdown"
                  value={coreDraft}
                  onChange={(e) => {
                    setCoreDraft(e.target.value);
                    setCoreDirty(true);
                  }}
                  placeholder={`# Core Character List\n\n## Mara Vance\nAdoptive sister, antagonist, girlfriend of Tracy Davis.\n\n## Tracy Davis\nProtagonist, harbor inspector, torn between duty and loyalty to Mara.`}
                  className="w-full h-80 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 font-mono text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500"
                />

                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="font-mono">{CORE_CHARACTERS_FILE}</span>
                  <span>{coreDirty ? 'Unsaved changes' : 'Saved'}</span>
                </div>
              </div>

              {/* Inline Add Character */}
              <form
                onSubmit={(e) => void handleAddCoreCharacter(e)}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
              >
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Quick Add Character
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={newCharName}
                    onChange={(e) => setNewCharName(e.target.value)}
                    placeholder="Character name"
                    aria-label="New character name"
                    className="rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <input
                    type="text"
                    value={newCharBlurb}
                    onChange={(e) => setNewCharBlurb(e.target.value)}
                    placeholder="Adoptive sister, antagonist, girlfriend of Tracy Davis."
                    aria-label="New character minimal blurb"
                    className="sm:col-span-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingCore || !newCharName.trim()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    Add to Core List
                  </button>
                </div>
              </form>
            </section>

            {/* Parsed Roster */}
            <aside className="xl:col-span-5">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold">Parsed Roster ({roster.length})</h2>
                  {state && state.characterFiles.length >= 2 && (
                    <button
                      type="button"
                      onClick={() => setStepTab('review')}
                      className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      Integration Review →
                    </button>
                  )}
                </div>

                {roster.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-8 text-center border border-dashed border-slate-200 dark:border-slate-700 rounded-md">
                    Add a character above or write `## Name` entries in the Core Character List.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {roster.map((item) => (
                      <li
                        key={item.fileName}
                        className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-sm font-medium truncate">{item.name}</div>
                            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {item.fileName}
                            </div>
                          </div>
                          <span
                            className={`text-[11px] font-medium whitespace-nowrap ${
                              item.fileRecord
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {item.fileRecord
                              ? `${item.fileRecord.wordCount} words`
                              : 'Not expanded'}
                          </span>
                        </div>
                        {item.blurb && (
                          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                            {item.blurb}
                          </p>
                        )}
                        <div className="flex items-center justify-end">
                          <button
                            type="button"
                            onClick={() => handleSelectCharacterForExpansion(item)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                          >
                            {item.fileRecord ? 'Open Dossier' : 'Expand'}
                            <ArrowRight className="w-3 h-3" aria-hidden="true" />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </aside>
          </div>
        )}

        {/* STEP 2: CHARACTER EXPANSION */}
        {stepTab === 'expand' && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 max-w-6xl">
            <aside className="xl:col-span-4 space-y-3">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Characters ({roster.length})
                  </h2>
                  {onOpenTool && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenTool({
                          stagePath,
                          toolId: 'Sp_3_CharacterExpansion',
                          toolLabel: 'Character Expansion',
                          kind: 'interactive-notes-ai',
                          prefix: 'Sp_',
                        })
                      }
                      className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      AI Chat Step
                    </button>
                  )}
                </div>

                <ul className="space-y-1 max-h-96 overflow-y-auto">
                  {roster.map((item) => {
                    const active = selectedFile === item.fileName;
                    return (
                      <li key={item.fileName}>
                        <button
                          type="button"
                          onClick={() => handleSelectCharacterForExpansion(item)}
                          className={`w-full text-left px-2.5 py-2 rounded-md border text-xs transition-colors cursor-pointer ${
                            active
                              ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-200'
                              : 'border-transparent hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium truncate">{item.name}</span>
                            <span
                              className={`text-[10px] font-mono shrink-0 ${
                                item.fileRecord
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-slate-400'
                              }`}
                            >
                              {item.fileRecord ? `${item.fileRecord.wordCount}w` : 'empty'}
                            </span>
                          </div>
                          <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            {item.fileName}
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>

                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex gap-1.5">
                  <input
                    type="text"
                    value={customCharName}
                    onChange={(e) => setCustomCharName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleStartCustomDossier();
                      }
                    }}
                    placeholder="New character file..."
                    aria-label="New standalone character name"
                    className="flex-1 min-w-0 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <button
                    type="button"
                    onClick={handleStartCustomDossier}
                    disabled={!customCharName.trim()}
                    className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                  >
                    New
                  </button>
                </div>
              </div>
            </aside>

            <section className="xl:col-span-8">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                {!selectedName ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-12 text-center">
                    Choose a character from the list (or create one) to expand into a dedicated dossier file.
                  </p>
                ) : (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h2 className="text-sm font-semibold">{selectedName}</h2>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {selectedFile || getCharacterFileName(selectedName)}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {comparableFiles.length >= 2 && selectedFile && comparableFiles.some((f) => f.fileName === selectedFile) && (
                          <button
                            type="button"
                            onClick={() => {
                              setFocusFile(selectedFile);
                              setPairCursor(0);
                              setStepTab('review');
                            }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <GitCompareArrows className="w-3.5 h-3.5" aria-hidden="true" />
                            Check vs. Others
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleSaveDossier()}
                          disabled={savingDossier || !dossierDraft.trim()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                        >
                          {savingDossier ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Save className="w-3.5 h-3.5" />
                          )}
                          Save File
                        </button>
                      </div>
                    </div>

                    {selectedBlurb && (
                      <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-600 dark:text-slate-300">
                        <span className="font-semibold text-slate-700 dark:text-slate-200 mr-1.5">
                          Core blurb:
                        </span>
                        {selectedBlurb}
                      </div>
                    )}

                    {/* Expand controls */}
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-1">
                      <input
                        type="text"
                        value={expandInstructions}
                        onChange={(e) => setExpandInstructions(e.target.value)}
                        placeholder="Optional expansion direction (e.g. emphasize maritime background and hidden debt)..."
                        aria-label="Optional character expansion instructions"
                        className="flex-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400 whitespace-nowrap cursor-pointer">
                        <input
                          type="checkbox"
                          checked={saveOnExpand}
                          onChange={(e) => setSaveOnExpand(e.target.checked)}
                          className="rounded border-slate-300 dark:border-slate-600"
                        />
                        Auto-save
                      </label>
                      <button
                        type="button"
                        onClick={() => void handleExpandWithAi()}
                        disabled={expanding}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium hover:bg-slate-800 dark:hover:bg-white disabled:opacity-50 cursor-pointer shrink-0"
                      >
                        {expanding ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        Expand with AI
                      </button>
                    </div>

                    <textarea
                      aria-label="Character dossier markdown"
                      value={dossierDraft}
                      onChange={(e) => {
                        setDossierDraft(e.target.value);
                        setDossierDirty(true);
                      }}
                      placeholder={`# ${selectedName}\n\nClick "Expand with AI" to generate a structured dossier from the core blurb, or write directly here.`}
                      className="w-full h-96 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 font-mono text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />

                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>
                        {dossierDraft.trim() ? dossierDraft.trim().split(/\s+/).length : 0} words
                      </span>
                      <span>{dossierDirty ? 'Unsaved changes' : 'Saved'}</span>
                    </div>
                  </>
                )}
              </div>
            </section>
          </div>
        )}

        {/* STEP 3: 1-TO-1 INTEGRATION REVIEW */}
        {stepTab === 'review' && (
          <div className="space-y-5 max-w-6xl">
            {/* Controls Bar */}
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold">1-to-1 Integration Review</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Each check sends strictly two character files to the AI to preserve context space and logs one short sentence per discrepancy.
                  </p>
                </div>

                <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-100 dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => setReviewMode('semi-auto')}
                    className={`px-3 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
                      reviewMode === 'semi-auto'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Semi-Automatic
                  </button>
                  <button
                    type="button"
                    onClick={() => setReviewMode('auto')}
                    className={`px-3 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
                      reviewMode === 'auto'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Automatic
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <span>Scope:</span>
                  <select
                    value={focusFile}
                    onChange={(e) => {
                      setFocusFile(e.target.value);
                      setPairCursor(0);
                    }}
                    aria-label="Integration review scope"
                    className="rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="">All unique pairs ({comparableFiles.length} files)</option>
                    {comparableFiles.map((f) => (
                      <option key={f.fileName} value={f.fileName}>
                        {f.characterName} vs. all others
                      </option>
                    ))}
                  </select>
                </label>

                <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  {checkedCountForFocus}/{expandedCountForFocus} pairs checked
                </span>
                {conflictCount > 0 && (
                  <span className="text-xs font-medium text-amber-700 dark:text-amber-400">
                    {conflictCount} open conflict{conflictCount === 1 ? '' : 's'}
                  </span>
                )}
                <span className="ml-auto font-mono text-[11px] text-slate-400 dark:text-slate-500">
                  {state?.reviewMarkdownPath}
                </span>
              </div>
            </div>

            {comparableFiles.length < 2 ? (
              <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-8 text-center space-y-3">
                <p className="text-sm font-medium">At least two expanded character files are required.</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Currently found {comparableFiles.length} non-empty character file(s). Expand your roster in Step 2 to enable 1-to-1 checks.
                </p>
                <button
                  type="button"
                  onClick={() => setStepTab('expand')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 cursor-pointer"
                >
                  Go to Character Expansion
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            ) : (
              <>
                {/* Mode Panel */}
                {reviewMode === 'semi-auto' && currentPair && (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-sm font-semibold">
                        <span>{fileNameToDisplayName.get(currentPair.fileA) ?? currentPair.fileA}</span>
                        <span className="text-xs font-normal text-slate-400">vs.</span>
                        <span>{fileNameToDisplayName.get(currentPair.fileB) ?? currentPair.fileB}</span>
                        <span className="font-mono text-[11px] font-normal text-slate-500 dark:text-slate-400 ml-2">
                          Pair {clampedCursor + 1} of {activePairs.length}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPairCursor((c) => Math.max(0, c - 1))}
                          disabled={clampedCursor === 0}
                          aria-label="Previous pair"
                          className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void runSinglePair(currentPair)
                          }
                          disabled={runningPairKey === currentPair.pairKey}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                        >
                          {runningPairKey === currentPair.pairKey ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Play className="w-3.5 h-3.5" />
                          )}
                          {currentPairReview ? 'Re-run Pair' : 'Run This Pair'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setPairCursor((c) => Math.min(activePairs.length - 1, c + 1))
                          }
                          disabled={clampedCursor >= activePairs.length - 1}
                          aria-label="Next pair"
                          className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      Context sent: {currentPair.fileA}, {currentPair.fileB}
                    </div>

                    {currentPairReview ? (
                      <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-1">
                        <span
                          className={`inline-flex items-center px-2 py-1 rounded border text-[11px] font-medium shrink-0 ${
                            REVIEW_STATUS_META[currentPairReview.status].className
                          }`}
                        >
                          {REVIEW_STATUS_META[currentPairReview.status].label}
                        </span>
                        <input
                          type="text"
                          value={noteDrafts[currentPairReview.pairKey] ?? currentPairReview.note}
                          onChange={(e) =>
                            setNoteDrafts((prev) => ({
                              ...prev,
                              [currentPairReview.pairKey]: e.target.value,
                            }))
                          }
                          aria-label="Conflict note for current pair"
                          className="flex-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            await handleUpdateReview(currentPairReview.pairKey, {
                              note: noteDrafts[currentPairReview.pairKey] ?? currentPairReview.note,
                            });
                            if (clampedCursor < activePairs.length - 1) {
                              setPairCursor((c) => c + 1);
                            }
                          }}
                          disabled={savingReviewKey === currentPairReview.pairKey}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer shrink-0"
                        >
                          <Check className="w-3.5 h-3.5" />
                          {clampedCursor < activePairs.length - 1 ? 'Save & Next' : 'Save Note'}
                        </button>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Not yet reviewed. Click <strong>Run This Pair</strong> to check these two character files for discrepancies.
                      </p>
                    )}
                  </div>
                )}

                {reviewMode === 'auto' && (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="text-sm font-semibold">Batch 1-to-1 Check</div>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {uncheckedPairs.length > 0
                            ? `${uncheckedPairs.length} unchecked pair(s) remaining in current scope.`
                            : 'All pairs in current scope have been reviewed.'}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {autoRunning ? (
                          <button
                            type="button"
                            onClick={() => {
                              stopAutoRef.current = true;
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-red-600 text-white text-xs font-medium hover:bg-red-700 cursor-pointer"
                          >
                            <Square className="w-3 h-3" />
                            Stop
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleRunAutomaticBatch(true)}
                              disabled={uncheckedPairs.length === 0}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                            >
                              <Play className="w-3.5 h-3.5" />
                              Run Unchecked Pairs ({uncheckedPairs.length})
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRunAutomaticBatch(false)}
                              disabled={activePairs.length === 0}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              Re-run All ({activePairs.length})
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {autoProgress && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                          <span className="inline-flex items-center gap-1.5">
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                            {autoProgress.label}...
                          </span>
                          <span className="font-mono">
                            {autoProgress.done}/{autoProgress.total}
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full bg-blue-600 transition-all duration-200"
                            style={{
                              width: `${Math.round(
                                (autoProgress.done / Math.max(autoProgress.total, 1)) * 100
                              )}%`,
                            }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Results Table */}
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold">
                      Review Notes Table ({visibleTableRows.length})
                    </h3>
                    <div className="flex items-center gap-1">
                      {(['all', 'conflict', 'clear', 'resolved'] as StatusFilter[]).map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setStatusFilter(s)}
                          className={`px-2 py-1 rounded text-[11px] font-medium capitalize cursor-pointer ${
                            statusFilter === s
                              ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          {s}
                        </button>
                      ))}
                    </div>
                  </div>

                  {visibleTableRows.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400 p-8 text-center">
                      No review notes recorded for this filter yet.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-left border-collapse">
                        <thead>
                          <tr className="bg-slate-50 dark:bg-slate-950/70 text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                            <th className="py-2.5 px-3 font-medium">Character A</th>
                            <th className="py-2.5 px-3 font-medium">Character B</th>
                            <th className="py-2.5 px-3 font-medium">Status</th>
                            <th className="py-2.5 px-3 font-medium min-w-[260px]">Conflict Note</th>
                            <th className="py-2.5 px-3 font-medium text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {visibleTableRows.map((row) => {
                            const draft = noteDrafts[row.pairKey] ?? row.note;
                            const noteChanged = draft.trim() !== row.note.trim();
                            const busy =
                              runningPairKey === row.pairKey || savingReviewKey === row.pairKey;
                            return (
                              <tr key={row.pairKey} className="align-top">
                                <td className="py-2.5 px-3">
                                  <div className="font-medium text-slate-900 dark:text-slate-100">
                                    {row.nameA}
                                  </div>
                                  <div className="font-mono text-[10px] text-slate-400">
                                    {row.fileA}
                                  </div>
                                </td>
                                <td className="py-2.5 px-3">
                                  <div className="font-medium text-slate-900 dark:text-slate-100">
                                    {row.nameB}
                                  </div>
                                  <div className="font-mono text-[10px] text-slate-400">
                                    {row.fileB}
                                  </div>
                                </td>
                                <td className="py-2.5 px-3 whitespace-nowrap">
                                  <span
                                    className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-medium ${
                                      REVIEW_STATUS_META[row.status].className
                                    }`}
                                  >
                                    {REVIEW_STATUS_META[row.status].label}
                                  </span>
                                </td>
                                <td className="py-2.5 px-3">
                                  <div className="flex items-start gap-1.5">
                                    <textarea
                                      rows={2}
                                      value={draft}
                                      onChange={(e) =>
                                        setNoteDrafts((prev) => ({
                                          ...prev,
                                          [row.pairKey]: e.target.value,
                                        }))
                                      }
                                      aria-label={`Conflict note for ${row.nameA} and ${row.nameB}`}
                                      className="flex-1 min-w-0 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 text-xs leading-snug resize-y focus:outline-none focus:ring-1 focus:ring-blue-500"
                                    />
                                    {noteChanged && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleUpdateReview(row.pairKey, { note: draft })
                                        }
                                        disabled={busy}
                                        className="px-2 py-1 rounded bg-blue-600 text-white text-[11px] font-medium hover:bg-blue-700 cursor-pointer shrink-0"
                                      >
                                        Save
                                      </button>
                                    )}
                                  </div>
                                </td>
                                <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void runSinglePair({
                                        fileA: row.fileA,
                                        fileB: row.fileB,
                                        pairKey: row.pairKey,
                                      })
                                    }
                                    disabled={busy || autoRunning}
                                    className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-50 cursor-pointer"
                                  >
                                    {runningPairKey === row.pairKey ? 'Checking...' : 'Re-run'}
                                  </button>
                                  {row.status === 'conflict' ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleUpdateReview(row.pairKey, {
                                          status: 'resolved',
                                          note: draft,
                                        })
                                      }
                                      disabled={busy}
                                      className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-50 cursor-pointer"
                                    >
                                      Resolve
                                    </button>
                                  ) : row.status === 'resolved' ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleUpdateReview(row.pairKey, { status: 'conflict' })
                                      }
                                      disabled={busy}
                                      className="text-[11px] font-medium text-amber-700 dark:text-amber-400 hover:underline disabled:opacity-50 cursor-pointer"
                                    >
                                      Reopen
                                    </button>
                                  ) : null}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
