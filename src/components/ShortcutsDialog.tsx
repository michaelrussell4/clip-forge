import { useEffect, useRef } from 'react';
import { Keyboard, X } from 'lucide-react';

interface ShortcutsDialogProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUTS = [
  { keys: ['Space'], desc: 'Play / Pause video' },
  { keys: ['←', ','], desc: 'Step backward 1 frame' },
  { keys: ['→', '.'], desc: 'Step forward 1 frame' },
  { keys: ['I'], desc: 'Set Trim In at playhead' },
  { keys: ['O'], desc: 'Set Trim Out at playhead' },
  { keys: ['S'], desc: 'Add split cut marker at playhead' },
  { keys: ['L'], desc: 'Toggle Loop selection' },
  { keys: ['M'], desc: 'Mute / Unmute preview audio' },
  { keys: ['?'], desc: 'Open this shortcuts dialog' },
];

export function ShortcutsDialog({ open, onClose }: ShortcutsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === dialogRef.current) {
          onClose();
        }
      }}
      aria-labelledby="shortcuts-title"
      className="m-auto w-full max-w-md rounded-xl border border-[var(--border-strong)] bg-[var(--bg-panel)] p-0 text-[var(--text-primary)] shadow-2xl"
    >
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3">
        <div className="flex items-center gap-2">
          <Keyboard className="h-4 w-4 text-[#F59E0B]" />
          <h2 id="shortcuts-title" className="font-display text-sm font-semibold">
            Keyboard Shortcuts
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close shortcuts dialog"
          className="nle-btn-secondary inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="divide-y divide-[var(--border-subtle)] px-4 py-2">
        {SHORTCUTS.map((item) => (
          <div key={item.desc} className="flex items-center justify-between py-2.5 text-xs">
            <span className="text-[var(--text-secondary)]">{item.desc}</span>
            <div className="flex items-center gap-1">
              {item.keys.map((k) => (
                <kbd
                  key={k}
                  className="rounded border border-[var(--border-strong)] bg-[var(--bg-panel-alt)] px-1.5 py-0.5 font-mono-tc text-[10px] font-semibold text-[var(--text-primary)]"
                >
                  {k}
                </kbd>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="flex justify-end border-t border-[var(--border-subtle)] px-4 py-2.5">
        <button
          type="button"
          onClick={onClose}
          className="nle-btn-secondary cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium"
        >
          Close
        </button>
      </div>
    </dialog>
  );
}
