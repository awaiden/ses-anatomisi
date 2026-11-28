import { useEffect, useRef, useState } from "react";
import { useDialex, useDictionary } from "dialexjs/react";
import { localizePhoneticLabel } from "../lib/phonetics";
import { AnatomyRenderer } from "../lib/renderer";
import type studioDict from "../studio.content";
import { type Project, type RenderState, resolutionForRatio } from "../types/studio";

export interface StageCanvasProps {
  project: Project;
  renderState: RenderState;
  isRecordingVideo?: boolean;
  recordingElapsedSec?: number;
  tapSyncActive?: boolean;
  tapSyncNextWord?: string;
  className?: string;
}

interface Size {
  width: number;
  height: number;
}

function formatRecClock(elapsedSec: number): string {
  const safe = Number.isFinite(elapsedSec) ? Math.max(0, elapsedSec) : 0;
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function fitCanvasSize(
  containerWidth: number,
  containerHeight: number,
  targetW: number,
  targetH: number,
): Size {
  const aspect = targetW / Math.max(1, targetH);
  const availW = containerWidth > 0 ? Math.max(10, containerWidth - 16) : 480;
  const availH = containerHeight > 0 ? Math.max(10, containerHeight - 16) : 480;

  let drawW: number;
  let drawH: number;
  if (availW / availH > aspect) {
    drawH = availH;
    drawW = drawH * aspect;
  } else {
    drawW = availW;
    drawH = drawW / aspect;
  }

  return {
    width: Math.max(1, Math.round(drawW)),
    height: Math.max(1, Math.round(drawH)),
  };
}

export function StageCanvas({
  project,
  renderState,
  isRecordingVideo = false,
  recordingElapsedSec = 0,
  tapSyncActive = false,
  tapSyncNextWord = "",
  className,
}: StageCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<AnatomyRenderer | null>(null);
  const [containerSize, setContainerSize] = useState<Size>({ width: 0, height: 0 });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateSize = (w: number, h: number) => {
      setContainerSize((prev) =>
        prev.width === w && prev.height === h ? prev : { width: w, height: h },
      );
    };

    const rect = el.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) {
      updateSize(rect.width, rect.height);
    }

    if (typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const { width, height } = entry.contentRect;
      updateSize(width, height);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const [targetW, targetH] = resolutionForRatio(project.render_options.aspect_ratio);
  const fitted = fitCanvasSize(containerSize.width, containerSize.height, targetW, targetH);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const dpr = typeof window !== "undefined" ? Math.max(1, window.devicePixelRatio || 1) : 1;
    const pixelW = Math.max(1, Math.round(fitted.width * dpr));
    const pixelH = Math.max(1, Math.round(fitted.height * dpr));

    // Avoid reallocating the canvas backing store when dimensions are unchanged at 60 FPS.
    if (canvas.width !== pixelW) canvas.width = pixelW;
    if (canvas.height !== pixelH) canvas.height = pixelH;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (rendererRef.current === null) {
      rendererRef.current = new AnatomyRenderer();
    }

    ctx.save();
    if (typeof ctx.setTransform === "function") {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    ctx.clearRect(0, 0, pixelW, pixelH);
    ctx.scale(pixelW / targetW, pixelH / targetH);
    rendererRef.current.render(
      ctx,
      { x: 0, y: 0, width: targetW, height: targetH },
      project,
      renderState,
    );
    ctx.restore();
  }, [project, renderState, fitted.width, fitted.height, targetW, targetH]);

  const { locale } = useDialex();
  const dict = useDictionary<"studio", (typeof studioDict)["dictionary"]["tr"]>("studio");
  const tapMessage =
    tapSyncNextWord.trim().length > 0
      ? dict.stage.tapSyncActive(tapSyncNextWord)
      : dict.stage.tapSyncDone;

  const ipaLabel = renderState.frame.ipa || "—";
  const rawManner = renderState.frame.manner_label;
  const mannerLabel = rawManner
    ? localizePhoneticLabel(rawManner, locale)
    : dict.stage.ready;
  const f1 = Math.round(renderState.frame.f1_hz || 0);
  const f2 = Math.round(renderState.frame.f2_hz || 0);
  const sps = (renderState.sps || 0).toFixed(1);

  return (
    <div className="flex flex-1 min-h-0 min-w-0 flex-col">
      <div className="stage-specimen-bar" data-slot="stage-specimen-bar">
        <div className="flex items-center gap-2 min-w-0 truncate">
          <span className="inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-bold bg-[#c84323]/20 text-[#f3a68e] border border-[#c84323]/40">
            /{ipaLabel}/
          </span>
          <span className="truncate text-[#cfc8bc]">{mannerLabel}</span>
        </div>
        <div className="flex items-center gap-3 shrink-0 text-[10.5px] text-[#b5aea2]">
          <span>{`F1 ${f1} · F2 ${f2} Hz`}</span>
          <span>{`${sps} SPS`}</span>
          <span className="text-[#e9e3d8] font-semibold">
            {project.render_options.aspect_ratio}
          </span>
        </div>
      </div>

      <div
        ref={containerRef}
        className={className ? `stage-container ${className}` : "stage-container"}
        data-slot="stage-container"
      >
        <div
          className="stage-frame"
          data-slot="stage-frame"
          data-recording={isRecordingVideo ? "true" : undefined}
          style={{ position: "relative", width: `${fitted.width}px`, height: `${fitted.height}px` }}
        >
          <canvas
            ref={canvasRef}
            className="stage-canvas"
            data-slot="stage-canvas"
            aria-label={dict.stage.canvasAria}
            style={{ width: `${fitted.width}px`, height: `${fitted.height}px`, display: "block" }}
          />
          {isRecordingVideo && (
            <div
              className="stage-rec-badge inline-flex items-center gap-1.5"
              data-slot="stage-rec-badge"
              role="status"
              aria-live="polite"
            >
              <span className="inline-block h-2 w-2 rounded-full bg-white" aria-hidden="true" />
              {`REC ${formatRecClock(recordingElapsedSec)}`}
            </div>
          )}
          {tapSyncActive && (
            <div
              className="stage-tapsync-banner"
              data-slot="stage-tapsync-banner"
              role="status"
              aria-live="polite"
            >
              {tapMessage}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
