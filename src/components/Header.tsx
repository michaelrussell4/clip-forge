import { Film, Keyboard, Moon, ShieldCheck, Sun } from 'lucide-react';
import type { VideoMeta } from '../types';
import { formatBytes } from '../utils/bitrateCalc';

interface HeaderProps {
  meta: VideoMeta | null;
  onToggleTheme: () => void;
  onOpenShortcuts: () => void;
  onOpenFilePicker: () => void;
}

export function Header({
  meta,
  onToggleTheme,
  onOpenShortcuts,
  onOpenFilePicker,
}: HeaderProps) {
  return (
    <header className="nle-panel sticky top-0 z-30 border-x-0 border-t-0">
      <div className="mx-auto flex h-13 max-w-[1600px] items-center justify-between gap-3 px-4">
        {/* Brand mark */}
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#0D0F12] ring-1 ring-[#3B82F6]/45">
            <Film className="h-4 w-4 text-[#F59E0B]" strokeWidth={2.2} />
          </div>
          <div className="min-w-0 leading-none">
            <div className="flex items-center gap-2">
              <span className="font-display text-[15px] font-bold tracking-tight">
                Clip<span className="text-[#F59E0B]">Forge</span>
              </span>
              <span className="hidden rounded border border-[var(--border-subtle)] bg-[var(--bg-panel-alt)] px-1.5 py-0.5 font-mono-tc text-[10px] font-semibold uppercase tracking-wider text-[var(--text-secondary)] sm:inline-block">
                NLE
              </span>
            </div>
            <p className="mt-0.5 hidden truncate text-[11px] text-[var(--text-muted)] sm:block">
              Local Browser Video Suite
            </p>
          </div>
        </div>

        {/* Active media readout pill */}
        {meta && (
          <button
            type="button"
            onClick={onOpenFilePicker}
            title="Click to load a different video"
            className="hidden min-w-0 max-w-md cursor-pointer items-center gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1 text-xs transition hover:border-[var(--border-strong)] md:flex"
          >
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#10B981]" />
            <span className="truncate font-medium">{meta.name}</span>
            <span className="shrink-0 font-mono-tc text-[11px] text-[var(--text-muted)]">
              {meta.width}×{meta.height}
            </span>
            <span className="shrink-0 font-mono-tc text-[11px] text-[var(--text-muted)]">
              {formatBytes(meta.sizeBytes)}
            </span>
          </button>
        )}

        {/* Right utility actions */}
        <div className="flex shrink-0 items-center gap-1.5">
          <span
            title="All encoding and processing runs locally in your browser"
            className="hidden items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel-alt)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] lg:inline-flex"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-[#10B981]" />
            100% Local
          </span>

          <button
            type="button"
            onClick={onOpenShortcuts}
            className="nle-btn-secondary inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-xs font-medium"
            aria-label="Keyboard shortcuts"
            title="Keyboard shortcuts (?)"
          >
            <Keyboard className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Keys</span>
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            className="nle-btn-secondary inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md"
            aria-label="Toggle color scheme"
            title="Toggle light/dark theme"
          >
            <span className="theme-icon-dark items-center justify-center">
              <Moon className="h-3.5 w-3.5" />
              <span className="sr-only">Switch to dark theme</span>
            </span>
            <span className="theme-icon-light items-center justify-center">
              <Sun className="h-3.5 w-3.5 text-[#F59E0B]" />
              <span className="sr-only">Switch to light theme</span>
            </span>
          </button>
        </div>
      </div>
    </header>
  );
}
