import { describe, expect, it } from 'vitest';
import {
  addSplitPoint,
  buildEqualSegments,
  buildIntervalSegments,
  buildSegmentsFromMarkers,
  removeSplitPoint,
} from '../src/utils/splitCalc';

describe('addSplitPoint & removeSplitPoint', () => {
  const trim = { inTime: 1, outTime: 11 };

  it('inserts valid split points in sorted order', () => {
    let pts = addSplitPoint([], 6, trim);
    pts = addSplitPoint(pts, 3, trim);
    pts = addSplitPoint(pts, 9, trim);
    expect(pts).toEqual([3, 6, 9]);
  });

  it('ignores points too close to trim boundaries', () => {
    expect(addSplitPoint([], 1.1, trim, 0.25)).toEqual([]);
    expect(addSplitPoint([], 10.9, trim, 0.25)).toEqual([]);
    expect(addSplitPoint([], 0, trim, 0.25)).toEqual([]);
    expect(addSplitPoint([], 12, trim, 0.25)).toEqual([]);
  });

  it('deduplicates points within minGapSec of existing markers', () => {
    const pts = addSplitPoint([5], 5.1, trim, 0.25);
    expect(pts).toEqual([5]);
    const pts2 = addSplitPoint([5], 4.85, trim, 0.25);
    expect(pts2).toEqual([5]);
    const pts3 = addSplitPoint([5], 5.3, trim, 0.25);
    expect(pts3).toEqual([5, 5.3]);
  });

  it('ignores non-finite inputs and handles out-of-range removals', () => {
    expect(addSplitPoint([4], Number.NaN, trim)).toEqual([4]);
    expect(removeSplitPoint([2, 5, 8], 1)).toEqual([2, 8]);
    expect(removeSplitPoint([2, 5, 8], -1)).toEqual([2, 5, 8]);
    expect(removeSplitPoint([2, 5, 8], 5)).toEqual([2, 5, 8]);
  });
});

describe('buildSegmentsFromMarkers', () => {
  it('returns one full segment when no markers are present', () => {
    const segs = buildSegmentsFromMarkers({ inTime: 2, outTime: 7 }, []);
    expect(segs).toEqual([
      { index: 1, startTime: 2, endTime: 7, durationSec: 5, label: 'Part 1' },
    ]);
  });

  it('builds sorted contiguous segments and filters out-of-bounds/duplicate markers', () => {
    const segs = buildSegmentsFromMarkers({ inTime: 1, outTime: 10 }, [7, 0.5, 4, 4.01, 10.2, 9.99]);
    expect(segs).toHaveLength(3);
    expect(segs[0]).toEqual({ index: 1, startTime: 1, endTime: 4, durationSec: 3, label: 'Part 1' });
    expect(segs[1]).toEqual({ index: 2, startTime: 4, endTime: 7, durationSec: 3, label: 'Part 2' });
    expect(segs[2]).toEqual({ index: 3, startTime: 7, endTime: 10, durationSec: 3, label: 'Part 3' });
  });

  it('returns empty array for invalid trim range', () => {
    expect(buildSegmentsFromMarkers({ inTime: 5, outTime: 5 }, [3])).toEqual([]);
  });
});

describe('buildEqualSegments', () => {
  it('splits range evenly and clamps count to [2, 20]', () => {
    const four = buildEqualSegments({ inTime: 0, outTime: 10 }, 4);
    expect(four).toHaveLength(4);
    expect(four.map((s) => s.durationSec)).toEqual([2.5, 2.5, 2.5, 2.5]);
    expect(four[3].endTime).toBe(10);

    expect(buildEqualSegments({ inTime: 0, outTime: 10 }, 1)).toHaveLength(2);
    expect(buildEqualSegments({ inTime: 0, outTime: 10 }, 99)).toHaveLength(20);
  });

  it('returns empty array for zero-duration trim', () => {
    expect(buildEqualSegments({ inTime: 2, outTime: 2 }, 3)).toEqual([]);
  });
});

describe('buildIntervalSegments', () => {
  it('chunks into fixed intervals with remainder segment', () => {
    const segs = buildIntervalSegments({ inTime: 0, outTime: 12 }, 5);
    expect(segs).toHaveLength(3);
    expect(segs[0].startTime).toBe(0);
    expect(segs[0].endTime).toBe(5);
    expect(segs[1].startTime).toBe(5);
    expect(segs[1].endTime).toBe(10);
    expect(segs[2].startTime).toBe(10);
    expect(segs[2].endTime).toBe(12);
    expect(segs[2].durationSec).toBe(2);
  });

  it('merges tiny float residue (< 0.05s) into the last segment', () => {
    const segs = buildIntervalSegments({ inTime: 0, outTime: 10.02 }, 5);
    expect(segs).toHaveLength(2);
    expect(segs[1].endTime).toBeCloseTo(10.02, 5);
    expect(segs[1].durationSec).toBeCloseTo(5.02, 5);
  });

  it('returns single full segment when interval exceeds trim duration or is non-positive', () => {
    expect(buildIntervalSegments({ inTime: 1, outTime: 4 }, 15)).toEqual([
      { index: 1, startTime: 1, endTime: 4, durationSec: 3, label: 'Part 1' },
    ]);
    expect(buildIntervalSegments({ inTime: 1, outTime: 4 }, 0)).toEqual([
      { index: 1, startTime: 1, endTime: 4, durationSec: 3, label: 'Part 1' },
    ]);
  });
});
