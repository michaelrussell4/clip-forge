import { useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Crop,
  FolderOpen,
  Pause,
  Play,
  Repeat,
  SkipBack,
  SkipForward,
  Sparkles,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { AspectCrop, TrimRange, VideoMeta } from '../types';
import { formatBytes } from '../utils/bitrateCalc';
import { computeCropRect, formatTimecode } from '../utils/timecode';

const ASPECT_OPTIONS: { value: AspectCrop; label: string }[] = [
  { value: 'original', label: 'Original' },
  { value: '16:9', label: '16:9' },
  { value: '1:1', label: '1:1' },
  { value: '9:16', label: '9:16' },
  { value: '4:5', label: '4:5' },
];

interface MonitorProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  sourceUrl: string | null;
  meta: VideoMeta | null;
  currentTime: number;
  isPlaying: boolean;
  loopSelection: boolean;
  isMuted: boolean;
  trim: TrimRange;
  crop: AspectCrop;
  demoGenerating: boolean;
  demoProgress: number;
  errorMsg: string | null;
  onFileSelected: (file: File) => void;
  onGenerateDemo: () => void;
  onTogglePlay: () => void;
  onStepFrame: (delta: number) => void;
  onSeekTo: (time: number) => void;
  onToggleLoop: () => void;
  onToggleMute: () => void;
  onChangeCrop: (crop: AspectCrop) => void;
  onOpenFilePicker: () => void;
  onVideoLoadedMetadata: () => void;
  onVideoTimeUpdate: () => void;
  onVideoPlayState: (playing: boolean) => void;
  onVideoEnded: () => void;
  onSetInAtPlayhead: () => void;
  onSetOutAtPlayhead: () => void;
}

export function Monitor({
  videoRef,
  sourceUrl,
  meta,
  currentTime,
  isPlaying,
  loopSelection,
  isMuted,
  trim,
  crop,
  demoGenerating,
  demoProgress,
  errorMsg,
  onFileSelected,
  onGenerateDemo,
  onTogglePlay,
  onStepFrame,
  onSeekTo,
  onToggleLoop,
  onToggleMute,
  onChangeCrop,
  onOpenFilePicker,
  onVideoLoadedMetadata,
  onVideoTimeUpdate,
  onVideoPlayState,
  onVideoEnded,
  onSetInAtPlayhead,
  onSetOutAtPlayhead,
}: MonitorProps) {
  const [dragging, setDragging] = useState(false);
  const dragDepthRef = useRef(0);

  const handleLoadedMetadata = () => {
    if (videoRef.current && !isMuted) {
      videoRef.current.volume = 1;
    }
    onVideoLoadedMetadata();
  };

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current += 1;
    setDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragging(false);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      onFileSelected(file);
    }
  };

  const fps = meta?.fps ?? 30;
  const cropRect = meta ? computeCropRect(meta.width, meta.height, crop) : null;

  // Crop overlay percentages relative to source frame
  const cropOverlayStyle =
    meta && cropRect && crop !== 'original'
      ? {
          left: `${(cropRect.x / meta.width) * 100}%`,
          top: `${(cropRect.y / meta.height) * 100}%`,
          width: `${(cropRect.width / meta.width) * 100}%`,
          height: `${(cropRect.height / meta.height) * 100}%`,
        }
      : null;

  return (
    <section
      aria-label="Program monitor"
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
      className="monitor-surface relative flex flex-col overflow-hidden rounded-lg border border-[#262E3A] shadow-lg"
    >
      {/* Top monitor status bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E242D] bg-[#11151B] px-3 py-1.5 text-[11px]">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-mono-tc font-semibold uppercase tracking-wider text-[#94A3B8]">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                isPlaying ? 'bg-[#F59E0B] shadow-[0_0_8px_#F59E0B]' : sourceUrl ? 'bg-[#10B981]' : 'bg-[#475569]'
              }`}
            />
            Program Monitor
          </span>
          {meta && (
            <span className="hidden items-center gap-2 font-mono-tc text-[#64748B] sm:inline-flex">
              <span>•</span>
              <span className="text-[#CBD5E1]">
                {meta.width}×{meta.height}
              </span>
              <span>•</span>
              <span>{meta.fps} fps</span>
              <span>•</span>
              <span>{formatBytes(meta.sizeBytes)}</span>
              {meta.isDemo && (
                <span className="rounded bg-[#3B82F6]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#60A5FA]">
                  DEMO
                </span>
              )}
            </span>
          )}
        </div>

        {/* Aspect ratio crop selector */}
        <div className="flex items-center gap-1">
          <Crop className="mr-0.5 h-3 w-3 text-[#64748B]" aria-hidden="true" />
          <span className="sr-only">Aspect ratio crop overlay</span>
          {ASPECT_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => onChangeCrop(opt.value)}
              className={`cursor-pointer rounded px-1.5 py-0.5 font-mono-tc text-[10px] font-medium transition ${
                crop === opt.value
                  ? 'bg-[#3B82F6] text-white'
                  : 'text-[#94A3B8] hover:bg-[#1E242D] hover:text-[#F1F5F9]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Main video stage */}
      <div className="monitor-backdrop relative flex min-h-[260px] flex-1 items-center justify-center overflow-hidden p-3 sm:min-h-[360px]">
        {sourceUrl ? (
          <div className="relative flex max-h-[52vh] max-w-full items-center justify-center">
            <video
              ref={videoRef}
              src={sourceUrl}
              muted={isMuted}
              playsInline
              preload="metadata"
              onClick={onTogglePlay}
              onLoadedMetadata={handleLoadedMetadata}
              onTimeUpdate={onVideoTimeUpdate}
              onPlay={() => onVideoPlayState(true)}
              onPause={() => onVideoPlayState(false)}
              onEnded={onVideoEnded}
              className="block max-h-[52vh] max-w-full cursor-pointer rounded-sm bg-black shadow-2xl"
            />

            {/* Aspect ratio crop overlay guide */}
            {cropOverlayStyle && (
              <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-sm">
                <div
                  style={{
                    ...cropOverlayStyle,
                    boxShadow: '0 0 0 9999px rgba(9, 11, 14, 0.62)',
                  }}
                  className="absolute border-2 border-[#3B82F6]"
                >
                  {/* Rule of thirds hairlines */}
                  <div className="absolute inset-y-0 left-1/3 w-px bg-white/25" />
                  <div className="absolute inset-y-0 left-2/3 w-px bg-white/25" />
                  <div className="absolute inset-x-0 top-1/3 h-px bg-white/25" />
                  <div className="absolute inset-x-0 top-2/3 h-px bg-white/25" />
                  <span className="absolute left-1.5 top-1.5 rounded bg-[#3B82F6] px-1.5 py-0.5 font-mono-tc text-[10px] font-semibold text-white">
                    {crop} • {cropRect?.width}×{cropRect?.height}
                  </span>
                </div>
              </div>
            )}
          </div>
        ) : (
          /* Empty state: Drop zone + Generate 5s Demo Clip CTA */
          <div className="mx-auto flex w-full max-w-lg flex-col items-center rounded-lg border border-dashed border-[#374354] bg-[#0D1015]/85 px-6 py-8 text-center backdrop-blur-xs">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-[#161A20] ring-1 ring-[#3B82F6]/40">
              <Clapperboard className="h-6 w-6 text-[#F59E0B]" />
            </div>
            <h1 className="font-display text-lg font-semibold tracking-tight text-[#F1F5F9]">
              Drop a video clip to begin editing
            </h1>
            <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-[#94A3B8]">
              Supports MP4, WebM, MOV, and MKV. Processing happens right inside your browser — zero
              uploads, zero queues.
            </p>

            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={onOpenFilePicker}
                disabled={demoGenerating}
                className="inline-flex cursor-pointer items-center gap-2 rounded-md bg-[#3B82F6] px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#2563EB] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Upload className="h-3.5 w-3.5" />
                Open Local Video
              </button>

              <button
                type="button"
                onClick={onGenerateDemo}
                disabled={demoGenerating}
                className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-[#F59E0B]/60 bg-[#F59E0B]/15 px-4 py-2 text-xs font-semibold text-[#FBBF24] transition hover:bg-[#F59E0B]/25 disabled:cursor-wait disabled:opacity-75"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {demoGenerating ? `Generating Demo… ${demoProgress}%` : 'Generate 5s Demo Clip'}
              </button>
            </div>

            {demoGenerating && (
              <div className="mt-4 w-full max-w-xs">
                <progress className="nle-progress" max={100} value={demoProgress}>
                  {demoProgress}%
                </progress>
                <p className="mt-1.5 font-mono-tc text-[10px] text-[#94A3B8]">
                  Rendering 960×540 broadcast test pattern via MediaRecorder…
                </p>
              </div>
            )}

            {errorMsg && (
              <p className="mt-3 rounded border border-[#EF4444]/40 bg-[#EF4444]/10 px-3 py-1.5 text-[11px] text-[#FCA5A5]">
                {errorMsg}
              </p>
            )}
          </div>
        )}

        {/* Drag-over overlay */}
        {dragging && (
          <div className="pointer-events-none absolute inset-2 z-20 flex flex-col items-center justify-center rounded-md border-2 border-dashed border-[#F59E0B] bg-[#090B0E]/88 backdrop-blur-xs">
            <Upload className="mb-2 h-8 w-8 text-[#F59E0B]" />
            <p className="font-display text-sm font-semibold text-[#F1F5F9]">
              Release to load clip into ClipForge
            </p>
            <p className="mt-0.5 text-xs text-[#94A3B8]">MP4 • WebM • MOV • MKV</p>
          </div>
        )}
      </div>

      {/* Bottom NLE transport bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1E242D] bg-[#11151B] px-3 py-2">
        {/* SMPTE Timecode readout */}
        <div className="flex items-center gap-2">
          <div
            className="rounded border border-[#262E3A] bg-[#090B0E] px-2.5 py-1 font-mono-tc text-sm font-bold tracking-wider text-[#FBBF24]"
            aria-label="Current SMPTE timecode"
          >
            {formatTimecode(currentTime, fps)}
          </div>
          {meta && (
            <span className="hidden font-mono-tc text-[11px] text-[#64748B] sm:inline">
              / {formatTimecode(meta.duration, fps)}
            </span>
          )}
        </div>

        {/* Transport buttons */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!sourceUrl}
            onClick={() => onSeekTo(trim.inTime)}
            title="Jump to In point"
            aria-label="Jump to In point"
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded text-[#CBD5E1] transition hover:bg-[#1E242D] hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
          >
            <SkipBack className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            disabled={!sourceUrl}
            onClick={() => onStepFrame(-1)}
            title="Step back 1 frame (, or Left)"
            className="inline-flex h-8 cursor-pointer items-center gap-0.5 rounded px-2 font-mono-tc text-[11px] font-medium text-[#CBD5E1] transition hover:bg-[#1E242D] hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            -1f
          </button>

          <button
            type="button"
            disabled={!sourceUrl}
            onClick={onTogglePlay}
            title="Play / Pause (Space)"
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className="inline-flex h-8 w-10 cursor-pointer items-center justify-center rounded bg-[#F59E0B] text-[#0D0F12] transition hover:bg-[#FBBF24] disabled:cursor-not-allowed disabled:opacity-35"
          >
            {isPlaying ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="h-4 w-4 fill-current" />
            )}
          </button>

          <button
            type="button"
            disabled={!sourceUrl}
            onClick={() => onStepFrame(1)}
            title="Step forward 1 frame (. or Right)"
            className="inline-flex h-8 cursor-pointer items-center gap-0.5 rounded px-2 font-mono-tc text-[11px] font-medium text-[#CBD5E1] transition hover:bg-[#1E242D] hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
          >
            +1f
            <ChevronRight className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            disabled={!sourceUrl}
            onClick={() => onSeekTo(trim.outTime)}
            title="Jump to Out point"
            aria-label="Jump to Out point"
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded text-[#CBD5E1] transition hover:bg-[#1E242D] hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
          >
            <SkipForward className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Right monitor controls */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!sourceUrl}
            onClick={onSetInAtPlayhead}
            title="Mark In at playhead (I)"
            className="hidden h-7 cursor-pointer items-center rounded border border-[#262E3A] bg-[#161A20] px-2 font-mono-tc text-[11px] font-semibold text-[#60A5FA] transition hover:border-[#3B82F6] disabled:opacity-35 sm:inline-flex"
          >
            [ I
          </button>
          <button
            type="button"
            disabled={!sourceUrl}
            onClick={onSetOutAtPlayhead}
            title="Mark Out at playhead (O)"
            className="hidden h-7 cursor-pointer items-center rounded border border-[#262E3A] bg-[#161A20] px-2 font-mono-tc text-[11px] font-semibold text-[#60A5FA] transition hover:border-[#3B82F6] disabled:opacity-35 sm:inline-flex"
          >
            O ]
          </button>

          <button
            type="button"
            disabled={!sourceUrl}
            onClick={onToggleLoop}
            aria-pressed={loopSelection}
            title="Loop selected trim range (L)"
            className={`inline-flex h-8 cursor-pointer items-center gap-1 rounded px-2 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-35 ${
              loopSelection
                ? 'bg-[#3B82F6]/20 text-[#60A5FA] ring-1 ring-[#3B82F6]/60'
                : 'text-[#94A3B8] hover:bg-[#1E242D] hover:text-white'
            }`}
          >
            <Repeat className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Loop</span>
          </button>

          <button
            type="button"
            disabled={!sourceUrl}
            onClick={onToggleMute}
            aria-pressed={!isMuted}
            aria-label={isMuted ? 'Unmute preview audio (currently OFF)' : 'Mute preview audio (currently ON)'}
            title={isMuted ? 'Audio OFF — click to unmute preview (M)' : 'Audio ON — click to mute preview (M)'}
            className={`inline-flex h-8 cursor-pointer items-center gap-1 rounded px-2 font-mono-tc text-[10px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-35 ${
              isMuted
                ? 'bg-[#EF4444]/15 text-[#FCA5A5] ring-1 ring-[#EF4444]/40 hover:bg-[#EF4444]/25'
                : 'bg-[#10B981]/15 text-[#34D399] ring-1 ring-[#10B981]/40 hover:bg-[#10B981]/25'
            }`}
          >
            {isMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
            <span>{isMuted ? 'OFF' : 'ON'}</span>
          </button>

          {sourceUrl && (
            <button
              type="button"
              onClick={onOpenFilePicker}
              title="Replace source video"
              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded border border-[#262E3A] bg-[#161A20] px-2 text-[11px] font-medium text-[#CBD5E1] transition hover:border-[#374354] hover:text-white"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">Replace</span>
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
