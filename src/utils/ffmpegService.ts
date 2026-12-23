import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile, toBlobURL } from '@ffmpeg/util';
import type {
  AspectCrop,
  ExportResult,
  TargetSizeOptions,
  TrimExportOptions,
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

    if (options.includeAudio && plan.audioBitrateKbps > 0) {
      args.push('-c:a', 'aac', '-b:a', `${plan.audioBitrateKbps}k`, '-ac', '2');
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

    const args: string[] = [
      '-ss',
      formatFfmpegTimestamp(trim.inTime),
      '-t',
      durationSec.toFixed(3),
      '-i',
      inName,
    ];

    let mimeType = 'video/mp4';
    let outSuffix = 'trimmed';

    if (options.format === 'mp3') {
      // Extract audio track only
      args.push('-vn', '-c:a', 'libmp3lame', '-b:a', '192k', '-y', outName);
      mimeType = 'audio/mpeg';
      outSuffix = 'audio';
    } else if (options.mode === 'copy' && crop === 'original') {
      // Fast stream copy (note: container compatibility depends on source codecs)
      args.push('-c:v', 'copy');
      if (options.stripAudio) {
        args.push('-an');
        outSuffix = 'trimmed-muted';
      } else {
        args.push('-c:a', 'copy');
      }
      if (options.format === 'mp4') {
        args.push('-movflags', '+faststart');
        mimeType = 'video/mp4';
      } else {
        mimeType = 'video/webm';
      }
      args.push('-y', outName);
    } else if (options.format === 'mp4') {
      const cropFilter = buildCropFilter(crop, sourceWidth, sourceHeight);
      if (cropFilter) args.push('-vf', cropFilter);
      args.push(
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        String(Math.max(18, Math.min(35, Math.round(options.crf)))),
        '-pix_fmt',
        'yuv420p',
      );
      if (options.stripAudio) {
        args.push('-an');
        outSuffix = 'trimmed-muted';
      } else {
        args.push('-c:a', 'aac', '-b:a', '128k');
      }
      args.push('-movflags', '+faststart', '-y', outName);
      mimeType = 'video/mp4';
    } else {
      // WebM VP8/Vorbis (widely supported inside single-threaded ffmpeg.wasm and noticeably faster than VP9)
      const cropFilter = buildCropFilter(crop, sourceWidth, sourceHeight);
      if (cropFilter) args.push('-vf', cropFilter);
      args.push(
        '-c:v',
        'libvpx',
        '-b:v',
        '1800k',
        '-crf',
        String(Math.max(10, Math.min(40, Math.round(options.crf)))),
        '-deadline',
        'realtime',
        '-cpu-used',
        '5',
      );
      if (options.stripAudio) {
        args.push('-an');
        outSuffix = 'trimmed-muted';
      } else {
        args.push('-c:a', 'libvorbis', '-b:a', '128k');
      }
      args.push('-y', outName);
      mimeType = 'video/webm';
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
