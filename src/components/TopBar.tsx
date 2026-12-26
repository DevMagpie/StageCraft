import React from 'react';
import { Moon, PanelLeft, PanelRight, Sun } from 'lucide-react';
import { PWAInstallButton } from '../hooks/usePWA';

interface TopBarProps {
  projectName: string;
  activeStagePath: string;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onOpenProjectsTool: () => void;
  onOpenGraphTab: () => void;
  onToggleLeftDrawer: () => void;
  onToggleRightDrawer: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  projectName,
  activeStagePath,
  theme,
  onToggleTheme,
  onOpenProjectsTool,
  onOpenGraphTab,
  onToggleLeftDrawer,
  onToggleRightDrawer,
}) => {
  return (
    <header className="h-12 shrink-0 flex items-center justify-between gap-4 px-3 md:px-5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
      {/* Zone 1: Brand wordmark + mobile left drawer button */}
      <div className="flex items-center gap-2.5 shrink-0">
        <button
          type="button"
          onClick={onToggleLeftDrawer}
          aria-label="Toggle stage tree sidebar"
          className="lg:hidden inline-flex items-center justify-center w-8 h-8 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          <PanelLeft className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onOpenProjectsTool}
          title="Go to Projects Manager"
          aria-label="Stagecraft home — go to Projects Manager"
          className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded px-1 -ml-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Stagecraft
        </button>
      </div>

      {/* Zone 2: Clean single-line project navigation links */}
      <nav
        aria-label="Workspace navigation"
        className="hidden sm:flex items-center gap-4 text-xs font-medium text-slate-600 dark:text-slate-300 min-w-0"
      >
        <button
          type="button"
          onClick={onOpenProjectsTool}
          className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Projects
        </button>
        {projectName && (
          <>
            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
              /
            </span>
            <button
              type="button"
              onClick={onOpenGraphTab}
              className="hover:text-slate-900 dark:hover:text-white transition-colors font-mono truncate max-w-[180px] cursor-pointer"
            >
              {projectName}
            </button>
          </>
        )}
        {activeStagePath && (
          <>
            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
              /
            </span>
            <span className="font-mono text-slate-800 dark:text-slate-200 truncate max-w-[220px]">
              {activeStagePath}
            </span>
          </>
        )}
      </nav>

      {/* Zone 3: Theme switch + PWA Install + mobile inspector toggle */}
      <div className="flex items-center gap-2 shrink-0">
        <PWAInstallButton />
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {theme === 'dark' ? (
            <>
              <Sun className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Light</span>
            </>
          ) : (
            <>
              <Moon className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Dark</span>
            </>
          )}
        </button>
        <button
          type="button"
          onClick={onToggleRightDrawer}
          aria-label="Toggle settings inspector sidebar"
          className="lg:hidden inline-flex items-center justify-center w-8 h-8 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          <PanelRight className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
};
