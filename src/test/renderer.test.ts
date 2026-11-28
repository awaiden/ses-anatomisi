import { describe, expect, it, vi } from "vitest";
import { captureScenePngBytes, captureSceneRgbaBytes } from "../lib/exportPipeline";
import { ArticulationEvaluator } from "../lib/phonetics";
import {
  AnatomyRenderer,
  SceneStateTracker,
  sampleAnalysisAt,
  samplePitchTrail,
  sampleWaveformWindow,
} from "../lib/renderer";
import {
  THEME_PRESETS,
  createDefaultFrame,
  createDefaultProject,
  effectiveWordDisplay,
  type Project,
  type RenderState,
  type TrackAnalysis,
} from "../types/studio";

function makeSampleProject(overrides: Partial<Project> = {}): Project {
  return createDefaultProject({
    title: "DELÜ TEST",
    subtitle: "Allame & Leşker",
    speakers: [
      { id: "spk_1", name: "ALLAME", color: "#E86B43" },
      { id: "spk_2", name: "LEŞKER AŞAKIR", color: "#5BB4FF" },
    ],
    words: [
      {
        text: "Tara",
        display_text: "",
        start: 0.15,
        end: 0.45,
        speaker_id: "spk_1",
        line_index: 0,
      },
      {
        text: "beni",
        display_text: "",
        start: 0.47,
        end: 0.72,
        speaker_id: "spk_1",
        line_index: 0,
      },
      {
        text: "pezevenk",
        display_text: "P******K",
        start: 0.78,
        end: 1.18,
        speaker_id: "spk_2",
        line_index: 1,
      },
    ],
    duration_sec: 1.6,
    ...overrides,
  });
}

function makeSampleAnalysis(durationSec = 1.6): TrackAnalysis {
  const hop = 0.01;
  const n = Math.round(durationSec / hop);
  const times = Array.from({ length: n }, (_, i) => i * hop);
  return {
    sr: 44100,
    duration_sec: durationSec,
    hop_sec: hop,
    times,
    rms: times.map(() => 0.25),
    rms_norm: times.map(() => 0.65),
    f0_hz: times.map((_, i) => (i % 5 === 0 ? 0 : 185)),
    voicing: times.map(() => 0.9),
    f1_hz: times.map(() => 520),
    f2_hz: times.map(() => 1820),
    zcr: times.map(() => 0.08),
    centroid: times.map(() => 1500),
    onset_env: times.map(() => 0.3),
    waveform_min: times.map(() => -0.35),
    waveform_max: times.map(() => 0.4),
  };
}

function makeSampleRenderState(overrides: Partial<RenderState> = {}): RenderState {
  const frame = createDefaultFrame();
  frame.energy = 0.85;
  frame.voicing = 1.0;
  frame.jaw_open = 0.7;
  frame.velum_open = 0.9;
  frame.constriction = 0.92;
  frame.constriction_place = 0.24;
  frame.turkish_char = "a";
  frame.ipa = "ɑ";
  frame.manner_label = "Açık Ünlü";
  frame.place_label = "Arka";

  return {
    time_sec: 0.3,
    active_speaker_id: "spk_1",
    speaker_focus: { spk_1: 1.0, spk_2: 0.0 },
    speaker_prev_focus: { spk_1: 1.0, spk_2: 0.0 },
    frame,
    f0_hz: 195,
    pitch_history: [
      [0.1, 175],
      [0.5, 190],
      [0.9, 195],
    ],
    sps: 7.4,
    peak_sps: 9.2,
    sps_history: [
      [0.0, 3.2],
      [0.5, 6.1],
      [1.0, 7.4],
    ],
    active_word_index: 0,
    last_spoken_index: 0,
    word_progress: 0.5,
    particles: [
      { progress: 0.4, lateral: 0.1, nasal: false, speed: 1.5, size: 3.0 },
      { progress: 0.6, lateral: -0.2, nasal: true, speed: 1.4, size: 2.5 },
    ],
    waveform_slice: [0.2, 0.4, 0.7, 0.5, 0.3, 0.6],
    live_mic_mode: false,
    ...overrides,
  };
}

describe("AnatomyRenderer Canvas 2D rendering", () => {
  it("renders cleanly across multiple resolutions and draws stage + anatomy", () => {
    const renderer = new AnatomyRenderer();
    const project = makeSampleProject();
    project.render_options.show_airflow_particles = true;
    project.render_options.show_ipa_badge = true;
    project.render_options.show_formant_chart = true;
    project.render_options.show_waveform_bar = true;
    project.render_options.show_sps_graph = true;

    const state = makeSampleRenderState();

    for (const [width, height] of [
      [1280, 720],
      [1920, 1080],
      [640, 480],
    ] as const) {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      expect(ctx).not.toBeNull();

      const fillRectSpy = vi.spyOn(ctx!, "fillRect");
      const strokeRectSpy = vi.spyOn(ctx!, "strokeRect");
      const bezierSpy = vi.spyOn(ctx!, "bezierCurveTo");
      const fillTextSpy = vi.spyOn(ctx!, "fillText");

      expect(() =>
        renderer.render(ctx!, { x: 0, y: 0, width, height }, project, state),
      ).not.toThrow();

      expect(fillRectSpy).toHaveBeenCalledWith(0, 0, width, height);
      expect(strokeRectSpy).toHaveBeenCalled();
      expect(bezierSpy.mock.calls.length).toBeGreaterThan(10);
      expect(fillTextSpy.mock.calls.length).toBeGreaterThan(5);
    }
  });

  it("supports every THEME_PRESETS configuration", () => {
    const expectedPresets = [
      "Ses Anatomisi Classic",
      "Neon Cyber",
      "Medical Blueprint",
      "Crimson Studio",
    ] as const;

    expect(Object.keys(THEME_PRESETS)).toEqual(expectedPresets);

    const renderer = new AnatomyRenderer();
    const state = makeSampleRenderState();

    for (const presetName of expectedPresets) {
      const preset = THEME_PRESETS[presetName];
      const project = makeSampleProject({
        theme: { ...preset, speaker_palette: [...preset.speaker_palette] },
        render_options: {
          ...makeSampleProject().render_options,
          theme_name: presetName,
        },
      });
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d")!;
      const bgFills: string[] = [];
      const origFillRect = ctx.fillRect.bind(ctx);
      vi.spyOn(ctx, "fillRect").mockImplementation((x, y, w, h) => {
        if (x === 0 && y === 0 && w === 1280 && h === 720) {
          bgFills.push(String(ctx.fillStyle));
        }
        origFillRect(x, y, w, h);
      });

      renderer.render(ctx, { x: 0, y: 0, width: 1280, height: 720 }, project, state);
      expect(bgFills).toContain(preset.bg_color);
    }
  });

  it("respects watermark visibility flag and live mic mode", () => {
    const renderer = new AnatomyRenderer();

    const visibleCanvas = document.createElement("canvas");
    const visibleCtx = visibleCanvas.getContext("2d")!;
    const visibleTexts: string[] = [];
    vi.spyOn(visibleCtx, "fillText").mockImplementation((txt) => {
      visibleTexts.push(txt);
    });

    const projectVisible = makeSampleProject();
    projectVisible.render_options.show_watermark = true;
    projectVisible.render_options.watermark = "@testkanal";
    renderer.render(
      visibleCtx,
      { x: 0, y: 0, width: 1080, height: 1920 },
      projectVisible,
      makeSampleRenderState({ live_mic_mode: true }),
    );
    expect(visibleTexts).toContain("@testkanal");
    expect(visibleTexts).toContain("CANLI MİKROFON");

    const hiddenCanvas = document.createElement("canvas");
    const hiddenCtx = hiddenCanvas.getContext("2d")!;
    const hiddenTexts: string[] = [];
    vi.spyOn(hiddenCtx, "fillText").mockImplementation((txt) => {
      hiddenTexts.push(txt);
    });

    const projectHidden = makeSampleProject();
    projectHidden.render_options.show_watermark = false;
    projectHidden.render_options.watermark = "@testkanal";
    renderer.render(
      hiddenCtx,
      { x: 0, y: 0, width: 1080, height: 1920 },
      projectHidden,
      makeSampleRenderState(),
    );
    expect(hiddenTexts).not.toContain("@testkanal");
    expect(hiddenTexts).not.toContain("CANLI MİKROFON");
  });

  it("renders censor mask via effectiveWordDisplay and multi-speaker subtitles", () => {
    const maskedWord = {
      text: "pezevenk",
      display_text: "P******K",
      start: 0.78,
      end: 1.18,
      speaker_id: "spk_2",
      line_index: 1,
    };
    expect(effectiveWordDisplay(maskedWord)).toBe("P******K");
    expect(
      effectiveWordDisplay({
        ...maskedWord,
        display_text: "",
      }),
    ).toBe("pezevenk");

    const renderer = new AnatomyRenderer();
    const project = makeSampleProject();
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d")!;
    const drawnTexts: string[] = [];
    vi.spyOn(ctx, "fillText").mockImplementation((txt) => {
      drawnTexts.push(txt);
    });

    const state = makeSampleRenderState({
      time_sec: 0.95,
      active_speaker_id: "spk_2",
      speaker_focus: { spk_1: 0.25, spk_2: 0.75 },
      speaker_prev_focus: { spk_1: 0.4, spk_2: 0.6 },
      active_word_index: 2,
      last_spoken_index: 2,
      word_progress: 0.4,
    });

    renderer.render(ctx, { x: 0, y: 0, width: 1080, height: 1920 }, project, state);

    expect(drawnTexts).toContain("P******K");
    expect(drawnTexts).not.toContain("pezevenk");
    expect(drawnTexts).not.toContain("PEZEVENK");
    expect(drawnTexts).toContain("ALLAME");
    expect(drawnTexts).toContain("LEŞKER AŞAKIR");
    expect(drawnTexts).toContain("DELÜ TEST");
  });
});

describe("SceneStateTracker and export capture helpers", () => {
  it("tracks smooth speaker focus, airflow particles, and analysis sampling", () => {
    const project = makeSampleProject();
    project.render_options.show_airflow_particles = true;
    const analysis = makeSampleAnalysis();
    const evaluator = new ArticulationEvaluator();
    const tracker = new SceneStateTracker();
    tracker.reset(project.speakers);

    const [frame1, idx1, prog1] = evaluator.evaluate(0.3, project.words);
    const sample1 = sampleAnalysisAt(analysis, 0.3);
    const trail1 = samplePitchTrail(analysis, 0.3);
    const wf1 = sampleWaveformWindow(analysis, 0.3);

    expect(sample1.f0Hz).toBeGreaterThanOrEqual(0);
    expect(trail1.length).toBeGreaterThan(0);
    expect(wf1).toHaveLength(36);

    const st1 = tracker.step(
      0.3,
      project,
      frame1,
      idx1,
      prog1,
      sample1.f0Hz,
      trail1,
      5.5,
      5.5,
      [[0.5, 5.5]],
      null,
      wf1,
    );
    expect(st1.active_speaker_id).toBe("spk_1");
    expect(st1.speaker_focus.spk_1).toBe(1.0);

    // Advance smoothly into spk_2's word (0.78..1.18) via small steps so focus transitions smoothly.
    let st2 = st1;
    for (let t = 0.35; t <= 0.9; t += 0.05) {
      const [fr, idx, prog] = evaluator.evaluate(t, project.words);
      st2 = tracker.step(t, project, fr, idx, prog, 185, trail1, 6.2);
    }
    expect(st2.active_speaker_id).toBe("spk_2");
    expect(st2.speaker_focus.spk_2).toBeGreaterThan(0.5);
    expect(st2.speaker_focus.spk_1).toBeLessThan(0.5);
    expect(st2.particles.length).toBeGreaterThan(0);
  });

  it("captures RGBA8888 pixel bytes and PNG bytes at target aspect resolutions", async () => {
    const state = makeSampleRenderState();

    const portraitProject = makeSampleProject();
    portraitProject.render_options.aspect_ratio = "9:16";
    const portraitRgba = captureSceneRgbaBytes(portraitProject, state);
    expect(portraitRgba).toBeInstanceOf(Uint8Array);
    expect(portraitRgba.byteLength).toBe(1080 * 1920 * 4);

    const landscapeProject = makeSampleProject();
    landscapeProject.render_options.aspect_ratio = "16:9";
    const landscapeRgba = captureSceneRgbaBytes(landscapeProject, state);
    expect(landscapeRgba.byteLength).toBe(1920 * 1080 * 4);

    const squareProject = makeSampleProject();
    squareProject.render_options.aspect_ratio = "1:1";
    const squareRgba = captureSceneRgbaBytes(squareProject, state);
    expect(squareRgba.byteLength).toBe(1080 * 1080 * 4);

    const pngBytes = await captureScenePngBytes(portraitProject, state);
    expect(pngBytes).toBeInstanceOf(Uint8Array);
    expect(Array.from(pngBytes.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });
});
