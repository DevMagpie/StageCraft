import React, { useMemo } from 'react';
import {
  FileEdit,
  FolderPlus,
  Layers,
  MessageSquareText,
  NotebookPen,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import type { StageNode, ToolKind } from '../shared/types';

interface ProjectGraphViewProps {
  projectName: string;
  tree: StageNode;
  activeStagePath: string;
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

interface PositionedNode {
  node: StageNode;
  x: number;
  y: number;
  parentX?: number;
  parentY?: number;
}

const NODE_W = 420;
const NODE_H = 126;
const H_GAP = 36;
const V_GAP = 60;

function computeTreeLayout(root: StageNode): {
  nodes: PositionedNode[];
  width: number;
  height: number;
} {
  function measureWidth(node: StageNode): number {
    if (node.children.length === 0) return 1;
    return node.children.reduce((acc, c) => acc + measureWidth(c), 0);
  }

  const placed: PositionedNode[] = [];
  let maxDepth = 0;

  function place(
    node: StageNode,
    depth: number,
    leftUnit: number,
    parentCenter?: { x: number; y: number }
  ) {
    maxDepth = Math.max(maxDepth, depth);
    const span = measureWidth(node);
    const centerUnit = leftUnit + span / 2;
    const x = centerUnit * (NODE_W + H_GAP) - NODE_W / 2 + 24;
    const y = depth * (NODE_H + V_GAP) + 24;

    placed.push({
      node,
      x,
      y,
      parentX: parentCenter?.x,
      parentY: parentCenter?.y,
    });

    let childOffset = leftUnit;
    for (const child of node.children) {
      const childSpan = measureWidth(child);
      place(child, depth + 1, childOffset, {
        x: x + NODE_W / 2,
        y: y + NODE_H,
      });
      childOffset += childSpan;
    }
  }

  const totalUnits = measureWidth(root);
  place(root, 0, 0);

  return {
    nodes: placed,
    width: Math.max(NODE_W + 48, totalUnits * (NODE_W + H_GAP) + 48),
    height: Math.max(460, (maxDepth + 1) * (NODE_H + V_GAP) + 48),
  };
}

export const ProjectGraphView: React.FC<ProjectGraphViewProps> = ({
  projectName,
  tree,
  activeStagePath,
  onSelectStage,
  onRequestDeleteLayer,
  onOpenTool,
}) => {
  const layout = useMemo(() => computeTreeLayout(tree), [tree]);

  return (
    <div className="h-full flex flex-col bg-slate-50 dark:bg-slate-950 overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            {projectName} — Stage Graph
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Navigate strictly parent-nested stage folders (St_0–St_12), inspect overrides, and launch tools inside any stage.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              onOpenTool({
                stagePath: activeStagePath,
                toolId: 'child_stage_creator',
                toolLabel: 'Child Stage Creator',
                kind: 'child-stage-creator',
              })
            }
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700 transition-colors cursor-pointer"
          >
            <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
            New Child Stage
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-6">
        <div
          data-testid="project-graph-canvas"
          className="relative mx-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
          style={{ width: layout.width, minWidth: '100%', height: layout.height }}
        >
          {/* Connection edges */}
          <svg
            width={layout.width}
            height={layout.height}
            className="absolute inset-0 pointer-events-none"
            aria-hidden="true"
          >
            {layout.nodes.map((item) => {
              if (item.parentX === undefined || item.parentY === undefined) return null;
              const cx = item.x + NODE_W / 2;
              const cy = item.y;
              const midY = (item.parentY + cy) / 2;
              const pathD = `M ${item.parentX} ${item.parentY} C ${item.parentX} ${midY}, ${cx} ${midY}, ${cx} ${cy}`;
              return (
                <path
                  key={`edge-${item.node.id}`}
                  d={pathD}
                  fill="none"
                  stroke="currentColor"
                  className="text-slate-300 dark:text-slate-700"
                  strokeWidth={1.75}
                />
              );
            })}
          </svg>

          {/* Stage Nodes */}
          {layout.nodes.map((item) => {
            const { node } = item;
            const isSelected = activeStagePath === node.stagePath;
            const runCount =
              node.toolRunFolders.reduce((a, b) => a + b.runs, 0) +
              node.stepRunFolders.reduce((a, b) => a + b.runs, 0);
            const isBeatProseStage = node.stageId === 'St_12';
            const isCharacterStage = node.stageId === 'St_3';

            return (
              <div
                key={node.id}
                data-testid={`graph-node-${node.id}`}
                style={{
                  left: item.x,
                  top: item.y,
                  width: NODE_W,
                  height: NODE_H,
                }}
                className={`absolute rounded-lg border p-3 flex flex-col justify-between ${
                  isSelected
                    ? 'border-blue-600 dark:border-blue-500 bg-blue-50/40 dark:bg-blue-950/30'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div>
                  <button
                    type="button"
                    onClick={() => onSelectStage(node.stagePath)}
                    className="w-full text-left cursor-pointer"
                  >
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {node.label}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {node.iteration !== undefined
                        ? `${node.stageId}/${node.iteration}${node.familyLabel ? ` · ${node.familyLabel}` : ''}`
                        : '/ (Project Root)'}
                    </div>
                  </button>
                  <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    <span>
                      {node.files.length} {node.files.length === 1 ? 'file' : 'files'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {runCount} {runCount === 1 ? 'run' : 'runs'}
                    </span>
                    {node.overrideFiles.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-amber-700 dark:text-amber-400">
                          Ov_
                        </span>
                      </>
                    )}
                    {node.upwardWarningCount && node.upwardWarningCount > 0 ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-amber-700 dark:text-amber-400">
                          {node.upwardWarningCount} warn
                        </span>
                      </>
                    ) : null}
                  </div>
                </div>

                {/* Quick stage tool launch bar */}
                <div className="flex items-center gap-1 pt-2 border-t border-slate-100 dark:border-slate-800">
                  {isBeatProseStage ? (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenTool({
                          stagePath: node.stagePath,
                          toolId: 'beat_prose_studio',
                          toolLabel: 'Beat-to-Prose Studio',
                          kind: 'beat-prose',
                          prefix: 'Sp_',
                        })
                      }
                      aria-label={`Open Beat-to-Prose Studio in ${node.label}`}
                      className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/60 cursor-pointer"
                    >
                      <Layers className="w-3 h-3 shrink-0" aria-hidden="true" />
                      Beats
                    </button>
                  ) : null}
                  {isCharacterStage ? (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenTool({
                          stagePath: node.stagePath,
                          toolId: 'character_studio',
                          toolLabel: 'Character Studio',
                          kind: 'character-workflow',
                          prefix: 'To_',
                        })
                      }
                      title={`Open Character Studio in ${node.label}`}
                      aria-label={`Open Character Studio in ${node.label}`}
                      className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/60 cursor-pointer"
                    >
                      <Users className="w-3 h-3 shrink-0" aria-hidden="true" />
                      Cast
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() =>
                      onOpenTool({
                        stagePath: node.stagePath,
                        toolId: 'file_editor',
                        toolLabel: 'Basic File Editor',
                        kind: 'file-editor',
                      })
                    }
                    title={`Open Basic File Editor in ${node.label}`}
                    aria-label={`Open File Editor in ${node.label}`}
                    className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <FileEdit className="w-3 h-3 shrink-0" aria-hidden="true" />
                    Files
                  </button>
                  {!isBeatProseStage && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          onOpenTool({
                            stagePath: node.stagePath,
                            toolId: 'single_shot_ai',
                            toolLabel: 'Single-Shot AI',
                            kind: 'single-shot-ai',
                            prefix: 'To_',
                          })
                        }
                        title={`Open Single-Shot AI in ${node.label}`}
                        aria-label={`Open Single-Shot AI in ${node.label}`}
                        className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <Sparkles className="w-3 h-3 shrink-0" aria-hidden="true" />
                        Shot
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onOpenTool({
                            stagePath: node.stagePath,
                            toolId: 'interactive_notes_ai',
                            toolLabel: 'Interactive Notes AI',
                            kind: 'interactive-notes-ai',
                            prefix: 'To_',
                          })
                        }
                        title={`Open Interactive Notes AI in ${node.label}`}
                        aria-label={`Open Interactive Notes AI in ${node.label}`}
                        className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <MessageSquareText className="w-3 h-3 shrink-0" aria-hidden="true" />
                        Notes
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onOpenTool({
                            stagePath: node.stagePath,
                            toolId: 'layer_notes_builder',
                            toolLabel: 'Layer Notes Builder',
                            kind: 'interactive-notes-ai',
                            prefix: 'To_',
                          })
                        }
                        title={`Open Layer Notes Builder in ${node.label}`}
                        aria-label={`Open Layer Notes Builder in ${node.label}`}
                        className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <NotebookPen className="w-3 h-3 shrink-0" aria-hidden="true" />
                        Auto Notes
                      </button>
                    </>
                  )}
                  <div className="ml-auto flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        onOpenTool({
                          stagePath: node.stagePath,
                          toolId: 'child_stage_creator',
                          toolLabel: 'Child Stage Creator',
                          kind: 'child-stage-creator',
                        })
                      }
                      title={`Create Child Stage under ${node.label}`}
                      aria-label={`Create Child Stage under ${node.label}`}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] font-medium shrink-0 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/60 cursor-pointer"
                    >
                      <FolderPlus className="w-3 h-3 shrink-0" aria-hidden="true" />
                    </button>
                    {node.stagePath !== '' && (
                      <button
                        type="button"
                        onClick={() => onRequestDeleteLayer(node)}
                        title={`Delete layer ${node.label} (${node.stagePath})`}
                        aria-label={`Delete layer ${node.label}`}
                        data-testid={`graph-delete-layer-${node.id}`}
                        className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] font-medium shrink-0 text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/60 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
