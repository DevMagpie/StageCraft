import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FileEdit,
  FolderGit2,
  FolderOpen,
  FolderPlus,
  Layers,
  MessageSquareText,
  Play,
  Sparkles,
  Trash2,
  Users,
  Wrench,
} from 'lucide-react';
import type {
  RegistryConfig,
  StageNode,
  StepDefinition,
  ToolDefinition,
  ToolKind,
} from '../shared/types';

interface LeftSidebarProps {
  tree: StageNode;
  registry: RegistryConfig;
  activeStagePath: string;
  onOpenProjectsTool: () => void;
  onSelectStage: (stagePath: string) => void;
  onRequestDeleteLayer: (layer: StageNode) => void;
  onOpenTool: (params: {
    stagePath: string;
    toolId: string;
    toolLabel: string;
    kind: ToolKind;
    prefix?: 'To_' | 'Sp_';
  }) => void;
}

function getToolIcon(kind: ToolKind) {
  switch (kind) {
    case 'file-editor':
      return FileEdit;
    case 'single-shot-ai':
      return Sparkles;
    case 'interactive-notes-ai':
      return MessageSquareText;
    case 'child-stage-creator':
      return FolderPlus;
    case 'beat-prose':
      return Layers;
    case 'character-workflow':
      return Users;
    default:
      return Wrench;
  }
}

export const LeftSidebar: React.FC<LeftSidebarProps> = ({
  tree,
  registry,
  activeStagePath,
  onOpenProjectsTool,
  onSelectStage,
  onRequestDeleteLayer,
  onOpenTool,
}) => {
  const [expandedNodes, setExpandedNodes] = useState<Record<string, boolean>>({
    root: true,
    projects: true,
  });

  const generalStage = registry.stages.find((s) => s.id === 'St_Gen');
  const generalTools: ToolDefinition[] =
    generalStage && !generalStage.hidden
      ? generalStage.tools.filter((t) => !t.hidden)
      : [];

  // Non-hidden steps (and any non-general stage-specific tools) grouped by the layer they typically belong to
  const stageGroups: Array<{
    stageId: string;
    stageLabel: string;
    tools: ToolDefinition[];
    steps: StepDefinition[];
  }> = [];
  for (const st of registry.stages) {
    if (st.hidden || st.id === 'St_Gen') continue;
    const visibleTools = st.tools.filter((t) => !t.hidden);
    const visibleSteps = st.steps.filter((s) => !s.hidden);
    if (visibleTools.length > 0 || visibleSteps.length > 0) {
      stageGroups.push({
        stageId: st.id,
        stageLabel: st.label,
        tools: visibleTools,
        steps: visibleSteps,
      });
    }
  }

  const toggleNode = (nodeId: string, currentlyExpanded: boolean) => {
    setExpandedNodes((prev) => ({
      ...prev,
      [nodeId]: !currentlyExpanded,
    }));
  };

  const renderStageNode = (node: StageNode, depth: number) => {
    const isExpanded = expandedNodes[node.id] ?? depth < 2;
    const isActive = activeStagePath === node.stagePath;
    const stageDef = registry.stages.find((s) => s.id === node.stageId);
    const stageSpecificTools =
      stageDef && !stageDef.hidden && stageDef.id !== 'St_Gen'
        ? stageDef.tools.filter((t) => !t.hidden)
        : [];
    const stageSpecificSteps =
      stageDef && !stageDef.hidden
        ? stageDef.steps.filter((s) => !s.hidden)
        : [];
    const otherStageGroups = stageGroups.filter((group) => group.stageId !== node.stageId);

    const includeGeneral =
      !generalStage?.disabled &&
      (node.stagePath === '' || stageDef?.inheritGeneralTools !== false);

    const isStageDisabled = Boolean(node.disabled);

    return (
      <div key={node.id} className="select-none">
        <div
          className={`group flex items-center gap-1 rounded-md px-2 py-1.5 text-xs ${
            isActive
              ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold'
              : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
          }`}
          style={{ paddingLeft: `${depth * 12 + 8}px` }}
        >
          <button
            type="button"
            onClick={() => toggleNode(node.id, isExpanded)}
            aria-label={isExpanded ? `Collapse ${node.label}` : `Expand ${node.label}`}
            aria-expanded={isExpanded}
            className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 cursor-pointer"
          >
            {isExpanded ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              onSelectStage(node.stagePath);
              toggleNode(node.id, isExpanded);
            }}
            aria-expanded={isExpanded}
            className="flex-1 flex items-center gap-1.5 text-left min-w-0 cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5 shrink-0 text-slate-400" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <div className="truncate leading-tight">{node.label}</div>
              {node.iteration !== undefined && (
                <div className="font-mono text-[10px] text-slate-400 truncate leading-tight">
                  {node.stageId}/{node.iteration}
                  {node.familyLabel ? ` · ${node.familyLabel}` : ''}
                  {node.upwardWarningCount && node.upwardWarningCount > 0 ? (
                    <span className="text-amber-600 dark:text-amber-400">
                      {` · ${node.upwardWarningCount} warn`}
                    </span>
                  ) : null}
                </div>
              )}
            </div>
          </button>
          {node.stagePath !== '' && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRequestDeleteLayer(node);
              }}
              title={`Delete layer ${node.label} (${node.stagePath})`}
              aria-label={`Delete layer ${node.label}`}
              data-testid={`sidebar-delete-layer-${node.id}`}
              className={`p-1 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/60 transition-opacity shrink-0 cursor-pointer ${
                isActive
                  ? 'opacity-100'
                  : 'opacity-70 lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100 focus-visible:opacity-100'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        {isExpanded && (
          <div className="mt-0.5 space-y-0.5">
            {/* Stage General Tools (St_Gen) */}
            {includeGeneral &&
              generalTools.map((tool) => {
                const Icon = getToolIcon(tool.kind);
                const disabled = isStageDisabled || Boolean(tool.disabled);
                return (
                  <button
                    key={`${node.id}-gen-${tool.id}`}
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      onOpenTool({
                        stagePath: node.stagePath,
                        toolId: tool.id,
                        toolLabel: tool.label,
                        kind: tool.kind,
                        prefix: tool.outputPrefix ?? 'To_',
                      })
                    }
                    style={{ paddingLeft: `${(depth + 1) * 12 + 16}px` }}
                    className="w-full flex items-center gap-2 rounded-md py-1 pr-2 text-left text-xs text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                    <span className="truncate">{tool.label}</span>
                  </button>
                );
              })}

            {/* Stage-specific tools */}
            {stageSpecificTools.map((tool) => {
              const Icon = getToolIcon(tool.kind);
              const disabled = isStageDisabled || Boolean(tool.disabled);
              return (
                <button
                  key={`${node.id}-tool-${tool.id}`}
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    onOpenTool({
                      stagePath: node.stagePath,
                      toolId: tool.id,
                      toolLabel: tool.label,
                      kind: tool.kind,
                      prefix: tool.outputPrefix ?? 'To_',
                    })
                  }
                  style={{ paddingLeft: `${(depth + 1) * 12 + 16}px` }}
                  className="w-full flex items-center gap-2 rounded-md py-1 pr-2 text-left text-xs text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-40 cursor-pointer"
                >
                  <Icon className="w-3.5 h-3.5 shrink-0 text-blue-500" aria-hidden="true" />
                  <span className="truncate">{tool.label}</span>
                </button>
              );
            })}

            {/* Stage-specific steps */}
            {stageSpecificSteps.map((step) => {
              const disabled = isStageDisabled || Boolean(step.disabled);
              return (
                <button
                  key={`${node.id}-step-${step.id}`}
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    onOpenTool({
                      stagePath: node.stagePath,
                      toolId: step.id,
                      toolLabel: step.label,
                      kind: step.toolKind,
                      prefix: 'Sp_',
                    })
                  }
                  style={{ paddingLeft: `${(depth + 1) * 12 + 16}px` }}
                  className="w-full flex items-center gap-2 rounded-md py-1 pr-2 text-left text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 disabled:opacity-40 cursor-pointer"
                >
                  <Play className="w-3 h-3 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  <span className="truncate">{step.label}</span>
                  <span className="ml-auto font-mono text-[10px] text-slate-400">
                    {step.mode}
                  </span>
                </button>
              );
            })}

            {/* Any step or stage-specific tool callable in any stage, grouped by typical layer */}
            {otherStageGroups.length > 0 && (
              <details className="group/other" data-testid={`other-steps-${node.id}`}>
                <summary
                  style={{ paddingLeft: `${(depth + 1) * 12 + 16}px` }}
                  className="list-none flex items-center gap-1.5 py-1 pr-2 text-[11px] text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  <ChevronRight className="w-3 h-3 shrink-0 transition-transform group-open/other:rotate-90" aria-hidden="true" />
                  <span className="truncate">Other Stage Steps</span>
                </summary>
                <div className="space-y-0.5 mt-0.5">
                  {otherStageGroups.map((group) => {
                    const itemCount = group.tools.length + group.steps.length;
                    return (
                      <details
                        key={`${node.id}-other-layer-${group.stageId}`}
                        className="group/layer"
                        data-testid={`other-steps-layer-${node.id}-${group.stageId}`}
                      >
                        <summary
                          style={{ paddingLeft: `${(depth + 2) * 12 + 16}px` }}
                          className="list-none flex items-center gap-1.5 rounded-md py-1 pr-2 text-[11px] text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                          title={`${group.stageId} — ${group.stageLabel}`}
                        >
                          <ChevronRight className="w-2.5 h-2.5 shrink-0 transition-transform group-open/layer:rotate-90" aria-hidden="true" />
                          <span className="font-mono text-[10px] text-slate-400 dark:text-slate-500 shrink-0">
                            {group.stageId}
                          </span>
                          <span className="truncate flex-1">{group.stageLabel}</span>
                          <span className="font-mono text-[10px] text-slate-400 dark:text-slate-500 shrink-0 tabular-nums">
                            {itemCount}
                          </span>
                        </summary>
                        <div className="space-y-0.5">
                          {group.tools.map((tool) => {
                            const Icon = getToolIcon(tool.kind);
                            const disabled = isStageDisabled || Boolean(tool.disabled);
                            return (
                              <button
                                key={`${node.id}-other-tool-${tool.id}`}
                                type="button"
                                disabled={disabled}
                                onClick={() =>
                                  onOpenTool({
                                    stagePath: node.stagePath,
                                    toolId: tool.id,
                                    toolLabel: tool.label,
                                    kind: tool.kind,
                                    prefix: tool.outputPrefix ?? 'To_',
                                  })
                                }
                                style={{ paddingLeft: `${(depth + 3) * 12 + 16}px` }}
                                className="w-full flex items-center gap-2 rounded-md py-1 pr-2 text-left text-[11px] text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-40 cursor-pointer"
                              >
                                <Icon className="w-2.5 h-2.5 shrink-0 text-blue-500" aria-hidden="true" />
                                <span className="truncate">{tool.label}</span>
                              </button>
                            );
                          })}
                          {group.steps.map((step) => {
                            const disabled = isStageDisabled || Boolean(step.disabled);
                            return (
                              <button
                                key={`${node.id}-other-step-${step.id}`}
                                type="button"
                                disabled={disabled}
                                onClick={() =>
                                  onOpenTool({
                                    stagePath: node.stagePath,
                                    toolId: step.id,
                                    toolLabel: step.label,
                                    kind: step.toolKind,
                                    prefix: 'Sp_',
                                  })
                                }
                                style={{ paddingLeft: `${(depth + 3) * 12 + 16}px` }}
                                className="w-full flex items-center gap-2 rounded-md py-1 pr-2 text-left text-[11px] text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-40 cursor-pointer"
                              >
                                <Play className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                                <span className="truncate">{step.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      </details>
                    );
                  })}
                </div>
              </details>
            )}

            {/* Child Stage Iterations */}
            {node.children.map((child) => renderStageNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside
      aria-label="Stages and tools navigation"
      className="w-64 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col h-full overflow-hidden"
    >
      {/* Top-most folder: Projects Tool */}
      <div className="p-2 border-b border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={() => toggleNode('projects', expandedNodes.projects ?? true)}
          aria-expanded={expandedNodes.projects ?? true}
          className="w-full flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70 cursor-pointer"
        >
          {expandedNodes.projects ? (
            <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
          )}
          <FolderGit2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
          <span>Workspace</span>
        </button>

        {(expandedNodes.projects ?? true) && (
          <div className="mt-0.5 pl-6">
            <button
              type="button"
              onClick={onOpenProjectsTool}
              className="w-full flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
            >
              <span>Projects Tool</span>
            </button>
          </div>
        )}
      </div>

      {/* Stage Tree */}
      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        <div className="px-2 py-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
          Project Stages
        </div>
        {renderStageNode(tree, 0)}
      </div>
    </aside>
  );
};
