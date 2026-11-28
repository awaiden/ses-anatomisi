import {
  type Project,
  type RenderState,
  type TrackAnalysis,
  resolutionForRatio,
} from "../types/studio";
import {
  exportCancel,
  exportFinish,
  exportPushFrame,
  exportStart,
} from "./ipc";
import { ArticulationEvaluator } from "./phonetics";
import {
  AnatomyRenderer,
  SceneStateTracker,
  sampleAnalysisAt,
  samplePitchTrail,
  sampleWaveformWindow,
} from "./renderer";

const sharedRenderer = new AnatomyRenderer();

function decodeDataUrlBytes(dataUrl: string): Uint8Array | null {
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx === -1) {
    return null;
  }
  const b64 = dataUrl.slice(commaIdx + 1);
  if (!b64) {
    return null;
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

/**
 * Render `state` at the target aspect-ratio resolution into an offscreen `<canvas>`
 * and return raw RGBA8888 pixel bytes (`width * height * 4`).
 */
export function captureSceneRgbaBytes(
  project: Project,
  state: RenderState,
  canvas?: HTMLCanvasElement,
): Uint8Array {
  const [width, height] = resolutionForRatio(
    project.render_options.aspect_ratio,
  );
  const cvs = canvas ?? document.createElement("canvas");
  if (cvs.width !== width) {
    cvs.width = width;
  }
  if (cvs.height !== height) {
    cvs.height = height;
  }

  const ctx =
    cvs.getContext("2d", { willReadFrequently: true }) ?? cvs.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D context unavailable.");
  }

  sharedRenderer.render(ctx, { x: 0, y: 0, width, height }, project, state);
  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data as Uint8ClampedArray | number[];
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return new Uint8Array(data);
}

/**
 * Render `state` to an offscreen `<canvas>` at target aspect-ratio resolution
 * and encode it as PNG bytes.
 */
export async function captureScenePngBytes(
  project: Project,
  state: RenderState,
): Promise<Uint8Array> {
  const [width, height] = resolutionForRatio(
    project.render_options.aspect_ratio,
  );
  const cvs = document.createElement("canvas");
  cvs.width = width;
  cvs.height = height;

  const ctx = cvs.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D context unavailable.");
  }

  sharedRenderer.render(ctx, { x: 0, y: 0, width, height }, project, state);

  const blob = await new Promise<Blob | null>((resolve) => {
    if (typeof cvs.toBlob === "function") {
      cvs.toBlob((b) => resolve(b), "image/png");
    } else {
      resolve(null);
    }
  });

  if (blob) {
    return new Uint8Array(await blob.arrayBuffer());
  }

  if (typeof cvs.toDataURL === "function") {
    const decoded = decodeDataUrlBytes(cvs.toDataURL("image/png"));
    if (decoded) {
      return decoded;
    }
  }

  throw new Error("PNG görüntüsü oluşturulamadı.");
}

/**
 * Deterministically render all frames of `project` and stream RGBA8888 frames
 * to the Rust/FFmpeg MP4 exporter. Supports cooperative UI yielding and `AbortSignal`.
 */
export async function runOfflineHqExport(
  project: Project,
  analysis: TrackAnalysis | null,
  outputPath: string,
  onProgress?: (frac: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  if (signal?.aborted) {
    throw new DOMException("Dışa aktarma iptal edildi.", "AbortError");
  }

  const effFps = project.render_options.fps || 30;
  const [width, height] = resolutionForRatio(
    project.render_options.aspect_ratio,
  );

  let duration = project.duration_sec;
  if (duration <= 0.0 && analysis !== null) {
    duration = analysis.duration_sec;
  }
  if (duration <= 0.0 && project.words.length > 0) {
    duration = project.words[project.words.length - 1].end + 0.5;
  }
  duration = Math.max(1.0, duration);

  const totalFrames = Math.max(1, Math.round(duration * effFps));
  const evaluator = new ArticulationEvaluator();
  const tracker = new SceneStateTracker();
  tracker.reset(project.speakers);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const audioPath = project.audio_path ? project.audio_path : null;
  await exportStart(outputPath, width, height, effFps, audioPath);

  let finished = false;
  try {
    const dt = 1.0 / effFps;
    for (let i = 0; i < totalFrames; i++) {
      if (signal?.aborted) {
        throw new DOMException("Dışa aktarma iptal edildi.", "AbortError");
      }

      const t = i * dt;
      let rmsNorm: number | null = null;
      let f0Hz = 0.0;
      let voicing: number | null = null;
      let f1Hz = 450.0;
      let f2Hz = 1400.0;
      let trail: Array<[number, number]> = [];
      let wfSlice: number[] = [];

      if (analysis !== null) {
        const sample = sampleAnalysisAt(analysis, t);
        rmsNorm = sample.rmsNorm;
        f0Hz = sample.f0Hz;
        voicing = sample.voicing;
        f1Hz = sample.f1Hz;
        f2Hz = sample.f2Hz;
        trail = samplePitchTrail(analysis, t, 2.5);
        wfSlice = sampleWaveformWindow(analysis, t);
      }

      const tWords = Math.max(0.0, t + project.sync_offset_ms / 1000.0);
      const [frame, activeIdx, wordProg] = evaluator.evaluate(
        tWords,
        project.words,
        rmsNorm,
        voicing,
        dt,
        project.language ?? "tr",
      );
      if (analysis !== null) {
        frame.f1_hz = f1Hz;
        frame.f2_hz = f2Hz;
      }

      const [sps, peakSps, spsTrail] = evaluator.spsTelemetry(
        tWords,
        project.words,
        5.0,
        55,
        project.language ?? "tr",
      );
      const state = tracker.step(
        tWords,
        project,
        frame,
        activeIdx,
        wordProg,
        f0Hz,
        trail,
        sps,
        peakSps,
        spsTrail,
        null,
        wfSlice,
        false,
        dt,
      );

      const rgba = captureSceneRgbaBytes(project, state, canvas);
      await exportPushFrame(rgba);

      if (onProgress && (i % 5 === 0 || i === totalFrames - 1)) {
        onProgress((i + 1) / totalFrames);
      }

      if (i % 3 === 2) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    }

    if (signal?.aborted) {
      throw new DOMException("Dışa aktarma iptal edildi.", "AbortError");
    }

    const finalPath = await exportFinish();
    finished = true;
    return finalPath;
  } catch (err) {
    if (!finished) {
      await exportCancel().catch(() => {});
    }
    throw err;
  }
}
