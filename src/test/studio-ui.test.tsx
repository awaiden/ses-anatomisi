import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createAgent } from "@ui-sdk/react/agent";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { TransportBar, type TransportBarProps } from "../components/TransportBar";
import {
  createDefaultProject,
  createDefaultRenderOptions,
  type AppPreferences,
  type ImportedLyricsResult,
  type Project,
  type TrackAnalysis,
  type WordEvent,
} from "../types/studio";

const invokeMock = vi.fn();
const listenMock = vi.fn();
const openDialogMock = vi.fn();
const saveDialogMock = vi.fn();
const openPathMock = vi.fn();
const revealItemInDirMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: (...args: unknown[]) => listenMock(...args),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: (...args: unknown[]) => openDialogMock(...args),
  save: (...args: unknown[]) => saveDialogMock(...args),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openPath: (...args: unknown[]) => openPathMock(...args),
  revealItemInDir: (...args: unknown[]) => revealItemInDirMock(...args),
}));

// Create one bridge for the entire test file per @ui-sdk/react/agent guidelines.
const agent = createAgent();

function makeStereoPcmBuffer(durationSec = 3.0, sr = 44100): ArrayBuffer {
  const nFrames = Math.max(1, Math.round(durationSec * sr));
  const channels = 2;
  const buf = new ArrayBuffer(8 + nFrames * channels * 4);
  const view = new DataView(buf);
  view.setUint32(0, sr, true);
  view.setUint32(4, channels, true);
  const samples = new Float32Array(buf, 8, nFrames * channels);
  for (let i = 0; i < nFrames; i++) {
    const val = 0.25 * Math.sin((2 * Math.PI * 220 * i) / sr);
    samples[i * 2] = val;
    samples[i * 2 + 1] = val;
  }
  return buf;
}

function makeTrackAnalysis(durationSec = 3.0): TrackAnalysis {
  const hop = 0.02;
  const n = Math.max(10, Math.round(durationSec / hop));
  const times = Array.from({ length: n }, (_, i) => i * hop);
  return {
    sr: 44100,
    duration_sec: durationSec,
    hop_sec: hop,
    times,
    rms: times.map(() => 0.25),
    rms_norm: times.map(() => 0.65),
    f0_hz: times.map(() => 190),
    voicing: times.map(() => 0.9),
    f1_hz: times.map(() => 500),
    f2_hz: times.map(() => 1700),
    zcr: times.map(() => 0.08),
    centroid: times.map(() => 1400),
    onset_env: times.map(() => 0.3),
    waveform_min: times.map(() => -0.35),
    waveform_max: times.map(() => 0.35),
  };
}

function makeDefaultPreferences(): AppPreferences {
  return {
    version: 1,
    render_options: createDefaultRenderOptions(),
    auto_lrclib: true,
    auto_whisper: true,
    whisper_model: "small",
    sync_offset_ms: 0,
    speakers: [{ id: "spk_1", name: "KONUŞMACI 1", color: "#E86B43" }],
    window_width: 1280,
    window_height: 820,
  };
}

function makeDemoProject(): Project {
  return createDefaultProject({
    title: "DELÜ",
    subtitle: "Allame & Leşker Aşakır",
    audio_path: "/demo/allame_delu.wav",
    lyrics_raw:
      "[ALLAME]\nTara beni bakalım\n[LEŞKER AŞAKIR]\ndepolara pezevenk|P******K",
    speakers: [
      { id: "spk_1", name: "ALLAME", color: "#E86B43" },
      { id: "spk_2", name: "LEŞKER AŞAKIR", color: "#5BB4FF" },
    ],
    words: [
      { text: "Tara", display_text: "", start: 0.2, end: 0.55, speaker_id: "spk_1", line_index: 0 },
      { text: "beni", display_text: "", start: 0.6, end: 0.95, speaker_id: "spk_1", line_index: 0 },
      { text: "bakalım", display_text: "", start: 1.0, end: 1.5, speaker_id: "spk_1", line_index: 0 },
      { text: "depolara", display_text: "", start: 1.8, end: 2.3, speaker_id: "spk_2", line_index: 1 },
      { text: "pezevenk", display_text: "P******K", start: 2.35, end: 2.95, speaker_id: "spk_2", line_index: 1 },
    ],
    duration_sec: 4.0,
  });
}

type InvokeArgs = Record<string, unknown> | undefined;

function setupDefaultIpcMocks(
  overrides: Record<string, (args: InvokeArgs) => unknown> = {},
): void {
  invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
    if (cmd in overrides) {
      return overrides[cmd](args);
    }
    switch (cmd) {
      case "load_preferences":
        return makeDefaultPreferences();
      case "save_preferences":
        return "/tmp/prefs.json";
      case "get_output_dir":
        return "/tmp/ses-anatomisi-output";
      case "clear_audio_buffer":
        return undefined;
      case "build_demo_project":
        return makeDemoProject();
      case "extract_audio_metadata":
        return {
          title: "Yeni Parça",
          artist: "Test Sanatçı",
          album: "",
          duration_sec: 3.5,
        };
      case "load_and_analyze_audio":
        return makeTrackAnalysis(3.5);
      case "get_audio_pcm":
        return makeStereoPcmBuffer(3.5);
      case "fetch_lyrics_lrclib":
        return null;
      case "whisper_align":
        return [];
      case "auto_align_lyrics":
        return (args?.words as WordEvent[] | undefined) ?? [];
      case "import_lyrics_file":
        return {
          is_lrc: false,
          words: [],
          speakers: [{ id: "spk_1", name: "KONUŞMACI 1", color: "#E86B43" }],
          lyrics_raw: "",
          suggested_title: "",
        } satisfies ImportedLyricsResult;
      case "parse_lrc":
        return { words: [], speakers: [] };
      default:
        return null;
    }
  });
}

async function renderStudioApp() {
  const utils = render(<App />);
  await waitFor(() => {
    expect(invokeMock).toHaveBeenCalledWith("load_preferences");
    expect(invokeMock).toHaveBeenCalledWith("get_output_dir");
    const folderBtn = screen.getByRole("button", { name: /Kayıt Klasörü/i });
    expect(folderBtn.getAttribute("title")).toContain("/tmp/ses-anatomisi-output");
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  return utils;
}

describe("Ses Anatomisi Studio UI", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    listenMock.mockReset();
    openDialogMock.mockReset();
    saveDialogMock.mockReset();
    openPathMock.mockReset();
    revealItemInDirMock.mockReset();

    listenMock.mockImplementation(async () => () => {});
    setupDefaultIpcMocks();
  });

  it("starts with a clean blank project and loads saved preferences", async () => {
    await renderStudioApp();

    expect(invokeMock).toHaveBeenCalledWith("load_preferences");
    expect(screen.queryByText(/ALLAME/i)).toBeNull();
    expect(screen.queryByText(/Tara/i)).toBeNull();

    const titleInput = screen.getByLabelText("Başlık:") as HTMLInputElement;
    const lyricsArea = screen.getByLabelText("Şarkı sözleri") as HTMLTextAreaElement;
    expect(titleInput.value).toBe("");
    expect(lyricsArea.value).toBe("");

    expect(screen.getByText(/Söz yok/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: /\[1\] KONUŞMACI 1/i })).toBeTruthy();
  });

  it("persists theme preset and overlay settings via save_preferences", async () => {
    const user = userEvent.setup();
    await renderStudioApp();

    await user.click(screen.getByRole("tab", { name: "Görünüm & Efektler" }));

    const watermarkToggle = screen.getByRole("checkbox", {
      name: /Üst sağ @watermark göster/i,
    });
    expect(watermarkToggle.getAttribute("aria-checked")).toBe("true");
    await user.click(watermarkToggle);

    await waitFor(() => {
      const saveCalls = invokeMock.mock.calls.filter(
        ([cmd]) => cmd === "save_preferences",
      );
      expect(saveCalls.length).toBeGreaterThanOrEqual(1);
      const latestPayload = saveCalls[saveCalls.length - 1][1] as {
        prefs: AppPreferences;
      };
      expect(latestPayload.prefs.render_options.show_watermark).toBe(false);
    });

    await user.click(screen.getByRole("combobox", { name: /Tema Preset/i }));
    await user.click(await screen.findByRole("option", { name: "Neon Cyber" }));

    await waitFor(() => {
      const saveCalls = invokeMock.mock.calls.filter(
        ([cmd]) => cmd === "save_preferences",
      );
      const latestPayload = saveCalls[saveCalls.length - 1][1] as {
        prefs: AppPreferences;
      };
      expect(latestPayload.prefs.render_options.theme_name).toBe("Neon Cyber");
    });
  });

  it("loads demo project and isolates/replaces stale demo lyrics when opening external audio", async () => {
    const user = userEvent.setup();
    setupDefaultIpcMocks({
      whisper_align: () => [
        {
          text: "merhaba",
          display_text: "",
          start: 0.4,
          end: 0.9,
          speaker_id: "spk_1",
          line_index: 0,
        },
      ],
    });
    await renderStudioApp();

    await user.click(screen.getByRole("button", { name: /Demo Yükle/i }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("build_demo_project");
      expect(screen.getByRole("button", { name: /\[1\] ALLAME/i })).toBeTruthy();
    });

    const titleInput = screen.getByLabelText("Başlık:") as HTMLInputElement;
    const lyricsArea = screen.getByLabelText("Şarkı sözleri") as HTMLTextAreaElement;
    expect(titleInput.value).toBe("DELÜ");
    expect(lyricsArea.value).toContain("Tara");

    // Load a new local audio file via the native file picker mock.
    openDialogMock.mockResolvedValueOnce("/music/Yeni Şarkı.wav");
    await user.click(screen.getByRole("button", { name: /Ses\/Video Aç/i }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("load_and_analyze_audio", {
        audioPath: "/music/Yeni Şarkı.wav",
        startSec: null,
        endSec: null,
      });
      expect(titleInput.value).toBe("YENİ PARÇA");
      expect(lyricsArea.value).toBe("");
    });

    expect(screen.queryByRole("button", { name: /\[1\] ALLAME/i })).toBeNull();
    expect(screen.queryByText(/Tara/i)).toBeNull();
    expect(screen.getByRole("button", { name: /\[1\] KONUŞMACI 1/i })).toBeTruthy();
  });

  it("imports local .lrc and .txt files into the lyrics editor and word state", async () => {
    const user = userEvent.setup();
    const lrcResult: ImportedLyricsResult = {
      is_lrc: true,
      words: [
        { text: "Merhaba", display_text: "", start: 0.2, end: 0.6, speaker_id: "spk_1", line_index: 0 },
        { text: "dünya", display_text: "", start: 0.65, end: 1.05, speaker_id: "spk_1", line_index: 0 },
      ],
      speakers: [{ id: "spk_1", name: "KONUŞMACI 1", color: "#E86B43" }],
      lyrics_raw: "Merhaba dünya",
      suggested_title: "MERHABA DÜNYA",
    };
    const txtResult: ImportedLyricsResult = {
      is_lrc: false,
      words: [
        { text: "İlk", display_text: "", start: 0.2, end: 0.4, speaker_id: "spk_1", line_index: 0 },
        { text: "satır", display_text: "", start: 0.45, end: 0.75, speaker_id: "spk_1", line_index: 0 },
        { text: "deneme", display_text: "", start: 0.8, end: 1.2, speaker_id: "spk_1", line_index: 0 },
      ],
      speakers: [{ id: "spk_1", name: "KONUŞMACI 1", color: "#E86B43" }],
      lyrics_raw: "İlk satır deneme",
      suggested_title: "DUZ SOZ",
    };

    setupDefaultIpcMocks({
      import_lyrics_file: (args) =>
        args?.path === "/lyrics/ornek.lrc" ? lrcResult : txtResult,
      auto_align_lyrics: (args) => (args?.words as WordEvent[]) ?? [],
    });

    await renderStudioApp();

    openDialogMock.mockResolvedValueOnce("/lyrics/ornek.lrc");
    await user.click(screen.getByRole("button", { name: /\.txt \/ \.lrc Aç/i }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("import_lyrics_file", {
        path: "/lyrics/ornek.lrc",
        speakers: [{ id: "spk_1", name: "KONUŞMACI 1", color: "#E86B43" }],
      });
      expect(
        (screen.getByLabelText("Şarkı sözleri") as HTMLTextAreaElement).value,
      ).toBe("Merhaba dünya");
    });
    expect(screen.getByText("LRC DOSYA")).toBeTruthy();
    expect(screen.getAllByText(/2 kelime/i).length).toBeGreaterThan(0);

    openDialogMock.mockResolvedValueOnce("/lyrics/duz.txt");
    await user.click(screen.getByRole("button", { name: /\.txt \/ \.lrc Aç/i }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("auto_align_lyrics", {
        words: txtResult.words,
        analysis: null,
        durationSec: 12.0,
      });
      expect(
        (screen.getByLabelText("Şarkı sözleri") as HTMLTextAreaElement).value,
      ).toBe("İlk satır deneme");
    });
    expect(screen.getByText("MANUEL")).toBeTruthy();
    expect(screen.getAllByText(/3 kelime/i).length).toBeGreaterThan(0);
  });

  it("keeps user seek preview position while dragging the transport slider", async () => {
    const onSeek = vi.fn();
    const baseProps: TransportBarProps = {
      isPlaying: false,
      currentTime: 0,
      durationSec: 20,
      playbackSpeed: 1,
      isRecordingVideo: false,
      recordingElapsedSec: 0,
      micActive: false,
      micWavRecording: false,
      vuLevel: 0,
      tapSyncActive: false,
      speakers: [{ id: "spk_1", name: "KONUŞMACI 1", color: "#E86B43" }],
      activeSpeakerId: "spk_1",
      onRewind: vi.fn(),
      onTogglePlayPause: vi.fn(),
      onStop: vi.fn(),
      onSeek,
      onSpeedChange: vi.fn(),
      onToggleVideoRecording: vi.fn(),
      onToggleMic: vi.fn(),
      onToggleMicWav: vi.fn(),
      onToggleTapSync: vi.fn(),
      onScreenshot: vi.fn(),
      onExportMp4: vi.fn(),
      onSelectSpeaker: vi.fn(),
    };

    const { container, rerender } = render(<TransportBar {...baseProps} />);
    const track = container.querySelector(
      '[data-slot="slider-track"]',
    ) as HTMLElement;
    const control = container.querySelector(
      '[data-slot="slider-control"]',
    ) as HTMLElement;
    expect(track).toBeTruthy();
    expect(control).toBeTruthy();

    track.getBoundingClientRect = () =>
      ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 200,
        bottom: 20,
        width: 200,
        height: 20,
        toJSON: () => ({}),
      }) as DOMRect;

    // 1. Pointer press at 50% -> jumps immediately to 10.0s.
    fireEvent(
      control,
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        button: 0,
        buttons: 1,
        clientX: 100,
        clientY: 10,
        pointerId: 1,
        pointerType: "mouse",
        isPrimary: true,
      }),
    );

    expect(onSeek).toHaveBeenCalledWith(10);
    expect(screen.getByText("00:10.0 / 00:20.0")).toBeTruthy();

    // 2. Simulate playback tick advancing currentTime while still dragging: must NOT snap back.
    rerender(<TransportBar {...baseProps} isPlaying currentTime={1.0} />);
    expect(screen.getByText("00:10.0 / 00:20.0")).toBeTruthy();
    expect(
      (screen.getByRole("slider", { name: "Oynatma konumu" }) as HTMLInputElement)
        .value,
    ).toBe("10");

    // 3. Drag to 75% -> updates preview & emits seek(15).
    fireEvent(
      document,
      new PointerEvent("pointermove", {
        bubbles: true,
        cancelable: true,
        button: 0,
        buttons: 1,
        clientX: 150,
        clientY: 10,
        pointerId: 1,
        pointerType: "mouse",
        isPrimary: true,
      }),
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 32));
    });

    expect(onSeek).toHaveBeenCalledWith(15);
    expect(screen.getByText("00:15.0 / 00:20.0")).toBeTruthy();

    // 4. Release pointer -> drag guard ends and external currentTime updates resume.
    fireEvent(
      document,
      new PointerEvent("pointerup", {
        bubbles: true,
        cancelable: true,
        button: 0,
        buttons: 0,
        clientX: 150,
        clientY: 10,
        pointerId: 1,
        pointerType: "mouse",
        isPrimary: true,
      }),
    );

    rerender(<TransportBar {...baseProps} isPlaying currentTime={16.0} />);
    expect(screen.getByText("00:16.0 / 00:20.0")).toBeTruthy();
  });

  it("handles global playback keyboard shortcuts while ignoring editable inputs", async () => {
    const user = userEvent.setup();
    await renderStudioApp();

    // Load demo audio so AudioPlaybackEngine has PCM frames to play.
    await user.click(screen.getByRole("button", { name: /Demo Yükle/i }));
    await waitFor(() => {
      expect(screen.getByText(/Demo proje yüklendi/i)).toBeTruthy();
    });

    (document.activeElement as HTMLElement | null)?.blur?.();

    // Space toggles playback on.
    fireEvent.keyDown(window, { key: " ", code: "Space" });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Duraklat/i })).toBeTruthy();
    });

    // ArrowRight seeks +2.0s, ArrowLeft seeks -2.0s, Home resets to 0.
    fireEvent.keyDown(window, { key: "ArrowRight", code: "ArrowRight" });
    await waitFor(() => {
      expect(screen.getByText(/00:02\.0 \//)).toBeTruthy();
    });

    fireEvent.keyDown(window, { key: "ArrowLeft", code: "ArrowLeft" });
    await waitFor(() => {
      expect(screen.getByText(/00:00\.0 \//)).toBeTruthy();
    });

    fireEvent.keyDown(window, { key: "ArrowRight", code: "ArrowRight" });
    await waitFor(() => {
      expect(screen.getByText(/00:02\.0 \//)).toBeTruthy();
    });

    fireEvent.keyDown(window, { key: "Home", code: "Home" });
    await waitFor(() => {
      expect(screen.getByText(/00:00\.0 \//)).toBeTruthy();
    });

    // Space toggles playback off.
    fireEvent.keyDown(window, { key: " ", code: "Space" });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /▶ Oynat/i })).toBeTruthy();
    });

    // Pressing Space while focused inside Textarea or Input must NOT toggle playback.
    const lyricsArea = screen.getByLabelText("Şarkı sözleri");
    lyricsArea.focus();
    fireEvent.keyDown(lyricsArea, { key: " ", code: "Space" });
    expect(screen.queryByRole("button", { name: /Duraklat/i })).toBeNull();

    const titleInput = screen.getByLabelText("Başlık:");
    titleInput.focus();
    fireEvent.keyDown(titleInput, { key: " ", code: "Space" });
    expect(screen.queryByRole("button", { name: /Duraklat/i })).toBeNull();
  });

  it("exposes named studio controls to @ui-sdk/react/agent and runs agent.act steps", async () => {
    await renderStudioApp();

    const components = agent
      .snapshot()
      .filter((entry) => !entry.offPage && entry.component !== "more");
    expect(components.length).toBeGreaterThan(0);

    for (const entry of components) {
      expect(
        entry.label,
        `${entry.component} ${entry.ref} has no name`,
      ).toBeTruthy();
    }

    const labels = components.map((entry) => entry.label);
    const requiredLabels = [
      "Stüdyo Araç Çubuğu",
      "Sahne ve stüdyo paneli genişliğini ayarla",
      "Oynatma konumu",
      "Oynatma hızı",
      "▶ Oynat",
      "🎬 HQ MP4 İhraç",
      "Stüdyo Panelleri",
      "Ses kaynağı türü",
      "Başlık:",
      "Şarkı sözleri",
      "Dosyada LRCLIB ara",
      "Tema Preset",
      "Üst sağ @watermark göster",
    ];
    for (const label of requiredLabels) {
      expect(labels, `${label} is missing from the snapshot`).toContain(label);
    }

    const result = await agent.act({
      steps: [
        { ref: "Başlık:", action: "setValue", args: ["Ajan Test Parça"] },
        { ref: "Dosyada LRCLIB ara", action: "setChecked", args: [false] },
        { ref: "Stüdyo Panelleri", action: "setValue", args: ["settings"] },
        { ref: "Tema Preset", action: "setValue", args: ["Neon Cyber"] },
      ],
    });
    expect(result.ok, result.error?.message).toBe(true);

    expect((screen.getByLabelText("Başlık:") as HTMLInputElement).value).toBe(
      "Ajan Test Parça",
    );
    // Source tab unmounts after switching to settings; the persisted pref below proves the toggle.
    expect(
      screen
        .getByRole("tab", { name: "Görünüm & Efektler" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    expect(
      screen.getByRole("combobox", { name: "Tema Preset" }).textContent,
    ).toContain("Neon Cyber");

    await waitFor(() => {
      const saveCalls = invokeMock.mock.calls.filter(
        ([cmd]) => cmd === "save_preferences",
      );
      expect(saveCalls.length).toBeGreaterThanOrEqual(1);
      const lastPrefs = (
        saveCalls[saveCalls.length - 1][1] as { prefs: AppPreferences }
      ).prefs;
      expect(lastPrefs.auto_lrclib).toBe(false);
      expect(lastPrefs.render_options.theme_name).toBe("Neon Cyber");
    });
    fireEvent.click(screen.getByRole("button", { name: /Dil değiştir \/ Switch language/i }));
    expect(screen.getByRole("button", { name: /New Project/i })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Appearance & Effects/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Dil değiştir \/ Switch language/i }));
    expect(screen.getByRole("button", { name: /Yeni Proje/i })).toBeTruthy();
  });
});
