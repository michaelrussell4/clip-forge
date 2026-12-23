import { formatTimecode } from './timecode';

export interface DemoClipResult {
  file: File;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
}

const SMPTE_BARS = [
  '#C0C0C0',
  '#C0C000',
  '#00C0C0',
  '#00C000',
  '#C000C0',
  '#C00000',
  '#0000C0',
];

const LOWER_BARS = ['#0000C0', '#131313', '#C000C0', '#131313', '#00C0C0', '#131313', '#C0C0C0'];

function pickSupportedMimeType(): string {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
    'video/mp4',
  ];
  for (const type of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }
  return 'video/webm';
}

/**
 * Render a smooth 5-second broadcast test pattern + moving SMPTE timecode + bouncing badge
 * to a real video File using Canvas captureStream + MediaRecorder.
 */
export async function generateDemoClip(
  onProgress?: (pct: number) => void,
): Promise<DemoClipResult> {
  if (typeof document === 'undefined' || typeof MediaRecorder === 'undefined') {
    throw new Error('Demo clip generation requires MediaRecorder support in this browser.');
  }

  const width = 960;
  const height = 540;
  const fps = 30;
  const durationSec = 5;
  const durationMs = durationSec * 1000;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not acquire 2D canvas context.');
  }

  const mimeType = pickSupportedMimeType();
  const stream = canvas.captureStream(fps);

  // Build an audible, continuous 5-second synth chord pad + arpeggio + beat markers via Web Audio
  let audioCtx: AudioContext | null = null;
  let masterGain: GainNode | null = null;
  let stopTone = false;
  try {
    audioCtx = new AudioContext();
    const dest = audioCtx.createMediaStreamDestination();
    masterGain = audioCtx.createGain();
    masterGain.gain.value = 0.22;
    masterGain.connect(dest);

    for (const track of dest.stream.getAudioTracks()) {
      stream.addTrack(track);
    }
  } catch {
    audioCtx = null;
    masterGain = null;
  }

  const scheduleDemoAudio = () => {
    if (!audioCtx || !masterGain || stopTone) return;
    const ctxRef = audioCtx;
    const out = masterGain;
    const t0 = ctxRef.currentTime + 0.03;

    // 1. Continuous warm chord pad across the full 5s (Cmaj7 -> Am7 -> Fmaj7 -> G6)
    const chords = [
      { start: 0.0, dur: 1.35, freqs: [130.81, 196.0, 246.94, 329.63] },
      { start: 1.25, dur: 1.35, freqs: [110.0, 164.81, 196.0, 261.63] },
      { start: 2.5, dur: 1.35, freqs: [174.61, 220.0, 261.63, 329.63] },
      { start: 3.75, dur: 1.35, freqs: [196.0, 246.94, 293.66, 329.63] },
    ];

    for (const chord of chords) {
      for (const freq of chord.freqs) {
        const osc = ctxRef.createOscillator();
        const env = ctxRef.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, t0 + chord.start);
        env.gain.setValueAtTime(0.001, t0 + chord.start);
        env.gain.linearRampToValueAtTime(0.16, t0 + chord.start + 0.14);
        env.gain.setValueAtTime(0.14, t0 + chord.start + chord.dur - 0.18);
        env.gain.exponentialRampToValueAtTime(0.001, t0 + chord.start + chord.dur);
        osc.connect(env);
        env.connect(out);
        osc.start(t0 + chord.start);
        osc.stop(t0 + chord.start + chord.dur + 0.02);
      }
    }

    // 2. Warm arpeggiated notes every 0.25s across the entire 5 seconds
    const arpNotes = [
      261.63, 329.63, 392.0, 493.88, 523.25,
      440.0, 392.0, 329.63, 349.23, 440.0,
      523.25, 659.25, 587.33, 493.88, 392.0,
      440.0, 493.88, 587.33, 659.25, 783.99,
    ];
    for (let i = 0; i < arpNotes.length; i++) {
      const when = t0 + i * 0.25;
      if (when >= t0 + durationSec) break;
      const osc = ctxRef.createOscillator();
      const env = ctxRef.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(arpNotes[i], when);
      env.gain.setValueAtTime(0.001, when);
      env.gain.exponentialRampToValueAtTime(0.32, when + 0.015);
      env.gain.exponentialRampToValueAtTime(0.001, when + 0.24);
      osc.connect(env);
      env.connect(out);
      osc.start(when);
      osc.stop(when + 0.26);
    }

    // 3. Crisp broadcast second beat markers
    for (let s = 0; s < durationSec; s++) {
      const when = t0 + s;
      const len = s === 0 ? 0.14 : 0.09;
      const osc = ctxRef.createOscillator();
      const env = ctxRef.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(s === 0 ? 880 : 587.33, when);
      env.gain.setValueAtTime(0.001, when);
      env.gain.exponentialRampToValueAtTime(0.45, when + 0.01);
      env.gain.exponentialRampToValueAtTime(0.001, when + len);
      osc.connect(env);
      env.connect(out);
      osc.start(when);
      osc.stop(when + len + 0.02);
    }
  };

  const chunks: BlobPart[] = [];
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: 2_800_000,
    audioBitsPerSecond: 96_000,
  });

  const finished = new Promise<Blob>((resolve, reject) => {
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };
    recorder.onerror = () => {
      reject(new Error('MediaRecorder encountered an error generating the demo clip.'));
    };
    recorder.onstop = () => {
      const baseType = mimeType.split(';')[0] || 'video/webm';
      resolve(new Blob(chunks, { type: baseType }));
    };
  });

  // Bouncing badge physics
  let bx = 140;
  let by = 180;
  let vx = 230; // px/sec
  let vy = 165;
  const badgeW = 148;
  const badgeH = 54;

  const drawFrame = (elapsedMs: number, deltaSec: number) => {
    const t = Math.min(elapsedMs / 1000, durationSec);
    const phase = t / durationSec;

    // 1. Broadcast SMPTE color bars background (subtle dimmed studio treatment)
    const barW = width / SMPTE_BARS.length;
    ctx.fillStyle = '#0D0F12';
    ctx.fillRect(0, 0, width, height);

    SMPTE_BARS.forEach((color, idx) => {
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.28;
      ctx.fillRect(idx * barW, 0, Math.ceil(barW), height * 0.68);
    });
    ctx.globalAlpha = 1;

    LOWER_BARS.forEach((color, idx) => {
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.35;
      ctx.fillRect(idx * barW, height * 0.68, Math.ceil(barW), height * 0.1);
    });
    ctx.globalAlpha = 1;

    // 2. Dark obsidian technical grid overlay
    ctx.fillStyle = 'rgba(13, 15, 18, 0.56)';
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= width; x += 60) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = 0; y <= height; y += 60) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    // 3. Action-safe / title-safe broadcast frame guides
    ctx.strokeStyle = 'rgba(59, 130, 246, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([8, 6]);
    ctx.strokeRect(48, 27, width - 96, height - 54);
    ctx.setLineDash([]);

    // Moving cobalt sweep bar along top for clear visual motion
    const sweepX = ((t * 360) % (width + 160)) - 160;
    const sweepGrad = ctx.createLinearGradient(sweepX, 0, sweepX + 160, 0);
    sweepGrad.addColorStop(0, 'rgba(59, 130, 246, 0)');
    sweepGrad.addColorStop(0.5, 'rgba(59, 130, 246, 0.95)');
    sweepGrad.addColorStop(1, 'rgba(59, 130, 246, 0)');
    ctx.fillStyle = sweepGrad;
    ctx.fillRect(0, 0, width, 6);

    // 4. Center circular broadcast radar / motion ring
    const cx = width / 2;
    const cy = height / 2 - 24;
    const radius = 112;

    ctx.save();
    ctx.translate(cx, cy);

    ctx.strokeStyle = 'rgba(241, 245, 249, 0.16)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.stroke();

    // Sweeping amber arc
    const startAngle = -Math.PI / 2;
    const sweepAngle = phase * Math.PI * 2;
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, 0, radius, startAngle, startAngle + sweepAngle);
    ctx.stroke();

    // Rotating tick needle
    const needleAngle = startAngle + sweepAngle;
    ctx.strokeStyle = '#3B82F6';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(needleAngle) * (radius - 10), Math.sin(needleAngle) * (radius - 10));
    ctx.stroke();

    // Hue-cycling orb riding the ring
    const hue = Math.round((t * 72) % 360);
    ctx.fillStyle = `hsl(${hue} 85% 60%)`;
    ctx.beginPath();
    ctx.arc(Math.cos(needleAngle) * radius, Math.sin(needleAngle) * radius, 10, 0, Math.PI * 2);
    ctx.fill();

    // Inner crosshair
    ctx.strokeStyle = 'rgba(241, 245, 249, 0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-16, 0);
    ctx.lineTo(16, 0);
    ctx.moveTo(0, -16);
    ctx.lineTo(0, 16);
    ctx.stroke();
    ctx.restore();

    // 5. Update and draw bouncing colorful badge
    bx += vx * deltaSec;
    by += vy * deltaSec;
    const padX = 28;
    const padTop = 64;
    const padBottom = height - 118;
    if (bx < padX) {
      bx = padX;
      vx = Math.abs(vx);
    } else if (bx + badgeW > width - padX) {
      bx = width - padX - badgeW;
      vx = -Math.abs(vx);
    }
    if (by < padTop) {
      by = padTop;
      vy = Math.abs(vy);
    } else if (by + badgeH > padBottom) {
      by = padBottom - badgeH;
      vy = -Math.abs(vy);
    }

    const badgeHue = Math.round((200 + t * 90) % 360);
    ctx.fillStyle = `hsl(${badgeHue} 82% 52%)`;
    ctx.beginPath();
    ctx.roundRect(bx, by, badgeW, badgeH, 10);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#0D0F12';
    ctx.font = '700 18px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`FRM ${String(Math.floor(t * fps)).padStart(3, '0')}`, bx + badgeW / 2, by + badgeH / 2);

    // 6. Header label + live SMPTE timecode HUD
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#F59E0B';
    ctx.fillRect(28, 24, 10, 10);
    ctx.fillStyle = '#F1F5F9';
    ctx.font = '700 18px "Space Grotesk", system-ui, sans-serif';
    ctx.fillText('CLIPFORGE TEST SIGNAL', 48, 19);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#94A3B8';
    ctx.font = '500 14px "JetBrains Mono", monospace';
    ctx.fillText('960×540 • 30 FPS • DEMO', width - 28, 21);

    // Bottom SMPTE timecode panel
    const panelW = 360;
    const panelH = 66;
    const panelX = (width - panelW) / 2;
    const panelY = height - 92;
    ctx.fillStyle = 'rgba(9, 11, 14, 0.92)';
    ctx.beginPath();
    ctx.roundRect(panelX, panelY, panelW, panelH, 10);
    ctx.fill();
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#FBBF24';
    ctx.font = '700 34px "JetBrains Mono", monospace';
    ctx.fillText(formatTimecode(t, fps), width / 2, panelY + panelH / 2 + 1);

    // Bottom timeline progress strip
    ctx.fillStyle = 'rgba(148, 163, 184, 0.2)';
    ctx.fillRect(28, height - 16, width - 56, 4);
    ctx.fillStyle = '#F59E0B';
    ctx.fillRect(28, height - 16, (width - 56) * phase, 4);
  };

  drawFrame(0, 0);
  recorder.start(120);

  if (audioCtx) {
    try {
      await audioCtx.resume();
    } catch {
      // ignore resume errors in restricted contexts
    }
    scheduleDemoAudio();
  }

  const startTs = performance.now();
  let lastTs = startTs;

  await new Promise<void>((resolve) => {
    const tick = (now: number) => {
      const elapsed = now - startTs;
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;

      drawFrame(elapsed, dt);
      onProgress?.(Math.min(100, Math.round((elapsed / durationMs) * 100)));

      if (elapsed >= durationMs) {
        resolve();
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  stopTone = true;
  recorder.stop();
  const blob = await finished;

  // Clean up tracks and audio context
  stream.getTracks().forEach((track) => track.stop());
  if (audioCtx) {
    audioCtx.close().catch(() => {});
  }

  onProgress?.(100);
  const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
  const file = new File([blob], `clipforge-demo-5s.${ext}`, {
    type: blob.type || 'video/webm',
  });

  return {
    file,
    durationSec,
    width,
    height,
    fps,
  };
}
