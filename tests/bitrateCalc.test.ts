import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AUDIO_BITRATE_KBPS,
  MIN_AUDIO_BITRATE_KBPS,
  MIN_VIDEO_BITRATE_KBPS,
  calculateTargetBitrate,
  estimateTrimmedBytes,
  formatBytes,
  recommendResolution,
} from '../src/utils/bitrateCalc';

describe('calculateTargetBitrate', () => {
  it('calculates expected video bitrate with audio budget deduction', () => {
    const plan = calculateTargetBitrate({
      targetSizeMb: 8,
      durationSec: 30,
      includeAudio: true,
      preferredAudioKbps: 128,
      sourceWidth: 1920,
      sourceHeight: 1080,
    });

    const expectedBytes = 8 * 1024 * 1024;
    const expectedTotalKbps = Math.floor((expectedBytes * 8 * 0.96) / 30 / 1000);
    expect(plan.totalBitrateKbps).toBe(expectedTotalKbps);
    expect(plan.audioBitrateKbps).toBe(128);
    expect(plan.videoBitrateKbps).toBe(expectedTotalKbps - 128);
    expect(plan.clampedToFloor).toBe(false);
    expect(plan.exceedsTarget).toBe(false);
    expect(plan.estimatedBytes).toBeLessThanOrEqual(expectedBytes);
  });

  it('allocates full budget to video when audio is excluded', () => {
    const withAudio = calculateTargetBitrate({
      targetSizeMb: 10,
      durationSec: 20,
      includeAudio: true,
      preferredAudioKbps: DEFAULT_AUDIO_BITRATE_KBPS,
    });
    const noAudio = calculateTargetBitrate({
      targetSizeMb: 10,
      durationSec: 20,
      includeAudio: false,
    });

    expect(noAudio.audioBitrateKbps).toBe(0);
    expect(noAudio.videoBitrateKbps).toBe(withAudio.videoBitrateKbps + withAudio.audioBitrateKbps);
  });

  it('clamps impossibly tiny targets to the minimum video bitrate floor and warns', () => {
    const plan = calculateTargetBitrate({
      targetSizeMb: 0.2,
      durationSec: 120,
      includeAudio: true,
      sourceWidth: 1920,
      sourceHeight: 1080,
    });

    expect(plan.videoBitrateKbps).toBe(MIN_VIDEO_BITRATE_KBPS);
    expect(plan.audioBitrateKbps).toBe(MIN_AUDIO_BITRATE_KBPS);
    expect(plan.clampedToFloor).toBe(true);
    expect(plan.exceedsTarget).toBe(true);
    expect(plan.qualityTier).toBe('ultra-compressed');
    expect(plan.warnings.length).toBeGreaterThan(0);
  });

  it('scales audio bitrate down cleanly when total bitrate is tight', () => {
    const plan = calculateTargetBitrate({
      targetSizeMb: 1,
      durationSec: 20,
      includeAudio: true,
      preferredAudioKbps: 192,
    });

    // ~393 kbps total -> audio capped to <= 64 kbps
    expect(plan.audioBitrateKbps).toBeLessThanOrEqual(64);
    expect(plan.audioBitrateKbps).toBeGreaterThanOrEqual(MIN_AUDIO_BITRATE_KBPS);
    expect(plan.videoBitrateKbps).toBeGreaterThan(plan.audioBitrateKbps);
  });

  it('caps maximum bitrate for very short clips with large targets', () => {
    const plan = calculateTargetBitrate({
      targetSizeMb: 50,
      durationSec: 2,
      includeAudio: false,
    });

    expect(plan.videoBitrateKbps).toBeLessThanOrEqual(25000);
    expect(plan.qualityTier).toBe('crisp');
  });
});

describe('recommendResolution', () => {
  it('selects appropriate resolution tiers across bitrate thresholds', () => {
    expect(recommendResolution(5000, 1920, 1080).label).toBe('1080p');
    expect(recommendResolution(2000, 1920, 1080).label).toBe('720p');
    expect(recommendResolution(900, 1920, 1080).label).toBe('480p');
    expect(recommendResolution(450, 1920, 1080).label).toBe('360p');
    expect(recommendResolution(180, 1920, 1080).label).toBe('240p');
  });

  it('never upscales smaller source videos and keeps even dimensions', () => {
    const rec = recommendResolution(8000, 641, 361);
    expect(rec.width).toBe(640);
    expect(rec.height).toBe(360);
    expect(rec.width % 2).toBe(0);
    expect(rec.height % 2).toBe(0);
  });

  it('handles portrait videos without over-shrinking height', () => {
    const rec = recommendResolution(2200, 1080, 1920);
    expect(rec.label).toBe('720p');
    expect(rec.width).toBe(720);
    expect(rec.height).toBe(1280);
  });
});

describe('estimateTrimmedBytes and formatBytes', () => {
  it('estimates trimmed bytes proportionally', () => {
    expect(estimateTrimmedBytes(10_000_000, 20, 5)).toBe(2_500_000);
    expect(estimateTrimmedBytes(10_000_000, 0, 5)).toBe(0);
  });

  it('formats byte values cleanly', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(8 * 1024 * 1024)).toBe('8.00 MB');
  });
});
