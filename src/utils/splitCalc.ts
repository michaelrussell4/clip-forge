import type { SplitSegment, TrimRange } from '../types';

export const DEFAULT_MIN_SPLIT_GAP_SEC = 0.25;
export const MIN_SEGMENT_RESIDUE_SEC = 0.05;

/**
 * Add a sorted unique split point strictly inside (trim.inTime + minGapSec, trim.outTime - minGapSec),
 * ignoring points within minGapSec of any existing split point.
 */
export function addSplitPoint(
  points: number[],
  time: number,
  trim: TrimRange,
  minGapSec = DEFAULT_MIN_SPLIT_GAP_SEC,
): number[] {
  if (!Number.isFinite(time) || !Number.isFinite(trim.inTime) || !Number.isFinite(trim.outTime)) {
    return [...points];
  }

  const gap = Math.max(0.01, Number.isFinite(minGapSec) ? minGapSec : DEFAULT_MIN_SPLIT_GAP_SEC);
  const minAllowed = trim.inTime + gap;
  const maxAllowed = trim.outTime - gap;

  if (maxAllowed < minAllowed || time <= minAllowed || time >= maxAllowed) {
    return [...points];
  }

  for (const existing of points) {
    if (Math.abs(existing - time) < gap) {
      return [...points];
    }
  }

  return [...points, time].sort((a, b) => a - b);
}

/**
 * Remove the split point at the given index, returning a new array.
 */
export function removeSplitPoint(points: number[], index: number): number[] {
  if (!Number.isInteger(index) || index < 0 || index >= points.length) {
    return [...points];
  }
  return points.filter((_, i) => i !== index);
}

function makeSegment(index: number, startTime: number, endTime: number): SplitSegment {
  const safeStart = Math.max(0, startTime);
  const safeEnd = Math.max(safeStart, endTime);
  return {
    index,
    startTime: safeStart,
    endTime: safeEnd,
    durationSec: safeEnd - safeStart,
    label: `Part ${index}`,
  };
}

/**
 * Build contiguous segments across [trim.inTime, trim.outTime] from user cut markers.
 */
export function buildSegmentsFromMarkers(trim: TrimRange, markers: number[]): SplitSegment[] {
  if (
    !Number.isFinite(trim.inTime) ||
    !Number.isFinite(trim.outTime) ||
    trim.outTime <= trim.inTime
  ) {
    return [];
  }

  const sortedValid = markers
    .filter((m) => Number.isFinite(m) && m > trim.inTime && m < trim.outTime)
    .sort((a, b) => a - b);

  // Dedupe markers that are nearly identical or leave tiny residue against trim boundaries
  const cuts: number[] = [];
  for (const m of sortedValid) {
    const prev = cuts.length > 0 ? cuts[cuts.length - 1] : trim.inTime;
    if (m - prev < MIN_SEGMENT_RESIDUE_SEC) continue;
    if (trim.outTime - m < MIN_SEGMENT_RESIDUE_SEC) continue;
    cuts.push(m);
  }

  const boundaries = [trim.inTime, ...cuts, trim.outTime];
  const segments: SplitSegment[] = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    segments.push(makeSegment(i + 1, boundaries[i], boundaries[i + 1]));
  }
  return segments;
}

/**
 * Split [trim.inTime, trim.outTime] into `count` equal parts (clamped to 2..20).
 */
export function buildEqualSegments(trim: TrimRange, count: number): SplitSegment[] {
  if (
    !Number.isFinite(trim.inTime) ||
    !Number.isFinite(trim.outTime) ||
    trim.outTime <= trim.inTime
  ) {
    return [];
  }

  const safeCount = Math.max(2, Math.min(20, Math.round(Number.isFinite(count) ? count : 2)));
  const total = trim.outTime - trim.inTime;
  const step = total / safeCount;
  const segments: SplitSegment[] = [];

  for (let i = 0; i < safeCount; i++) {
    const start = trim.inTime + i * step;
    const end = i === safeCount - 1 ? trim.outTime : trim.inTime + (i + 1) * step;
    segments.push(makeSegment(i + 1, start, end));
  }

  return segments;
}

/**
 * Split [trim.inTime, trim.outTime] into chunks of `intervalSec` seconds.
 * Handles the final remainder chunk cleanly and merges tiny (< 0.05s) float residue
 * into the previous segment.
 */
export function buildIntervalSegments(trim: TrimRange, intervalSec: number): SplitSegment[] {
  if (
    !Number.isFinite(trim.inTime) ||
    !Number.isFinite(trim.outTime) ||
    trim.outTime <= trim.inTime
  ) {
    return [];
  }

  const total = trim.outTime - trim.inTime;
  if (!Number.isFinite(intervalSec) || intervalSec <= 0 || intervalSec >= total) {
    return [makeSegment(1, trim.inTime, trim.outTime)];
  }

  const segments: SplitSegment[] = [];
  let cursor = trim.inTime;
  let index = 1;

  while (cursor < trim.outTime) {
    const remaining = trim.outTime - cursor;
    if (remaining < MIN_SEGMENT_RESIDUE_SEC && segments.length > 0) {
      const last = segments[segments.length - 1];
      segments[segments.length - 1] = makeSegment(last.index, last.startTime, trim.outTime);
      break;
    }

    const nextEnd = Math.min(trim.outTime, cursor + intervalSec);
    if (trim.outTime - nextEnd < MIN_SEGMENT_RESIDUE_SEC) {
      segments.push(makeSegment(index, cursor, trim.outTime));
      break;
    }

    segments.push(makeSegment(index, cursor, nextEnd));
    cursor = nextEnd;
    index += 1;
  }

  return segments;
}
