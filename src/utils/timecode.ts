import type { AspectCrop, CropRect, TrimRange } from '../types';

export const MIN_TRIM_DURATION_SEC = 0.1;

/**
 * Clamp a numeric value between min and max.
 */
export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (min > max) return min;
  return Math.min(Math.max(value, min), max);
}

/**
 * Normalize fps to a sane positive value.
 */
export function normalizeFps(fps: number): number {
  if (!Number.isFinite(fps) || fps <= 0) return 30;
  return clamp(fps, 1, 240);
}

/**
 * Format seconds into broadcast SMPTE non-drop timecode: HH:MM:SS:FF.
 */
export function formatTimecode(seconds: number, fps = 30): string {
  const safeFps = Math.max(1, Math.round(normalizeFps(fps)));
  const safeSeconds = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;

  // Convert to integer frame count to avoid rounding drift like 00:00:59:30
  const totalFrames = Math.round(safeSeconds * safeFps);
  const frames = totalFrames % safeFps;
  const totalWholeSeconds = Math.floor(totalFrames / safeFps);
  const secs = totalWholeSeconds % 60;
  const totalMinutes = Math.floor(totalWholeSeconds / 60);
  const mins = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);

  return [
    String(hours).padStart(2, '0'),
    String(mins).padStart(2, '0'),
    String(secs).padStart(2, '0'),
    String(frames).padStart(2, '0'),
  ].join(':');
}

/**
 * Format seconds into compact FFmpeg timestamp format: HH:MM:SS.mmm
 */
export function formatFfmpegTimestamp(seconds: number): string {
  const safeSeconds = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const totalMs = Math.round(safeSeconds * 1000);
  const ms = totalMs % 1000;
  const totalWholeSeconds = Math.floor(totalMs / 1000);
  const secs = totalWholeSeconds % 60;
  const totalMinutes = Math.floor(totalWholeSeconds / 60);
  const mins = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);

  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

/**
 * Format seconds into concise human duration like "4.2s" or "1:05.3".
 */
export function formatShortDuration(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  if (safe < 60) {
    return `${safe.toFixed(1)}s`;
  }
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const m = mins % 60;
    return `${hrs}:${String(m).padStart(2, '0')}:${String(Math.floor(rem)).padStart(2, '0')}`;
  }
  return `${mins}:${rem.toFixed(1).padStart(4, '0')}`;
}

/**
 * Parse SMPTE timecode strings ("HH:MM:SS:FF", "HH:MM:SS;FF", "MM:SS:FF", "MM:SS", or "SS.ms").
 * Returns null if the input is invalid.
 */
export function parseTimecode(input: string, fps = 30): number | null {
  const raw = input.trim();
  if (!raw) return null;

  const safeFps = Math.max(1, Math.round(normalizeFps(fps)));

  // Plain decimal seconds (e.g. "12.5" or "65")
  if (/^\d+(\.\d+)?$/.test(raw)) {
    const num = Number(raw);
    return Number.isFinite(num) && num >= 0 ? num : null;
  }

  // SMPTE HH:MM:SS:FF or HH:MM:SS;FF
  const smpte4 = raw.match(/^(\d{1,3}):([0-5]?\d):([0-5]?\d)[:;](\d{1,3})$/);
  if (smpte4) {
    const hours = Number(smpte4[1]);
    const minutes = Number(smpte4[2]);
    const seconds = Number(smpte4[3]);
    const frames = Number(smpte4[4]);
    if (frames >= safeFps) return null;
    return hours * 3600 + minutes * 60 + seconds + frames / safeFps;
  }

  // HH:MM:SS.mmm
  const hmsMs = raw.match(/^(\d{1,3}):([0-5]?\d):([0-5]?\d)(?:\.(\d{1,3}))$/);
  if (hmsMs) {
    const hours = Number(hmsMs[1]);
    const minutes = Number(hmsMs[2]);
    const seconds = Number(hmsMs[3]);
    const frac = Number(`0.${hmsMs[4]}`);
    return hours * 3600 + minutes * 60 + seconds + frac;
  }

  // MM:SS:FF
  const smpte3 = raw.match(/^(\d{1,2}):([0-5]?\d):(\d{1,3})$/);
  if (smpte3) {
    const minutes = Number(smpte3[1]);
    const seconds = Number(smpte3[2]);
    const frames = Number(smpte3[3]);
    if (frames >= safeFps) return null;
    return minutes * 60 + seconds + frames / safeFps;
  }

  // MM:SS or MM:SS.mmm
  const ms = raw.match(/^(\d{1,3}):([0-5]?\d)(?:\.(\d{1,3}))?$/);
  if (ms) {
    const minutes = Number(ms[1]);
    const seconds = Number(ms[2]);
    const frac = ms[3] ? Number(`0.${ms[3]}`) : 0;
    return minutes * 60 + seconds + frac;
  }

  return null;
}

/**
 * Clamp and order an In/Out trim range against video duration.
 * Guarantees 0 <= inTime < outTime <= duration (unless duration === 0).
 */
export function clampTrimRange(
  range: TrimRange,
  duration: number,
  minSpan = MIN_TRIM_DURATION_SEC,
): TrimRange {
  if (!Number.isFinite(duration) || duration <= 0) {
    return { inTime: 0, outTime: 0 };
  }

  const effectiveMinSpan = Math.min(Math.max(0.01, minSpan), duration);
  let inTime = clamp(range.inTime, 0, duration);
  let outTime = clamp(range.outTime, 0, duration);

  if (outTime < inTime) {
    const tmp = inTime;
    inTime = outTime;
    outTime = tmp;
  }

  if (outTime - inTime < effectiveMinSpan) {
    if (inTime + effectiveMinSpan <= duration) {
      outTime = inTime + effectiveMinSpan;
    } else {
      outTime = duration;
      inTime = Math.max(0, duration - effectiveMinSpan);
    }
  }

  return { inTime, outTime };
}

/**
 * Update just the In handle while respecting minimum clip span and bounds.
 */
export function setTrimIn(
  current: TrimRange,
  nextIn: number,
  duration: number,
  minSpan = MIN_TRIM_DURATION_SEC,
): TrimRange {
  if (!Number.isFinite(duration) || duration <= 0) {
    return { inTime: 0, outTime: 0 };
  }
  const effectiveMinSpan = Math.min(Math.max(0.01, minSpan), duration);
  const outTime = clamp(current.outTime, effectiveMinSpan, duration);
  const inTime = clamp(nextIn, 0, Math.max(0, outTime - effectiveMinSpan));
  return { inTime, outTime };
}

/**
 * Update just the Out handle while respecting minimum clip span and bounds.
 */
export function setTrimOut(
  current: TrimRange,
  nextOut: number,
  duration: number,
  minSpan = MIN_TRIM_DURATION_SEC,
): TrimRange {
  if (!Number.isFinite(duration) || duration <= 0) {
    return { inTime: 0, outTime: 0 };
  }
  const effectiveMinSpan = Math.min(Math.max(0.01, minSpan), duration);
  const inTime = clamp(current.inTime, 0, Math.max(0, duration - effectiveMinSpan));
  const outTime = clamp(nextOut, Math.min(duration, inTime + effectiveMinSpan), duration);
  return { inTime, outTime };
}

/**
 * Step playhead by delta frames (+1 / -1 / +10 / -10) clamped to [0, duration].
 */
export function stepFrame(
  currentTime: number,
  deltaFrames: number,
  fps: number,
  duration: number,
): number {
  const safeFps = normalizeFps(fps);
  const safeDuration = Number.isFinite(duration) ? Math.max(0, duration) : 0;
  const currentFrame = Math.round(clamp(currentTime, 0, safeDuration) * safeFps);
  const targetFrame = Math.max(0, currentFrame + deltaFrames);
  return clamp(targetFrame / safeFps, 0, safeDuration);
}

/**
 * Compute centered crop rectangle (in source video pixels) for a chosen aspect preset.
 * Always returns even width/height for codec compatibility.
 */
export function computeCropRect(
  sourceWidth: number,
  sourceHeight: number,
  aspect: AspectCrop,
): CropRect {
  const w = Math.max(2, Math.floor(sourceWidth));
  const h = Math.max(2, Math.floor(sourceHeight));

  if (aspect === 'original') {
    return { x: 0, y: 0, width: w, height: h };
  }

  const ratioMap: Record<Exclude<AspectCrop, 'original'>, number> = {
    '16:9': 16 / 9,
    '1:1': 1,
    '9:16': 9 / 16,
    '4:5': 4 / 5,
  };

  const targetRatio = ratioMap[aspect];
  const sourceRatio = w / h;

  let cropW = w;
  let cropH = h;

  if (sourceRatio > targetRatio) {
    cropH = h;
    cropW = Math.round(h * targetRatio);
  } else {
    cropW = w;
    cropH = Math.round(w / targetRatio);
  }

  // Ensure even dimensions for H.264/yuv420p
  cropW = Math.max(2, cropW - (cropW % 2));
  cropH = Math.max(2, cropH - (cropH % 2));

  const x = Math.max(0, Math.floor((w - cropW) / 2));
  const y = Math.max(0, Math.floor((h - cropH) / 2));

  return { x, y, width: cropW, height: cropH };
}
