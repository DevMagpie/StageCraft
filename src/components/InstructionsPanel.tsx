import React, { useState } from 'react';
import { ChevronDown, ChevronRight, RotateCcw, Save, SlidersHorizontal } from 'lucide-react';
import type { InstructionDefaults } from '../shared/types';

interface InstructionsPanelProps {
  defaults: InstructionDefaults | null;
  baseInstruction: string;
  taskInstruction: string;
  onBaseChange: (value: string) => void;
  onTaskChange: (value: string) => void;
  onSaveBaseAsOverride?: () => Promise<void>;
  savingOverride?: boolean;
  testId?: string;
}

export const InstructionsPanel: React.FC<InstructionsPanelProps> = ({
  defaults,
  baseInstruction,
  taskInstruction,
  onBaseChange,
  onTaskChange,
  onSaveBaseAsOverride,
  savingOverride = false,
  testId = 'ai-instructions-panel',
}) => {
  const [expanded, setExpanded] = useState(false);

  const baseModified =
    defaults !== null && baseInstruction.trim() !== defaults.baseInstruction.trim();
  const taskModified =
    defaults !== null && taskInstruction.trim() !== defaults.taskInstruction.trim();
  const isModified = baseModified || taskModified;

  return (
    <section
      data-testid={testId}
      className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
    >
      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={expanded}
          data-testid={`${testId}-toggle`}
          onClick={() => setExpanded((prev) => !prev)}
          className="flex items-center gap-2 text-left cursor-pointer group min-w-0 flex-1"
        >
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
          )}
          <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            AI Instructions
          </h3>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700 text-xs">
            ·
          </span>
          <span
            className={`text-[11px] truncate ${
              isModified
                ? 'font-medium text-amber-700 dark:text-amber-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {isModified
              ? `Custom for this session${baseModified && taskModified ? ' (Base + Task)' : baseModified ? ' (Base)' : ' (Task)'}`
              : 'Base system + Task default'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer shrink-0"
        >
          {expanded ? 'Hide' : 'View / Edit'}
        </button>
      </div>

      {expanded && (
        <div
          data-testid={`${testId}-body`}
          className="px-4 pb-4 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3"
        >
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Layer 1: Base-Level System Instruction */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor={`${testId}-base`}
                  className="text-xs font-semibold text-slate-800 dark:text-slate-200"
                >
                  Base System Instruction
                </label>
                <div className="flex items-center gap-2">
                  {baseModified && defaults && (
                    <button
                      type="button"
                      onClick={() => onBaseChange(defaults.baseInstruction)}
                      className="inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" aria-hidden="true" />
                      Reset
                    </button>
                  )}
                  {onSaveBaseAsOverride && baseModified && (
                    <button
                      type="button"
                      disabled={savingOverride}
                      onClick={onSaveBaseAsOverride}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-50 cursor-pointer"
                    >
                      <Save className="w-3 h-3" aria-hidden="true" />
                      {savingOverride ? 'Saving...' : 'Save as Stage Override'}
                    </button>
                  )}
                </div>
              </div>
              <textarea
                id={`${testId}-base`}
                data-testid={`${testId}-base-input`}
                rows={4}
                value={baseInstruction}
                onChange={(e) => onBaseChange(e.target.value)}
                placeholder="Role, voice, safety guardrails, and warning conventions..."
                className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950 p-2.5 text-xs leading-relaxed text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Source: {defaults?.baseSourceLabel || 'Loading...'}
              </p>
            </div>

            {/* Layer 2: Task Instruction */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor={`${testId}-task`}
                  className="text-xs font-semibold text-slate-800 dark:text-slate-200"
                >
                  Task Instruction
                </label>
                {taskModified && defaults && (
                  <button
                    type="button"
                    onClick={() => onTaskChange(defaults.taskInstruction)}
                    className="inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" aria-hidden="true" />
                    Reset
                  </button>
                )}
              </div>
              <textarea
                id={`${testId}-task`}
                data-testid={`${testId}-task-input`}
                rows={4}
                value={taskInstruction}
                onChange={(e) => onTaskChange(e.target.value)}
                placeholder="Specific goal and formatting rules for this AI tool or step..."
                className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950 p-2.5 text-xs leading-relaxed text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Source: {defaults?.taskSourceLabel || 'Loading...'}
              </p>
            </div>
          </div>

          <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-100 dark:border-slate-800">
            Sent to the AI in order:{' '}
            <strong className="font-medium text-slate-700 dark:text-slate-300">Base System Instruction</strong>
            {' → '}
            <strong className="font-medium text-slate-700 dark:text-slate-300">Task Instruction</strong>
            {' → '}
            <strong className="font-medium text-slate-700 dark:text-slate-300">Context Files</strong>
            {' → '}
            <strong className="font-medium text-slate-700 dark:text-slate-300">Your Input</strong>
          </p>
        </div>
      )}
    </section>
  );
};
