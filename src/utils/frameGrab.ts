import type { AspectCrop, ExportResult } from '../types';
import { computeCropRect, formatTimecode } from './timecode';

export type FrameFormat = 'png' | 'webp';

export interface FrameGrabOptions {
  format: FrameFormat;
  quality: number; // 0.5 - 1.0 (for webp)
  crop: AspectCrop;
  baseName: string;
  fps: number;
}

/**
 * Capture a full-resolution still frame from the live HTMLVideoElement.
 */
export async function grabVideoFrame(
  video: HTMLVideoElement,
  options: FrameGrabOptions,
): Promise<ExportResult> {
  const srcWidth = video.videoWidth;
  const srcHeight = video.videoHeight;
  if (!srcWidth || !srcHeight) {
    throw new Error('Video dimensions are not available yet.');
  }

  const cropRect = computeCropRect(srcWidth, srcHeight, options.crop);
  const canvas = document.createElement('canvas');
  canvas.width = cropRect.width;
  canvas.height = cropRect.height;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not create canvas context for frame capture.');
  }

  ctx.drawImage(
    video,
    cropRect.x,
    cropRect.y,
    cropRect.width,
    cropRect.height,
    0,
    0,
    cropRect.width,
    cropRect.height,
  );

  const mimeType = options.format === 'webp' ? 'image/webp' : 'image/png';
  const quality = options.format === 'webp' ? Math.min(1, Math.max(0.5, options.quality)) : undefined;

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error(`Failed to encode frame as ${options.format.toUpperCase()}.`));
      },
      mimeType,
      quality,
    );
  });

  const tcSlug = formatTimecode(video.currentTime, options.fps).replace(/:/g, '-');
  const url = URL.createObjectURL(blob);

  return {
    blob,
    url,
    filename: `${options.baseName}-frame-${tcSlug}.${options.format}`,
    mimeType,
    width: cropRect.width,
    height: cropRect.height,
  };
}

/**
 * Copy an image blob to clipboard (always converts to PNG for wide browser support).
 */
export async function copyFrameToClipboard(blob: Blob): Promise<void> {
  if (!navigator.clipboard || typeof ClipboardItem === 'undefined') {
    throw new Error('Clipboard image copy is not supported in this browser.');
  }

  let pngBlob = blob;
  if (blob.type !== 'image/png') {
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not convert frame to PNG for clipboard.');
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    pngBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG conversion failed.'))), 'image/png');
    });
  }

  await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
}

/**
 * Extract an evenly-spaced filmstrip of tiny thumbnails for the timeline background.
 */
export async function extractTimelineThumbnails(
  sourceUrl: string,
  duration: number,
  count = 10,
): Promise<string[]> {
  if (!Number.isFinite(duration) || duration <= 0) return [];

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.crossOrigin = 'anonymous';
  video.src = sourceUrl;

  await new Promise<void>((resolve, reject) => {
    const onReady = () => {
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('error', onErr);
      resolve();
    };
    const onErr = () => {
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('error', onErr);
      reject(new Error('Thumb extract failed'));
    };
    video.addEventListener('loadeddata', onReady, { once: true });
    video.addEventListener('error', onErr, { once: true });
    video.load();
  });

  const thumbH = 64;
  const aspect = (video.videoWidth || 16) / (video.videoHeight || 9);
  const thumbW = Math.max(48, Math.min(160, Math.round(thumbH * aspect)));

  const canvas = document.createElement('canvas');
  canvas.width = thumbW;
  canvas.height = thumbH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return [];

  const urls: string[] = [];
  for (let i = 0; i < count; i++) {
    const t = ((i + 0.5) / count) * duration;
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(resolve, 1200);
      const onSeeked = () => {
        window.clearTimeout(timer);
        resolve();
      };
      video.addEventListener('seeked', onSeeked, { once: true });
      video.currentTime = Math.min(Math.max(0, t), Math.max(0, duration - 0.01));
    });
    ctx.drawImage(video, 0, 0, thumbW, thumbH);
    urls.push(canvas.toDataURL('image/jpeg', 0.62));
  }

  video.src = '';
  video.load();
  return urls;
}
