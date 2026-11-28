import {
  type AirflowParticle,
  type ArticulatoryFrame,
  type Project,
  type RenderState,
  type Speaker,
  type ThemeConfig,
  type TrackAnalysis,
  createDefaultFrame,
  effectiveWordDisplay,
  speakerById,
} from "../types/studio";
import { cloneFrame, lerpFrame, localizePhoneticLabel, trUpper, upperForLanguage } from "./phonetics";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

const SANS_FAMILIES =
  '"Adwaita Sans", "Noto Sans", "Liberation Sans", "DejaVu Sans", Inter, system-ui, sans-serif';
const CONDENSED_FAMILIES =
  '"Nimbus Sans Narrow", "Adwaita Sans", "Noto Sans", "DejaVu Sans", "Arial Narrow", system-ui, sans-serif';
const MONO_FAMILIES =
  '"Adwaita Mono", "Liberation Mono", "DejaVu Sans Mono", "JetBrains Mono", monospace';

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function _easeInOutCubic(t: number): number {
  const u = clamp(t, 0.0, 1.0);
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

function easeOutCubic(t: number): number {
  const u = clamp(t, 0.0, 1.0);
  return 1.0 - Math.pow(1.0 - u, 3);
}

function easeOutQuad(t: number): number {
  const u = clamp(t, 0.0, 1.0);
  return 1.0 - (1.0 - u) * (1.0 - u);
}

export function parseColor(input: string): RgbaColor {
  const s = input.trim();
  if (s.startsWith("#")) {
    const hex = s.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      const a = hex.length === 4 ? parseInt(hex[3] + hex[3], 16) / 255 : 1.0;
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
        return { r, g, b, a };
      }
    } else if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const a =
        hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1.0;
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
        return { r, g, b, a };
      }
    }
  }
  const rgbMatch =
    /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(
      s,
    );
  if (rgbMatch) {
    return {
      r: clamp(Math.round(Number(rgbMatch[1])), 0, 255),
      g: clamp(Math.round(Number(rgbMatch[2])), 0, 255),
      b: clamp(Math.round(Number(rgbMatch[3])), 0, 255),
      a: rgbMatch[4] !== undefined ? clamp(Number(rgbMatch[4]), 0, 1) : 1.0,
    };
  }
  return { r: 255, g: 255, b: 255, a: 1.0 };
}

export function rgbaString(c: RgbaColor): string {
  return `rgba(${c.r}, ${c.g}, ${c.b}, ${clamp(c.a, 0, 1).toFixed(4)})`;
}

export function withAlphaF(c: RgbaColor, alphaF: number): RgbaColor {
  return { ...c, a: clamp(alphaF, 0.0, 1.0) };
}

export function withAlpha(c: RgbaColor, alphaByte: number): RgbaColor {
  return { ...c, a: clamp(alphaByte / 255.0, 0.0, 1.0) };
}

export function darkerColor(c: RgbaColor, factor = 125): RgbaColor {
  const scale = 100.0 / Math.max(1, factor);
  return {
    r: Math.round(clamp(c.r * scale, 0, 255)),
    g: Math.round(clamp(c.g * scale, 0, 255)),
    b: Math.round(clamp(c.b * scale, 0, 255)),
    a: c.a,
  };
}

export function _lerpColor(
  c1: RgbaColor,
  c2: RgbaColor,
  t: number,
): RgbaColor {
  const u = clamp(t, 0.0, 1.0);
  return {
    r: Math.round(c1.r + (c2.r - c1.r) * u),
    g: Math.round(c1.g + (c2.g - c1.g) * u),
    b: Math.round(c1.b + (c2.b - c1.b) * u),
    a: c1.a + (c2.a - c1.a) * u,
  };
}

export function _roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, Math.min(w, h) * 0.5));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawEllipsePath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
): void {
  ctx.beginPath();
  if (typeof ctx.ellipse === "function") {
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  } else {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(rx, ry);
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.restore();
  }
}

function hzToNoteLabel(hz: number): string {
  if (!Number.isFinite(hz) || hz < 35) {
    return "—";
  }
  const midi = Math.round(69 + 12 * Math.log2(hz / 440));
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const note = names[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  return `${note}${octave}`;
}

function makeFont(families: string, pixelSize: number, weight = 400): string {
  const px = Math.max(8, Math.round(pixelSize));
  return `${weight} ${px}px ${families}`;
}

function setLetterSpacing(ctx: CanvasRenderingContext2D, px: number): void {
  (ctx as unknown as { letterSpacing?: string }).letterSpacing =
    px > 0 ? `${px.toFixed(2)}px` : "0px";
}

function drawAlignedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  rect: Rect,
  hAlign: "left" | "center" | "right",
  vAlign: "top" | "middle" | "bottom",
): void {
  ctx.textAlign = hAlign;
  let x = rect.x;
  if (hAlign === "center") {
    x = rect.x + rect.width * 0.5;
  } else if (hAlign === "right") {
    x = rect.x + rect.width;
  }

  let y = rect.y;
  if (vAlign === "top") {
    ctx.textBaseline = "top";
    y = rect.y;
  } else if (vAlign === "middle") {
    ctx.textBaseline = "middle";
    y = rect.y + rect.height * 0.5;
  } else {
    ctx.textBaseline = "bottom";
    y = rect.y + rect.height;
  }

  ctx.fillText(text, x, y);
}

/** Sample a symmetric bar-height slice of the track waveform around `timeSec`. */
export function sampleWaveformWindow(
  analysis: TrackAnalysis | null | undefined,
  timeSec: number,
  nBars = 36,
): number[] {
  if (
    !analysis ||
    analysis.waveform_max.length === 0 ||
    analysis.duration_sec <= 0
  ) {
    return [];
  }
  const nTotal = analysis.waveform_max.length;
  const center = Math.trunc((timeSec / analysis.duration_sec) * nTotal);
  const half = Math.trunc(nBars / 2);
  const vals: number[] = [];
  for (let i = center - half; i < center + half; i++) {
    if (i >= 0 && i < nTotal) {
      const amp = Math.max(
        Math.abs(analysis.waveform_min[i] ?? 0),
        Math.abs(analysis.waveform_max[i] ?? 0),
      );
      vals.push(Math.min(1.0, amp * 1.4));
    } else {
      vals.push(0.05);
    }
  }
  return vals;
}

export function indexAnalysisAt(
  analysis: TrackAnalysis,
  timeSec: number,
): number {
  if (analysis.times.length === 0 || analysis.hop_sec <= 0) {
    return 0;
  }
  const idx = Math.round(timeSec / analysis.hop_sec);
  return Math.max(0, Math.min(analysis.times.length - 1, idx));
}

export function sampleAnalysisAt(
  analysis: TrackAnalysis,
  timeSec: number,
): {
  rmsNorm: number;
  f0Hz: number;
  voicing: number;
  f1Hz: number;
  f2Hz: number;
} {
  if (analysis.times.length === 0) {
    return {
      rmsNorm: 0.0,
      f0Hz: 0.0,
      voicing: 0.0,
      f1Hz: 450.0,
      f2Hz: 1400.0,
    };
  }
  const i = indexAnalysisAt(analysis, timeSec);
  return {
    rmsNorm: analysis.rms_norm[i] ?? 0.0,
    f0Hz: analysis.f0_hz[i] ?? 0.0,
    voicing: analysis.voicing[i] ?? 0.0,
    f1Hz: analysis.f1_hz[i] ?? 450.0,
    f2Hz: analysis.f2_hz[i] ?? 1400.0,
  };
}

export function samplePitchTrail(
  analysis: TrackAnalysis,
  timeSec: number,
  windowSec = 2.5,
  maxPoints = 90,
): Array<[number, number]> {
  if (analysis.times.length === 0 || analysis.hop_sec <= 0) {
    return [];
  }
  const endIdx = indexAnalysisAt(analysis, timeSec);
  const startTime = timeSec - windowSec;
  const startIdx = Math.max(0, Math.floor(startTime / analysis.hop_sec));
  const step = Math.max(1, Math.floor((endIdx - startIdx + 1) / maxPoints));
  const pts: Array<[number, number]> = [];
  for (let idx = startIdx; idx <= endIdx; idx += step) {
    const rel = (analysis.times[idx] - startTime) / windowSec;
    if (rel >= 0.0 && rel <= 1.0) {
      pts.push([rel, analysis.f0_hz[idx] ?? 0.0]);
    }
  }
  return pts;
}

/** Maintains smooth speaker focus transitions, rolling word index, and airflow particles. */
export class SceneStateTracker {
  private _focus: Record<string, number> = {};
  private _prevFocus: Record<string, number> = {};
  private _lastTime = -1.0;
  private _particles: AirflowParticle[] = [];
  private _liveSpsRing: Array<[number, number]> = [];
  private _livePeakSps = 0.0;
  private _rngSeed = 1337;

  reset(speakers?: Speaker[]): void {
    this._focus = {};
    this._prevFocus = {};
    if (speakers) {
      speakers.forEach((spk, i) => {
        const val = i === 0 ? 1.0 : 0.0;
        this._focus[spk.id] = val;
        this._prevFocus[spk.id] = val;
      });
    }
    this._lastTime = -1.0;
    this._particles = [];
    this._liveSpsRing = [];
    this._livePeakSps = 0.0;
  }

  private _nextRand(): number {
    this._rngSeed = (Math.imul(1103515245, this._rngSeed) + 12345) & 0x7fffffff;
    return this._rngSeed / 0x7fffffff;
  }

  step(
    timeSec: number,
    project: Project,
    frame: ArticulatoryFrame,
    activeWordIndex: number,
    wordProgress: number,
    f0Hz: number,
    pitchHistory: Array<[number, number]>,
    sps: number,
    peakSps: number | null = null,
    spsHistory: Array<[number, number]> | null = null,
    explicitSpeakerId: string | null = null,
    waveformSlice: number[] | null = null,
    liveMicMode = false,
    dtHint = 1.0 / 60.0,
  ): RenderState {
    const words = project.words;
    const speakers = project.speakers;

    let lastSpoken = -1;
    for (let i = 0; i < words.length; i++) {
      if (words[i].start <= timeSec) {
        lastSpoken = i;
      } else {
        break;
      }
    }

    let activeSpkId: string;
    if (explicitSpeakerId) {
      activeSpkId = explicitSpeakerId;
    } else if (activeWordIndex >= 0 && activeWordIndex < words.length) {
      activeSpkId = words[activeWordIndex].speaker_id;
    } else if (lastSpoken >= 0) {
      activeSpkId = words[lastSpoken].speaker_id;
    } else if (words.length > 0) {
      activeSpkId = words[0].speaker_id;
    } else if (speakers.length > 0) {
      activeSpkId = speakers[0].id;
    } else {
      activeSpkId = "spk_1";
    }

    let dt: number;
    let snap: boolean;
    if (this._lastTime < 0 || Math.abs(timeSec - this._lastTime) > 0.35) {
      dt = dtHint;
      snap = true;
    } else {
      dt = Math.max(
        0.002,
        Math.min(0.08, timeSec > this._lastTime ? timeSec - this._lastTime : dtHint),
      );
      snap = false;
    }
    this._lastTime = timeSec;

    const tau = 0.14;
    const alpha = snap ? 1.0 : 1.0 - Math.exp(-dt / tau);
    for (const spk of speakers) {
      const cur =
        this._focus[spk.id] ?? (spk.id === activeSpkId ? 1.0 : 0.0);
      this._prevFocus[spk.id] = cur;
      const target = spk.id === activeSpkId ? 1.0 : 0.0;
      this._focus[spk.id] = cur + (target - cur) * alpha;
    }

    if (project.render_options.show_airflow_particles) {
      const nextParticles: AirflowParticle[] = [];
      for (const p of this._particles) {
        const nextProg = p.progress + p.speed * dt;
        if (nextProg <= 1.02) {
          nextParticles.push({ ...p, progress: nextProg });
        }
      }
      this._particles = nextParticles;

      const spawnRate =
        16.0 * Math.max(0.1, frame.energy) +
        18.0 * frame.constriction * frame.energy;
      const expected = spawnRate * dt;
      const baseCount = Math.floor(expected);
      const nSpawn =
        baseCount + (this._nextRand() < expected - baseCount ? 1 : 0);
      const capped = Math.min(4, nSpawn);
      for (let i = 0; i < capped; i++) {
        const isNasal = frame.velum_open > 0.45 && this._nextRand() < 0.78;
        this._particles.push({
          progress: 0.0,
          lateral: (this._nextRand() - 0.5) * 1.4,
          nasal: isNasal,
          speed: 1.35 + frame.energy * 1.1 + this._nextRand() * 0.4,
          size: 2.0 + frame.energy * 2.2,
        });
      }
    } else {
      this._particles = [];
    }

    let effSpsTrail: Array<[number, number]>;
    let effPeakSps: number;
    if (spsHistory !== null) {
      effSpsTrail = spsHistory;
      effPeakSps = Math.max(sps, peakSps !== null ? peakSps : sps);
    } else {
      if (snap) {
        this._liveSpsRing = [];
      }
      this._liveSpsRing.push([timeSec, sps]);
      if (this._liveSpsRing.length > 320) {
        this._liveSpsRing.shift();
      }
      this._livePeakSps = Math.max(this._livePeakSps, sps);
      const winStart = timeSec - 5.0;
      effSpsTrail = [];
      for (const [ptT, ptS] of this._liveSpsRing) {
        if (ptT >= winStart) {
          effSpsTrail.push([(ptT - winStart) / 5.0, ptS]);
        }
      }
      effPeakSps =
        peakSps === null
          ? this._livePeakSps
          : Math.max(this._livePeakSps, peakSps);
    }

    return {
      time_sec: timeSec,
      active_speaker_id: activeSpkId,
      speaker_focus: { ...this._focus },
      speaker_prev_focus: { ...this._prevFocus },
      frame: cloneFrame(frame),
      f0_hz: f0Hz,
      pitch_history: pitchHistory,
      sps,
      peak_sps: effPeakSps,
      sps_history: effSpsTrail,
      active_word_index: activeWordIndex,
      last_spoken_index: lastSpoken,
      word_progress: wordProgress,
      particles: this._particles.map((p) => ({ ...p })),
      waveform_slice: waveformSlice ? [...waveformSlice] : [],
      live_mic_mode: liveMicMode,
    };
  }
}

/** Vector Canvas 2D renderer drawing the complete Ses Anatomisi scene. */
export class AnatomyRenderer {
  render(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    project: Project,
    state: RenderState,
  ): void {
    ctx.save();
    const theme = project.theme;
    const opts = project.render_options;
    const w = rect.width;
    const h = rect.height;
    const x0 = rect.x;
    const y0 = rect.y;

    // 1. Background
    ctx.fillStyle = theme.bg_color;
    ctx.fillRect(x0, y0, w, h);

    // Responsive layout metrics
    const isLandscape = w > h * 1.25;
    const hasWatermark = opts.show_watermark && Boolean(opts.watermark.trim());
    const padX = w * (isLandscape ? 0.035 : 0.032);
    const topHeaderH = h * (
      hasWatermark
        ? (isLandscape ? 0.048 : 0.036)
        : (isLandscape ? 0.025 : 0.022)
    );
    const bottomH = h * (isLandscape ? 0.16 : 0.122);
    const stageRect: Rect = {
      x: x0 + padX,
      y: y0 + topHeaderH,
      width: w - 2.0 * padX,
      height: h - topHeaderH - bottomH - h * 0.012,
    };
    const stageBottom = stageRect.y + stageRect.height;
    const bottomRect: Rect = {
      x: x0 + padX,
      y: stageBottom + h * 0.012,
      width: w - 2.0 * padX,
      height: Math.max(60.0, y0 + h - (stageBottom + h * 0.02)),
    };

    // 2. Optional @watermark above stage box
    if (hasWatermark) {
      ctx.font = makeFont(
        MONO_FAMILIES,
        Math.max(11.0, Math.min(w, h) * 0.021),
        500,
      );
      ctx.fillStyle = theme.watermark_color;
      const wmRect: Rect = {
        x: x0 + padX,
        y: y0 + topHeaderH * 0.12,
        width: w - 2.0 * padX,
        height: topHeaderH * 0.78,
      };
      drawAlignedText(ctx, opts.watermark.trim(), wmRect, "right", "middle");
    }

    // 3. Main Stage Border + Precision Corner L-Brackets
    ctx.strokeStyle = theme.stage_border;
    ctx.lineWidth = Math.max(1.0, Math.min(w, h) * 0.0018);
    ctx.strokeRect(
      stageRect.x,
      stageRect.y,
      stageRect.width,
      stageRect.height,
    );

    const arm = Math.max(12, Math.min(w, h) * 0.022);
    const accentCol = parseColor(theme.speaker_palette[0] || "#E86B43");
    ctx.save();
    ctx.strokeStyle = rgbaString({ ...accentCol, a: 0.75 });
    ctx.lineWidth = 2.0;
    const sx1 = stageRect.x;
    const sy1 = stageRect.y;
    const sx2 = stageRect.x + stageRect.width;
    const sy2 = stageRect.y + stageRect.height;
    ctx.beginPath();
    ctx.moveTo(sx1, sy1 + arm); ctx.lineTo(sx1, sy1); ctx.lineTo(sx1 + arm, sy1);
    ctx.moveTo(sx2 - arm, sy1); ctx.lineTo(sx2, sy1); ctx.lineTo(sx2, sy1 + arm);
    ctx.moveTo(sx1, sy2 - arm); ctx.lineTo(sx1, sy2); ctx.lineTo(sx1 + arm, sy2);
    ctx.moveTo(sx2 - arm, sy2); ctx.lineTo(sx2, sy2); ctx.lineTo(sx2, sy2 - arm);
    ctx.stroke();
    ctx.restore();

    // Clip content cleanly inside stageRect
    ctx.save();
    ctx.beginPath();
    ctx.rect(stageRect.x, stageRect.y, stageRect.width, stageRect.height);
    ctx.clip();

    this._drawStageAtmosphere(ctx, stageRect, project, state);
    this._drawSpeakerBar(ctx, stageRect, project, state);
    this._drawMelodyWidget(ctx, stageRect, theme, state, project.language === "en");
    this._drawSocialBadge(ctx, stageRect, project, state);
    this._drawAllHeads(ctx, stageRect, project, state);
    this._drawKineticWords(ctx, stageRect, project, state);
    this._drawSpsMeter(ctx, stageRect, project, state);

    if (
      opts.show_ipa_badge ||
      opts.show_formant_chart ||
      opts.show_waveform_bar
    ) {
      this._drawAdvancedOverlays(ctx, stageRect, project, state);
    }

    ctx.restore();

    // 4. Bottom Title + Karaoke Lyrics
    this._drawBottomLyrics(ctx, bottomRect, project, state, isLandscape);
    ctx.restore();
  }

  private _drawStageAtmosphere(
    ctx: CanvasRenderingContext2D,
    stage: Rect,
    project: Project,
    state: RenderState,
  ): void {
    const cx = stage.x + stage.width * 0.36;
    const cy = stage.y + stage.height * 0.48;
    const radius = Math.max(stage.width, stage.height) * 0.55;
    const activeSpk = speakerById(project, state.active_speaker_id);
    const auraCol = parseColor(activeSpk?.color ?? project.theme.speaker_palette[0] ?? "#E86B43");
    const auraAlpha = 0.06 + 0.13 * clamp(state.frame.voicing, 0.0, 1.0);

    ctx.save();
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    grad.addColorStop(0, rgbaString({ ...auraCol, a: auraAlpha }));
    grad.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(stage.x, stage.y, stage.width, stage.height);

    // Subtle technical dot-matrix grid
    const step = Math.max(24, Math.round(stage.width / 22));
    ctx.fillStyle = "rgba(255, 255, 255, 0.045)";
    for (let gx = stage.x + step * 0.5; gx < stage.x + stage.width; gx += step) {
      for (let gy = stage.y + step * 0.5; gy < stage.y + stage.height; gy += step) {
        ctx.fillRect(gx, gy, 1.1, 1.1);
      }
    }

    // Faint reticle hairlines
    ctx.strokeStyle = "rgba(255, 255, 255, 0.035)";
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.moveTo(stage.x, cy);
    ctx.lineTo(stage.x + stage.width, cy);
    ctx.moveTo(cx, stage.y);
    ctx.lineTo(cx, stage.y + stage.height);
    ctx.stroke();
    ctx.restore();
  }

  private _drawSpeakerBar(
    ctx: CanvasRenderingContext2D,
    stage: Rect,
    project: Project,
    state: RenderState,
  ): void {
    const rightX = stage.x + stage.width - stage.width * 0.032;
    const topY = stage.y + stage.height * 0.024;
    const maxW = stage.width * 0.56;

    ctx.save();
    // 1. Song Title at top-right inside stage border
    const headerTitle = upperForLanguage(
      project.title || "SES ANATOMİSİ",
      project.language ?? "tr",
    );
    let titleSz = Math.max(
      24.0,
      Math.min(stage.width * 0.062, stage.height * 0.046),
    );
    ctx.font = makeFont(CONDENSED_FAMILIES, titleSz, 900);
    const titleW = ctx.measureText(headerTitle).width;
    if (titleW > maxW && titleW > 1.0) {
      titleSz = Math.max(14.0, titleSz * (maxW / titleW));
      ctx.font = makeFont(CONDENSED_FAMILIES, titleSz, 900);
    }
    ctx.fillStyle = project.theme.title_color;
    drawAlignedText(
      ctx,
      headerTitle,
      {
        x: rightX - maxW,
        y: topY,
        width: maxW,
        height: titleSz * 1.1,
      },
      "right",
      "top",
    );

    // 2. Speakers list right below the title
    if (project.speakers.length === 0) {
      ctx.restore();
      return;
    }

    let fontSz = Math.max(12.0, Math.min(stage.width, stage.height) * 0.024);
    ctx.font = makeFont(MONO_FAMILIES, fontSz, 600);
    setLetterSpacing(ctx, fontSz * 0.08);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";

    const cy = topY + titleSz * 1.18 + fontSz * 0.85;
    const dimC: RgbaColor = { r: 105, g: 112, b: 128, a: 185 / 255 };
    const sepC = "rgba(110, 116, 132, 0.7)";
    const sep = " · ";

    const measureSpeakers = (sz: number) => {
      ctx.font = makeFont(MONO_FAMILIES, sz, 600);
      setLetterSpacing(ctx, sz * 0.08);
      const sepW = ctx.measureText(sep).width;
      const dotR = sz * 0.22;
      const list: Array<{
        label: string;
        col: RgbaColor;
        focus: number;
        lblW: number;
      }> = [];
      let totalW = 0;
      for (let idx = 0; idx < project.speakers.length; idx++) {
        const spk = project.speakers[idx];
        const label = upperForLanguage(spk.name, project.language);
        const focus = clamp(
          state.speaker_focus[spk.id] ??
            (spk.id === state.active_speaker_id ? 1.0 : 0.0),
          0.0,
          1.0,
        );
        const col = _lerpColor(dimC, parseColor(spk.color), focus);
        const lblW = ctx.measureText(label).width;
        const itemW = lblW + (focus > 0.5 ? dotR * 2.8 : 0.0);
        totalW += (idx > 0 ? sepW : 0.0) + itemW;
        list.push({ label, col, focus, lblW });
      }
      return { list, totalW, sepW, dotR };
    };

    let measured = measureSpeakers(fontSz);
    if (measured.totalW > maxW && measured.totalW > 1.0) {
      fontSz = Math.max(10.5, fontSz * (maxW / measured.totalW));
      measured = measureSpeakers(fontSz);
    }

    let cx = rightX - measured.totalW;
    for (let idx = 0; idx < measured.list.length; idx++) {
      const it = measured.list[idx];
      if (idx > 0) {
        ctx.fillStyle = sepC;
        ctx.fillText(sep, cx, cy);
        cx += measured.sepW;
      }
      if (it.focus > 0.5) {
        ctx.fillStyle = rgbaString(it.col);
        ctx.beginPath();
        ctx.arc(cx + measured.dotR, cy - fontSz * 0.32, measured.dotR, 0, Math.PI * 2);
        ctx.fill();
        cx += measured.dotR * 2.8;
      }
      ctx.fillStyle = rgbaString(it.col);
      ctx.fillText(it.label, cx, cy);
      cx += it.lblW;
    }
    setLetterSpacing(ctx, 0);
    ctx.restore();
  }

  private _drawMelodyWidget(
    ctx: CanvasRenderingContext2D,
    stage: Rect,
    theme: ThemeConfig,
    state: RenderState,
    isEnglish = false,
  ): void {
    const isLandscape = stage.width > stage.height * 1.15;
    const cardPad = 10;
    const boxW = stage.width * (isLandscape ? 0.255 : 0.34);
    const boxH = stage.height * 0.092;
    const boxX = stage.x + stage.width * 0.032 + cardPad;
    const boxY = stage.y + stage.height * 0.026 + cardPad * 0.5;

    const hdrPx = Math.max(10, Math.round(stage.width * 0.019));
    ctx.save();

    // Dark-glass instrument card matching the Speedometer
    ctx.beginPath();
    ctx.roundRect(
      boxX - cardPad,
      boxY - cardPad * 0.8,
      boxW + cardPad * 2,
      boxH + cardPad * 1.6,
      8,
    );
    ctx.fillStyle = "rgba(10, 14, 24, 0.72)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.09)";
    ctx.lineWidth = 1.0;
    ctx.stroke();

    const dotR = Math.max(2.5, hdrPx * 0.25);
    const hasPitch = state.f0_hz > 35;
    const pitchAccent = theme.speaker_palette[0] || "#E86B43";
    ctx.fillStyle = hasPitch ? pitchAccent : "rgb(100, 110, 128)";
    ctx.beginPath();
    ctx.arc(boxX + dotR, boxY + hdrPx * 0.62, dotR, 0, Math.PI * 2);
    ctx.fill();

    ctx.font = makeFont(MONO_FAMILIES, hdrPx, 500);
    setLetterSpacing(ctx, 1.1);
    ctx.fillStyle = "rgb(150, 155, 170)";
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(isEnglish ? "PITCH" : "MELODİ", boxX + dotR * 3.0, boxY + hdrPx);

    const hzText = hasPitch ? `${Math.round(state.f0_hz)} HZ` : "--- HZ";
    ctx.fillStyle = hasPitch ? pitchAccent : "rgb(220, 226, 238)";
    drawAlignedText(
      ctx,
      hzText,
      { x: boxX, y: boxY, width: boxW, height: hdrPx * 1.4 },
      "right",
      "middle",
    );
    setLetterSpacing(ctx, 0);

    const plot: Rect = {
      x: boxX,
      y: boxY + hdrPx * 1.55,
      width: boxW,
      height: boxH - hdrPx * 1.6,
    };
    const plotRight = plot.x + plot.width;
    const plotBottom = plot.y + plot.height;
    const plotCenterY = plot.y + plot.height * 0.5;

    // Horizontal grid lines
    ctx.strokeStyle = "rgba(255, 255, 255, 0.0941)";
    ctx.lineWidth = 1.0;
    for (const frac of [0.15, 0.5, 0.85]) {
      const gy = plot.y + plot.height * frac;
      ctx.beginPath();
      ctx.moveTo(plot.x, gy);
      ctx.lineTo(plotRight, gy);
      ctx.stroke();
    }

    // Baseline dashed axis
    ctx.strokeStyle = "rgba(120, 140, 170, 0.2745)";
    ctx.lineWidth = 1.0;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(plot.x, plotCenterY);
    ctx.lineTo(plotRight, plotCenterY);
    ctx.stroke();
    ctx.setLineDash([]);

    const pts = state.pitch_history;
    if (pts.length === 0) {
      ctx.restore();
      return;
    }

    const f0ToY = (hz: number): number => {
      const norm = clamp((hz - 75.0) / 340.0, 0.05, 0.95);
      return plotBottom - norm * plot.height;
    };

    const segments: Point[][] = [];
    let curSeg: Point[] = [];
    let lastPt: Point | null = null;
    for (const [relX, hz] of pts) {
      if (hz <= 40.0) {
        if (curSeg.length > 0) {
          segments.push(curSeg);
          curSeg = [];
        }
        continue;
      }
      const pt: Point = {
        x: plot.x + clamp(relX, 0.0, 1.0) * plot.width,
        y: f0ToY(hz),
      };
      curSeg.push(pt);
      lastPt = pt;
    }
    if (curSeg.length > 0) {
      segments.push(curSeg);
    }

    const hasPath = segments.some((seg) => seg.length > 0);
    if (hasPath) {
      const traceSegments = () => {
        ctx.beginPath();
        for (const seg of segments) {
          if (seg.length === 0) continue;
          ctx.moveTo(seg[0].x, seg[0].y);
          for (let i = 1; i < seg.length; i++) {
            ctx.lineTo(seg[i].x, seg[i].y);
          }
        }
      };

      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      const glowCol = withAlpha(parseColor(theme.melody_glow), 95);
      ctx.strokeStyle = rgbaString(glowCol);
      ctx.lineWidth = Math.max(3.0, stage.width * 0.0055);
      traceSegments();
      ctx.stroke();

      ctx.strokeStyle = theme.melody_color;
      ctx.lineWidth = Math.max(1.6, stage.width * 0.0022);
      traceSegments();
      ctx.stroke();
    }

    if (lastPt !== null) {
      ctx.strokeStyle = theme.melody_color;
      ctx.lineWidth = Math.max(1.2, stage.width * 0.002);
      ctx.beginPath();
      ctx.moveTo(lastPt.x, plot.y + 2);
      ctx.lineTo(lastPt.x, plotBottom - 2);
      ctx.stroke();

      const rDot = Math.max(2.8, stage.width * 0.0045);
      ctx.fillStyle = "#FFFFFF";
      drawEllipsePath(ctx, lastPt.x, lastPt.y, rDot, rDot);
      ctx.fill();
    }
    ctx.restore();
  }

  private _drawSocialBadge(
    ctx: CanvasRenderingContext2D,
    stage: Rect,
    project: Project,
    state: RenderState,
  ): void {
    if (!project.render_options.show_instagram_icon) {
      return;
    }
    const badgeX = stage.x + stage.width - stage.width * 0.085;
    const badgeY = stage.y + stage.height * 0.165;
    const sz = Math.max(18.0, stage.width * 0.036);
    const rx = badgeX - sz * 0.5;
    const ry = badgeY - sz * 0.5;

    ctx.save();
    ctx.strokeStyle = "rgba(210, 214, 224, 0.6078)";
    ctx.lineWidth = Math.max(1.3, sz * 0.075);
    _roundRect(ctx, rx, ry, sz, sz, sz * 0.28);
    ctx.stroke();

    drawEllipsePath(ctx, badgeX, badgeY, sz * 0.22, sz * 0.22);
    ctx.stroke();

    const dotR = sz * 0.055;
    ctx.fillStyle = "rgba(210, 214, 224, 0.6863)";
    drawEllipsePath(
      ctx,
      rx + sz - sz * 0.22,
      ry + sz * 0.22,
      dotR,
      dotR,
    );
    ctx.fill();

    if (state.live_mic_mode) {
      ctx.font = makeFont(
        MONO_FAMILIES,
        Math.max(9.0, stage.width * 0.015),
        700,
      );
      ctx.fillStyle = "#58E888";
      drawAlignedText(
        ctx,
        "CANLI MİKROFON",
        {
          x: stage.x + stage.width - stage.width * 0.28,
          y: ry + sz + 6,
          width: stage.width * 0.25,
          height: 20,
        },
        "right",
        "top",
      );
    }
    ctx.restore();
  }

  private _drawAllHeads(
    ctx: CanvasRenderingContext2D,
    stage: Rect,
    project: Project,
    state: RenderState,
  ): void {
    const speakers = project.speakers;
    if (speakers.length === 0) {
      return;
    }

    const isLandscape = stage.width > stage.height * 1.15;
    const isCompactPortrait =
      !isLandscape && stage.height / Math.max(1, stage.width) < 1.35;
    const fgCenter: Point = {
      x:
        stage.x +
        stage.width * (isLandscape ? 0.245 : isCompactPortrait ? 0.255 : 0.265),
      y:
        stage.y +
        stage.height * (isLandscape ? 0.56 : isCompactPortrait ? 0.445 : 0.475),
    };
    const fgScale =
      Math.min(
        stage.width * (isLandscape ? 0.28 : isCompactPortrait ? 0.34 : 0.415),
        stage.height * (isCompactPortrait ? 0.34 : 0.42),
      ) / 220.0;

    const bgSlots: Point[] = isCompactPortrait
      ? [
          { x: stage.x + stage.width * 0.57, y: stage.y + stage.height * 0.38 },
          { x: stage.x + stage.width * 0.74, y: stage.y + stage.height * 0.38 },
          { x: stage.x + stage.width * 0.85, y: stage.y + stage.height * 0.44 },
        ]
      : [
          {
            x: stage.x + stage.width * (isLandscape ? 0.49 : 0.6),
            y: stage.y + stage.height * 0.335,
          },
          {
            x: stage.x + stage.width * (isLandscape ? 0.62 : 0.72),
            y: stage.y + stage.height * 0.285,
          },
          {
            x: stage.x + stage.width * (isLandscape ? 0.72 : 0.78),
            y: stage.y + stage.height * 0.44,
          },
        ];
    const bgScale = fgScale * (isCompactPortrait ? 0.56 : 0.68);

    const focusOf = (spk: Speaker): number =>
      state.speaker_focus[spk.id] ??
      (spk.id === state.active_speaker_id ? 1.0 : 0.0);

    const ordered = [...speakers].sort((a, b) => focusOf(a) - focusOf(b));

    const nonActiveSlots: Record<string, Point> = {};
    let slotCursor = 0;
    for (const spk of speakers) {
      if (spk.id !== state.active_speaker_id) {
        nonActiveSlots[spk.id] =
          bgSlots[Math.min(slotCursor, bgSlots.length - 1)];
        slotCursor += 1;
      } else {
        nonActiveSlots[spk.id] = bgSlots[0];
      }
    }

    const restFrame = createDefaultFrame();
    for (const spk of ordered) {
      const focus = clamp(focusOf(spk), 0.0, 1.0);
      const eased = _easeInOutCubic(focus);
      const bgPt = nonActiveSlots[spk.id];
      const cx = lerp(bgPt.x, fgCenter.x, eased);
      const cy = lerp(bgPt.y, fgCenter.y, eased);
      const sc = lerp(bgScale, fgScale, eased);

      if (focus > 0.06 && focus < 0.94) {
        const prevF = state.speaker_prev_focus[spk.id] ?? focus;
        const dir = focus > prevF ? 1.0 : -1.0;
        for (const ghostStep of [0.18, 0.34]) {
          const gU = clamp(eased - ghostStep * dir, 0.0, 1.0);
          const gx = lerp(bgPt.x, fgCenter.x, gU);
          const gy = lerp(bgPt.y, fgCenter.y, gU);
          const gSc = lerp(bgScale, fgScale, gU);
          this._drawHeadAnatomy(
            ctx,
            { x: gx, y: gy },
            gSc,
            spk,
            project.theme,
            restFrame,
            0.2,
            0.14,
            state,
            false,
            true,
          );
        }
      }

      const headFrame =
        focus >= 0.5 ? state.frame : lerpFrame(state.frame, restFrame, 0.88);
      const alpha = lerp(0.55, 1.0, eased);
      this._drawHeadAnatomy(
        ctx,
        { x: cx, y: cy },
        sc,
        spk,
        project.theme,
        headFrame,
        eased,
        alpha,
        state,
        project.render_options.show_airflow_particles && focus > 0.72,
        false,
      );
    }
  }

  private _drawHeadAnatomy(
    ctx: CanvasRenderingContext2D,
    center: Point,
    scale: number,
    speaker: Speaker,
    theme: ThemeConfig,
    frame: ArticulatoryFrame,
    focus: number,
    alpha: number,
    state: RenderState,
    showParticles: boolean,
    ghostOnly: boolean,
  ): void {
    ctx.save();
    ctx.translate(center.x, center.y);
    ctx.scale(scale, scale);

    if (focus > 0.35 && !ghostOnly) {
      const speechEnergy = clamp(
        frame.jaw_open * 0.65 +
          frame.voicing * 0.4 +
          clamp(state.sps / 10.0, 0, 1) * 0.3,
        0,
        1,
      );
      const t = state.time_sec;
      const tiltRad = clamp(
        (Math.sin(t * 5.4) * 0.035 + (frame.jaw_open - 0.2) * 0.055) *
          speechEnergy *
          focus,
        -0.085,
        0.085,
      );
      const bobY =
        (Math.sin(t * 10.8) * 3.5 + frame.jaw_open * 4.5) *
        speechEnergy *
        focus;
      const leanX =
        (Math.sin(t * 5.4 + 0.7) * 2.5 + frame.voicing * 3.0) *
        speechEnergy *
        focus;
      ctx.translate(leanX, bobY);
      // Pivot nod around the neck base so the skull tilts naturally
      ctx.translate(0, 140);
      ctx.rotate(tiltRad);
      ctx.translate(0, -140);
    }

    const spkColor = parseColor(speaker.color);
    const inactiveC = parseColor(theme.inactive_stroke);
    const skullBase = parseColor(theme.skull_stroke);
    const outlineC = withAlphaF(_lerpColor(inactiveC, skullBase, focus), alpha);
    const accentC = withAlphaF(_lerpColor(inactiveC, spkColor, focus), alpha);

    // Floating speaker name above active foreground head only
    if (!ghostOnly && focus > 0.55) {
      ctx.font = makeFont(MONO_FAMILIES, 16.0, 600);
      setLetterSpacing(ctx, 1.2);
      const lblC = withAlphaF(
        _lerpColor({ r: 135, g: 165, b: 200, a: 175 / 255 }, spkColor, focus),
        alpha,
      );
      ctx.fillStyle = rgbaString(lblC);
      drawAlignedText(
        ctx,
        trUpper(speaker.name),
        { x: -150, y: -214, width: 300, height: 24 },
        "center",
        "bottom",
      );
      setLetterSpacing(ctx, 0);
    }

    // Dynamic anatomical displacements (+x = facing right)
    const jaw = frame.jaw_open * 24.0;
    const lipClose = frame.lip_close;
    const lipRound = frame.lip_round;
    const lipProtrude = lipRound * 11.0;
    const lipDental = frame.lip_dental;

    const upperLipX = 128.0 + lipProtrude * 0.75;
    let upperLipY = 26.0 + lipClose * 7.5;

    const lowerLipX = 124.0 + lipProtrude - lipDental * 6.0;
    let lowerLipY = 39.0 + jaw * 0.95 - lipClose * 7.5 - lipDental * 6.5;
    if (lipClose > 0.7) {
      const midY = (upperLipY + lowerLipY) * 0.5;
      upperLipY = midY - 1.5;
      lowerLipY = midY + 1.5;
    }

    const chinY = 75.0 + jaw * 0.98;
    const jawCornerY = 88.0 + jaw * 0.52;

    // 1. Outer Head, Face, Nose, Lips, Jaw, Neck Profile
    ctx.strokeStyle = rgbaString(outlineC);
    ctx.lineWidth = focus > 0.5 ? 2.3 : 1.6;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    ctx.beginPath();
    ctx.moveTo(-88.0, 185.0);
    ctx.bezierCurveTo(-95.0, 115.0, -108.0, 65.0, -118.0, 12.0);
    ctx.bezierCurveTo(-136.0, -68.0, -106.0, -162.0, -14.0, -172.0);
    ctx.bezierCurveTo(64.0, -178.0, 108.0, -135.0, 114.0, -76.0);
    ctx.bezierCurveTo(116.0, -56.0, 118.0, -45.0, 138.0, -10.0);
    ctx.bezierCurveTo(148.0, 4.0, 142.0, 12.0, 124.0, 15.0);
    ctx.bezierCurveTo(
      125.0,
      20.0,
      upperLipX,
      22.0,
      upperLipX + 3.0,
      upperLipY,
    );
    ctx.bezierCurveTo(
      112.0,
      upperLipY + 3.0,
      96.0,
      upperLipY + 2.0,
      82.0,
      32.0 + jaw * 0.25,
    );
    ctx.stroke();

    // Lower jaw / lower lip / chin / throat
    ctx.beginPath();
    ctx.moveTo(82.0, 32.0 + jaw * 0.25);
    ctx.bezierCurveTo(
      98.0,
      lowerLipY - 2.0,
      lowerLipX + 2.0,
      lowerLipY - 2.0,
      lowerLipX + 4.0,
      lowerLipY + 2.0,
    );
    ctx.bezierCurveTo(
      126.0,
      lowerLipY + 14.0,
      126.0,
      chinY - 4.0,
      114.0,
      chinY + 8.0,
    );
    ctx.bezierCurveTo(
      94.0,
      chinY + 18.0,
      54.0,
      jawCornerY,
      26.0,
      jawCornerY + 6.0,
    );
    ctx.bezierCurveTo(16.0, jawCornerY + 24.0, 12.0, 140.0, 10.0, 185.0);
    ctx.stroke();

    // 2. Inner Cranium / Stylized Brain Contours
    const brainC = withAlphaF(outlineC, alpha * 0.42);
    ctx.strokeStyle = rgbaString(brainC);
    ctx.lineWidth = 1.35;

    ctx.beginPath();
    ctx.moveTo(-88.0, -28.0);
    ctx.bezierCurveTo(-108.0, -96.0, -68.0, -152.0, 4.0, -156.0);
    ctx.bezierCurveTo(62.0, -158.0, 92.0, -120.0, 88.0, -66.0);
    ctx.bezierCurveTo(60.0, -54.0, 18.0, -54.0, -18.0, -40.0);
    ctx.bezierCurveTo(-45.0, -30.0, -68.0, -18.0, -88.0, -28.0);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-72.0, -56.0);
    ctx.bezierCurveTo(-76.0, -108.0, -40.0, -138.0, 8.0, -138.0);
    ctx.bezierCurveTo(48.0, -138.0, 72.0, -110.0, 68.0, -78.0);
    ctx.stroke();

    // Eye/Brow anatomical arc (Qt start 20 deg, span 150 deg CCW -> Canvas -20 deg to -170 deg anticlockwise)
    ctx.beginPath();
    if (typeof ctx.ellipse === "function") {
      ctx.ellipse(
        85.0,
        -48.0,
        13.0,
        8.0,
        0,
        (-20 * Math.PI) / 180,
        (-170 * Math.PI) / 180,
        true,
      );
    } else {
      ctx.save();
      ctx.translate(85.0, -48.0);
      ctx.scale(13.0, 8.0);
      ctx.arc(0, 0, 1, (-20 * Math.PI) / 180, (-170 * Math.PI) / 180, true);
      ctx.restore();
    }
    ctx.stroke();

    if (ghostOnly) {
      ctx.restore();
      return;
    }

    // 3. Cervical Spine (6 Vertebrae blocks along back of neck)
    const vertC = withAlphaF(
      _lerpColor(inactiveC, skullBase, focus * 0.85),
      alpha * (focus > 0.5 ? 0.78 : 0.45),
    );
    ctx.strokeStyle = rgbaString(vertC);
    ctx.lineWidth = focus > 0.5 ? 1.45 : 1.0;
    ctx.fillStyle = rgbaString({
      r: vertC.r,
      g: vertC.g,
      b: vertC.b,
      a: (20 * alpha) / 255.0,
    });
    for (let vI = 0; vI < 6; vI++) {
      const vy = 42.0 + vI * 23.0;
      const vx = -62.0 - vI * 2.5;
      _roundRect(ctx, vx, vy, 26.0, 15.0, 3.0);
      ctx.fill();
      ctx.stroke();
    }

    // 4. Acoustic Energy Resonance Glow inside Pharynx / Oral / Nasal Cavities
    if (focus > 0.4 && frame.energy > 0.08) {
      const eAlpha = clamp(frame.energy * 0.42 * focus * alpha, 0.0, 0.48);
      const glowX = 42.0;
      const glowY = 32.0 + jaw * 0.25;
      const grad = ctx.createRadialGradient(glowX, glowY, 0.0, glowX, glowY, 74.0);
      grad.addColorStop(0.0, rgbaString(withAlphaF(spkColor, eAlpha)));
      grad.addColorStop(
        0.55,
        rgbaString(withAlphaF(parseColor(theme.velum_glow), eAlpha * 0.45)),
      );
      grad.addColorStop(1.0, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = grad;
      drawEllipsePath(ctx, glowX, glowY, 74.0, 62.0);
      ctx.fill();
    }

    // 5. Nasal Cavity & Hard Palate
    const nasalC = withAlphaF(outlineC, alpha * 0.65);
    if (frame.velum_open > 0.35 && focus > 0.5) {
      const nasalGlow = withAlphaF(
        parseColor(theme.velum_glow),
        alpha * 0.25 * frame.velum_open,
      );
      ctx.fillStyle = rgbaString(nasalGlow);
      ctx.beginPath();
      ctx.moveTo(18.0, -4.0);
      ctx.bezierCurveTo(48.0, -34.0, 98.0, -32.0, 122.0, -2.0);
      ctx.lineTo(106.0, 8.0);
      ctx.bezierCurveTo(72.0, -4.0, 38.0, -2.0, 18.0, -4.0);
      ctx.closePath();
      ctx.fill();
    }

    ctx.strokeStyle = rgbaString(nasalC);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(10.0, 4.0);
    ctx.bezierCurveTo(28.0, -36.0, 96.0, -36.0, 126.0, 4.0);
    ctx.stroke();

    // Hard Palate + Alveolar Ridge
    const palateC = withAlphaF(
      _lerpColor(inactiveC, parseColor("#E2B39C"), focus),
      alpha * 0.9,
    );
    ctx.strokeStyle = rgbaString(palateC);
    ctx.lineWidth = focus > 0.5 ? 2.0 : 1.2;
    ctx.beginPath();
    ctx.moveTo(108.0, 14.0);
    ctx.bezierCurveTo(92.0, 10.0, 78.0, 2.0, 56.0, 3.0);
    ctx.lineTo(36.0, 5.0);
    ctx.stroke();

    // Soft Palate / Velum Valve
    const velumDrop = frame.velum_open * 16.0;
    const velumFwd = frame.velum_open * 12.0;
    const velumTipX = 6.0 + velumFwd;
    const velumTipY = 26.0 + velumDrop;
    const velumCol = withAlphaF(
      _lerpColor(palateC, parseColor(theme.velum_glow), frame.velum_open * focus),
      alpha,
    );
    ctx.strokeStyle = rgbaString(velumCol);
    ctx.lineWidth = frame.velum_open > 0.3 ? 2.6 : 2.0;
    ctx.beginPath();
    ctx.moveTo(36.0, 5.0);
    ctx.bezierCurveTo(
      20.0 + velumFwd * 0.5,
      8.0 + velumDrop * 0.4,
      10.0 + velumFwd,
      18.0 + velumDrop * 0.8,
      velumTipX,
      velumTipY,
    );
    ctx.stroke();

    // Upper & Lower Incisor Teeth
    const toothAlpha = alpha * (0.45 + 0.55 * focus);
    ctx.strokeStyle = `rgba(235, 238, 244, ${((195 / 255) * toothAlpha).toFixed(4)})`;
    ctx.lineWidth = 1.3;
    ctx.fillStyle = `rgba(235, 238, 244, ${((45 / 255) * alpha * focus).toFixed(4)})`;
    _roundRect(ctx, 107.0, 15.0, 6.5, 10.5, 1.8);
    ctx.fill();
    ctx.stroke();
    _roundRect(ctx, 102.0, 36.0 + jaw * 0.92, 6.5, 10.0, 1.8);
    ctx.fill();
    ctx.stroke();

    // 6. Pharynx Posterior Wall, Epiglottis & Ringed Trachea
    const wallC = withAlphaF(outlineC, alpha * 0.82);
    ctx.strokeStyle = rgbaString(wallC);
    ctx.lineWidth = focus > 0.5 ? 1.8 : 1.2;

    ctx.beginPath();
    ctx.moveTo(-6.0, 2.0);
    ctx.bezierCurveTo(-12.0, 44.0, -14.0, 96.0, -12.0, 185.0);
    ctx.stroke();

    // Epiglottis leaf
    ctx.beginPath();
    ctx.moveTo(10.0, 96.0);
    ctx.bezierCurveTo(2.0, 82.0, 0.0, 70.0, -2.0, 62.0);
    ctx.stroke();

    // Trachea vertical walls
    const tracheaLeft = -8.0;
    const tracheaRight = 12.0;
    ctx.beginPath();
    ctx.moveTo(tracheaLeft, 114.0);
    ctx.lineTo(tracheaLeft, 185.0);
    ctx.moveTo(tracheaRight, 114.0);
    ctx.lineTo(tracheaRight, 185.0);
    ctx.stroke();

    // Trachea horizontal cartilage rungs
    const rungC = withAlphaF(
      _lerpColor(inactiveC, spkColor, focus),
      alpha * (focus > 0.5 ? 0.88 : 0.45),
    );
    ctx.strokeStyle = rgbaString(rungC);
    ctx.lineWidth = focus > 0.5 ? 2.6 : 1.5;
    ctx.beginPath();
    for (let rI = 0; rI < 6; rI++) {
      const ry = 122.0 + rI * 11.0;
      ctx.moveTo(tracheaLeft + 1.5, ry);
      ctx.lineTo(tracheaRight - 1.5, ry);
    }
    ctx.stroke();

    // 7. Deformable Tongue
    const floorY = 54.0 + jaw * 0.85;
    const tipX = lerp(66.0, 102.0, frame.tongue_tip_x);
    const tipY = lerp(floorY - 6.0, 15.0 + jaw * 0.14, frame.tongue_tip_y);
    const bladeX = lerp(
      52.0,
      74.0,
      (frame.tongue_tip_x + frame.tongue_body_x) * 0.5,
    );
    const bladeY = lerp(floorY - 10.0, 10.0 + jaw * 0.16, frame.tongue_blade_y);
    const bodyX = lerp(18.0, 56.0, frame.tongue_body_x);
    const bodyY = lerp(floorY - 12.0, 9.0 + jaw * 0.18, frame.tongue_body_y);
    const rootX = 12.0 + frame.tongue_body_x * 6.0;
    const rootY = 74.0 + jaw * 0.35;

    ctx.beginPath();
    ctx.moveTo(rootX, 88.0 + jaw * 0.35);
    ctx.bezierCurveTo(8.0, rootY, bodyX - 14.0, bodyY + 12.0, bodyX, bodyY);
    ctx.bezierCurveTo(
      bodyX + 14.0,
      bodyY - 3.0,
      bladeX - 8.0,
      bladeY - 2.0,
      bladeX,
      bladeY,
    );
    ctx.bezierCurveTo(
      bladeX + 12.0,
      bladeY,
      tipX - 10.0,
      tipY - 1.0,
      tipX,
      tipY,
    );
    ctx.bezierCurveTo(
      tipX + 3.0,
      tipY + 8.0,
      76.0,
      floorY + 4.0,
      48.0,
      floorY + 8.0,
    );
    ctx.bezierCurveTo(
      30.0,
      floorY + 10.0,
      18.0,
      92.0 + jaw * 0.35,
      rootX,
      88.0 + jaw * 0.35,
    );
    ctx.closePath();

    const tongueFill = withAlphaF(
      accentC,
      alpha * (focus > 0.5 ? 0.42 : 0.14),
    );
    const tongueStroke = withAlphaF(
      accentC,
      alpha * (focus > 0.5 ? 0.96 : 0.52),
    );
    ctx.fillStyle = rgbaString(tongueFill);
    ctx.fill();
    ctx.strokeStyle = rgbaString(tongueStroke);
    ctx.lineWidth = focus > 0.5 ? 2.4 : 1.4;
    ctx.stroke();

    // 8. Constriction Contact Highlight
    if (focus > 0.5 && frame.constriction > 0.58) {
      const cPlaces: Array<[number, Point]> = [
        [
          0.02,
          {
            x: (upperLipX + lowerLipX) * 0.5,
            y: (upperLipY + lowerLipY) * 0.5,
          },
        ],
        [0.24, { x: 94.0, y: 18.0 }],
        [0.48, { x: 62.0, y: 11.0 }],
        [0.78, { x: 26.0, y: 12.0 }],
        [0.98, { x: 2.0, y: 104.0 }],
      ];
      const cp = clamp(frame.constriction_place, 0.0, 1.0);
      let cPt = cPlaces[cPlaces.length - 1][1];
      for (let idx = 0; idx < cPlaces.length - 1; idx++) {
        const [p0, pt0] = cPlaces[idx];
        const [p1, pt1] = cPlaces[idx + 1];
        if (cp >= p0 && cp <= p1) {
          const u = (cp - p0) / Math.max(1e-4, p1 - p0);
          cPt = { x: lerp(pt0.x, pt1.x, u), y: lerp(pt0.y, pt1.y, u) };
          break;
        }
      }
      const cStrength = clamp((frame.constriction - 0.55) / 0.45, 0.0, 1.0);
      const cGrad = ctx.createRadialGradient(cPt.x, cPt.y, 0.0, cPt.x, cPt.y, 16.0);
      const cCol = withAlphaF(
        parseColor(frame.constriction > 0.88 ? "#FDE047" : theme.melody_color),
        0.65 * cStrength * alpha,
      );
      cGrad.addColorStop(0.0, rgbaString(cCol));
      cGrad.addColorStop(1.0, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = cGrad;
      drawEllipsePath(ctx, cPt.x, cPt.y, 16.0, 16.0);
      ctx.fill();
    }

    // 9. Glottis / Vocal Folds Reticle (`⊕`)
    const glX = 2.0;
    const glY = 106.0;
    const voicing = focus > 0.45 ? frame.voicing : 0.0;
    const pulse =
      voicing > 0.2 ? 0.5 + 0.5 * Math.sin(state.time_sec * 42.0) : 0.0;
    const glBase = withAlphaF(
      _lerpColor(
        inactiveC,
        parseColor(theme.glottis_color),
        Math.max(focus > 0.5 ? 0.25 : 0.0, voicing * focus),
      ),
      alpha,
    );
    const glR = 9.5 + voicing * (2.2 + pulse * 2.6);

    if (voicing > 0.25 && focus > 0.45) {
      const glGlow = ctx.createRadialGradient(glX, glY, 0.0, glX, glY, glR * 2.2);
      const gc = withAlphaF(
        parseColor(theme.glottis_color),
        0.45 * voicing * alpha,
      );
      glGlow.addColorStop(0.0, rgbaString(gc));
      glGlow.addColorStop(1.0, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = glGlow;
      drawEllipsePath(ctx, glX, glY, glR * 2.2, glR * 2.2);
      ctx.fill();
    }

    ctx.strokeStyle = rgbaString(glBase);
    ctx.lineWidth = focus > 0.5 ? 2.1 : 1.2;
    ctx.fillStyle = rgbaString({
      r: glBase.r,
      g: glBase.g,
      b: glBase.b,
      a: ((25 + 65 * voicing) * alpha) / 255.0,
    });
    drawEllipsePath(ctx, glX, glY, glR, glR);
    ctx.fill();
    ctx.stroke();

    const cross = glR * 0.62;
    ctx.beginPath();
    ctx.moveTo(glX - cross, glY);
    ctx.lineTo(glX + cross, glY);
    ctx.moveTo(glX, glY - cross);
    ctx.lineTo(glX, glY + cross);
    ctx.stroke();

    // 10. Optional Airflow Particles
    if (showParticles && state.particles.length > 0) {
      this._drawAirflowParticles(
        ctx,
        state.particles,
        frame,
        {
          x: (upperLipX + lowerLipX) * 0.5,
          y: (upperLipY + lowerLipY) * 0.5,
        },
        theme,
        alpha,
      );
    }

    ctx.restore();
  }

  private _drawAirflowParticles(
    ctx: CanvasRenderingContext2D,
    particles: AirflowParticle[],
    frame: ArticulatoryFrame,
    lipsPt: Point,
    theme: ThemeConfig,
    alpha: number,
  ): void {
    const velumCol = parseColor(theme.velum_glow);
    const oralCol = parseColor(
      frame.voicing > 0.5 ? theme.glottis_color : theme.melody_color,
    );
    for (const p of particles) {
      const u = clamp(p.progress, 0.0, 1.0);
      let px: number;
      let py: number;
      let col: RgbaColor;
      if (p.nasal) {
        if (u < 0.35) {
          const t = u / 0.35;
          px = lerp(2.0, 6.0, t) + p.lateral * 4.0;
          py = lerp(172.0, 65.0, t);
        } else if (u < 0.6) {
          const t = (u - 0.35) / 0.25;
          px = lerp(6.0, 26.0, t) + p.lateral * 4.0;
          py = lerp(65.0, 8.0, t);
        } else {
          const t = (u - 0.6) / 0.4;
          px = lerp(26.0, 128.0, t);
          py = lerp(8.0, t < 0.5 ? -14.0 : 6.0, t) + p.lateral * 4.0;
        }
        col = velumCol;
      } else {
        if (u < 0.35) {
          const t = u / 0.35;
          px = lerp(2.0, 8.0, t) + p.lateral * 4.5;
          py = lerp(172.0, 58.0, t);
        } else if (u < 0.72) {
          const t = (u - 0.35) / 0.37;
          px = lerp(8.0, lipsPt.x, t);
          py =
            lerp(42.0, lipsPt.y, t) +
            p.lateral * 5.0 * (1.0 - frame.constriction * 0.6);
        } else {
          const t = (u - 0.72) / 0.28;
          px = lipsPt.x + t * 38.0;
          py =
            lipsPt.y +
            p.lateral * (6.0 + t * 14.0 * Math.max(0.3, frame.constriction));
        }
        col = oralCol;
      }
      ctx.fillStyle = rgbaString(
        withAlphaF(col, (1.0 - u * 0.75) * 0.85 * alpha),
      );
      drawEllipsePath(ctx, px, py, p.size, p.size);
      ctx.fill();
    }
  }

  private _drawKineticWords(
    ctx: CanvasRenderingContext2D,
    stage: Rect,
    project: Project,
    state: RenderState,
  ): void {
    const words = project.words;
    if (words.length === 0 && !state.live_mic_mode) {
      return;
    }

    const isLandscape = stage.width > stage.height * 1.15;
    const isCompactPortrait =
      !isLandscape && stage.height / Math.max(1, stage.width) < 1.35;
    const anchorX =
      stage.x +
      stage.width * (isLandscape ? 0.465 : isCompactPortrait ? 0.56 : 0.615);
    const availW = stage.x + stage.width - anchorX - stage.width * 0.035;

    ctx.save();
    if (state.live_mic_mode && words.length === 0) {
      if (state.frame.energy > 0.08 && state.frame.turkish_char) {
        const spk = speakerById(project, state.active_speaker_id);
        const fSz = Math.max(24.0, stage.width * 0.065);
        ctx.font = makeFont(CONDENSED_FAMILIES, fSz, 700);
        ctx.fillStyle = spk.color;
        drawAlignedText(
          ctx,
          `${upperForLanguage(state.frame.turkish_char, project.language ?? "tr")}  [${state.frame.ipa}]`,
          {
            x: anchorX,
            y: stage.y + stage.height * 0.5,
            width: availW,
            height: fSz * 1.4,
          },
          "left",
          "middle",
        );
      }
      ctx.restore();
      return;
    }

    const curIdx =
      state.active_word_index >= 0
        ? state.active_word_index
        : state.last_spoken_index;
    if (curIdx < 0 || curIdx >= words.length) {
      ctx.restore();
      return;
    }

    const isActivelySpoken = state.active_word_index >= 0;
    const anchorY =
      stage.y +
      stage.height * (isLandscape ? 0.585 : isCompactPortrait ? 0.49 : 0.51);

    const baseSz = Math.max(
      20.0,
      Math.min(
        stage.width * (isLandscape ? 0.056 : isCompactPortrait ? 0.052 : 0.058),
        stage.height * (isCompactPortrait ? 0.044 : 0.045),
      ),
    );
    const scaleMults = [1.0, 0.74, 0.58, 0.46, 0.36];
    const alphaVals = [1.0, 0.7, 0.42, 0.18, 0.0];

    const curWord = words[curIdx];
    const enterT = easeOutCubic(clamp((state.time_sec - curWord.start) / 0.22, 0.0, 1.0));
    const pauseT = isActivelySpoken
      ? 0.0
      : easeOutCubic(clamp((state.time_sec - curWord.end) / 0.25, 0.0, 1.0));

    const slotY = (slot: number) => {
      if (slot <= 0) {
        return anchorY - baseSz * 0.28 * pauseT;
      }
      return (
        anchorY -
        baseSz * (0.98 * slot + 0.28 * pauseT) -
        Math.max(0, slot - 1) * baseSz * 0.06
      );
    };

    for (let offset = 0; offset < 5; offset++) {
      const idx = curIdx - offset;
      if (idx < 0) {
        break;
      }
      const wEv = words[idx];
      const text = upperForLanguage(effectiveWordDisplay(wEv), project.language ?? "tr");
      const spk = speakerById(project, wEv.speaker_id);

      let scale: number;
      let alpha: number;
      let yPos: number;
      let col: RgbaColor;

      if (offset === 0) {
        const spring = 0.94 + 0.06 * enterT + 0.05 * Math.sin(enterT * Math.PI);
        scale = scaleMults[0] * spring;
        alpha = clamp(enterT * 1.6, 0.0, 1.0);
        yPos = lerp(anchorY + baseSz * 0.42, slotY(0), enterT);
        const spkC = parseColor(spk.color);
        col = withAlphaF(
          _lerpColor(spkC, darkerColor(spkC, 125), pauseT),
          alpha,
        );
      } else {
        scale = lerp(scaleMults[offset - 1], scaleMults[offset], enterT);
        alpha = lerp(alphaVals[offset - 1], alphaVals[offset], enterT);
        if (alpha <= 0.01) continue;
        yPos = lerp(slotY(offset - 1), slotY(offset), enterT);
        col = { r: 225, g: 228, b: 236, a: alpha };
      }

      const fontSz = baseSz * scale;
      ctx.font = makeFont(CONDENSED_FAMILIES, fontSz, 700);
      const tw = ctx.measureText(text).width;
      if (tw > availW && tw > 1.0) {
        ctx.font = makeFont(CONDENSED_FAMILIES, fontSz * (availW / tw), 700);
      }

      ctx.fillStyle = rgbaString(col);
      drawAlignedText(
        ctx,
        text,
        {
          x: anchorX,
          y: yPos - fontSz * 0.75,
          width: availW,
          height: fontSz * 1.4,
        },
        "left",
        "middle",
      );
    }
    ctx.restore();
  }

  private static _spsHeatColor(val: number, theme: ThemeConfig): RgbaColor {
    const cLow = parseColor(theme.sps_low);
    const cMid = parseColor(theme.sps_mid);
    const cHigh = parseColor(theme.sps_high);
    if (val <= 6.5) {
      return _lerpColor(cLow, cMid, Math.max(0.0, val) / 6.5);
    }
    return _lerpColor(cMid, cHigh, (val - 6.5) / 5.5);
  }

  private _drawSpsMeter(
    ctx: CanvasRenderingContext2D,
    stage: Rect,
    project: Project,
    state: RenderState,
  ): void {
    const theme = project.theme;
    const sps = Math.max(0.0, state.sps);
    const peak = Math.max(sps, state.peak_sps);
    const col = AnatomyRenderer._spsHeatColor(sps, theme);
    const peakCol = AnatomyRenderer._spsHeatColor(peak, theme);

    const numSz = Math.max(
      34.0,
      Math.min(stage.width * 0.092, stage.height * 0.075),
    );
    const lblSz = Math.max(10.0, stage.width * 0.022);

    const boxW = stage.width * 0.34;
    const rightM = stage.x + stage.width - stage.width * 0.036;
    const stageBottom = stage.y + stage.height;
    const numRect: Rect = {
      x: rightM - boxW,
      y: stageBottom - numSz * 1.55 - lblSz * 1.5,
      width: boxW,
      height: numSz * 1.25,
    };
    const lblRect: Rect = {
      x: rightM - boxW,
      y: numRect.y + numRect.height - lblSz * 0.1,
      width: boxW,
      height: lblSz * 1.4,
    };

    ctx.save();
    if (project.render_options.show_sps_graph) {
      const isLandscape = stage.width > stage.height * 1.15;
      const isCompactPortrait =
        !isLandscape && stage.height / Math.max(1, stage.width) < 1.35;
      const cardW = Math.max(
        190.0,
        Math.min(
          stage.width * (isLandscape ? 0.28 : isCompactPortrait ? 0.38 : 0.4),
          isCompactPortrait ? 390.0 : 410.0,
        ),
      );
      const cardH = cardW * (isCompactPortrait ? 0.7 : 0.76);
      const padBottom = Math.max(14.0, stage.height * 0.016);
      const cardX = rightM - cardW;
      const cardY = stageBottom - cardH - padBottom;

      // Sleek dark-glass card
      _roundRect(ctx, cardX, cardY, cardW, cardH, 14.0);
      ctx.fillStyle = "rgba(9, 11, 17, 0.88)";
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
      ctx.lineWidth = 1.25;
      ctx.stroke();

      // 240° Segmented Radial Arc Tachometer
      const startAngle = (150.0 * Math.PI) / 180.0;
      const sweep = (240.0 * Math.PI) / 180.0;
      const endAngle = startAngle + sweep;
      const maxScale = peak > 12.0 ? Math.ceil(peak / 3.0) * 3.0 : 12.0;
      const valToAngle = (v: number) =>
        startAngle + clamp(v / maxScale, 0.0, 1.0) * sweep;

      const cx = cardX + cardW * 0.5;
      const arcR = Math.min(cardW * 0.35, cardH * 0.415);
      const cy = cardY + cardH * 0.56;
      const segW = Math.max(10.0, arcR * 0.17);
      const numSegs = 28;
      const gapRad = 0.032;
      const stepRad = sweep / numSegs;
      const segSpan = Math.max(0.01, stepRad - gapRad);

      ctx.lineCap = "butt";
      for (let s = 0; s < numSegs; s++) {
        const a0 = startAngle + s * stepRad + gapRad * 0.5;
        const a1 = a0 + segSpan;
        const lit = clamp((sps / maxScale) * numSegs - s, 0.0, 1.0);

        // Unlit base segment
        ctx.beginPath();
        ctx.arc(cx, cy, arcR, a0, a1);
        ctx.strokeStyle = "rgba(255, 255, 255, 0.09)";
        ctx.lineWidth = segW;
        ctx.stroke();

        if (lit > 0.02) {
          const segVal = ((s + 0.5) / numSegs) * maxScale;
          const segCol = AnatomyRenderer._spsHeatColor(segVal, theme);

          ctx.beginPath();
          ctx.arc(cx, cy, arcR, a0, a1);
          ctx.strokeStyle = rgbaString(withAlphaF(segCol, 0.28 * lit));
          ctx.lineWidth = segW + 5.0;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(cx, cy, arcR, a0, a1);
          ctx.strokeStyle = rgbaString(withAlphaF(segCol, 0.35 + 0.65 * lit));
          ctx.lineWidth = segW;
          ctx.stroke();
        }
      }

      // Peak-hold marker tick across the arc
      if (peak >= 0.4) {
        const peakAng = valToAngle(peak);
        const pIn = arcR - segW * 0.72;
        const pOut = arcR + segW * 0.72;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(peakAng) * pIn, cy + Math.sin(peakAng) * pIn);
        ctx.lineTo(cx + Math.cos(peakAng) * pOut, cy + Math.sin(peakAng) * pOut);
        ctx.strokeStyle = rgbaString(peakCol);
        ctx.lineWidth = 3.0;
        ctx.stroke();
      }

      // Minimal clean endpoint labels (0 and maxScale)
      const tickSz = Math.max(11.0, arcR * 0.16);
      ctx.font = makeFont(MONO_FAMILIES, tickSz, 600);
      ctx.fillStyle = "rgba(170, 178, 196, 0.78)";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const lblR = arcR + segW * 0.95;
      ctx.fillText(
        "0",
        cx + Math.cos(startAngle) * lblR,
        cy + Math.sin(startAngle) * lblR + tickSz * 0.45,
      );
      ctx.fillText(
        String(maxScale),
        cx + Math.cos(endAngle) * lblR,
        cy + Math.sin(endAngle) * lblR + tickSz * 0.45,
      );

      // Center Hero Digital Readout inside the radial ring
      const valSz = Math.max(36.0, Math.min(arcR * 0.62, 68.0));
      const unitSz = Math.max(11.0, arcR * 0.145);

      ctx.save();
      ctx.font = makeFont(CONDENSED_FAMILIES, valSz, 800);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      if (sps > 0.2) {
        ctx.shadowColor = rgbaString(withAlphaF(col, 0.55));
        ctx.shadowBlur = 14.0;
      }
      ctx.fillStyle = "#FFFFFF";
      ctx.fillText(sps.toFixed(1), cx, cy - arcR * 0.14);
      ctx.restore();

      ctx.font = makeFont(MONO_FAMILIES, unitSz, 700);
      setLetterSpacing(ctx, 1.0);
      ctx.fillStyle = rgbaString(col);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(
        project.language === "en" ? "SYL / SEC" : "HECE / SN",
        cx,
        cy + arcR * 0.26,
      );

      // Peak pill centered underneath HECE / SN
      const isAtPeak = peak >= 2.0 && sps >= peak - 0.15;
      const peakSz = Math.max(14.0, Math.min(arcR * 0.185, 22.0));
      const peakH = peakSz * 1.55;
      const peakText = `PEAK ${peak.toFixed(1)}`;
      ctx.font = makeFont(MONO_FAMILIES, peakSz, 700);
      setLetterSpacing(ctx, 0.8);
      const pw = ctx.measureText(peakText).width + 18.0;
      const pillRect: Rect = {
        x: cx - pw * 0.5,
        y: cy + arcR * 0.64 - peakH * 0.5,
        width: pw,
        height: peakH,
      };
      _roundRect(ctx, pillRect.x, pillRect.y, pillRect.width, pillRect.height, 6.0);
      ctx.fillStyle = rgbaString(withAlpha(peakCol, isAtPeak ? 60 : 28));
      ctx.fill();
      ctx.strokeStyle = rgbaString(withAlpha(peakCol, isAtPeak ? 195 : 105));
      ctx.lineWidth = 1.0;
      ctx.stroke();
      ctx.fillStyle = isAtPeak ? "#FFFFFF" : rgbaString(peakCol);
      drawAlignedText(ctx, peakText, pillRect, "center", "middle");
      setLetterSpacing(ctx, 0);
    } else {
      // Main numeric readout + label
      ctx.font = makeFont(CONDENSED_FAMILIES, numSz, 700);
      ctx.fillStyle = rgbaString(col);
      drawAlignedText(ctx, sps.toFixed(1), numRect, "right", "bottom");

      ctx.font = makeFont(MONO_FAMILIES, lblSz, 600);
      setLetterSpacing(ctx, 1.4);
      ctx.fillStyle = "rgb(210, 214, 224)";
      drawAlignedText(ctx, "HECE / SANİYE", lblRect, "right", "top");
      setLetterSpacing(ctx, 0);
    }
    ctx.restore();
  }

  private _drawAdvancedOverlays(
    ctx: CanvasRenderingContext2D,
    stage: Rect,
    project: Project,
    state: RenderState,
  ): void {
    const opts = project.render_options;
    const pad = stage.width * 0.025;
    const stageBottom = stage.y + stage.height;
    const stageRight = stage.x + stage.width;

    ctx.save();
    // 1. IPA & Articulation Telemetry Pill
    if (opts.show_ipa_badge) {
      const isLandscape = stage.width > stage.height * 1.15;
      const isCompactPortrait =
        !isLandscape && stage.height / Math.max(1, stage.width) < 1.35;
      const f = state.frame;
      const pillW = stage.width * (isLandscape ? 0.42 : 0.5);
      const pillH = Math.max(
        isCompactPortrait ? 40.0 : 46.0,
        stage.height * (isCompactPortrait ? 0.04 : 0.044),
      );
      const pillY =
        stageBottom -
        pillH -
        (opts.show_waveform_bar
          ? stage.height * (isCompactPortrait ? 0.048 : 0.054)
          : stage.height * 0.02);
      const pill: Rect = {
        x: stage.x + pad,
        y: pillY,
        width: pillW,
        height: pillH,
      };

      _roundRect(ctx, pill.x, pill.y, pill.width, pill.height, 8.0);
      ctx.fillStyle = "rgba(15, 17, 24, 0.7843)";
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.1333)";
      ctx.lineWidth = 1.0;
      ctx.stroke();

      ctx.font = makeFont(MONO_FAMILIES, pillH * 0.44, 700);
      ctx.fillStyle = speakerById(project, state.active_speaker_id).color;
      const chLbl = f.turkish_char ? upperForLanguage(f.turkish_char, project.language ?? "tr") : "—";
      drawAlignedText(
        ctx,
        `${chLbl} /${f.ipa}/`,
        { x: pill.x + 10, y: pill.y, width: pillW * 0.28, height: pillH },
        "left",
        "middle",
      );

      ctx.font = makeFont(SANS_FAMILIES, pillH * 0.3, 500);
      ctx.fillStyle = "rgb(210, 214, 226)";
      drawAlignedText(
        ctx,
        `${localizePhoneticLabel(f.manner_label, project.language === "en" ? "en" : "tr")} · ${localizePhoneticLabel(f.place_label, project.language === "en" ? "en" : "tr")}`,
        {
          x: pill.x + pillW * 0.28,
          y: pill.y,
          width: pillW * 0.69,
          height: pillH,
        },
        "right",
        "middle",
      );

      // Detailed Vocal Analysis Telemetry Card directly above the IPA pill
      const cardH = isCompactPortrait
        ? Math.max(102.0, Math.min(stage.height * 0.115, 138.0))
        : Math.max(115.0, Math.min(stage.height * 0.115, 175.0));
      const cardY = pillY - Math.max(10.0, stage.height * 0.008) - cardH;
      const cardX = stage.x + pad;
      const cardW = pillW;

      _roundRect(ctx, cardX, cardY, cardW, cardH, 12.0);
      ctx.fillStyle = "rgba(9, 11, 17, 0.88)";
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
      ctx.lineWidth = 1.25;
      ctx.stroke();

      const inPadX = Math.max(14.0, cardW * 0.045);
      const inPadY = Math.max(10.0, cardH * 0.09);
      const inW = cardW - inPadX * 2.0;
      const hdrSz = Math.max(10.5, Math.min(cardW * 0.028, 14.5));
      const isEn = project.language === "en";
      const spkColor = speakerById(project, state.active_speaker_id).color;

      // Row 1: Header + Pitch Note + F1/F2
      ctx.font = makeFont(MONO_FAMILIES, hdrSz, 700);
      setLetterSpacing(ctx, 0.8);
      ctx.fillStyle = "rgba(185, 194, 212, 0.92)";
      drawAlignedText(
        ctx,
        isEn ? "VOCAL ANALYSIS" : "VOKAL ANALİZ",
        { x: cardX + inPadX, y: cardY + inPadY, width: inW * 0.45, height: hdrSz * 1.3 },
        "left",
        "middle",
      );
      setLetterSpacing(ctx, 0);

      const noteLbl = hzToNoteLabel(state.f0_hz);
      const formantTxt = `  ·  F1 ${Math.round(f.f1_hz)}  F2 ${Math.round(f.f2_hz)} Hz`;
      ctx.font = makeFont(MONO_FAMILIES, hdrSz * 0.95, 600);
      const formantW = ctx.measureText(formantTxt).width;
      ctx.font = makeFont(MONO_FAMILIES, hdrSz * 1.02, 700);
      const noteW = ctx.measureText(noteLbl).width;
      const rightStart = cardX + inPadX + inW - (noteW + formantW);
      const row1MidY = cardY + inPadY + hdrSz * 0.65;

      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillStyle = state.f0_hz >= 35 ? project.theme.melody_color : "rgba(185, 194, 212, 0.6)";
      ctx.fillText(noteLbl, rightStart, row1MidY);

      ctx.font = makeFont(MONO_FAMILIES, hdrSz * 0.95, 600);
      ctx.fillStyle = "rgba(220, 226, 238, 0.9)";
      ctx.fillText(formantTxt, rightStart + noteW, row1MidY);

      // Rows 2 & 3: 2x2 grid of live telemetry bars
      const metrics: Array<{ label: string; val: number; color: string }> = [
        { label: isEn ? "VOICING" : "ÖTÜMLÜLÜK", val: clamp(f.voicing, 0, 1), color: project.theme.glottis_color },
        { label: isEn ? "ENERGY" : "ENERJİ", val: clamp(f.energy, 0, 1), color: spkColor },
        { label: isEn ? "JAW OPEN" : "ÇENE", val: clamp(f.jaw_open, 0, 1), color: project.theme.melody_color },
        { label: isEn ? "NASAL" : "NAZAL", val: clamp(f.velum_open, 0, 1), color: project.theme.velum_glow },
      ];

      const gridTop = cardY + inPadY + hdrSz * 1.95;
      const gridH = cardY + cardH - inPadY - gridTop;
      const colGap = Math.max(14.0, inW * 0.055);
      const cellW = (inW - colGap) * 0.5;
      const rowH = gridH * 0.5;
      const lblSz = Math.max(9.5, Math.min(cardW * 0.025, 13.0));
      const barH = 6.0;

      for (let m = 0; m < metrics.length; m++) {
        const colIdx = m % 2;
        const rowIdx = Math.floor(m / 2);
        const cxCell = cardX + inPadX + colIdx * (cellW + colGap);
        const cyCell = gridTop + rowIdx * rowH;
        const item = metrics[m];

        ctx.font = makeFont(MONO_FAMILIES, lblSz, 600);
        ctx.fillStyle = "rgba(180, 188, 206, 0.88)";
        drawAlignedText(
          ctx,
          item.label,
          { x: cxCell, y: cyCell, width: cellW * 0.65, height: lblSz * 1.3 },
          "left",
          "top",
        );

        ctx.fillStyle = "#FFFFFF";
        drawAlignedText(
          ctx,
          `${Math.round(item.val * 100)}%`,
          { x: cxCell + cellW * 0.65, y: cyCell, width: cellW * 0.35, height: lblSz * 1.3 },
          "right",
          "top",
        );

        const barY = cyCell + lblSz * 1.45;
        _roundRect(ctx, cxCell, barY, cellW, barH, 3.0);
        ctx.fillStyle = "rgba(255, 255, 255, 0.10)";
        ctx.fill();

        const fillW = Math.max(barH, cellW * item.val);
        if (item.val > 0.01) {
          _roundRect(ctx, cxCell, barY, fillW, barH, 3.0);
          ctx.fillStyle = item.color;
          ctx.fill();
        }
      }
    }

    // 2. Mini F1/F2 Turkish Vowel Triangle
    if (opts.show_formant_chart) {
      const isLandscape = stage.width > stage.height * 1.15;
      const cw = stage.width * (isLandscape ? 0.145 : 0.21);
      const ch = cw * 0.85;
      const yFrac = isLandscape ? 0.28 : 0.45;
      const chart: Rect = {
        x: stageRight - cw - pad,
        y: stage.y + stage.height * yFrac,
        width: cw,
        height: ch,
      };

      _roundRect(ctx, chart.x, chart.y, chart.width, chart.height, 8.0);
      ctx.fillStyle = "rgba(12, 14, 22, 0.7451)";
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.1255)";
      ctx.lineWidth = 1.0;
      ctx.stroke();

      ctx.font = makeFont(MONO_FAMILIES, Math.max(8.0, cw * 0.08), 600);
      ctx.fillStyle = "rgb(150, 160, 180)";
      drawAlignedText(
        ctx,
        "F1/F2 ÜNLÜ ALANI",
        { x: chart.x + 8, y: chart.y + 4, width: cw - 16, height: 16 },
        "left",
        "top",
      );

      const inner: Rect = {
        x: chart.x + 14,
        y: chart.y + 22,
        width: chart.width - 28,
        height: chart.height - 34,
      };
      const toPt = (f1: number, f2: number): Point => {
        const nx = clamp((2500.0 - f2) / 1800.0, 0.0, 1.0);
        const ny = clamp((f1 - 240.0) / 620.0, 0.0, 1.0);
        return {
          x: inner.x + nx * inner.width,
          y: inner.y + ny * inner.height,
        };
      };

      const vowels: Array<[string, number, number]> = [
        ["i", 290, 2320],
        ["ü", 295, 1880],
        ["e", 500, 1950],
        ["a", 760, 1180],
        ["o", 480, 920],
        ["u", 320, 820],
      ];
      ctx.font = makeFont(MONO_FAMILIES, Math.max(9.0, cw * 0.085), 700);
      ctx.fillStyle = "rgba(135, 145, 168, 0.6667)";
      for (const [lbl, vf1, vf2] of vowels) {
        const pt = toPt(vf1, vf2);
        drawAlignedText(
          ctx,
          lbl,
          { x: pt.x - 10, y: pt.y - 8, width: 20, height: 16 },
          "center",
          "middle",
        );
      }

      if (state.frame.energy > 0.08) {
        const livePt = toPt(state.frame.f1_hz, state.frame.f2_hz);
        ctx.fillStyle = speakerById(project, state.active_speaker_id).color;
        ctx.strokeStyle = "#FFFFFF";
        ctx.lineWidth = 1.3;
        drawEllipsePath(ctx, livePt.x, livePt.y, 5.0, 5.0);
        ctx.fill();
        ctx.stroke();
      }
    }

    // 3. Compact Waveform Bar
    if (opts.show_waveform_bar && state.waveform_slice.length > 0) {
      const isLandscape = stage.width > stage.height * 1.15;
      const isCompactPortrait =
        !isLandscape && stage.height / Math.max(1, stage.width) < 1.35;
      const wfH = Math.max(
        isCompactPortrait ? 22.0 : 26.0,
        stage.height * (isCompactPortrait ? 0.026 : 0.032),
      );
      const wfRect: Rect = {
        x: stage.x + pad,
        y: stageBottom - wfH - Math.max(14.0, stage.height * 0.016),
        width: stage.width * (isLandscape ? 0.52 : 0.5),
        height: wfH,
      };
      const n = state.waveform_slice.length;
      const barW = wfRect.width / Math.max(1, n);
      const spkC = parseColor(
        speakerById(project, state.active_speaker_id).color,
      );
      const dimC: RgbaColor = { r: 110, g: 118, b: 136, a: 1.0 };
      const halfIdx = Math.floor(n / 2);
      const wfCenterY = wfRect.y + wfRect.height * 0.5;

      for (let idx = 0; idx < n; idx++) {
        const amp = state.waveform_slice[idx];
        const bh = Math.max(2.0, clamp(amp, 0.0, 1.0) * wfRect.height);
        const bx = wfRect.x + idx * barW;
        const by = wfCenterY - bh * 0.5;
        const isPast = idx <= halfIdx;
        const c = withAlpha(isPast ? spkC : dimC, isPast ? 200 : 110);
        ctx.fillStyle = rgbaString(c);
        _roundRect(ctx, bx, by, Math.max(1.5, barW * 0.68), bh, 1.0);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private _drawBottomLyrics(
    ctx: CanvasRenderingContext2D,
    bottom: Rect,
    project: Project,
    state: RenderState,
    isLandscape: boolean,
  ): void {
    const theme = project.theme;
    ctx.save();

    const words = project.words;
    const lyricSz = Math.max(
      18.0,
      Math.min(
        bottom.height * (isLandscape ? 0.28 : 0.24),
        bottom.width * 0.038,
      ),
    );
    const lineH = lyricSz * 1.42;
    const visibleH = Math.min(bottom.height, lineH * 2.08);
    const lyricsRect: Rect = {
      x: bottom.x,
      y: bottom.y + Math.max(0.0, (bottom.height - visibleH) * 0.5),
      width: bottom.width,
      height: visibleH,
    };

    if (words.length === 0) {
      if (state.live_mic_mode) {
        const hintSz = Math.max(14.0, lyricSz * 0.72);
        ctx.font = makeFont(SANS_FAMILIES, hintSz, 500);
        ctx.fillStyle = theme.lyrics_upcoming;
        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        const hint =
          "Canlı mikrofon analizi aktif — konuştuğunuz veya söylediğiniz sesler gerçek zamanlı olarak artiküle ediliyor.";
        const hintTokens = hint.split(" ");
        let line = "";
        let hy = lyricsRect.y;
        const hStep = hintSz * 1.35;
        for (const tok of hintTokens) {
          const test = line ? `${line} ${tok}` : tok;
          if (line && ctx.measureText(test).width > lyricsRect.width) {
            ctx.fillText(line, lyricsRect.x, hy);
            hy += hStep;
            line = tok;
            if (hy + hStep > lyricsRect.y + lyricsRect.height + 4.0) {
              break;
            }
          } else {
            line = test;
          }
        }
        if (line && hy <= lyricsRect.y + lyricsRect.height) {
          ctx.fillText(line, lyricsRect.x, hy);
        }
      }
      ctx.restore();
      return;
    }

    const spokenIdx =
      state.active_word_index >= 0
        ? state.active_word_index
        : state.last_spoken_index;

    const regularFont = makeFont(SANS_FAMILIES, lyricSz, 500);
    const boldFont = makeFont(SANS_FAMILIES, lyricSz, 700);
    ctx.font = boldFont;
    const spaceW = ctx.measureText(" ").width;

    interface WrappedWord {
      idx: number;
      disp: string;
      x: number;
      w: number;
    }
    const rows: WrappedWord[][] = [];
    let curRow: WrappedWord[] = [];
    let rx = 0;
    let prevLineIdx = words[0].line_index;

    for (let idx = 0; idx < words.length; idx++) {
      const wEv = words[idx];
      const disp = effectiveWordDisplay(wEv);
      const tw = ctx.measureText(disp).width;
      if (
        curRow.length > 0 &&
        (wEv.line_index !== prevLineIdx || rx + tw > lyricsRect.width)
      ) {
        rows.push(curRow);
        curRow = [];
        rx = 0;
      }
      prevLineIdx = wEv.line_index;
      curRow.push({ idx, disp, x: rx, w: tw });
      rx += tw + spaceW;
    }
    if (curRow.length > 0) {
      rows.push(curRow);
    }

    let activeRow = 0;
    if (spokenIdx >= 0) {
      for (let r = 0; r < rows.length; r++) {
        if (rows[r].some((item) => item.idx === spokenIdx)) {
          activeRow = r;
          break;
        }
      }
    }

    const anchorRowOffset = 0;
    const targetTopRow = Math.max(0, activeRow - anchorRowOffset);
    const prevTopRow = Math.max(0, targetTopRow - 1);
    const activeRowStart =
      rows[activeRow]?.[0] !== undefined
        ? words[rows[activeRow][0].idx].start
        : 0;
    const scrollT =
      spokenIdx >= 0
        ? easeOutCubic(clamp((state.time_sec - activeRowStart) / 0.28, 0.0, 1.0))
        : 1.0;
    const scrollY = lerp(prevTopRow * lineH, targetTopRow * lineH, scrollT);

    const canClip = typeof ctx.clip === "function";
    if (canClip) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(
        lyricsRect.x,
        lyricsRect.y,
        lyricsRect.width,
        lyricsRect.height,
      );
      ctx.clip();
    }

    const upcomingCol = parseColor(theme.lyrics_upcoming);
    const spokenCol = parseColor(theme.lyrics_spoken);
    const lyricsBottom = lyricsRect.y + lyricsRect.height;

    for (let r = 0; r < rows.length; r++) {
      const cy = lyricsRect.y + r * lineH - scrollY;
      if (cy + lineH < lyricsRect.y - 4.0 || cy > lyricsBottom + 4.0) {
        continue;
      }

      let rowAlpha = 1.0;
      if (cy < lyricsRect.y) {
        rowAlpha = clamp(1.0 - (lyricsRect.y - cy) / (lineH * 0.7), 0.0, 1.0);
      } else if (cy + lineH > lyricsBottom) {
        rowAlpha = clamp(
          1.0 - (cy + lineH - lyricsBottom) / (lineH * 0.8),
          0.0,
          1.0,
        );
      }
      if (rowAlpha <= 0.02) continue;

      for (const item of rows[r]) {
        const wEv = words[item.idx];
        const isCurrent = item.idx === state.active_word_index;
        const isSpoken = item.idx <= spokenIdx;
        const cx = lyricsRect.x + item.x;

        let lift = 0.0;
        if (isCurrent) {
          const p = clamp(state.word_progress, 0.0, 1.0);
          lift = lyricSz * 0.11 * Math.sin(easeOutCubic(p) * Math.PI * 0.85);
        } else if (isSpoken && state.time_sec > wEv.end) {
          const settle = easeOutCubic(
            clamp((state.time_sec - wEv.end) / 0.18, 0.0, 1.0),
          );
          lift = lyricSz * 0.06 * (1.0 - settle);
        }

        ctx.font = isCurrent ? boldFont : regularFont;
        const yDraw = cy - lift;

        if (isCurrent) {
          const p = easeOutQuad(clamp(state.word_progress, 0.0, 1.0));
          ctx.fillStyle = rgbaString(withAlphaF(upcomingCol, upcomingCol.a * rowAlpha));
          drawAlignedText(
            ctx,
            item.disp,
            { x: cx, y: yDraw, width: item.w + 4.0, height: lineH },
            "left",
            "middle",
          );

          const sweepW = Math.max(1.0, item.w * p + 2.0);
          if (canClip) {
            ctx.save();
            ctx.beginPath();
            ctx.rect(cx - 1.0, yDraw - 2.0, sweepW + 2.0, lineH + 4.0);
            ctx.clip();
          }
          ctx.fillStyle = rgbaString(withAlphaF(spokenCol, spokenCol.a * rowAlpha));
          drawAlignedText(
            ctx,
            item.disp,
            { x: cx, y: yDraw, width: item.w + 4.0, height: lineH },
            "left",
            "middle",
          );
          if (canClip) {
            ctx.restore();
          }

          const spk = speakerById(project, wEv.speaker_id);
          const spkCol = parseColor(spk.color);
          ctx.fillStyle = rgbaString(withAlphaF(spkCol, 0.85 * rowAlpha));
          ctx.fillRect(cx, yDraw + lineH * 0.82, item.w * p, 2.0);
        } else {
          const baseCol = isSpoken ? spokenCol : upcomingCol;
          ctx.fillStyle = rgbaString(withAlphaF(baseCol, baseCol.a * rowAlpha));
          drawAlignedText(
            ctx,
            item.disp,
            { x: cx, y: yDraw, width: item.w + 4.0, height: lineH },
            "left",
            "middle",
          );
        }
      }
    }

    if (canClip) {
      ctx.restore();
    }

    ctx.restore();
  }
}
