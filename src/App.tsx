import React, { useCallback, useEffect, useState } from 'react';
import { Pin, X } from 'lucide-react';
import { api } from './api/client';
import { AIToolWorkspace } from './components/AIToolWorkspace';
import { BeatProseWorkspace } from './components/BeatProseWorkspace';
import { CharacterWorkflowWorkspace } from './components/CharacterWorkflowWorkspace';
import { ChildStageCreatorTool } from './components/ChildStageCreatorTool';
import { DeleteLayerModal } from './components/DeleteLayerModal';
import { FileEditorTool } from './components/FileEditorTool';
import { GitCommitModal } from './components/GitCommitModal';
import { LeftSidebar } from './components/LeftSidebar';
import { ProjectGraphView } from './components/ProjectGraphView';
import { ProjectsTool } from './components/ProjectsTool';
import { RightSidebar } from './components/RightSidebar';
import { TopBar } from './components/TopBar';
import { OfflineIndicator } from './hooks/usePWA';
import type {
  ContextBreakdown,
  EffectiveSettings,
  GitCommitSuggestion,
  ProjectSummary,
  ProjectWorkspaceState,
  SettingValueMap,
  StageNode,
  ToolKind,
  WorkspaceTab,
} from './shared/types';

function makeGraphTab(projectName: string): WorkspaceTab {
  return {
    id: `graph-${projectName}`,
    title: `${projectName} Graph`,
    kind: 'project-graph',
    pinned: true,
    stagePath: '',
  };
}

function makeProjectsTab(pinned: boolean): WorkspaceTab {
  return {
    id: 'tool-projects',
    title: 'Projects',
    kind: 'projects',
    pinned,
    stagePath: '',
  };
}

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem('stagecraft-theme');
      if (saved === 'light' || saved === 'dark') return saved;
    }
    return 'dark';
  });

  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [activeProjectName, setActiveProjectName] = useState<string>('');
  const [workspace, setWorkspace] = useState<ProjectWorkspaceState | null>(null);
  const [tabs, setTabs] = useState<WorkspaceTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string>('');
  const [selectedStagePath, setSelectedStagePath] = useState<string>('');
  const [effectiveSettings, setEffectiveSettings] = useState<EffectiveSettings | null>(null);
  const [contextBreakdown, setContextBreakdown] = useState<ContextBreakdown | null>(null);
  const [isSavingOverride, setIsSavingOverride] = useState(false);

  const [commitSuggestion, setCommitSuggestion] = useState<GitCommitSuggestion | null>(null);
  const [isCommitting, setIsCommitting] = useState(false);
  const [commitError, setCommitError] = useState<string | null>(null);

  const [layerPendingDelete, setLayerPendingDelete] = useState<StageNode | null>(null);
  const [isDeletingLayer, setIsDeletingLayer] = useState(false);
  const [deleteLayerError, setDeleteLayerError] = useState<string | null>(null);

  const [leftDrawerOpen, setLeftDrawerOpen] = useState(false);
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false);
  const [loadingWorkspace, setLoadingWorkspace] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    window.localStorage.setItem('stagecraft-theme', theme);
  }, [theme]);

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? null;
  const inspectorStagePath =
    activeTab?.kind === 'project-graph'
      ? selectedStagePath
      : activeTab?.stagePath ?? selectedStagePath;

  const refreshSettings = useCallback(
    async (projectName: string, stagePath: string) => {
      if (!projectName) return;
      try {
        const res = await api.getSettings(projectName, stagePath);
        setEffectiveSettings(res.settings);
      } catch {
        // Ignore transient fetch failure during project switch
      }
    },
    []
  );

  const refreshWorkspace = useCallback(
    async (projectName: string, resetTabsForSwitch = false) => {
      setLoadingWorkspace(true);
      setBootError(null);
      try {
        const [projListRes, wsRes] = await Promise.all([
          api.listProjects(),
          api.getWorkspace(projectName),
        ]);
        setProjects(projListRes.projects);
        setWorkspace(wsRes);
        setActiveProjectName(projectName);

        if (resetTabsForSwitch) {
          // Close all tabs, close Project Graph, reopen and re-pin Project Graph for the new project
          const newGraph = makeGraphTab(projectName);
          setTabs([]);
          setTimeout(() => {
            setTabs([newGraph]);
            setActiveTabId(newGraph.id);
            setSelectedStagePath('');
            setContextBreakdown(null);
          }, 0);
        }
      } catch (err) {
        setBootError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoadingWorkspace(false);
      }
    },
    []
  );

  useEffect(() => {
    (async () => {
      try {
        const listRes = await api.listProjects();
        setProjects(listRes.projects);
        const projectsTab = makeProjectsTab(true);
        setTabs([projectsTab]);
        setActiveTabId(projectsTab.id);
        setSelectedStagePath('');
      } catch (err) {
        setBootError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoadingWorkspace(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (activeProjectName) {
      refreshSettings(activeProjectName, inspectorStagePath);
    }
  }, [activeProjectName, inspectorStagePath, refreshSettings]);

  const openOrFocusTab = (newTab: WorkspaceTab) => {
    setTabs((prev) => {
      const existing = prev.find((t) => t.id === newTab.id);
      if (existing) return prev;
      return [...prev, newTab];
    });
    setActiveTabId(newTab.id);
    setSelectedStagePath(newTab.stagePath);
    setLeftDrawerOpen(false);
  };

  const handleOpenProjectsTool = () => {
    openOrFocusTab(makeProjectsTab(!activeProjectName));
  };

  const handleOpenGraphTab = () => {
    if (!activeProjectName) return;
    const graphId = `graph-${activeProjectName}`;
    openOrFocusTab(makeGraphTab(activeProjectName));
    setActiveTabId(graphId);
  };

  const handleOpenTool = (params: {
    stagePath: string;
    toolId: string;
    toolLabel: string;
    kind: ToolKind;
    prefix?: 'To_' | 'Sp_';
  }) => {
    const scopeShort = params.stagePath || 'Root';
    const tabId = `tool-${params.toolId}-${params.stagePath || 'root'}`;
    openOrFocusTab({
      id: tabId,
      title: `${params.toolLabel} · ${scopeShort}`,
      kind: params.kind,
      pinned: false,
      stagePath: params.stagePath,
      toolId: params.toolId,
      toolLabel: params.toolLabel,
    });
  };

  const handleOpenParentStage = (targetStagePath: string) => {
    setSelectedStagePath(targetStagePath);
    handleOpenTool({
      stagePath: targetStagePath,
      toolId: 'interactive_notes_ai',
      toolLabel: 'Interactive Notes AI',
      kind: 'interactive-notes-ai',
      prefix: 'To_',
    });
  };

  const handleOpenFileEditor = (targetStagePath: string, fileName?: string) => {
    setSelectedStagePath(targetStagePath);
    const scopeShort = targetStagePath || 'Root';
    openOrFocusTab({
      id: `tool-file_editor-${targetStagePath || 'root'}`,
      title: `Basic File Editor · ${scopeShort}`,
      kind: 'file-editor',
      pinned: false,
      stagePath: targetStagePath,
      toolId: 'file_editor',
      toolLabel: 'Basic File Editor',
      initialFile: fileName,
    });
  };

  const handleCloseTab = (tabId: string) => {
    setTabs((prev) => {
      const target = prev.find((t) => t.id === tabId);
      if (!target || target.pinned || prev.length <= 1) return prev;
      const next = prev.filter((t) => t.id !== tabId);
      if (activeTabId === tabId) {
        const fallback = next[next.length - 1] ?? next[0];
        if (fallback) setActiveTabId(fallback.id);
      }
      return next;
    });
  };

  const handleSaveOverride = async (
    scopePath: string,
    updates: SettingValueMap,
    targetScope?: import('./shared/types').OverrideTarget
  ) => {
    if (!activeProjectName) return;
    setIsSavingOverride(true);
    try {
      const res = await api.saveOverride(
        activeProjectName,
        scopePath,
        inspectorStagePath,
        updates,
        targetScope
      );
      setEffectiveSettings(res.settings);
      await refreshWorkspace(activeProjectName, false);
      setCommitError(null);
      setCommitSuggestion(res.commitSuggestion);
    } finally {
      setIsSavingOverride(false);
    }
  };

  const handleCommitGit = async (message: string) => {
    if (!activeProjectName || !commitSuggestion) return;
    setIsCommitting(true);
    setCommitError(null);
    try {
      await api.commitGit(activeProjectName, message, commitSuggestion.changedPaths);
      setCommitSuggestion(null);
      await refreshWorkspace(activeProjectName, false);
    } catch (err) {
      setCommitError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsCommitting(false);
    }
  };

  const applyBackendsSummary = useCallback((backends: ProjectWorkspaceState['backends']) => {
    setWorkspace((prev) => (prev ? { ...prev, backends } : prev));
  }, []);

  const handleRefreshBackends = useCallback(async () => {
    const status = await api.getBackends();
    applyBackendsSummary(status);
  }, [applyBackendsSummary]);

  const handleUpdateKeepAlive = useCallback(
    async (keepAlive: string, backendId?: string) => {
      const status = await api.updateBackendDefaults(keepAlive, backendId);
      applyBackendsSummary(status);
      if (activeProjectName) {
        await refreshSettings(activeProjectName, inspectorStagePath);
      }
    },
    [activeProjectName, applyBackendsSummary, inspectorStagePath, refreshSettings]
  );

  const handleLoadModel = useCallback(
    async (backendId: string, model?: string, keepAlive?: string) => {
      const res = await api.loadBackendModel(backendId, model, keepAlive);
      applyBackendsSummary(res.status);
      return res;
    },
    [applyBackendsSummary]
  );

  const handleUnloadModel = useCallback(
    async (backendId: string, model?: string) => {
      const res = await api.unloadBackendModel(backendId, model);
      applyBackendsSummary(res.status);
    },
    [applyBackendsSummary]
  );

  const handleRescanAuthorship = useCallback(async () => {
    if (!activeProjectName) return;
    const res = await api.rescanAuthorship(activeProjectName);
    setWorkspace((prev) =>
      prev ? { ...prev, authorship: res.manifest, project: { ...prev.project, authorship: res.manifest.summary } } : prev
    );
    setProjects((prev) =>
      prev.map((p) => (p.name === activeProjectName ? { ...p, authorship: res.manifest.summary } : p))
    );
    setCommitError(null);
    setCommitSuggestion(res.commitSuggestion);
  }, [activeProjectName]);

  const handleOverrideFileAuthorship = useCallback(
    async (relativePath: string, origin: 'human' | 'ai') => {
      if (!activeProjectName) return;
      const res = await api.overrideFileAuthorship(activeProjectName, relativePath, origin);
      setWorkspace((prev) =>
        prev ? { ...prev, authorship: res.manifest, project: { ...prev.project, authorship: res.manifest.summary } } : prev
      );
      setProjects((prev) =>
        prev.map((p) => (p.name === activeProjectName ? { ...p, authorship: res.manifest.summary } : p))
      );
      setCommitError(null);
      setCommitSuggestion(res.commitSuggestion);
    },
    [activeProjectName]
  );

  const handleSwitchProject = async (name: string) => {
    await refreshWorkspace(name, true);
  };

  const handleCreateProject = async (name: string, seedStarterFiles: boolean) => {
    await api.createProject(name, seedStarterFiles);
    await refreshWorkspace(name, true);
  };

  const handleDeleteProject = async (name: string) => {
    const res = await api.deleteProject(name);
    setProjects(res.projects);
    if (name === activeProjectName && res.projects[0]) {
      await refreshWorkspace(res.projects[0].name, true);
    }
  };

  const handleRequestDeleteLayer = (layer: StageNode) => {
    if (!layer.stagePath) return;
    setDeleteLayerError(null);
    setLayerPendingDelete(layer);
  };

  const handleConfirmDeleteLayer = async (layer: StageNode) => {
    if (!activeProjectName || !layer.stagePath) return;
    setIsDeletingLayer(true);
    setDeleteLayerError(null);
    try {
      const res = await api.deleteStageLayer(activeProjectName, layer.stagePath);
      const removedPath = res.deleted.stagePath;
      const isRemovedOrChild = (sp: string) =>
        sp === removedPath || sp.startsWith(`${removedPath}/`);

      const graphTabId = `graph-${activeProjectName}`;
      setTabs((prev) => {
        const next = prev.filter((t) => t.pinned || !isRemovedOrChild(t.stagePath));
        return next.length > 0 ? next : [makeGraphTab(activeProjectName)];
      });
      if (activeTab && isRemovedOrChild(activeTab.stagePath)) {
        setActiveTabId(graphTabId);
      }
      if (isRemovedOrChild(selectedStagePath)) {
        setSelectedStagePath(res.deleted.parentStagePath);
      }

      setLayerPendingDelete(null);
      await refreshWorkspace(activeProjectName, false);
      setCommitError(null);
      setCommitSuggestion(res.commitSuggestion);
    } catch (err) {
      setDeleteLayerError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsDeletingLayer(false);
    }
  };

  if (loadingWorkspace && !workspace && tabs.length === 0) {
    return (
      <div className="h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-sm text-slate-600 dark:text-slate-300">
        Loading Stagecraft workspace...
      </div>
    );
  }

  if (bootError && !workspace && tabs.length === 0) {
    return (
      <div className="h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
        <div className="max-w-md rounded-lg border border-red-200 dark:border-red-900 bg-white dark:bg-slate-900 p-6 space-y-3">
          <h1 className="text-base font-semibold text-red-700 dark:text-red-400">
            Workspace Error
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-300">{bootError}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen flex flex-col overflow-hidden bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <TopBar
        projectName={activeProjectName}
        activeStagePath={inspectorStagePath}
        theme={theme}
        onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
        onOpenProjectsTool={handleOpenProjectsTool}
        onOpenGraphTab={handleOpenGraphTab}
        onToggleLeftDrawer={() => setLeftDrawerOpen((v) => !v)}
        onToggleRightDrawer={() => setRightDrawerOpen((v) => !v)}
      />

      <div className="flex-1 flex min-h-0 relative">
        {/* Desktop Left Sidebar */}
        <div className="hidden lg:flex h-full">
          {workspace && (
            <LeftSidebar
              tree={workspace.tree}
              registry={workspace.registry}
              activeStagePath={inspectorStagePath}
              onOpenProjectsTool={handleOpenProjectsTool}
              onSelectStage={(sp) => {
                setSelectedStagePath(sp);
                setLeftDrawerOpen(false);
              }}
              onRequestDeleteLayer={(layer) => {
                setLeftDrawerOpen(false);
                handleRequestDeleteLayer(layer);
              }}
              onOpenTool={handleOpenTool}
            />
          )}
        </div>

        {/* Mobile Left Drawer */}
        {leftDrawerOpen && workspace && (
          <div className="fixed inset-0 z-40 lg:hidden flex">
            <div className="h-full shadow-xl">
              <LeftSidebar
                tree={workspace.tree}
                registry={workspace.registry}
                activeStagePath={inspectorStagePath}
                onOpenProjectsTool={handleOpenProjectsTool}
                onSelectStage={(sp) => {
                  setSelectedStagePath(sp);
                  setLeftDrawerOpen(false);
                }}
                onRequestDeleteLayer={(layer) => {
                  setLeftDrawerOpen(false);
                  handleRequestDeleteLayer(layer);
                }}
                onOpenTool={handleOpenTool}
              />
            </div>
            <button
              type="button"
              aria-label="Close stage sidebar"
              onClick={() => setLeftDrawerOpen(false)}
              className="flex-1 bg-slate-950/50"
            />
          </div>
        )}

        {/* Center Tabbed Workspace */}
        <main className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
          {/* Tab Strip */}
          <div
            role="tablist"
            aria-label="Workspace tabs"
            className="h-10 shrink-0 flex items-center gap-1 px-2 border-b border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900/70 overflow-x-auto"
          >
            {tabs.map((tab) => {
              const isActive = tab.id === activeTabId;
              return (
                <div
                  key={tab.id}
                  className={`group flex items-center rounded-md border text-xs transition-colors shrink-0 ${
                    isActive
                      ? 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-medium'
                      : 'border-transparent text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setActiveTabId(tab.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 whitespace-nowrap cursor-pointer"
                  >
                    {tab.pinned && (
                      <Pin className="w-3 h-3 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                    )}
                    <span className="max-w-[200px] truncate">{tab.title}</span>
                  </button>
                  {!tab.pinned && (
                    <button
                      type="button"
                      aria-label={`Close ${tab.title}`}
                      onClick={() => handleCloseTab(tab.id)}
                      className="pr-2 pl-0.5 py-1.5 text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {/* Active Tab Content */}
          <div className="flex-1 min-h-0 overflow-hidden">
            {activeTab?.kind === 'project-graph' && workspace && (
              <ProjectGraphView
                projectName={activeProjectName}
                tree={workspace.tree}
                activeStagePath={selectedStagePath}
                onSelectStage={setSelectedStagePath}
                onRequestDeleteLayer={handleRequestDeleteLayer}
                onOpenTool={handleOpenTool}
              />
            )}

            {activeTab?.kind === 'projects' && (
              <ProjectsTool
                projects={projects}
                activeProjectName={activeProjectName}
                activeAuthorship={workspace?.authorship ?? null}
                onSwitchProject={handleSwitchProject}
                onCreateProject={handleCreateProject}
                onDeleteProject={handleDeleteProject}
                onRescanAuthorship={handleRescanAuthorship}
                onOverrideFileAuthorship={handleOverrideFileAuthorship}
              />
            )}

            {activeTab?.kind === 'file-editor' && (
              <FileEditorTool
                projectName={activeProjectName}
                stagePath={activeTab.stagePath}
                initialFile={activeTab.initialFile}
                onSaved={async (suggestion) => {
                  await refreshWorkspace(activeProjectName, false);
                  setCommitError(null);
                  setCommitSuggestion(suggestion);
                }}
                onOverrideFileAuthorship={handleOverrideFileAuthorship}
              />
            )}

            {(activeTab?.kind === 'single-shot-ai' ||
              activeTab?.kind === 'interactive-notes-ai') && (
              <AIToolWorkspace
                key={activeTab.id}
                projectName={activeProjectName}
                stagePath={activeTab.stagePath}
                toolId={activeTab.toolId || 'single_shot_ai'}
                toolLabel={activeTab.toolLabel || activeTab.title}
                prefix={activeTab.toolId?.startsWith('Sp_') ? 'Sp_' : 'To_'}
                interactiveMode={activeTab.kind === 'interactive-notes-ai'}
                onContextBreakdownChange={setContextBreakdown}
                onRunMutated={async (suggestion) => {
                  await refreshWorkspace(activeProjectName, false);
                  setCommitError(null);
                  if (suggestion) setCommitSuggestion(suggestion);
                }}
                onOpenParentStage={handleOpenParentStage}
                onOpenFileEditor={handleOpenFileEditor}
              />
            )}

            {activeTab?.kind === 'beat-prose' && (
              <BeatProseWorkspace
                key={activeTab.id}
                projectName={activeProjectName}
                stagePath={activeTab.stagePath}
                onContextBreakdownChange={setContextBreakdown}
                onMutated={async (suggestion) => {
                  await refreshWorkspace(activeProjectName, false);
                  setCommitError(null);
                  if (suggestion) setCommitSuggestion(suggestion);
                }}
                onOpenParentStage={handleOpenParentStage}
              />
            )}

            {activeTab?.kind === 'character-workflow' && (
              <CharacterWorkflowWorkspace
                key={activeTab.id}
                projectName={activeProjectName}
                stagePath={activeTab.stagePath}
                onMutated={async (suggestion) => {
                  await refreshWorkspace(activeProjectName, false);
                  setCommitError(null);
                  if (suggestion) setCommitSuggestion(suggestion);
                }}
                onOpenTool={handleOpenTool}
              />
            )}

            {activeTab?.kind === 'child-stage-creator' && workspace && (
              <ChildStageCreatorTool
                projectName={activeProjectName}
                parentStagePath={activeTab.stagePath}
                registry={workspace.registry}
                onCreated={async (newStagePath, suggestion) => {
                  setSelectedStagePath(newStagePath);
                  await refreshWorkspace(activeProjectName, false);
                  setCommitError(null);
                  setCommitSuggestion(suggestion);
                }}
              />
            )}
          </div>
        </main>

        {/* Desktop Right Sidebar */}
        {workspace && (
          <div className="hidden lg:flex h-full">
            <RightSidebar
              activeTab={activeTab}
              activeStagePath={inspectorStagePath}
              registry={workspace.registry}
              settings={effectiveSettings}
              backends={workspace.backends}
              authorship={workspace.authorship}
              contextBreakdown={contextBreakdown}
              isSavingOverride={isSavingOverride}
              onSaveOverride={handleSaveOverride}
              onRefreshBackends={handleRefreshBackends}
              onUpdateKeepAlive={handleUpdateKeepAlive}
              onLoadModel={handleLoadModel}
              onUnloadModel={handleUnloadModel}
              onRescanAuthorship={handleRescanAuthorship}
            />
          </div>
        )}

        {/* Mobile Right Drawer */}
        {rightDrawerOpen && workspace && (
          <div className="fixed inset-0 z-40 lg:hidden flex justify-end">
            <button
              type="button"
              aria-label="Close inspector sidebar"
              onClick={() => setRightDrawerOpen(false)}
              className="flex-1 bg-slate-950/50"
            />
            <div className="h-full shadow-xl">
              <RightSidebar
                activeTab={activeTab}
                activeStagePath={inspectorStagePath}
                registry={workspace.registry}
                settings={effectiveSettings}
                backends={workspace?.backends ?? null}
                authorship={workspace?.authorship ?? null}
                contextBreakdown={contextBreakdown}
                isSavingOverride={isSavingOverride}
                onSaveOverride={handleSaveOverride}
                onRefreshBackends={handleRefreshBackends}
                onUpdateKeepAlive={handleUpdateKeepAlive}
                onLoadModel={handleLoadModel}
                onUnloadModel={handleUnloadModel}
                onRescanAuthorship={handleRescanAuthorship}
              />
            </div>
          </div>
        )}
      </div>

      <DeleteLayerModal
        layer={layerPendingDelete}
        isDeleting={isDeletingLayer}
        error={deleteLayerError}
        onConfirm={handleConfirmDeleteLayer}
        onCancel={() => {
          setLayerPendingDelete(null);
          setDeleteLayerError(null);
        }}
      />

      <GitCommitModal
        suggestion={commitSuggestion}
        isCommitting={isCommitting}
        error={commitError}
        onCommit={handleCommitGit}
        onSkip={async () => {
          setCommitSuggestion(null);
          if (activeProjectName) await refreshWorkspace(activeProjectName, false);
        }}
      />

      <OfflineIndicator />
    </div>
  );
}
