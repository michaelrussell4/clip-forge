import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import type { AspectCrop, ExportResult, GifOptions, TrimRange } from '../types';
import { computeCropRect } from './timecode';

function waitForSeek(video: HTMLVideoElement, timeSec: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const clamped = Math.max(0, Math.min(timeSec, Math.max(0, video.duration - 0.001)));

    if (Math.abs(video.currentTime - clamped) < 0.002 && video.readyState >= 2) {
      resolve();
      return;
    }

    const timeoutId = window.setTimeout(() => {
      cleanup();
      resolve();
    }, 3000);

    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('Failed to seek video frame during GIF export.'));
    };
    const cleanup = () => {
      window.clearTimeout(timeoutId);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
    };

    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onError, { once: true });
    video.currentTime = clamped;
  });
}

function loadDetachedVideo(srcUrl: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.crossOrigin = 'anonymous';
    video.src = srcUrl;

    const cleanup = () => {
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('error', onError);
    };
    const onReady = () => {
      cleanup();
      resolve(video);
    };
    const onError = () => {
      cleanup();
      reject(new Error('Could not decode video stream for GIF export.'));
    };

    video.addEventListener('loadeddata', onReady, { once: true });
    video.addEventListener('error', onError, { once: true });
    video.load();
  });
}

export interface GifExportParams {
  sourceUrl: string;
  baseName: string;
  trim: TrimRange;
  crop: AspectCrop;
  options: GifOptions;
  onProgress?: (pct: number, status: string) => void;
  signal?: AbortSignal;
}

/**
 * Pure JS/TS GIF encoder using `gifenc` + Canvas frame sampling.
 * Zero WASM downloads, instant offline execution.
 */
export async function exportGif(params: GifExportParams): Promise<ExportResult> {
  const { sourceUrl, baseName, trim, crop, options, onProgress, signal } = params;
  const startTime = performance.now();

  onProgress?.(2, 'Preparing frame sampler…');
  const video = await loadDetachedVideo(sourceUrl);

  const srcWidth = video.videoWidth || 640;
  const srcHeight = video.videoHeight || 360;
  const cropRect = computeCropRect(srcWidth, srcHeight, crop);

  const maxWidth = Math.max(120, Math.min(1080, Math.round(options.maxWidth)));
  const scale = Math.min(1, maxWidth / cropRect.width);
  const outWidth = Math.max(2, Math.round(cropRect.width * scale));
  const outHeight = Math.max(2, Math.round(cropRect.height * scale));

  const fps = Math.max(5, Math.min(20, Math.round(options.fps)));
  const maxColors = Math.max(16, Math.min(256, Math.round(options.maxColors)));
  const durationSec = Math.max(0.1, trim.outTime - trim.inTime);
  const frameCount = Math.max(1, Math.min(300, Math.ceil(durationSec * fps)));
  const delayMs = Math.round(1000 / fps);

  const canvas = document.createElement('canvas');
  canvas.width = outWidth;
  canvas.height = outHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Could not create 2D canvas context for GIF encoding.');
  }

  const gif = GIFEncoder();

  try {
    for (let i = 0; i < frameCount; i++) {
      if (signal?.aborted) {
        throw new Error('GIF export cancelled.');
      }

      const t = trim.inTime + (i / fps);
      await waitForSeek(video, Math.min(t, trim.outTime));

      ctx.drawImage(
        video,
        cropRect.x,
        cropRect.y,
        cropRect.width,
        cropRect.height,
        0,
        0,
        outWidth,
        outHeight,
      );

      const imageData = ctx.getImageData(0, 0, outWidth, outHeight);
      const rgba = imageData.data;

      // Quantize palette per frame for crisp color fidelity on varied video clips
      const palette = quantize(rgba, maxColors, { format: 'rgb565' });
      const index = applyPalette(rgba, palette, 'rgb565');

      gif.writeFrame(index, outWidth, outHeight, {
        palette,
        delay: delayMs,
        repeat: options.loop ? 0 : -1,
      });

      const pct = Math.min(99, Math.round(((i + 1) / frameCount) * 96) + 2);
      onProgress?.(pct, `Encoding frame ${i + 1} / ${frameCount}…`);

      // Yield briefly to keep UI responsive during heavy encodes
      if (i % 2 === 0) {
        await new Promise((r) => window.setTimeout(r, 0));
      }
    }

    onProgress?.(99, 'Finalizing GIF stream…');
    gif.finish();
    const bytes = gif.bytes();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy], { type: 'image/gif' });
    const url = URL.createObjectURL(blob);

    onProgress?.(100, 'GIF ready');
    return {
      blob,
      url,
      filename: `${baseName}-${outWidth}w-${fps}fps.gif`,
      mimeType: 'image/gif',
      width: outWidth,
      height: outHeight,
      frameCount,
      durationSec,
      elapsedMs: Math.round(performance.now() - startTime),
    };
  } finally {
    video.src = '';
    video.load();
  }
}
