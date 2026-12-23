import { useCallback, useEffect, useRef, useState } from 'react';
import { ExportPanel } from './components/ExportPanel';
import { Header } from './components/Header';
import { Monitor } from './components/Monitor';
import { ShortcutsDialog } from './components/ShortcutsDialog';
import { Timeline } from './components/Timeline';
import type { AspectCrop, ExportTab, SplitSegment, TrimRange, VideoMeta } from './types';
import { generateDemoClip } from './utils/demoClip';
import { extractTimelineThumbnails } from './utils/frameGrab';
import { addSplitPoint, removeSplitPoint } from './utils/splitCalc';
import { clamp, setTrimIn, setTrimOut, stepFrame } from './utils/timecode';

function getStoredScheme(): 'light' | 'dark' | null {
  try {
    const val = localStorage.getItem('color-scheme');
    if (val === 'light' || val === 'dark') return val;
  } catch {
    // ignore storage errors
  }
  return null;
}

function setMetaScheme(value: 'light dark' | 'light' | 'dark') {
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) {
    meta.setAttribute('content', value);
  }
}

export default function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const pendingDurationRef = useRef<number | null>(null);
  const pendingFpsRef = useRef<number | null>(null);
  const pendingIsDemoRef = useRef(false);

  const [file, setFile] = useState<File | null>(null);
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [meta, setMeta] = useState<VideoMeta | null>(null);
  const [trim, setTrim] = useState<TrimRange>({ inTime: 0, outTime: 0 });
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [loopSelection, setLoopSelection] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [crop, setCrop] = useState<AspectCrop>('original');
  const [activeTab, setActiveTab] = useState<ExportTab>('gif');
  const [splitPoints, setSplitPoints] = useState<number[]>([]);
  const [thumbnails, setThumbnails] = useState<string[]>([]);
  const [demoGenerating, setDemoGenerating] = useState(false);
  const [demoProgress, setDemoProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  // Sync theme changes from other tabs (MWG two-state toggle pattern)
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'color-scheme') {
        const val = e.newValue === 'light' || e.newValue === 'dark' ? e.newValue : 'light dark';
        setMetaScheme(val);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const handleToggleTheme = useCallback(() => {
    const stored = getStoredScheme();
    const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const renderedDark = stored ? stored === 'dark' : systemDark;
    const target: 'light' | 'dark' = renderedDark ? 'light' : 'dark';
    const systemScheme: 'light' | 'dark' = systemDark ? 'dark' : 'light';

    try {
      if (target === systemScheme) {
        localStorage.removeItem('color-scheme');
        setMetaScheme('light dark');
      } else {
        localStorage.setItem('color-scheme', target);
        setMetaScheme(target);
      }
    } catch {
      setMetaScheme(target);
    }
  }, []);

  // Revoke object URL on unmount or replacement
  useEffect(() => {
    return () => {
      if (sourceUrl) URL.revokeObjectURL(sourceUrl);
    };
  }, [sourceUrl]);

  const loadVideoFile = useCallback(
    (nextFile: File, opts?: { durationHint?: number; fpsHint?: number; isDemo?: boolean }) => {
      setErrorMsg(null);
      setThumbnails([]);
      setSplitPoints([]);
      setIsPlaying(false);
      setCurrentTime(0);
      setMeta(null);

      pendingDurationRef.current = opts?.durationHint ?? null;
      pendingFpsRef.current = opts?.fpsHint ?? null;
      pendingIsDemoRef.current = opts?.isDemo ?? false;

      const url = URL.createObjectURL(nextFile);
      setFile(nextFile);
      setSourceUrl(url);
    },
    [],
  );

  const handleFileSelected = useCallback(
    (nextFile: File) => {
      const looksLikeVideo =
        nextFile.type.startsWith('video/') ||
        /\.(mp4|webm|mov|mkv|m4v|avi|ogv)$/i.test(nextFile.name);
      if (!looksLikeVideo) {
        setErrorMsg('Please select a video file (MP4, WebM, MOV, or MKV).');
        return;
      }
      loadVideoFile(nextFile);
    },
    [loadVideoFile],
  );

  const handleGenerateDemo = useCallback(async () => {
    setErrorMsg(null);
    setDemoGenerating(true);
    setDemoProgress(0);
    try {
      const demo = await generateDemoClip((pct) => setDemoProgress(pct));
      loadVideoFile(demo.file, {
        durationHint: demo.durationSec,
        fpsHint: demo.fps,
        isDemo: true,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to generate demo clip.');
    } finally {
      setDemoGenerating(false);
    }
  }, [loadVideoFile]);

  const handleVideoLoadedMetadata = useCallback(() => {
    const video = videoRef.current;
    if (!video || !file) return;

    // MediaRecorder WebM blobs can report Infinity until seeked; fall back to our known hint
    const rawDuration = video.duration;
    const duration =
      Number.isFinite(rawDuration) && rawDuration > 0
        ? rawDuration
        : (pendingDurationRef.current ?? 0);

    const fps = pendingFpsRef.current ?? 30;
    const nextMeta: VideoMeta = {
      name: file.name,
      sizeBytes: file.size,
      width: video.videoWidth || 960,
      height: video.videoHeight || 540,
      duration,
      mimeType: file.type || 'video/mp4',
      fps,
      isDemo: pendingIsDemoRef.current,
    };

    setMeta(nextMeta);
    setTrim({ inTime: 0, outTime: duration });
    setCurrentTime(0);

    // Fix WebM Infinity duration in Chromium preview by seeking once if needed
    if (!Number.isFinite(rawDuration) && sourceUrl) {
      const onDurationChange = () => {
        if (Number.isFinite(video.duration) && video.duration > 0) {
          setMeta((prev) => (prev ? { ...prev, duration: video.duration } : prev));
          setTrim({ inTime: 0, outTime: video.duration });
          video.removeEventListener('durationchange', onDurationChange);
        }
      };
      video.addEventListener('durationchange', onDurationChange);
    }

    if (sourceUrl && duration > 0) {
      extractTimelineThumbnails(sourceUrl, duration, 10)
        .then((strip) => setThumbnails(strip))
        .catch(() => {
          // silently fall back to empty ruler stripe
        });
    }
  }, [file, sourceUrl]);

  const handleSeek = useCallback(
    (time: number) => {
      const video = videoRef.current;
      if (!video || !meta) return;
      const clamped = clamp(time, 0, meta.duration);
      video.currentTime = clamped;
      setCurrentTime(clamped);
    },
    [meta],
  );

  const handleTogglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video || !meta) return;
    if (video.paused) {
      if (loopSelection && (video.currentTime < trim.inTime || video.currentTime >= trim.outTime - 0.03)) {
        video.currentTime = trim.inTime;
        setCurrentTime(trim.inTime);
      }
      video.play().catch(() => {});
    } else {
      video.pause();
    }
  }, [meta, loopSelection, trim.inTime, trim.outTime]);

  const handleStepFrame = useCallback(
    (delta: number) => {
      const video = videoRef.current;
      if (!video || !meta) return;
      video.pause();
      const next = stepFrame(video.currentTime, delta, meta.fps, meta.duration);
      video.currentTime = next;
      setCurrentTime(next);
    },
    [meta],
  );

  const handleVideoTimeUpdate = useCallback(() => {
    const video = videoRef.current;
    if (!video || !meta) return;
    const t = video.currentTime;
    setCurrentTime(t);

    if (loopSelection && !video.paused && trim.outTime > trim.inTime && t >= trim.outTime) {
      video.currentTime = trim.inTime;
      setCurrentTime(trim.inTime);
    }
  }, [meta, loopSelection, trim.inTime, trim.outTime]);

  const handleVideoEnded = useCallback(() => {
    if (loopSelection && videoRef.current) {
      videoRef.current.currentTime = trim.inTime;
      videoRef.current.play().catch(() => {});
    } else {
      setIsPlaying(false);
    }
  }, [loopSelection, trim.inTime]);

  const handleSetInAtPlayhead = useCallback(() => {
    if (!meta) return;
    setTrim((prev) => setTrimIn(prev, currentTime, meta.duration));
  }, [meta, currentTime]);

  const handleSetOutAtPlayhead = useCallback(() => {
    if (!meta) return;
    setTrim((prev) => setTrimOut(prev, currentTime, meta.duration));
  }, [meta, currentTime]);

  const handleSplitAtPlayhead = useCallback(() => {
    if (!meta) return;
    setSplitPoints((prev) => addSplitPoint(prev, currentTime, trim));
  }, [meta, currentTime, trim]);

  const handleRemoveSplitPoint = useCallback((index: number) => {
    setSplitPoints((prev) => removeSplitPoint(prev, index));
  }, []);

  const handleClearSplitPoints = useCallback(() => {
    setSplitPoints([]);
  }, []);

  const handlePreviewSegment = useCallback(
    (segment: SplitSegment) => {
      const video = videoRef.current;
      if (!video || !meta) return;
      const target = clamp(segment.startTime, 0, meta.duration);
      video.currentTime = target;
      setCurrentTime(target);
      video.play().catch(() => {});
    },
    [meta],
  );

  // Global keyboard shortcuts (ignored inside form inputs / dialog)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((prev) => !prev);
        return;
      }

      if (!meta || shortcutsOpen) return;

      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === 'ArrowLeft' || e.key === ',') {
        e.preventDefault();
        handleStepFrame(-1);
      } else if (e.key === 'ArrowRight' || e.key === '.') {
        e.preventDefault();
        handleStepFrame(1);
      } else if (e.key === 'i' || e.key === 'I') {
        e.preventDefault();
        handleSetInAtPlayhead();
      } else if (e.key === 'o' || e.key === 'O') {
        e.preventDefault();
        handleSetOutAtPlayhead();
      } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        handleSplitAtPlayhead();
      } else if (e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        setLoopSelection((prev) => !prev);
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        setIsMuted((prev) => !prev);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    meta,
    shortcutsOpen,
    handleTogglePlay,
    handleStepFrame,
    handleSetInAtPlayhead,
    handleSetOutAtPlayhead,
    handleSplitAtPlayhead,
  ]);

  return (
    <div className="flex min-h-screen flex-col">
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,.mp4,.webm,.mov,.mkv"
        className="hidden"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          if (picked) handleFileSelected(picked);
          e.target.value = '';
        }}
      />

      <Header
        meta={meta}
        onToggleTheme={handleToggleTheme}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onOpenFilePicker={() => fileInputRef.current?.click()}
      />

      <main className="mx-auto grid w-full max-w-[1600px] flex-1 grid-cols-1 gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_350px]">
        {/* Left column: Monitor + Dual-handle Trim Timeline */}
        <div className="flex min-w-0 flex-col gap-4">
          <Monitor
            videoRef={videoRef}
            sourceUrl={sourceUrl}
            meta={meta}
            currentTime={currentTime}
            isPlaying={isPlaying}
            loopSelection={loopSelection}
            isMuted={isMuted}
            trim={trim}
            crop={crop}
            demoGenerating={demoGenerating}
            demoProgress={demoProgress}
            errorMsg={errorMsg}
            onFileSelected={handleFileSelected}
            onGenerateDemo={handleGenerateDemo}
            onTogglePlay={handleTogglePlay}
            onStepFrame={handleStepFrame}
            onSeekTo={handleSeek}
            onToggleLoop={() => setLoopSelection((prev) => !prev)}
            onToggleMute={() => setIsMuted((prev) => !prev)}
            onChangeCrop={setCrop}
            onOpenFilePicker={() => fileInputRef.current?.click()}
            onVideoLoadedMetadata={handleVideoLoadedMetadata}
            onVideoTimeUpdate={handleVideoTimeUpdate}
            onVideoPlayState={setIsPlaying}
            onVideoEnded={handleVideoEnded}
            onSetInAtPlayhead={handleSetInAtPlayhead}
            onSetOutAtPlayhead={handleSetOutAtPlayhead}
          />

          <Timeline
            meta={meta}
            trim={trim}
            currentTime={currentTime}
            thumbnails={thumbnails}
            splitPoints={splitPoints}
            onSeek={handleSeek}
            onChangeTrim={setTrim}
            onResetTrim={() => meta && setTrim({ inTime: 0, outTime: meta.duration })}
            onSplitAtPlayhead={handleSplitAtPlayhead}
            onRemoveSplitPoint={handleRemoveSplitPoint}
          />
        </div>

        {/* Right column: 5-workflow Export Inspector */}
        <ExportPanel
          file={file}
          sourceUrl={sourceUrl}
          videoRef={videoRef}
          meta={meta}
          trim={trim}
          crop={crop}
          currentTime={currentTime}
          activeTab={activeTab}
          splitPoints={splitPoints}
          onChangeTab={setActiveTab}
          onSplitAtPlayhead={handleSplitAtPlayhead}
          onClearSplitPoints={handleClearSplitPoints}
          onPreviewSegment={handlePreviewSegment}
        />
      </main>

      <footer className="mt-auto border-t border-[var(--border-subtle)] bg-[var(--bg-panel)] px-4 py-3 text-xs text-[var(--text-muted)]">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2">
          <span>
            ClipForge — Client-side NLE video trimmer, GIF maker &amp; compressor. Nothing leaves
            your device.
          </span>
          <a
            href="https://michaelrussell4.github.io/"
            className="font-medium text-[var(--accent-cobalt-text)] hover:underline"
          >
            ← Back to michaelrussell4.github.io
          </a>
        </div>
      </footer>

      <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
}
