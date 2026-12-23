export const CONTAINER_OVERHEAD_RATIO = 0.04; // ~4% MP4/WebM muxing overhead
export const MIN_VIDEO_BITRATE_KBPS = 100;
export const MAX_VIDEO_BITRATE_KBPS = 25000;
export const MIN_AUDIO_BITRATE_KBPS = 32;
export const DEFAULT_AUDIO_BITRATE_KBPS = 128;

export interface BitrateInput {
  targetSizeMb: number;
  durationSec: number;
  includeAudio?: boolean;
  preferredAudioKbps?: number;
  sourceWidth?: number;
  sourceHeight?: number;
  overheadRatio?: number;
}

export interface ResolutionRecommendation {
  label: string;
  maxWidth: number;
  maxHeight: number;
  width: number;
  height: number;
}

export interface BitratePlan {
  targetSizeMb: number;
  targetBytes: number;
  usableBits: number;
  durationSec: number;
  totalBitrateKbps: number;
  videoBitrateKbps: number;
  audioBitrateKbps: number;
  maxrateKbps: number;
  bufsizeKbps: number;
  estimatedBytes: number;
  clampedToFloor: boolean;
  exceedsTarget: boolean;
  qualityTier: 'crisp' | 'balanced' | 'compact' | 'ultra-compressed';
  recommendedResolution: ResolutionRecommendation;
  warnings: string[];
}

export const SIZE_PRESETS_MB = [
  { label: '8 MB', note: 'Discord', value: 8 },
  { label: '10 MB', note: 'Slack / Chat', value: 10 },
  { label: '25 MB', note: 'Email', value: 25 },
  { label: '50 MB', note: 'High Quality', value: 50 },
] as const;

/**
 * Round a dimension down to the nearest even integer (minimum 2).
 */
function toEven(value: number): number {
  return Math.max(2, Math.floor(value / 2) * 2);
}

/**
 * Fit source dimensions inside a max bounding box preserving aspect ratio.
 */
function fitDimensions(
  sourceWidth: number,
  sourceHeight: number,
  maxWidth: number,
  maxHeight: number,
): { width: number; height: number } {
  const w = Math.max(2, sourceWidth);
  const h = Math.max(2, sourceHeight);
  const scale = Math.min(1, maxWidth / w, maxHeight / h);
  return {
    width: toEven(w * scale),
    height: toEven(h * scale),
  };
}

/**
 * Recommend an output resolution tier based on target video bitrate.
 */
export function recommendResolution(
  videoBitrateKbps: number,
  sourceWidth = 1920,
  sourceHeight = 1080,
): ResolutionRecommendation {
  let label: string;
  let maxWidth: number;
  let maxHeight: number;

  if (videoBitrateKbps >= 3500) {
    label = '1080p';
    maxWidth = 1920;
    maxHeight = 1080;
  } else if (videoBitrateKbps >= 1400) {
    label = '720p';
    maxWidth = 1280;
    maxHeight = 720;
  } else if (videoBitrateKbps >= 700) {
    label = '480p';
    maxWidth = 854;
    maxHeight = 480;
  } else if (videoBitrateKbps >= 320) {
    label = '360p';
    maxWidth = 640;
    maxHeight = 360;
  } else {
    label = '240p';
    maxWidth = 426;
    maxHeight = 240;
  }

  // Handle portrait sources gracefully by orienting the bounding box
  const isPortrait = sourceHeight > sourceWidth;
  const boundW = isPortrait ? maxHeight : maxWidth;
  const boundH = isPortrait ? maxWidth : maxHeight;
  const fitted = fitDimensions(sourceWidth, sourceHeight, boundW, boundH);

  return {
    label,
    maxWidth: boundW,
    maxHeight: boundH,
    width: fitted.width,
    height: fitted.height,
  };
}

/**
 * Calculate optimal video/audio bitrates and resolution cap to hit a target file size.
 * Uses binary MB (1 MiB = 1024 * 1024 bytes) so uploads never overshoot strict platform limits.
 */
export function calculateTargetBitrate(input: BitrateInput): BitratePlan {
  const safeTargetMb = Number.isFinite(input.targetSizeMb)
    ? Math.max(0.1, input.targetSizeMb)
    : 8;
  const safeDuration = Number.isFinite(input.durationSec)
    ? Math.max(0.1, input.durationSec)
    : 1;
  const includeAudio = input.includeAudio ?? true;
  const overheadRatio = Math.min(Math.max(input.overheadRatio ?? CONTAINER_OVERHEAD_RATIO, 0), 0.25);

  const targetBytes = Math.floor(safeTargetMb * 1024 * 1024);
  const usableBits = targetBytes * 8 * (1 - overheadRatio);
  const totalBitrateKbps = Math.floor(usableBits / safeDuration / 1000);

  const warnings: string[] = [];
  let audioBitrateKbps = 0;

  if (includeAudio) {
    const preferred = Math.max(MIN_AUDIO_BITRATE_KBPS, Math.round(input.preferredAudioKbps ?? DEFAULT_AUDIO_BITRATE_KBPS));
    if (totalBitrateKbps <= 180) {
      audioBitrateKbps = MIN_AUDIO_BITRATE_KBPS;
    } else if (totalBitrateKbps <= 450) {
      audioBitrateKbps = Math.min(preferred, 64);
    } else if (totalBitrateKbps <= 900) {
      audioBitrateKbps = Math.min(preferred, 96);
    } else {
      audioBitrateKbps = preferred;
    }
    // Keep audio budget under 35% of total bitrate when budget is tight
    const maxAudioShare = Math.floor(totalBitrateKbps * 0.35);
    if (audioBitrateKbps > maxAudioShare) {
      audioBitrateKbps = Math.max(MIN_AUDIO_BITRATE_KBPS, maxAudioShare);
    }
  }

  let rawVideoKbps = totalBitrateKbps - audioBitrateKbps;
  let clampedToFloor = false;

  if (rawVideoKbps < MIN_VIDEO_BITRATE_KBPS) {
    rawVideoKbps = MIN_VIDEO_BITRATE_KBPS;
    clampedToFloor = true;
    warnings.push(
      `Target size (${safeTargetMb} MB) is very tight for ${safeDuration.toFixed(1)}s. Clamped video to ${MIN_VIDEO_BITRATE_KBPS} kbps floor.`,
    );
  }

  const videoBitrateKbps = Math.min(MAX_VIDEO_BITRATE_KBPS, Math.floor(rawVideoKbps));
  const maxrateKbps = Math.max(videoBitrateKbps, Math.round(videoBitrateKbps * 1.15));
  const bufsizeKbps = Math.round(videoBitrateKbps * 2);

  const estimatedBits = (videoBitrateKbps + audioBitrateKbps) * 1000 * safeDuration;
  const estimatedBytes = Math.round((estimatedBits / 8) / (1 - overheadRatio));
  const exceedsTarget = estimatedBytes > targetBytes * 1.02;

  if (exceedsTarget) {
    warnings.push(
      'Estimated output exceeds target size. Trim the clip shorter, raise the MB budget, or strip audio.',
    );
  }

  let qualityTier: BitratePlan['qualityTier'];
  if (videoBitrateKbps >= 3000) qualityTier = 'crisp';
  else if (videoBitrateKbps >= 1200) qualityTier = 'balanced';
  else if (videoBitrateKbps >= 450) qualityTier = 'compact';
  else qualityTier = 'ultra-compressed';

  const recommendedResolution = recommendResolution(
    videoBitrateKbps,
    input.sourceWidth,
    input.sourceHeight,
  );

  return {
    targetSizeMb: safeTargetMb,
    targetBytes,
    usableBits,
    durationSec: safeDuration,
    totalBitrateKbps,
    videoBitrateKbps,
    audioBitrateKbps,
    maxrateKbps,
    bufsizeKbps,
    estimatedBytes,
    clampedToFloor,
    exceedsTarget,
    qualityTier,
    recommendedResolution,
    warnings,
  };
}

/**
 * Estimate byte size of a trimmed clip based on source size and duration ratio.
 */
export function estimateTrimmedBytes(
  sourceSizeBytes: number,
  sourceDurationSec: number,
  trimmedDurationSec: number,
): number {
  if (!Number.isFinite(sourceSizeBytes) || sourceSizeBytes <= 0) return 0;
  if (!Number.isFinite(sourceDurationSec) || sourceDurationSec <= 0) return 0;
  const ratio = Math.min(Math.max(trimmedDurationSec / sourceDurationSec, 0), 1);
  return Math.round(sourceSizeBytes * ratio);
}

/**
 * Format bytes to readable B / KB / MB / GB string.
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}
