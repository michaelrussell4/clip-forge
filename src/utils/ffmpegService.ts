import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile, toBlobURL } from '@ffmpeg/util';
import JSZip from 'jszip';
import type {
  AspectCrop,
  ExportResult,
  SplitFormat,
  SplitSegment,
  SplitSegmentResult,
  TargetSizeOptions,
  TrimExportOptions,
  TrimMode,
  TrimRange,
} from '../types';
import { calculateTargetBitrate } from './bitrateCalc';
import { computeCropRect, formatFfmpegTimestamp } from './timecode';

// Single-threaded @ffmpeg/core — NO SharedArrayBuffer / COOP/COEP headers required!
const FFMPEG_CORE_BASES = [
  'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm',
  'https://unpkg.com/@ffmpeg/core@0.12.10/dist/esm',
];

let ffmpegInstance: FFmpeg | null = null;
let loadPromise: Promise<FFmpeg> | null = null;
let progressHandler: ((pct: number, status: string) => void) | null = null;

function getFileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot === -1) return 'mp4';
  const ext = name.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, '');
  return ext || 'mp4';
}

function buildCropFilter(
  crop: AspectCrop,
  sourceWidth: number,
  sourceHeight: number,
): string | null {
  if (crop === 'original') return null;
  const r = computeCropRect(sourceWidth, sourceHeight, crop);
  return `crop=${r.width}:${r.height}:${r.x}:${r.y}`;
}

export function isFfmpegLoaded(): boolean {
  return ffmpegInstance?.loaded ?? false;
}

/**
 * Lazy-load single-threaded FFmpeg WASM core on demand.
 */
export async function ensureFfmpegLoaded(
  onProgress?: (pct: number, status: string) => void,
): Promise<FFmpeg> {
  if (ffmpegInstance?.loaded) return ffmpegInstance;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    const ffmpeg = new FFmpeg();

    ffmpeg.on('progress', ({ progress }) => {
      if (progressHandler) {
        const pct = Math.max(0, Math.min(99, Math.round(progress * 100)));
        progressHandler(pct, `Encoding… ${pct}%`);
      }
    });

    let lastError: unknown = null;
    for (let i = 0; i < FFMPEG_CORE_BASES.length; i++) {
      const baseURL = FFMPEG_CORE_BASES[i];
      try {
        onProgress?.(
          i === 0 ? 12 : 18,
          i === 0 ? 'Loading FFmpeg core (single-threaded)…' : 'Retrying FFmpeg core mirror…',
        );
        const coreURL = await toBlobURL(`${baseURL}/ffmpeg-core.js`, 'text/javascript');
        onProgress?.(35, 'Downloading FFmpeg WASM (~32 MB, cached by browser)…');
        const wasmURL = await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, 'application/wasm');
        onProgress?.(78, 'Initializing FFmpeg engine…');
        await ffmpeg.load({ coreURL, wasmURL });
        ffmpegInstance = ffmpeg;
        onProgress?.(100, 'FFmpeg ready');
        return ffmpeg;
      } catch (err) {
        lastError = err;
      }
    }

    loadPromise = null;
    throw new Error(
      `Failed to load FFmpeg WASM core from CDN. Check your connection and try again. (${
        lastError instanceof Error ? lastError.message : String(lastError)
      })`,
    );
  })();

  return loadPromise;
}

async function safeDelete(ffmpeg: FFmpeg, path: string): Promise<void> {
  try {
    await ffmpeg.deleteFile(path);
  } catch {
    // ignore missing file
  }
}

export interface TargetSizeExportParams {
  file: File;
  baseName: string;
  trim: TrimRange;
  crop: AspectCrop;
  sourceWidth: number;
  sourceHeight: number;
  options: TargetSizeOptions;
  onProgress?: (pct: number, status: string) => void;
}

/**
 * Compress & trim video to fit strictly under a target MB budget using calculated bitrates.
 */
export async function exportFitToTargetSize(
  params: TargetSizeExportParams,
): Promise<ExportResult> {
  const { file, baseName, trim, crop, sourceWidth, sourceHeight, options, onProgress } = params;
  const startTime = performance.now();
  const durationSec = Math.max(0.1, trim.outTime - trim.inTime);
  const cropRect = computeCropRect(sourceWidth, sourceHeight, crop);

  const plan = calculateTargetBitrate({
    targetSizeMb: options.targetMb,
    durationSec,
    includeAudio: options.includeAudio,
    preferredAudioKbps: options.audioKbps,
    sourceWidth: cropRect.width,
    sourceHeight: cropRect.height,
  });

  const ffmpeg = await ensureFfmpegLoaded((pct, status) => {
    onProgress?.(Math.round(pct * 0.25), status);
  });

  const inName = `input_fit_${Date.now()}.${getFileExtension(file.name)}`;
  const outName = `output_fit_${Date.now()}.mp4`;

  try {
    onProgress?.(28, 'Reading source media into FFmpeg memory…');
    await ffmpeg.writeFile(inName, await fetchFile(file));

    const filters: string[] = [];
    const cropFilter = buildCropFilter(crop, sourceWidth, sourceHeight);
    if (cropFilter) filters.push(cropFilter);

    const targetW = plan.recommendedResolution.width;
    const targetH = plan.recommendedResolution.height;
    if (targetW < cropRect.width || targetH < cropRect.height) {
      filters.push(`scale=${targetW}:${targetH}`);
    }

    const args: string[] = [
      '-ss',
      formatFfmpegTimestamp(trim.inTime),
      '-t',
      durationSec.toFixed(3),
      '-i',
      inName,
    ];

    if (filters.length > 0) {
      args.push('-vf', filters.join(','));
    }

    args.push(
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-pix_fmt',
      'yuv420p',
      '-b:v',
      `${plan.videoBitrateKbps}k`,
      '-maxrate',
      `${plan.maxrateKbps}k`,
      '-bufsize',
      `${plan.bufsizeKbps}k`,
    );

    args.push('-map', '0:v:0');
    if (options.includeAudio && plan.audioBitrateKbps > 0) {
      args.push('-map', '0:a?', '-c:a', 'aac', '-b:a', `${plan.audioBitrateKbps}k`, '-ac', '2');
    } else {
      args.push('-an');
    }

    args.push('-movflags', '+faststart', '-y', outName);

    progressHandler = (pct, status) => {
      onProgress?.(30 + Math.round(pct * 0.67), status);
    };

    const exitCode = await ffmpeg.exec(args);
    progressHandler = null;

    if (exitCode !== 0) {
      throw new Error(`FFmpeg exited with error code ${exitCode}. Try another clip or target size.`);
    }

    onProgress?.(98, 'Packaging MP4 output…');
    const data = await ffmpeg.readFile(outName);
    const bytes = data instanceof Uint8Array ? data : new TextEncoder().encode(data);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy], { type: 'video/mp4' });
    const url = URL.createObjectURL(blob);

    onProgress?.(100, 'Compressed MP4 ready');
    return {
      blob,
      url,
      filename: `${baseName}-${options.targetMb}mb.mp4`,
      mimeType: 'video/mp4',
      width: targetW,
      height: targetH,
      durationSec,
      elapsedMs: Math.round(performance.now() - startTime),
    };
  } finally {
    progressHandler = null;
    await safeDelete(ffmpeg, inName);
    await safeDelete(ffmpeg, outName);
  }
}

function buildVideoSegmentArgs(params: {
  inName: string;
  outName: string;
  startTime: number;
  durationSec: number;
  crop: AspectCrop;
  sourceWidth: number;
  sourceHeight: number;
  format: SplitFormat;
  encodeMode: TrimMode;
  stripAudio: boolean;
  crf: number;
}): { args: string[]; mimeType: string } {
  const {
    inName,
    outName,
    startTime,
    durationSec,
    crop,
    sourceWidth,
    sourceHeight,
    format,
    encodeMode,
    stripAudio,
    crf,
  } = params;

  const args: string[] = [
    '-ss',
    formatFfmpegTimestamp(startTime),
    '-t',
    durationSec.toFixed(3),
    '-i',
    inName,
    '-map',
    '0:v:0',
  ];

  let mimeType = format === 'mp4' ? 'video/mp4' : 'video/webm';

  if (encodeMode === 'copy' && crop === 'original') {
    args.push('-c:v', 'copy');
    if (stripAudio) {
      args.push('-an');
    } else {
      args.push('-map', '0:a?', '-c:a', 'copy');
    }
    if (format === 'mp4') {
      args.push('-movflags', '+faststart');
    }
    args.push('-y', outName);
    return { args, mimeType };
  }

  const cropFilter = buildCropFilter(crop, sourceWidth, sourceHeight);
  if (cropFilter) args.push('-vf', cropFilter);

  if (format === 'mp4') {
    args.push(
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      String(Math.max(18, Math.min(35, Math.round(crf)))),
      '-pix_fmt',
      'yuv420p',
    );
    if (stripAudio) {
      args.push('-an');
    } else {
      args.push('-map', '0:a?', '-c:a', 'aac', '-b:a', '128k');
    }
    args.push('-movflags', '+faststart', '-y', outName);
    mimeType = 'video/mp4';
  } else {
    // WebM VP8/Vorbis (widely supported inside single-threaded ffmpeg.wasm and faster than VP9)
    args.push(
      '-c:v',
      'libvpx',
      '-b:v',
      '1800k',
      '-crf',
      String(Math.max(10, Math.min(40, Math.round(crf)))),
      '-deadline',
      'realtime',
      '-cpu-used',
      '5',
    );
    if (stripAudio) {
      args.push('-an');
    } else {
      args.push('-map', '0:a?', '-c:a', 'libvorbis', '-b:a', '128k');
    }
    args.push('-y', outName);
    mimeType = 'video/webm';
  }

  return { args, mimeType };
}

export interface TrimExportParams {
  file: File;
  baseName: string;
  trim: TrimRange;
  crop: AspectCrop;
  sourceWidth: number;
  sourceHeight: number;
  options: TrimExportOptions;
  onProgress?: (pct: number, status: string) => void;
}

/**
 * Trim / convert clip to MP4, WebM, or extracted MP3 audio using single-threaded FFmpeg.
 */
export async function exportTrimmedClip(params: TrimExportParams): Promise<ExportResult> {
  const { file, baseName, trim, crop, sourceWidth, sourceHeight, options, onProgress } = params;
  const startTime = performance.now();
  const durationSec = Math.max(0.1, trim.outTime - trim.inTime);

  const ffmpeg = await ensureFfmpegLoaded((pct, status) => {
    onProgress?.(Math.round(pct * 0.25), status);
  });

  const inName = `input_trim_${Date.now()}.${getFileExtension(file.name)}`;
  const ext = options.format;
  const outName = `output_trim_${Date.now()}.${ext}`;

  try {
    onProgress?.(28, 'Reading source media into FFmpeg memory…');
    await ffmpeg.writeFile(inName, await fetchFile(file));

    let args: string[];
    let mimeType = 'video/mp4';
    let outSuffix = 'trimmed';

    if (options.format === 'mp3') {
      // Extract audio track only
      args = [
        '-ss',
        formatFfmpegTimestamp(trim.inTime),
        '-t',
        durationSec.toFixed(3),
        '-i',
        inName,
        '-vn',
        '-c:a',
        'libmp3lame',
        '-b:a',
        '192k',
        '-y',
        outName,
      ];
      mimeType = 'audio/mpeg';
      outSuffix = 'audio';
    } else {
      const built = buildVideoSegmentArgs({
        inName,
        outName,
        startTime: trim.inTime,
        durationSec,
        crop,
        sourceWidth,
        sourceHeight,
        format: options.format,
        encodeMode: options.mode,
        stripAudio: options.stripAudio,
        crf: options.crf,
      });
      args = built.args;
      mimeType = built.mimeType;
      if (options.stripAudio) outSuffix = 'trimmed-muted';
    }

    progressHandler = (pct, status) => {
      onProgress?.(30 + Math.round(pct * 0.67), status);
    };

    const exitCode = await ffmpeg.exec(args);
    progressHandler = null;

    if (exitCode !== 0) {
      throw new Error(
        options.mode === 'copy'
          ? `Stream copy failed (code ${exitCode}). Source codec may not match ${options.format.toUpperCase()} — switch to Re-encode.`
          : `FFmpeg exited with code ${exitCode}.`,
      );
    }

    onProgress?.(98, 'Packaging exported file…');
    const data = await ffmpeg.readFile(outName);
    const bytes = data instanceof Uint8Array ? data : new TextEncoder().encode(data);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy], { type: mimeType });
    const url = URL.createObjectURL(blob);

    const cropRect = computeCropRect(sourceWidth, sourceHeight, crop);
    onProgress?.(100, 'Export ready');
    return {
      blob,
      url,
      filename: `${baseName}-${outSuffix}.${ext}`,
      mimeType,
      width: options.format === 'mp3' ? undefined : cropRect.width,
      height: options.format === 'mp3' ? undefined : cropRect.height,
      durationSec,
      elapsedMs: Math.round(performance.now() - startTime),
    };
  } finally {
    progressHandler = null;
    await safeDelete(ffmpeg, inName);
    await safeDelete(ffmpeg, outName);
  }
}

export interface SplitExportParams {
  file: File;
  baseName: string;
  segments: SplitSegment[];
  crop: AspectCrop;
  sourceWidth: number;
  sourceHeight: number;
  format: SplitFormat;
  encodeMode: TrimMode;
  stripAudio: boolean;
  crf: number;
  onProgress?: (pct: number, status: string) => void;
}

/**
 * Split a source video into multiple segments in one FFmpeg session, writing the source file
 * into WASM memory once and iterating through each requested SplitSegment.
 */
export async function exportSplitSegments(
  params: SplitExportParams,
): Promise<SplitSegmentResult[]> {
  const {
    file,
    baseName,
    segments,
    crop,
    sourceWidth,
    sourceHeight,
    format,
    encodeMode,
    stripAudio,
    crf,
    onProgress,
  } = params;

  if (segments.length === 0) {
    throw new Error('No segments to export.');
  }

  const ffmpeg = await ensureFfmpegLoaded((pct, status) => {
    onProgress?.(Math.round(pct * 0.2), status);
  });

  const stamp = Date.now();
  const inName = `input_split_${stamp}.${getFileExtension(file.name)}`;
  const cropRect = computeCropRect(sourceWidth, sourceHeight, crop);
  const results: SplitSegmentResult[] = [];

  try {
    onProgress?.(22, 'Reading source media into FFmpeg memory…');
    await ffmpeg.writeFile(inName, await fetchFile(file));

    const totalParts = segments.length;
    const perPartSpan = 74 / totalParts;
    const padDigits = Math.max(2, String(totalParts).length);

    for (let i = 0; i < totalParts; i++) {
      const seg = segments[i];
      const durationSec = Math.max(0.05, seg.endTime - seg.startTime);
      const outName = `output_split_${stamp}_${seg.index}.${format}`;
      const basePct = 24 + i * perPartSpan;

      onProgress?.(
        Math.round(basePct),
        `Exporting part ${i + 1}/${totalParts} (${seg.label})…`,
      );

      const { args, mimeType } = buildVideoSegmentArgs({
        inName,
        outName,
        startTime: seg.startTime,
        durationSec,
        crop,
        sourceWidth,
        sourceHeight,
        format,
        encodeMode,
        stripAudio,
        crf,
      });

      progressHandler = (pct) => {
        const overall = Math.min(98, Math.round(basePct + (pct / 100) * perPartSpan));
        onProgress?.(overall, `Part ${i + 1}/${totalParts}: encoding… ${pct}%`);
      };

      const exitCode = await ffmpeg.exec(args);
      progressHandler = null;

      if (exitCode !== 0) {
        throw new Error(
          encodeMode === 'copy'
            ? `Stream copy failed on part ${seg.index} (code ${exitCode}). Switch to Re-encode.`
            : `FFmpeg exited with code ${exitCode} on part ${seg.index}.`,
        );
      }

      const data = await ffmpeg.readFile(outName);
      const bytes = data instanceof Uint8Array ? data : new TextEncoder().encode(data);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy], { type: mimeType });
      const url = URL.createObjectURL(blob);

      const suffix = stripAudio ? '-muted' : '';
      const idxStr = String(seg.index).padStart(padDigits, '0');
      results.push({
        segment: seg,
        blob,
        url,
        filename: `${baseName}-part-${idxStr}${suffix}.${format}`,
        mimeType,
        width: cropRect.width,
        height: cropRect.height,
      });

      await safeDelete(ffmpeg, outName);
    }

    onProgress?.(100, `Exported ${results.length} clips`);
    return results;
  } catch (err) {
    // Clean up any created URLs if a later segment fails
    for (const r of results) {
      URL.revokeObjectURL(r.url);
    }
    throw err;
  } finally {
    progressHandler = null;
    await safeDelete(ffmpeg, inName);
  }
}

/**
 * Bundle multiple exported split segment blobs into a single downloadable .zip archive.
 */
export async function bundleSegmentsAsZip(
  results: SplitSegmentResult[],
  baseName: string,
): Promise<{ blob: Blob; url: string; filename: string }> {
  const zip = new JSZip();
  for (const item of results) {
    zip.file(item.filename, item.blob);
  }
  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  return {
    blob,
    url,
    filename: `${baseName}-${results.length}-clips.zip`,
  };
}
