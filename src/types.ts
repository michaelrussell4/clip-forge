export type AspectCrop = 'original' | '16:9' | '1:1' | '9:16' | '4:5';

export type ExportTab = 'gif' | 'target-size' | 'trim' | 'split' | 'frame';

export type SplitMode = 'markers' | 'equal' | 'interval';
export type SplitFormat = 'mp4' | 'webm';

export interface SplitSegment {
  index: number;
  startTime: number;
  endTime: number;
  durationSec: number;
  label: string;
}

export interface SplitExportOptions {
  mode: SplitMode;
  format: SplitFormat;
  encodeMode: TrimMode;
  stripAudio: boolean;
  crf: number;
  equalCount: number;
  intervalSec: number;
}

export interface SplitSegmentResult {
  segment: SplitSegment;
  blob: Blob;
  url: string;
  filename: string;
  mimeType: string;
  width?: number;
  height?: number;
}

export interface VideoMeta {
  name: string;
  sizeBytes: number;
  width: number;
  height: number;
  duration: number;
  mimeType: string;
  fps: number;
  isDemo: boolean;
}

export interface TrimRange {
  inTime: number;
  outTime: number;
}

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GifOptions {
  fps: number;
  maxWidth: number;
  maxColors: number;
  loop: boolean;
}

export interface TargetSizeOptions {
  targetMb: number;
  includeAudio: boolean;
  audioKbps: number;
}

export type TrimFormat = 'mp4' | 'webm' | 'mp3';
export type TrimMode = 'reencode' | 'copy';

export interface TrimExportOptions {
  format: TrimFormat;
  mode: TrimMode;
  stripAudio: boolean;
  crf: number;
}

export interface ExportResult {
  blob: Blob;
  url: string;
  filename: string;
  mimeType: string;
  width?: number;
  height?: number;
  frameCount?: number;
  durationSec?: number;
  elapsedMs?: number;
}
