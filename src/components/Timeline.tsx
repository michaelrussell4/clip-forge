import { useRef } from 'react';
import { RotateCcw, Scissors, SplitSquareHorizontal, X } from 'lucide-react';
import type { TrimRange, VideoMeta } from '../types';
import { estimateTrimmedBytes, formatBytes } from '../utils/bitrateCalc';
import { buildSegmentsFromMarkers } from '../utils/splitCalc';
import {
  clamp,
  formatShortDuration,
  formatTimecode,
  setTrimIn,
  setTrimOut,
} from '../utils/timecode';

interface TimelineProps {
  meta: VideoMeta | null;
  trim: TrimRange;
  currentTime: number;
  thumbnails: string[];
  splitPoints: number[];
  onSeek: (time: number) => void;
  onChangeTrim: (next: TrimRange) => void;
  onResetTrim: () => void;
  onSplitAtPlayhead: () => void;
  onRemoveSplitPoint: (index: number) => void;
}

type DragTarget = 'in' | 'out' | 'playhead' | null;

export function Timeline({
  meta,
  trim,
  currentTime,
  thumbnails,
  splitPoints,
  onSeek,
  onChangeTrim,
  onResetTrim,
  onSplitAtPlayhead,
  onRemoveSplitPoint,
}: TimelineProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const dragTargetRef = useRef<DragTarget>(null);

  const duration = meta?.duration ?? 0;
  const fps = meta?.fps ?? 30;
  const trimDuration = Math.max(0, trim.outTime - trim.inTime);
  const estBytes = meta ? estimateTrimmedBytes(meta.sizeBytes, meta.duration, trimDuration) : 0;

  const inPct = duration > 0 ? clamp((trim.inTime / duration) * 100, 0, 100) : 0;
  const outPct = duration > 0 ? clamp((trim.outTime / duration) * 100, 0, 100) : 100;
  const playPct = duration > 0 ? clamp((currentTime / duration) * 100, 0, 100) : 0;

  const timeFromClientX = (clientX: number): number => {
    const el = trackRef.current;
    if (!el || duration <= 0) return 0;
    const rect = el.getBoundingClientRect();
    const ratio = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    return ratio * duration;
  };

  const applyDrag = (target: DragTarget, clientX: number) => {
    if (!target || duration <= 0) return;
    const t = timeFromClientX(clientX);

    if (target === 'playhead') {
      onSeek(t);
    } else if (target === 'in') {
      const next = setTrimIn(trim, t, duration);
      onChangeTrim(next);
      onSeek(next.inTime);
    } else if (target === 'out') {
      const next = setTrimOut(trim, t, duration);
      onChangeTrim(next);
      onSeek(next.outTime);
    }
  };

  const startDrag = (target: DragTarget) => (e: React.PointerEvent) => {
    if (!meta || duration <= 0) return;
    e.stopPropagation();
    dragTargetRef.current = target;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    applyDrag(target, e.clientX);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragTargetRef.current) return;
    applyDrag(dragTargetRef.current, e.clientX);
  };

  const stopDrag = (e: React.PointerEvent) => {
    if (!dragTargetRef.current) return;
    dragTargetRef.current = null;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // ignore if already released
    }
  };

  // Ruler tick positions (6 evenly spaced labels)
  const tickCount = 6;
  const ticks = Array.from({ length: tickCount + 1 }, (_, i) => {
    const pct = (i / tickCount) * 100;
    const time = duration > 0 ? (i / tickCount) * duration : 0;
    return { pct, time };
  });

  const isTrimmed = meta ? trim.inTime > 0.02 || trim.outTime < meta.duration - 0.02 : false;
  const visibleSplitEntries = meta
    ? splitPoints
        .map((time, idx) => ({ time, idx }))
        .filter((item) => item.time > trim.inTime && item.time < trim.outTime)
    : [];
  const markerSegments =
    meta && visibleSplitEntries.length > 0
      ? buildSegmentsFromMarkers(
          trim,
          visibleSplitEntries.map((s) => s.time),
        )
      : [];

  return (
    <section aria-label="Trim timeline" className="nle-panel rounded-lg p-3">
      {/* Timeline header metrics */}
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <Scissors className="h-3.5 w-3.5 text-[#3B82F6]" />
          <span className="font-display text-xs font-semibold uppercase tracking-wide">
            Trim Timeline
          </span>
          {meta && (
            <span className="rounded bg-[var(--bg-panel-alt)] px-1.5 py-0.5 font-mono-tc text-[11px] font-semibold text-[var(--accent-cobalt-text)]">
              {formatShortDuration(trimDuration)} selected
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 font-mono-tc text-[11px]">
          <div className="flex items-center gap-1.5">
            <span className="text-[var(--text-muted)]">IN</span>
            <span className="font-semibold text-[var(--accent-cobalt-text)]">
              {formatTimecode(trim.inTime, fps)}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-[var(--text-muted)]">OUT</span>
            <span className="font-semibold text-[var(--accent-cobalt-text)]">
              {formatTimecode(trim.outTime, fps)}
            </span>
          </div>
          {meta && (
            <div className="hidden items-center gap-1.5 sm:flex">
              <span className="text-[var(--text-muted)]">EST</span>
              <span className="font-semibold">{formatBytes(estBytes)}</span>
            </div>
          )}
          <button
            type="button"
            disabled={!meta}
            onClick={onSplitAtPlayhead}
            className="nle-btn-secondary inline-flex h-6 cursor-pointer items-center gap-1 rounded px-2 text-[10px] font-semibold text-[#10B981] hover:border-[#10B981]/60"
            title="Split clip at playhead (S)"
          >
            <SplitSquareHorizontal className="h-3 w-3" />
            Split (S)
          </button>
          <button
            type="button"
            disabled={!isTrimmed}
            onClick={onResetTrim}
            className="nle-btn-secondary inline-flex h-6 cursor-pointer items-center gap-1 rounded px-2 text-[10px] font-medium"
            title="Reset In and Out to full clip"
          >
            <RotateCcw className="h-2.5 w-2.5" />
            Reset
          </button>
        </div>
      </div>

      {/* Time ruler */}
      <div className="relative mb-1 h-4 select-none">
        {ticks.map((tick, idx) => (
          <div
            key={idx}
            style={{ left: `${tick.pct}%` }}
            className={`absolute top-0 flex flex-col ${
              idx === 0 ? 'items-start' : idx === tickCount ? 'items-end -translate-x-full' : 'items-center -translate-x-1/2'
            }`}
          >
            <span className="font-mono-tc text-[9px] text-[var(--text-muted)]">
              {duration > 0 ? formatShortDuration(tick.time) : '0.0s'}
            </span>
          </div>
        ))}
      </div>

      {/* Interactive timeline track */}
      <div
        ref={trackRef}
        onPointerDown={startDrag('playhead')}
        onPointerMove={onPointerMove}
        onPointerUp={stopDrag}
        onPointerCancel={stopDrag}
        className={`timeline-track relative h-16 overflow-visible rounded-md border border-[#262E3A] bg-[#0D0F12] ${
          meta ? 'cursor-crosshair' : 'opacity-50'
        }`}
      >
        {/* Filmstrip thumbnails background */}
        <div className="pointer-events-none absolute inset-0 flex overflow-hidden rounded-[5px]">
          {thumbnails.length > 0 ? (
            thumbnails.map((src, i) => (
              <img
                key={i}
                src={src}
                alt=""
                draggable={false}
                className="h-full flex-1 object-cover opacity-80"
              />
            ))
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-[repeating-linear-gradient(90deg,#161A20_0px,#161A20_18px,#12161C_18px,#12161C_19px)]">
              <span className="font-mono-tc text-[10px] uppercase tracking-widest text-[#475569]">
                {meta ? 'Decoding preview strip…' : 'Load a video to activate timeline'}
              </span>
            </div>
          )}
        </div>

        {/* Dimmed excluded areas outside [In, Out] */}
        {meta && (
          <>
            <div
              style={{ width: `${inPct}%` }}
              className="pointer-events-none absolute inset-y-0 left-0 rounded-l-[5px] bg-[#090B0E]/75"
            />
            <div
              style={{ width: `${100 - outPct}%` }}
              className="pointer-events-none absolute inset-y-0 right-0 rounded-r-[5px] bg-[#090B0E]/75"
            />

            {/* Selected range cobalt border frame */}
            <div
              style={{
                left: `${inPct}%`,
                width: `${Math.max(0, outPct - inPct)}%`,
              }}
              className="pointer-events-none absolute inset-y-0 border-y-[3px] border-[#3B82F6] bg-[#3B82F6]/10"
            />

            {/* Draggable IN Handle */}
            <div
              role="slider"
              tabIndex={0}
              aria-label="Trim In handle"
              aria-valuemin={0}
              aria-valuemax={Number(duration.toFixed(2))}
              aria-valuenow={Number(trim.inTime.toFixed(2))}
              style={{ left: `${inPct}%` }}
              onPointerDown={startDrag('in')}
              onPointerMove={onPointerMove}
              onPointerUp={stopDrag}
              onPointerCancel={stopDrag}
              onKeyDown={(e) => {
                const step = e.shiftKey ? 1 / fps : 0.1;
                if (e.key === 'ArrowLeft') {
                  e.preventDefault();
                  const next = setTrimIn(trim, trim.inTime - step, duration);
                  onChangeTrim(next);
                  onSeek(next.inTime);
                } else if (e.key === 'ArrowRight') {
                  e.preventDefault();
                  const next = setTrimIn(trim, trim.inTime + step, duration);
                  onChangeTrim(next);
                  onSeek(next.inTime);
                }
              }}
              className="group absolute -inset-y-0.5 z-10 flex w-3.5 -translate-x-1/2 cursor-ew-resize items-center justify-center rounded-l bg-[#3B82F6] shadow-md transition hover:bg-[#60A5FA]"
              title={`In: ${formatTimecode(trim.inTime, fps)}`}
            >
              <span className="h-6 w-0.5 rounded-full bg-white/90" />
            </div>

            {/* Draggable OUT Handle */}
            <div
              role="slider"
              tabIndex={0}
              aria-label="Trim Out handle"
              aria-valuemin={0}
              aria-valuemax={Number(duration.toFixed(2))}
              aria-valuenow={Number(trim.outTime.toFixed(2))}
              style={{ left: `${outPct}%` }}
              onPointerDown={startDrag('out')}
              onPointerMove={onPointerMove}
              onPointerUp={stopDrag}
              onPointerCancel={stopDrag}
              onKeyDown={(e) => {
                const step = e.shiftKey ? 1 / fps : 0.1;
                if (e.key === 'ArrowLeft') {
                  e.preventDefault();
                  const next = setTrimOut(trim, trim.outTime - step, duration);
                  onChangeTrim(next);
                  onSeek(next.outTime);
                } else if (e.key === 'ArrowRight') {
                  e.preventDefault();
                  const next = setTrimOut(trim, trim.outTime + step, duration);
                  onChangeTrim(next);
                  onSeek(next.outTime);
                }
              }}
              className="group absolute -inset-y-0.5 z-10 flex w-3.5 -translate-x-1/2 cursor-ew-resize items-center justify-center rounded-r bg-[#3B82F6] shadow-md transition hover:bg-[#60A5FA]"
              title={`Out: ${formatTimecode(trim.outTime, fps)}`}
            >
              <span className="h-6 w-0.5 rounded-full bg-white/90" />
            </div>

            {/* Segment index badges when split cut markers exist */}
            {markerSegments.map((seg) => {
              const startPct = duration > 0 ? clamp((seg.startTime / duration) * 100, 0, 100) : 0;
              const endPct = duration > 0 ? clamp((seg.endTime / duration) * 100, 0, 100) : 100;
              const midPct = (startPct + endPct) / 2;
              return (
                <div
                  key={`seg-${seg.index}`}
                  style={{ left: `${midPct}%` }}
                  className="pointer-events-none absolute bottom-1 z-10 -translate-x-1/2 rounded bg-[#090B0E]/85 px-1.5 py-0.5 font-mono-tc text-[9px] font-bold text-[#34D399] ring-1 ring-[#10B981]/50"
                >
                  {seg.index}
                </div>
              );
            })}

            {/* Split cut markers (dashed emerald vertical cut lines with removable × tab) */}
            {visibleSplitEntries.map(({ time, idx }) => {
              const pct = duration > 0 ? clamp((time / duration) * 100, 0, 100) : 0;
              return (
                <div
                  key={`split-${idx}-${time}`}
                  style={{ left: `${pct}%` }}
                  className="absolute -top-2.5 bottom-0 z-15 flex -translate-x-1/2 flex-col items-center"
                >
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveSplitPoint(idx);
                    }}
                    aria-label={`Remove split marker at ${formatTimecode(time, fps)}`}
                    title={`Cut at ${formatTimecode(time, fps)} — click to remove`}
                    className="flex h-3.5 w-3.5 cursor-pointer items-center justify-center rounded-full bg-[#10B981] text-[#052E16] shadow-sm transition hover:bg-[#F43F5E] hover:text-white"
                  >
                    <X className="h-2.5 w-2.5 stroke-[3]" />
                  </button>
                  <div className="pointer-events-none w-0 flex-1 border-l-2 border-dashed border-[#10B981] shadow-[0_0_6px_rgba(16,185,129,0.5)]" />
                </div>
              );
            })}

            {/* Broadcast amber Playhead */}
            <div
              style={{ left: `${playPct}%` }}
              onPointerDown={startDrag('playhead')}
              onPointerMove={onPointerMove}
              onPointerUp={stopDrag}
              onPointerCancel={stopDrag}
              className="absolute -bottom-1 -top-2 z-20 flex w-4 -translate-x-1/2 cursor-grab flex-col items-center active:cursor-grabbing"
              title={`Playhead: ${formatTimecode(currentTime, fps)}`}
            >
              <div className="h-3 w-3 rounded-t-[2px] bg-[#F59E0B] shadow-[0_0_8px_rgba(245,158,11,0.7)] [clip-path:polygon(0_0,100%_0,100%_55%,50%_100%,0_55%)]" />
              <div className="w-[2px] flex-1 bg-[#F59E0B] shadow-[0_0_6px_rgba(245,158,11,0.55)]" />
            </div>
          </>
        )}
      </div>

      {/* Quick timeline hint */}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
        <span>Drag cobalt handles to trim • Press S to split at playhead • Scrub with amber playhead</span>
        {meta && (
          <span className="font-mono-tc">
            Total {formatShortDuration(duration)} • Source {formatBytes(meta.sizeBytes)}
          </span>
        )}
      </div>
    </section>
  );
}
