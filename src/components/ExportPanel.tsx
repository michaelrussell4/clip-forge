import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  Copy,
  Download,
  Film,
  Gauge,
  Loader2,
  Music,
  Scissors,
  Sparkles,
  VolumeX,
  Zap,
} from 'lucide-react';
import type {
  AspectCrop,
  ExportResult,
  ExportTab,
  GifOptions,
  TargetSizeOptions,
  TrimExportOptions,
  TrimFormat,
  TrimMode,
  TrimRange,
  VideoMeta,
} from '../types';
import { SIZE_PRESETS_MB, calculateTargetBitrate, formatBytes } from '../utils/bitrateCalc';
import { exportFitToTargetSize, exportTrimmedClip, isFfmpegLoaded } from '../utils/ffmpegService';
import { copyFrameToClipboard, grabVideoFrame, type FrameFormat } from '../utils/frameGrab';
import { exportGif } from '../utils/gifExport';
import { computeCropRect, formatShortDuration, formatTimecode } from '../utils/timecode';

interface ExportPanelProps {
  file: File | null;
  sourceUrl: string | null;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  meta: VideoMeta | null;
  trim: TrimRange;
  crop: AspectCrop;
  currentTime: number;
  activeTab: ExportTab;
  onChangeTab: (tab: ExportTab) => void;
}

const TABS: { id: ExportTab; label: string; badge?: string; icon: typeof Sparkles }[] = [
  { id: 'gif', label: 'GIF', badge: 'Instant', icon: Sparkles },
  { id: 'target-size', label: 'Fit Size', icon: Gauge },
  { id: 'trim', label: 'Trim', icon: Scissors },
  { id: 'frame', label: 'Frame', icon: Camera },
];

function stripExtension(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot > 0 ? filename.slice(0, dot) : filename;
}

function downloadResult(result: ExportResult): void {
  const a = document.createElement('a');
  a.href = result.url;
  a.download = result.filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function ExportPanel({
  file,
  sourceUrl,
  videoRef,
  meta,
  trim,
  crop,
  currentTime,
  activeTab,
  onChangeTab,
}: ExportPanelProps) {
  // GIF state
  const [gifOpts, setGifOpts] = useState<GifOptions>({
    fps: 12,
    maxWidth: 480,
    maxColors: 128,
    loop: true,
  });

  // Target size state
  const [sizeOpts, setSizeOpts] = useState<TargetSizeOptions>({
    targetMb: 8,
    includeAudio: true,
    audioKbps: 128,
  });
  const [customMbInput, setCustomMbInput] = useState('8');

  // Trim / Re-encode state
  const [trimOpts, setTrimOpts] = useState<TrimExportOptions>({
    format: 'mp4',
    mode: 'reencode',
    stripAudio: false,
    crf: 23,
  });

  // Frame Grab state
  const [frameFormat, setFrameFormat] = useState<FrameFormat>('png');
  const [frameQuality, setFrameQuality] = useState(0.92);
  const [copied, setCopied] = useState(false);

  // Job execution state
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusText, setStatusText] = useState('');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const trimDuration = Math.max(0.1, trim.outTime - trim.inTime);
  const baseName = meta ? stripExtension(meta.name) : 'clip';
  const cropRect = meta ? computeCropRect(meta.width, meta.height, crop) : null;

  const bitratePlan = useMemo(() => {
    return calculateTargetBitrate({
      targetSizeMb: sizeOpts.targetMb,
      durationSec: trimDuration,
      includeAudio: sizeOpts.includeAudio,
      preferredAudioKbps: sizeOpts.audioKbps,
      sourceWidth: cropRect?.width ?? meta?.width ?? 1920,
      sourceHeight: cropRect?.height ?? meta?.height ?? 1080,
    });
  }, [sizeOpts, trimDuration, cropRect?.width, cropRect?.height, meta?.width, meta?.height]);

  const setNewResult = (next: ExportResult) => {
    setResult((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return next;
    });
  };

  const resetFeedback = () => {
    setErrorText(null);
    setCopied(false);
  };

  const handleExportGif = async () => {
    if (!sourceUrl || !meta) return;
    resetFeedback();
    setBusy(true);
    setProgress(0);
    setStatusText('Starting instant GIF encoder…');
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const out = await exportGif({
        sourceUrl,
        baseName,
        trim,
        crop,
        options: gifOpts,
        signal: controller.signal,
        onProgress: (pct, msg) => {
          setProgress(pct);
          setStatusText(msg);
        },
      });
      setNewResult(out);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'GIF export failed.');
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  };

  const handleExportTargetSize = async () => {
    if (!file || !meta) return;
    resetFeedback();
    setBusy(true);
    setProgress(0);
    setStatusText(isFfmpegLoaded() ? 'Starting FFmpeg encode…' : 'Lazy-loading FFmpeg WASM core…');

    try {
      const out = await exportFitToTargetSize({
        file,
        baseName,
        trim,
        crop,
        sourceWidth: meta.width,
        sourceHeight: meta.height,
        options: sizeOpts,
        onProgress: (pct, msg) => {
          setProgress(pct);
          setStatusText(msg);
        },
      });
      setNewResult(out);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Compression failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportTrim = async () => {
    if (!file || !meta) return;
    resetFeedback();
    setBusy(true);
    setProgress(0);
    setStatusText(isFfmpegLoaded() ? 'Starting FFmpeg trim…' : 'Lazy-loading FFmpeg WASM core…');

    try {
      const out = await exportTrimmedClip({
        file,
        baseName,
        trim,
        crop,
        sourceWidth: meta.width,
        sourceHeight: meta.height,
        options: trimOpts,
        onProgress: (pct, msg) => {
          setProgress(pct);
          setStatusText(msg);
        },
      });
      setNewResult(out);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Trim export failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleGrabFrame = async () => {
    const video = videoRef.current;
    if (!video || !meta) return;
    resetFeedback();
    setBusy(true);
    setStatusText('Capturing full-resolution frame…');

    try {
      const out = await grabVideoFrame(video, {
        format: frameFormat,
        quality: frameQuality,
        crop,
        baseName,
        fps: meta.fps,
      });
      setNewResult(out);
      setStatusText(`Captured ${out.width}×${out.height} ${frameFormat.toUpperCase()}`);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Frame capture failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyFrame = async () => {
    if (!result || !result.mimeType.startsWith('image/')) return;
    try {
      await copyFrameToClipboard(result.blob);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Clipboard copy failed.');
    }
  };

  const gifEstimatedFrames = Math.min(300, Math.ceil(trimDuration * gifOpts.fps));
  const disabled = !meta || busy;

  return (
    <aside
      aria-label="Export inspector"
      className="nle-panel flex flex-col overflow-hidden rounded-lg"
    >
      {/* Inspector tabs */}
      <div
        role="tablist"
        aria-label="Export workflows"
        className="grid grid-cols-4 border-b border-[var(--border-subtle)] bg-[var(--bg-panel-alt)]/60 p-1"
      >
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                onChangeTab(tab.id);
                setErrorText(null);
              }}
              className={`flex cursor-pointer flex-col items-center justify-center gap-0.5 rounded-md px-1.5 py-2 text-[11px] font-semibold transition ${
                active
                  ? 'bg-[var(--bg-panel)] text-[var(--text-primary)] shadow-sm ring-1 ring-[var(--border-strong)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className={`h-3.5 w-3.5 ${active ? 'text-[#F59E0B]' : ''}`} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab body */}
      <div className="flex flex-1 flex-col gap-4 p-4">
        {/* Summary strip */}
        <div className="flex items-center justify-between rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 font-mono-tc text-[11px]">
          <span className="text-[var(--text-muted)]">Range</span>
          <span className="font-semibold">
            {meta ? (
              <>
                {formatShortDuration(trimDuration)}{' '}
                <span className="text-[var(--text-muted)]">
                  ({crop === 'original' ? `${meta.width}×${meta.height}` : `${crop} crop`})
                </span>
              </>
            ) : (
              'No clip loaded'
            )}
          </span>
        </div>

        {/* 1. GIF MAKER (gifenc instant offline) */}
        {activeTab === 'gif' && (
          <div className="flex flex-col gap-3.5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-sm font-semibold">Instant GIF Maker</h2>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Pure JS <code className="font-mono-tc">gifenc</code> — zero WASM wait
                </p>
              </div>
              <span className="inline-flex items-center gap-1 rounded bg-[#10B981]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#10B981]">
                <Zap className="h-3 w-3" />
                Offline
              </span>
            </div>

            <label className="flex flex-col gap-1.5 text-xs">
              <div className="flex justify-between">
                <span className="font-medium text-[var(--text-secondary)]">Frame Rate</span>
                <span className="font-mono-tc font-semibold">{gifOpts.fps} FPS</span>
              </div>
              <input
                type="range"
                min={5}
                max={20}
                step={1}
                value={gifOpts.fps}
                onChange={(e) => setGifOpts({ ...gifOpts, fps: Number(e.target.value) })}
                className="w-full cursor-pointer"
              />
            </label>

            <label className="flex flex-col gap-1.5 text-xs">
              <div className="flex justify-between">
                <span className="font-medium text-[var(--text-secondary)]">Max Width</span>
                <span className="font-mono-tc font-semibold">{gifOpts.maxWidth} px</span>
              </div>
              <input
                type="range"
                min={240}
                max={720}
                step={40}
                value={gifOpts.maxWidth}
                onChange={(e) => setGifOpts({ ...gifOpts, maxWidth: Number(e.target.value) })}
                className="w-full cursor-pointer"
              />
            </label>

            <label className="flex flex-col gap-1.5 text-xs">
              <div className="flex justify-between">
                <span className="font-medium text-[var(--text-secondary)]">Palette Colors</span>
                <span className="font-mono-tc font-semibold">{gifOpts.maxColors} colors</span>
              </div>
              <input
                type="range"
                min={32}
                max={256}
                step={32}
                value={gifOpts.maxColors}
                onChange={(e) => setGifOpts({ ...gifOpts, maxColors: Number(e.target.value) })}
                className="w-full cursor-pointer"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs">
              <span className="font-medium">Loop forever</span>
              <input
                type="checkbox"
                checked={gifOpts.loop}
                onChange={(e) => setGifOpts({ ...gifOpts, loop: e.target.checked })}
                className="h-4 w-4 cursor-pointer"
              />
            </label>

            <div className="flex justify-between font-mono-tc text-[11px] text-[var(--text-muted)]">
              <span>Sampled frames</span>
              <span>{meta ? `~${gifEstimatedFrames} frames` : '—'}</span>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                disabled={disabled}
                onClick={handleExportGif}
                className="inline-flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-md bg-[#F59E0B] px-3 py-2.5 text-xs font-bold text-[#0D0F12] transition hover:bg-[#FBBF24] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                {busy ? 'Encoding GIF…' : 'Export Animated GIF'}
              </button>
              {busy && abortRef.current && (
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="nle-btn-secondary cursor-pointer rounded-md px-3 text-xs font-semibold"
                >
                  Cancel
                </button>
              )}
            </div>
          </div>
        )}

        {/* 2. FIT UNDER TARGET SIZE */}
        {activeTab === 'target-size' && (
          <div className="flex flex-col gap-3.5">
            <div>
              <h2 className="font-display text-sm font-semibold">Fit Under Target Size</h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                Single-threaded FFmpeg WASM (no COOP/COEP needed)
              </p>
            </div>

            {/* Presets */}
            <div className="grid grid-cols-2 gap-1.5">
              {SIZE_PRESETS_MB.map((preset) => {
                const active = sizeOpts.targetMb === preset.value;
                return (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() => {
                      setSizeOpts({ ...sizeOpts, targetMb: preset.value });
                      setCustomMbInput(String(preset.value));
                    }}
                    className={`cursor-pointer rounded-md border px-2.5 py-2 text-left transition ${
                      active
                        ? 'border-[#3B82F6] bg-[#3B82F6]/12 text-[var(--accent-cobalt-text)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <div className="font-mono-tc text-xs font-bold">{preset.label}</div>
                    <div className="text-[10px] text-[var(--text-muted)]">{preset.note}</div>
                  </button>
                );
              })}
            </div>

            {/* Custom MB */}
            <label className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-[var(--text-secondary)]">Custom Target (MB)</span>
              <input
                type="number"
                min={0.5}
                max={500}
                step={0.5}
                value={customMbInput}
                onChange={(e) => {
                  setCustomMbInput(e.target.value);
                  const val = Number(e.target.value);
                  if (Number.isFinite(val) && val >= 0.5) {
                    setSizeOpts({ ...sizeOpts, targetMb: Math.min(500, val) });
                  }
                }}
                className="nle-input w-24 rounded-md px-2.5 py-1.5 text-right font-mono-tc text-xs font-semibold"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs">
              <span className="font-medium">Include audio track (AAC)</span>
              <input
                type="checkbox"
                checked={sizeOpts.includeAudio}
                onChange={(e) => setSizeOpts({ ...sizeOpts, includeAudio: e.target.checked })}
                className="h-4 w-4 cursor-pointer"
              />
            </label>

            {/* Calculated bitrate readout */}
            <div className="grid grid-cols-2 gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2.5 font-mono-tc text-[11px]">
              <div>
                <div className="text-[10px] text-[var(--text-muted)]">Video Bitrate</div>
                <div className="font-bold text-[var(--accent-amber-text)]">
                  {bitratePlan.videoBitrateKbps.toLocaleString()} kbps
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--text-muted)]">Audio Bitrate</div>
                <div className="font-bold">
                  {bitratePlan.audioBitrateKbps > 0 ? `${bitratePlan.audioBitrateKbps} kbps` : 'Muted'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--text-muted)]">Resolution Cap</div>
                <div className="font-bold">
                  {bitratePlan.recommendedResolution.width}×{bitratePlan.recommendedResolution.height}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--text-muted)]">Est. Output</div>
                <div className="font-bold">{formatBytes(bitratePlan.estimatedBytes)}</div>
              </div>
            </div>

            {bitratePlan.warnings.length > 0 && (
              <div className="flex gap-2 rounded-md border border-[#F59E0B]/40 bg-[#F59E0B]/10 p-2.5 text-[11px] text-[var(--accent-amber-text)]">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{bitratePlan.warnings[0]}</span>
              </div>
            )}

            <button
              type="button"
              disabled={disabled}
              onClick={handleExportTargetSize}
              className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-md bg-[#3B82F6] px-3 py-2.5 text-xs font-bold text-white transition hover:bg-[#2563EB] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Gauge className="h-4 w-4" />}
              {busy ? 'Compressing…' : `Compress to ≤ ${sizeOpts.targetMb} MB MP4`}
            </button>
          </div>
        )}

        {/* 3. TRIM / CONVERT / STRIP AUDIO */}
        {activeTab === 'trim' && (
          <div className="flex flex-col gap-3.5">
            <div>
              <h2 className="font-display text-sm font-semibold">Trim &amp; Convert</h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                Export MP4, WebM, mute audio, or extract MP3
              </p>
            </div>

            {/* Format selector */}
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'mp4', label: 'MP4', icon: Film },
                  { id: 'webm', label: 'WebM', icon: Film },
                  { id: 'mp3', label: 'MP3 Audio', icon: Music },
                ] as { id: TrimFormat; label: string; icon: typeof Film }[]
              ).map((fmt) => {
                const Icon = fmt.icon;
                const active = trimOpts.format === fmt.id;
                return (
                  <button
                    key={fmt.id}
                    type="button"
                    onClick={() => setTrimOpts({ ...trimOpts, format: fmt.id })}
                    className={`flex cursor-pointer flex-col items-center gap-1 rounded-md border py-2 text-[11px] font-semibold transition ${
                      active
                        ? 'border-[#3B82F6] bg-[#3B82F6]/12 text-[var(--accent-cobalt-text)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {fmt.label}
                  </button>
                );
              })}
            </div>

            {trimOpts.format !== 'mp3' && (
              <>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { id: 'reencode', label: 'Re-encode', note: 'Frame accurate' },
                      { id: 'copy', label: 'Stream Copy', note: 'Fastest, no crop' },
                    ] as { id: TrimMode; label: string; note: string }[]
                  ).map((mode) => {
                    const active = trimOpts.mode === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => setTrimOpts({ ...trimOpts, mode: mode.id })}
                        className={`cursor-pointer rounded-md border px-2.5 py-2 text-left transition ${
                          active
                            ? 'border-[#3B82F6] bg-[#3B82F6]/12 text-[var(--accent-cobalt-text)]'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[var(--border-strong)]'
                        }`}
                      >
                        <div className="text-xs font-semibold">{mode.label}</div>
                        <div className="text-[10px] text-[var(--text-muted)]">{mode.note}</div>
                      </button>
                    );
                  })}
                </div>

                {trimOpts.mode === 'reencode' && (
                  <label className="flex flex-col gap-1.5 text-xs">
                    <div className="flex justify-between">
                      <span className="font-medium text-[var(--text-secondary)]">
                        Quality (CRF — lower is sharper)
                      </span>
                      <span className="font-mono-tc font-semibold">CRF {trimOpts.crf}</span>
                    </div>
                    <input
                      type="range"
                      min={18}
                      max={34}
                      step={1}
                      value={trimOpts.crf}
                      onChange={(e) => setTrimOpts({ ...trimOpts, crf: Number(e.target.value) })}
                      className="w-full cursor-pointer"
                    />
                  </label>
                )}

                <label className="flex cursor-pointer items-center justify-between rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <VolumeX className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                    Strip / mute audio
                  </span>
                  <input
                    type="checkbox"
                    checked={trimOpts.stripAudio}
                    onChange={(e) => setTrimOpts({ ...trimOpts, stripAudio: e.target.checked })}
                    className="h-4 w-4 cursor-pointer"
                  />
                </label>

                {trimOpts.mode === 'copy' && crop !== 'original' && (
                  <p className="text-[11px] text-[var(--accent-amber-text)]">
                    Aspect crop ({crop}) is ignored in Stream Copy mode — switch to Re-encode to crop.
                  </p>
                )}
              </>
            )}

            <button
              type="button"
              disabled={disabled}
              onClick={handleExportTrim}
              className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-md bg-[#3B82F6] px-3 py-2.5 text-xs font-bold text-white transition hover:bg-[#2563EB] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Scissors className="h-4 w-4" />}
              {busy
                ? 'Exporting…'
                : trimOpts.format === 'mp3'
                  ? 'Extract Audio (MP3)'
                  : `Export ${trimOpts.format.toUpperCase()}${trimOpts.stripAudio ? ' (Muted)' : ''}`}
            </button>
          </div>
        )}

        {/* 4. FRAME GRABBER */}
        {activeTab === 'frame' && (
          <div className="flex flex-col gap-3.5">
            <div>
              <h2 className="font-display text-sm font-semibold">Full-Res Frame Grabber</h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                Capture exact still image at playhead
              </p>
            </div>

            <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 font-mono-tc text-xs">
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Playhead</span>
                <span className="font-bold text-[var(--accent-amber-text)]">
                  {formatTimecode(currentTime, meta?.fps ?? 30)}
                </span>
              </div>
              <div className="mt-1.5 flex justify-between">
                <span className="text-[var(--text-muted)]">Output Size</span>
                <span className="font-semibold">
                  {cropRect ? `${cropRect.width}×${cropRect.height} px` : '—'}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              {(['png', 'webp'] as FrameFormat[]).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setFrameFormat(fmt)}
                  className={`cursor-pointer rounded-md border py-2 font-mono-tc text-xs font-bold uppercase transition ${
                    frameFormat === fmt
                      ? 'border-[#3B82F6] bg-[#3B82F6]/12 text-[var(--accent-cobalt-text)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  {fmt}
                </button>
              ))}
            </div>

            {frameFormat === 'webp' && (
              <label className="flex flex-col gap-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="font-medium text-[var(--text-secondary)]">WebP Quality</span>
                  <span className="font-mono-tc font-semibold">
                    {Math.round(frameQuality * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={1}
                  step={0.02}
                  value={frameQuality}
                  onChange={(e) => setFrameQuality(Number(e.target.value))}
                  className="w-full cursor-pointer"
                />
              </label>
            )}

            <button
              type="button"
              disabled={disabled}
              onClick={handleGrabFrame}
              className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-md bg-[#F59E0B] px-3 py-2.5 text-xs font-bold text-[#0D0F12] transition hover:bg-[#FBBF24] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Camera className="h-4 w-4" />
              Capture {frameFormat.toUpperCase()} Frame
            </button>
          </div>
        )}

        {/* Progress / Status */}
        {(busy || progress > 0) && activeTab !== 'frame' && (
          <div className="space-y-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="truncate font-medium text-[var(--text-secondary)]">{statusText}</span>
              <span className="ml-2 shrink-0 font-mono-tc font-bold text-[var(--accent-amber-text)]">
                {progress}%
              </span>
            </div>
            <progress className="nle-progress" max={100} value={progress}>
              {progress}%
            </progress>
          </div>
        )}

        {/* Error banner */}
        {errorText && (
          <div className="flex gap-2 rounded-md border border-[#EF4444]/40 bg-[#EF4444]/10 p-2.5 text-[11px] text-[#EF4444]">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{errorText}</span>
          </div>
        )}

        {/* Output preview card */}
        {result && (
          <div className="mt-auto space-y-2.5 rounded-md border border-[#10B981]/40 bg-[var(--bg-input)] p-3">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#10B981]">
                <Check className="h-3.5 w-3.5" />
                Export Ready
              </span>
              <span className="font-mono-tc text-[11px] font-semibold">
                {formatBytes(result.blob.size)}
              </span>
            </div>

            {result.mimeType.startsWith('image/') && (
              <div className="preview-checker overflow-hidden rounded border border-[var(--border-subtle)]">
                <img
                  src={result.url}
                  alt={result.filename}
                  className="mx-auto block max-h-40 w-auto object-contain"
                />
              </div>
            )}

            {result.mimeType.startsWith('video/') && (
              <video
                src={result.url}
                controls
                muted
                playsInline
                className="max-h-40 w-full rounded bg-black"
              />
            )}

            {result.mimeType.startsWith('audio/') && (
              <audio src={result.url} controls className="w-full" />
            )}

            <div className="flex flex-wrap justify-between gap-1 font-mono-tc text-[10px] text-[var(--text-muted)]">
              <span className="truncate">{result.filename}</span>
              {result.width && result.height && (
                <span>
                  {result.width}×{result.height}
                </span>
              )}
              {result.elapsedMs !== undefined && <span>{(result.elapsedMs / 1000).toFixed(1)}s</span>}
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => downloadResult(result)}
                className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md bg-[#10B981] px-3 py-2 text-xs font-bold text-[#052E16] transition hover:bg-[#34D399]"
              >
                <Download className="h-3.5 w-3.5" />
                Download
              </button>

              {result.mimeType.startsWith('image/') && (
                <button
                  type="button"
                  onClick={handleCopyFrame}
                  className="nle-btn-secondary inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold"
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-[#10B981]" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
