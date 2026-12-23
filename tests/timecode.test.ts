import { describe, expect, it } from 'vitest';
import {
  clampTrimRange,
  computeCropRect,
  formatFfmpegTimestamp,
  formatShortDuration,
  formatTimecode,
  parseTimecode,
  setTrimIn,
  setTrimOut,
  stepFrame,
} from '../src/utils/timecode';

describe('formatTimecode', () => {
  it('formats SMPTE HH:MM:SS:FF accurately at 30fps', () => {
    expect(formatTimecode(0, 30)).toBe('00:00:00:00');
    expect(formatTimecode(65.4, 30)).toBe('00:01:05:12');
    expect(formatTimecode(3661.5, 30)).toBe('01:01:01:15');
  });

  it('rolls frame overflow over into the next second', () => {
    expect(formatTimecode(59.999, 30)).toBe('00:01:00:00');
  });

  it('supports 24fps and 60fps timebases', () => {
    expect(formatTimecode(1.5, 24)).toBe('00:00:01:12');
    expect(formatTimecode(2.25, 60)).toBe('00:00:02:15');
  });

  it('handles negative and non-finite inputs safely', () => {
    expect(formatTimecode(-5, 30)).toBe('00:00:00:00');
    expect(formatTimecode(Number.NaN, 30)).toBe('00:00:00:00');
  });
});

describe('parseTimecode', () => {
  it('parses SMPTE HH:MM:SS:FF strings', () => {
    const parsed = parseTimecode('00:01:05:12', 30);
    expect(parsed).toBeCloseTo(65.4, 5);
    expect(parseTimecode('00:00:10;15', 30)).toBeCloseTo(10.5, 5);
  });

  it('parses MM:SS, HH:MM:SS.mmm, and plain seconds', () => {
    expect(parseTimecode('01:30', 30)).toBe(90);
    expect(parseTimecode('00:02:05.250', 30)).toBeCloseTo(125.25, 5);
    expect(parseTimecode('42.5', 30)).toBeCloseTo(42.5, 5);
  });

  it('rejects out-of-range frames and malformed strings', () => {
    expect(parseTimecode('', 30)).toBeNull();
    expect(parseTimecode('00:00:01:35', 30)).toBeNull();
    expect(parseTimecode('00:75:00:00', 30)).toBeNull();
    expect(parseTimecode('not-a-timecode', 30)).toBeNull();
  });

  it('round-trips formatted SMPTE timecode accurately', () => {
    const tc = formatTimecode(128.7, 30);
    const parsed = parseTimecode(tc, 30);
    expect(parsed).not.toBeNull();
    expect(parsed!).toBeCloseTo(128.7, 2);
  });
});

describe('trim range clamping', () => {
  it('clamps In and Out within [0, duration] and swaps inverted handles', () => {
    expect(clampTrimRange({ inTime: -2, outTime: 20 }, 10)).toEqual({
      inTime: 0,
      outTime: 10,
    });
    expect(clampTrimRange({ inTime: 8, outTime: 2 }, 10)).toEqual({
      inTime: 2,
      outTime: 8,
    });
  });

  it('enforces minimum span when handles collide', () => {
    const nearEnd = clampTrimRange({ inTime: 9.98, outTime: 10 }, 10, 0.2);
    expect(nearEnd.outTime).toBeCloseTo(10, 5);
    expect(nearEnd.inTime).toBeCloseTo(9.8, 5);

    const movedIn = setTrimIn({ inTime: 2, outTime: 5 }, 4.99, 10, 0.2);
    expect(movedIn.inTime).toBeCloseTo(4.8, 5);
    expect(movedIn.outTime).toBeCloseTo(5, 5);

    const movedOut = setTrimOut({ inTime: 5, outTime: 8 }, 5.01, 10, 0.2);
    expect(movedOut.inTime).toBeCloseTo(5, 5);
    expect(movedOut.outTime).toBeCloseTo(5.2, 5);
  });

  it('returns zero range when duration is zero', () => {
    expect(clampTrimRange({ inTime: 1, outTime: 5 }, 0)).toEqual({
      inTime: 0,
      outTime: 0,
    });
  });
});

describe('frame stepping, crop, and helper formatters', () => {
  it('steps playhead accurately by frames and clamps to bounds', () => {
    expect(stepFrame(1.0, 1, 30, 5)).toBeCloseTo(31 / 30, 5);
    expect(stepFrame(0.01, -1, 30, 5)).toBe(0);
    expect(stepFrame(4.99, 5, 30, 5)).toBe(5);
  });

  it('formats FFmpeg timestamps and short durations', () => {
    expect(formatFfmpegTimestamp(65.25)).toBe('00:01:05.250');
    expect(formatShortDuration(4.23)).toBe('4.2s');
    expect(formatShortDuration(65.3)).toBe('1:05.3');
  });

  it('computes centered even crop rectangles for aspect presets', () => {
    expect(computeCropRect(1920, 1080, 'original')).toEqual({
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
    });
    const square = computeCropRect(1920, 1080, '1:1');
    expect(square).toEqual({ x: 420, y: 0, width: 1080, height: 1080 });
    const vertical = computeCropRect(1920, 1080, '9:16');
    expect(vertical.width % 2).toBe(0);
    expect(vertical.height % 2).toBe(0);
    expect(vertical.height).toBe(1080);
  });
});
