import { useCallback, useEffect, useRef, useState } from "react";
import { Resizable, ResizableHandle, ResizablePanel } from "@ui-sdk/react/resizable";
import { Tabs, TabsIndicator, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { DialexProvider, useDictionary } from "dialexjs/react";
import { useTheme } from "next-themes";
import { Toaster, toast } from "sonner";
import studioDict from "./studio.content";
import {
  LyricsSourcePanel,
  type SourceKind,
  type SourceMode,
  type SourceStatusLevel,
} from "./components/LyricsSourcePanel";
import { SettingsPanel } from "./components/SettingsPanel";
import { StageCanvas } from "./components/StageCanvas";
import { StudioToolbar } from "./components/StudioToolbar";
import { TimelinePanel } from "./components/TimelinePanel";
import { TransportBar } from "./components/TransportBar";
import { AudioPlaybackEngine } from "./lib/audioPlayer";
import { captureScenePngBytes, captureSceneRgbaBytes, runOfflineHqExport } from "./lib/exportPipeline";
import {
  autoAlignLyrics,
  buildDemoProject,
  clearAudioBuffer,
  downloadYoutube,
  extractAudioMetadata,
  fetchLrclibById,
  fetchLyricsLrclib,
  getAudioPcm,
  getOutputDir,
  importLyricsFile,
  liveRecPushAudio,
  liveRecPushFrame,
  liveRecStart,
  liveRecStop,
  loadAndAnalyzeAudio,
  loadPreferences,
  loadProjectFile,
  onAudioProgress,
  onDragDrop,
  onMicFrame,
  onYoutubeProgress,
  open,
  openPath,
  parseLrc,
  revealItemInDir,
  save,
  savePreferences,
  saveProjectFile,
  saveScreenshotPng,
  searchLrclibTracks,
  searchYoutube,
  startLiveMic,
  startMicWavRecord,
  stopLiveMic,
  stopMicWavRecord,
} from "./lib/ipc";
import {
  ArticulationEvaluator,
  TapSyncSession,
  formatWordsToTimedLrc,
  hasTimedLyrics,
  parseLyricsScript,
  parseTimedLyrics,
  sliceWordsToRange,
  trUpper,
} from "./lib/phonetics";
import {
  SceneStateTracker,
  sampleAnalysisAt,
  samplePitchTrail,
  sampleWaveformWindow,
} from "./lib/renderer";
import {
  type AppPreferences,
  type AudioMetadata,
  type LrcFetchResult,
  type LrcSearchCandidate,
  type MicFramePayload,
  type MusicLanguage,
  type Project,
  type RenderOptions,
  type RenderState,
  type Speaker,
  THEME_PRESETS,
  type ThemeConfig,
  type TrackAnalysis,
  type WordEvent,
  type YouTubeSearchResult,
  createDefaultFrame,
  createDefaultProject,
  createDefaultRenderOptions,
  effectiveWordDisplay,
  resolutionForRatio,
  speakerById,
} from "./types/studio";

type StudioTab = "lyrics" | "timeline" | "settings";
type BottomStatusLevel = "info" | "success" | "warning" | "error";

const EXPORT_TOAST_ID = "hq-mp4-export";

function renderExportToast(
  pct: number,
  statusText: string,
  onCancel: () => void,
  title: string,
  cancelLabel: string,
) {
  toast.custom(
    () => (
      <div className="w-[340px] rounded-lg border border-border bg-card p-3 text-foreground shadow-lg">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold">{title}</span>
          <span className="font-mono text-xs font-bold tabular-nums text-primary">
            {pct}%
          </span>
        </div>
        <p className="mt-1 text-[11.5px] text-muted-foreground">{statusText}</p>
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-secondary">
          <div
            className="h-full bg-primary transition-all duration-150"
            style={{ width: `${pct}%` }}
          />
        </div>
        <div className="mt-2.5 flex justify-end">
          <button
            type="button"
            onClick={onCancel}
            className="cursor-pointer rounded border border-border bg-background px-2.5 py-1 text-[11px] font-semibold text-foreground hover:bg-secondary"
          >
            {cancelLabel}
          </button>
        </div>
      </div>
    ),
    { id: EXPORT_TOAST_ID, duration: Infinity, dismissible: false },
  );
}

const MEDIA_EXTENSIONS = new Set([
  ".mp3",
  ".wav",
  ".flac",
  ".ogg",
  ".m4a",
  ".mp4",
  ".webm",
  ".opus",
  ".aac",
]);

function normalizeProgress(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const scaled = value > 1.0 ? value / 100.0 : value;
  return Math.max(0.0, Math.min(1.0, scaled));
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message || err.name;
  if (typeof err === "string") return err;
  return String(err ?? "Bilinmeyen hata");
}

function fileNameFromPath(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

function fileStemFromPath(path: string): string {
  const name = fileNameFromPath(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

function fileExtLower(path: string): string {
  const name = fileNameFromPath(path);
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot).toLowerCase() : "";
}

function hasSupportedMediaExt(path: string): boolean {
  return MEDIA_EXTENSIONS.has(fileExtLower(path));
}

function joinPath(dir: string, filename: string): string {
  if (!dir) return filename;
  const clean = dir.replace(/[\\/]+$/, "");
  const sep = clean.includes("\\") ? "\\" : "/";
  return `${clean}${sep}${filename}`;
}

function sanitizeFileSlug(text: string): string {
  const clean = text
    .trim()
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, "_")
    .replace(/\s+/g, "_")
    .replace(/^_+|_+$/g, "");
  return clean || "video";
}

function makeTimestampStamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function parseTimestampStr(raw: string): { valid: boolean; value: number | null } {
  const txt = raw.trim().replace(",", ".");
  if (!txt) return { valid: true, value: null };
  if (!/^\d+(?::\d+(?:\.\d+)?)?(?::\d+(?:\.\d+)?)?$/.test(txt)) {
    return { valid: false, value: null };
  }
  const parts = txt.split(":").map(Number);
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) {
    return { valid: false, value: null };
  }
  if (parts.length === 1) {
    return { valid: true, value: parts[0] };
  }
  if (parts.length === 2) {
    if (parts[1] >= 60) return { valid: false, value: null };
    return { valid: true, value: parts[0] * 60 + parts[1] };
  }
  if (parts.length === 3) {
    if (parts[1] >= 60 || parts[2] >= 60) return { valid: false, value: null };
    return { valid: true, value: parts[0] * 3600 + parts[1] * 60 + parts[2] };
  }
  return { valid: false, value: null };
}

function extractLrclibTrackId(raw: string): number | null {
  const txt = raw.trim();
  const urlMatch = txt.match(/lrclib\.net\/(?:api\/get|tracks)\/(\d+)/i);
  if (urlMatch) {
    const num = Number(urlMatch[1]);
    return Number.isInteger(num) && num > 0 ? num : null;
  }
  const idMatch = txt.match(/^#?(\d{4,10})$/);
  if (idMatch) {
    const num = Number(idMatch[1]);
    return Number.isInteger(num) && num > 0 ? num : null;
  }
  return null;
}

function wordsToRawText(words: WordEvent[], speakers: Speaker[]): string {
  return formatWordsToTimedLrc(words, speakers);
}

async function candidateToLrcFetchResult(
  candidate: LrcSearchCandidate,
  speakerId: string,
  speakers: Speaker[],
): Promise<{ result: LrcFetchResult; speakers: Speaker[] }> {
  const syncedTxt = candidate.syncedLyrics?.trim() ?? "";
  if (syncedTxt) {
    const parsed = await parseLrc(syncedTxt, speakerId, speakers);
    return {
      result: {
        track_name: candidate.trackName,
        artist_name: candidate.artistName,
        album_name: candidate.albumName,
        duration_sec: candidate.duration,
        instrumental: candidate.instrumental,
        track_id: candidate.id,
        synced_lrc: syncedTxt,
        plain_lyrics: candidate.plainLyrics,
        words: parsed.words,
        has_synced_timings: parsed.words.length > 0,
      },
      speakers: parsed.speakers.length > 0 ? parsed.speakers : speakers,
    };
  }
  const [plainWords, plainSpeakers] = parseLyricsScript(
    candidate.plainLyrics || "",
    speakers,
  );
  return {
    result: {
      track_name: candidate.trackName,
      artist_name: candidate.artistName,
      album_name: candidate.albumName,
      duration_sec: candidate.duration,
      instrumental: candidate.instrumental,
      track_id: candidate.id,
      synced_lrc: "",
      plain_lyrics: candidate.plainLyrics,
      words: plainWords,
      has_synced_timings: false,
    },
    speakers: plainSpeakers.length > 0 ? plainSpeakers : speakers,
  };
}

function resolveThemeForOptions(opts: RenderOptions, fallbackTheme?: ThemeConfig): ThemeConfig {
  const preset =
    THEME_PRESETS[opts.theme_name] ??
    fallbackTheme ??
    THEME_PRESETS["Ses Anatomisi Classic"];
  return { ...preset, speaker_palette: [...preset.speaker_palette] };
}

function applyPrefsToProject(
  base: Project,
  prefs: AppPreferences,
  includeSpeakers: boolean,
): Project {
  const mergedOpts: RenderOptions = {
    ...createDefaultRenderOptions(),
    ...prefs.render_options,
  };
  const speakers =
    includeSpeakers && Array.isArray(prefs.speakers) && prefs.speakers.length > 0
      ? prefs.speakers.map((s) => ({ ...s }))
      : base.speakers.map((s) => ({ ...s }));
  return {
    ...base,
    render_options: mergedOpts,
    theme: resolveThemeForOptions(mergedOpts, base.theme),
    whisper_model: prefs.whisper_model || base.whisper_model || "small",
    language: prefs.language || base.language || "tr",
    sync_offset_ms: Number.isFinite(prefs.sync_offset_ms)
      ? prefs.sync_offset_ms
      : base.sync_offset_ms,
    speakers,
  };
}

function makeInitialBlankProject(prefs?: AppPreferences | null): Project {
  const blank = createDefaultProject({
    title: "",
    subtitle: "",
    audio_path: "",
    youtube_url: "",
    lyrics_raw: "",
    words: [],
    speakers: [{ id: "spk_1", name: "KONUŞMACI 1", color: "#E86B43" }],
  });
  return prefs ? applyPrefsToProject(blank, prefs, true) : blank;
}

function createInitialRenderState(project: Project): RenderState {
  const firstSpk = project.speakers[0]?.id ?? "spk_1";
  const focus: Record<string, number> = {};
  const prevFocus: Record<string, number> = {};
  project.speakers.forEach((s, idx) => {
    const val = idx === 0 ? 1.0 : 0.0;
    focus[s.id] = val;
    prevFocus[s.id] = val;
  });
  return {
    time_sec: 0,
    active_speaker_id: firstSpk,
    speaker_focus: focus,
    speaker_prev_focus: prevFocus,
    frame: createDefaultFrame(),
    f0_hz: 0,
    pitch_history: [],
    sps: 0,
    peak_sps: 0,
    sps_history: [],
    active_word_index: -1,
    last_spoken_index: -1,
    word_progress: 0,
    particles: [],
    waveform_slice: [],
    live_mic_mode: false,
  };
}

function isEditableElement(el: EventTarget | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (el.isContentEditable) return true;
  return el.getAttribute("role") === "textbox";
}

const WIDGET_SELECTOR =
  'button, a[href], [role="button"], [role="checkbox"], [role="slider"], [role="tab"], [role="listbox"], [role="option"], [role="combobox"], [role="radio"], [role="switch"], [role="menuitem"], [role="toolbar"], [data-slot="select-content"], [data-slot="popover-content"], [data-slot="dialog-content"]';

function isWidgetFocused(active: Element | null, target: EventTarget | null): boolean {
  for (const el of [active, target]) {
    if (el instanceof HTMLElement && el.closest(WIDGET_SELECTOR)) return true;
  }
  return false;
}

function StudioAppInner() {
  const { resolvedTheme } = useTheme();
  const dict = useDictionary<"studio", (typeof studioDict)["dictionary"]["tr"]>("studio");

  const [project, setProject] = useState<Project>(() => makeInitialBlankProject());
  const [analysis, setAnalysis] = useState<TrackAnalysis | null>(null);
  const [renderState, setRenderState] = useState<RenderState>(() =>
    createInitialRenderState(makeInitialBlankProject()),
  );
  const [outputDir, setOutputDir] = useState<string>("");
  const [activeTab, setActiveTab] = useState<StudioTab>("lyrics");

  const [sourceMode, setSourceMode] = useState<SourceMode>("local");
  const [activeSourceKind, setActiveSourceKind] = useState<SourceKind>("none");
  const [activeSourceTitle, setActiveSourceTitle] = useState<string>("");
  const [activeSourceDetail, setActiveSourceDetail] = useState<string>("");
  const [activeSourceDurationSec, setActiveSourceDurationSec] = useState<number>(0);
  const [sourceStatus, setSourceStatus] = useState<string>("");
  const [sourceStatusLevel, setSourceStatusLevel] = useState<SourceStatusLevel>("info");
  const [activityBusy, setActivityBusy] = useState<boolean>(false);
  const [activityProgress, setActivityProgress] = useState<number | null>(null);
  const [youtubeBusy, setYoutubeBusy] = useState<boolean>(false);
  const [youtubeResults, setYoutubeResults] = useState<YouTubeSearchResult[]>([]);
  const [lrclibBusy, setLrclibBusy] = useState<boolean>(false);
  const [lrclibResults, setLrclibResults] = useState<LrcSearchCandidate[]>([]);
  const [whisperBusy, setWhisperBusy] = useState<boolean>(false);
  const [lyricsSource, setLyricsSource] = useState<string>("");
  const [autoLrclib, setAutoLrclib] = useState<boolean>(true);
  const [autoWhisper, setAutoWhisper] = useState<boolean>(false);
  const [dictionModel] = useState<string>("qwen3.5-2b");

  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [durationSec, setDurationSec] = useState<number>(0);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1.0);
  const [isRecordingVideo, setIsRecordingVideo] = useState<boolean>(false);
  const [recordingElapsedSec, setRecordingElapsedSec] = useState<number>(0);
  const [micActive, setMicActive] = useState<boolean>(false);
  const [micWavRecording, setMicWavRecording] = useState<boolean>(false);
  const [vuLevel, setVuLevel] = useState<number>(0);
  const [tapSyncActive, setTapSyncActive] = useState<boolean>(false);
  const [tapSyncNextWord, setTapSyncNextWord] = useState<string>("");
  const [activeSpeakerOverride, setActiveSpeakerOverride] = useState<string>("spk_1");

  const [bottomStatus, setBottomStatus] = useState<string>("");
  const [bottomStatusLevel, setBottomStatusLevel] = useState<BottomStatusLevel>("info");

  // Mutable engine refs prevent resetting the 60fps loop when UI state updates.
  const playbackRef = useRef<AudioPlaybackEngine>(new AudioPlaybackEngine());
  const evaluatorRef = useRef<ArticulationEvaluator>(new ArticulationEvaluator());
  const sceneTrackerRef = useRef<SceneStateTracker>(new SceneStateTracker());
  const tapSessionRef = useRef<TapSyncSession | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const offscreenRecCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const projectRef = useRef<Project>(project);
  projectRef.current = project;
  const analysisRef = useRef<TrackAnalysis | null>(analysis);
  analysisRef.current = analysis;
  const renderStateRef = useRef<RenderState>(renderState);
  renderStateRef.current = renderState;
  const outputDirRef = useRef<string>(outputDir);
  outputDirRef.current = outputDir;

  const initializingRef = useRef<boolean>(true);
  const isDemoRef = useRef<boolean>(false);
  const hasCoarseTimingsRef = useRef<boolean>(false);
  const userEditedLyricsRef = useRef<boolean>(false);
  const sourceMetaRef = useRef<AudioMetadata | null>(null);
  const lyricsOriginRef = useRef<string>(lyricsSource);
  lyricsOriginRef.current = lyricsSource;
  const autoLrclibRef = useRef<boolean>(autoLrclib);
  autoLrclibRef.current = autoLrclib;
  const autoWhisperRef = useRef<boolean>(autoWhisper);
  autoWhisperRef.current = autoWhisper;
  const userSpeakersRef = useRef<Speaker[]>(project.speakers);

  const micActiveRef = useRef<boolean>(micActive);
  micActiveRef.current = micActive;
  const micWavRecordingRef = useRef<boolean>(micWavRecording);
  micWavRecordingRef.current = micWavRecording;
  const isRecordingRef = useRef<boolean>(isRecordingVideo);
  isRecordingRef.current = isRecordingVideo;
  const exportingRef = useRef<boolean>(false);
  const whisperBusyRef = useRef<boolean>(whisperBusy);
  whisperBusyRef.current = whisperBusy;
  const youtubeBusyRef = useRef<boolean>(youtubeBusy);
  youtubeBusyRef.current = youtubeBusy;
  const activeSpeakerOverrideRef = useRef<string>(activeSpeakerOverride);
  activeSpeakerOverrideRef.current = activeSpeakerOverride;
  const activeSourceKindRef = useRef<SourceKind>(activeSourceKind);
  activeSourceKindRef.current = activeSourceKind;
  const activeSourceDetailRef = useRef<string>(activeSourceDetail);
  activeSourceDetailRef.current = activeSourceDetail;

  const micPitchRingRef = useRef<Array<[number, number]>>([]);
  const micStartWallRef = useRef<number>(0);
  const latestMicPayloadRef = useRef<MicFramePayload | null>(null);
  const recStartWallRef = useRef<number>(0);
  const lastRecFrameWallRef = useRef<number>(0);
  const recFrameInFlightRef = useRef<boolean>(false);
  const dirtyFramesRef = useRef<number>(3);
  const audioLoadSeqRef = useRef<number>(0);
  const lrcSeqRef = useRef<number>(0);

  const setStatusMsg = useCallback(
    (msg: string, level: BottomStatusLevel = "info") => {
      setBottomStatus(msg);
      setBottomStatusLevel(level);
    },
    [],
  );

  const notifyError = useCallback(
    (title: string, description: string) => {
      setStatusMsg(`Hata: ${description}`, "error");
      toast.error(title, { description });
    },
    [setStatusMsg],
  );

  const persistPreferences = useCallback(
    (
      projOverride?: Project,
      nextAutoLrclib?: boolean,
      nextAutoWhisper?: boolean,
      nextDictionModel?: string,
    ) => {
      if (initializingRef.current) return;
      const p = projOverride ?? projectRef.current;
      if (!isDemoRef.current && p.speakers.length > 0) {
        userSpeakersRef.current = p.speakers.map((s) => ({ ...s }));
      }
      const prefs: AppPreferences = {
        version: 1,
        render_options: { ...p.render_options },
        auto_lrclib: nextAutoLrclib ?? autoLrclibRef.current,
        auto_whisper: nextAutoWhisper ?? autoWhisperRef.current,
        whisper_model: p.whisper_model || "small",
        diction_model: nextDictionModel ?? dictionModel,
        language: p.language || "tr",
        sync_offset_ms: Number.isFinite(p.sync_offset_ms) ? p.sync_offset_ms : 0,
        speakers: userSpeakersRef.current.map((s) => ({ ...s })),
        window_width: Math.max(900, Math.round(window.innerWidth || 1280)),
        window_height: Math.max(620, Math.round(window.innerHeight || 820)),
      };
      void savePreferences(prefs).catch(() => {});
    },
    [],
  );

  const commitProject = useCallback((nextProject: Project, resetEngines = false) => {
    projectRef.current = nextProject;
    setProject(nextProject);
    if (!isDemoRef.current && nextProject.speakers.length > 0) {
      userSpeakersRef.current = nextProject.speakers.map((s) => ({ ...s }));
    }
    const validIds = new Set(nextProject.speakers.map((s) => s.id));
    const fallbackId = nextProject.speakers[0]?.id ?? "spk_1";
    const nextOverride = validIds.has(activeSpeakerOverrideRef.current)
      ? activeSpeakerOverrideRef.current
      : fallbackId;
    activeSpeakerOverrideRef.current = nextOverride;
    setActiveSpeakerOverride(nextOverride);

    if (resetEngines) {
      evaluatorRef.current.reset();
      evaluatorRef.current.clearCache();
      sceneTrackerRef.current.reset(nextProject.speakers);
    }
    dirtyFramesRef.current = Math.max(dirtyFramesRef.current, 10);
  }, []);

  const clearDemoLyricsIfNeeded = useCallback((proj: Project): Project => {
    if (!isDemoRef.current) return proj;
    isDemoRef.current = false;
hasCoarseTimingsRef.current = false;
    const restoredSpeakers =
      userSpeakersRef.current.length > 0
        ? userSpeakersRef.current.map((s) => ({ ...s }))
        : proj.speakers;
    return {
      ...proj,
      words: [],
      lyrics_raw: "",
      youtube_url: "",
      sync_offset_ms: 0,
      speakers: restoredSpeakers,
    };
  }, []);

  const finishTapSync = useCallback(() => {
    const sess = tapSessionRef.current;
    if (!sess) return;
    const dur =
      projectRef.current.duration_sec || playbackRef.current.durationSec || 12.0;
    const finalized = sess.finalize(dur);
    tapSessionRef.current = null;
    setTapSyncActive(false);
    setTapSyncNextWord("");
    evaluatorRef.current.clearCache();
    const curProj = projectRef.current;
    commitProject(
      {
        ...curProj,
        words: finalized,
        lyrics_raw:
          finalized.length > 0
            ? wordsToRawText(finalized, curProj.speakers)
            : curProj.lyrics_raw,
      },
      false,
    );
    setStatusMsg("Tap-Sync zamanlamaları zaman çizelgesine kaydedildi.", "success");
    toast.success("Tap-Sync Kaydedildi", {
      description: `${finalized.length} kelime zaman çizelgesine işlendi.`,
    });
  }, [commitProject, setStatusMsg]);

  const stopPlayback = useCallback(() => {
    playbackRef.current.stop();
    if (tapSessionRef.current?.active) {
      finishTapSync();
    }
    evaluatorRef.current.reset();
    setIsPlaying(false);
    setCurrentTime(0);
    dirtyFramesRef.current = Math.max(dirtyFramesRef.current, 6);
  }, [finishTapSync]);

  const runWhisperAlign = useCallback(
    async (targetProj: Project, _hasCoarseTimings: boolean) => {
      const effectiveAudioPath =
        targetProj.audio_path ||
        (activeSourceKindRef.current === "local" || activeSourceKindRef.current === "mic"
          ? activeSourceDetailRef.current
          : "");
      if (!effectiveAudioPath) {
        notifyError(
          "Ses Yok",
          "Whisper Flow için önce bir ses dosyası veya YouTube parçası yükleyin.",
        );
        return;
      }
      if (whisperBusyRef.current) return;

      const audioPathSnapshot = effectiveAudioPath;
      const chosenModel = targetProj.whisper_model || "small";

      whisperBusyRef.current = true;
      setWhisperBusy(true);
      setActivityProgress(0.05);
      setSourceStatus(`Whisper Flow (${chosenModel}) hazırlanıyor...`);
      setSourceStatusLevel("busy");
      setStatusMsg(
        `Whisper Flow (${chosenModel}, Türkçe) çalışıyor — ilk seferde model indirilebilir...`,
      );
      toast.loading("Whisper Flow çalışıyor...", {
        id: "whisper-align",
        description: `Model: ${chosenModel} (Türkçe hizalama)`,
      });

      try {
        const aligned = autoAlignLyrics
          ? await autoAlignLyrics(
              targetProj.words,
              analysisRef.current,
              targetProj.duration_sec || 12.0,
            ).catch(() => targetProj.words)
          : targetProj.words;
        if (projectRef.current.audio_path !== audioPathSnapshot) return;

        const latest = projectRef.current;
        const nextRaw =
          aligned.length > 0
            ? wordsToRawText(aligned, latest.speakers)
            : latest.lyrics_raw;
        const origin = lyricsOriginRef.current;
        const badgeSrc =
          origin === "lrclib" || origin === "lrclib_plain"
            ? "lrclib_whisper"
            : "whisper";
        lyricsOriginRef.current = badgeSrc;
        setLyricsSource(badgeSrc);
        commitProject(
          {
            ...latest,
            words: aligned,
            lyrics_raw: nextRaw,
            whisper_model: chosenModel,
          },
          true,
        );
        setSourceStatus(
          `Whisper Flow tamamlandı (${aligned.length} kelime senkronlandı).`,
        );
        setSourceStatusLevel("success");
        setStatusMsg(
          `Whisper Flow senkronizasyonu tamamlandı (${aligned.length} kelime).`,
          "success",
        );
        toast.success("Whisper Flow Tamamlandı", {
          id: "whisper-align",
          description: `${aligned.length} kelime ses ile senkronlandı.`,
        });
      } catch (err) {
        const msg = errorMessage(err);
        setSourceStatus(`Whisper Flow hatası: ${msg}`);
        setSourceStatusLevel("error");
        toast.dismiss("whisper-align");
        notifyError("Whisper Flow Hatası", msg);
      } finally {
        whisperBusyRef.current = false;
        setWhisperBusy(false);
        setActivityProgress(null);
      }
    },
    [commitProject, notifyError, setStatusMsg],
  );

  const applyLrclibResult = useCallback(
    async (
      res: LrcFetchResult | null,
      options: {
        autoFallback: boolean;
        seq: number;
        speakersOverride?: Speaker[];
        forceSttRefine?: boolean;
      },
    ) => {
      if (options.seq !== lrcSeqRef.current) return;
      const latest = projectRef.current;
      const hasAudio = Boolean(latest.audio_path);
      const nextSpeakers =
        options.speakersOverride && options.speakersOverride.length > 0
          ? options.speakersOverride
          : latest.speakers;

      if (res && res.instrumental && res.words.length === 0) {
        lyricsOriginRef.current = "lrclib";
        setLyricsSource("lrclib");
        setSourceStatus("LRCLIB: Enstrümantal parça — söz bulunmuyor.");
        setSourceStatusLevel("info");
        setStatusMsg("LRCLIB: Enstrümantal parça — söz bulunmuyor.");
        return;
      }

      if (!res || res.words.length === 0) {
        if (options.autoFallback && hasAudio && autoWhisperRef.current) {
          setSourceStatus(
            "LRCLIB'de kaynak bulunamadı — Whisper Flow ile sesten çıkarılıyor...",
          );
          setSourceStatusLevel("busy");
          setStatusMsg("LRCLIB'de kaynak bulunamadı — Whisper Flow başlıyor...");
          await runWhisperAlign(latest, false);
          return;
        }
        setSourceStatus(
          "LRCLIB'de eşleşen şarkı sözü bulunamadı — alttan Whisper Flow kullanabilirsiniz.",
        );
        setSourceStatusLevel("info");
        setStatusMsg("LRCLIB'de eşleşen şarkı sözü bulunamadı.");
        return;
      }

      isDemoRef.current = false;
      userEditedLyricsRef.current = false;
      const nextRaw = wordsToRawText(res.words, latest.speakers);
      const nextSub = !latest.subtitle && res.artist_name ? res.artist_name : latest.subtitle;

      if (res.has_synced_timings) {
        hasCoarseTimingsRef.current = true;
        const syncedProj: Project = {
          ...latest,
          subtitle: nextSub,
          speakers: nextSpeakers,
          words: res.words,
          lyrics_raw: nextRaw,
        };
        if (options.forceSttRefine && hasAudio) {
          lyricsOriginRef.current = "lrclib_whisper";
          setLyricsSource("lrclib_whisper");
          commitProject(syncedProj, true);
          setSourceStatus(
            `LRCLIB senkronlu sözler (${res.words.length} kelime) STT ile kelime-kelime hizalanıyor...`,
          );
          setSourceStatusLevel("busy");
          setStatusMsg(
            `LRCLIB sözleri (${res.words.length} kelime) STT ile rafine ediliyor...`,
          );
          await runWhisperAlign(syncedProj, true);
          return;
        }
        lyricsOriginRef.current = "lrclib";
        setLyricsSource("lrclib");
        commitProject(syncedProj, true);
        setSourceStatus(
          `LRCLIB senkronlu sözler yüklendi (${res.words.length} kelime) — hazır!`,
        );
        setSourceStatusLevel("success");
        setStatusMsg(
          `LRCLIB senkronlu sözler yüklendi (${res.words.length} kelime).`,
          "success",
        );
        toast.success("LRCLIB Sözleri Yüklendi", {
          description: `${res.words.length} senkronlu kelime sahneye aktarıldı.`,
        });
        return;
      }

      hasCoarseTimingsRef.current = false;
      if (hasAudio && (autoWhisperRef.current || options.forceSttRefine)) {
        lyricsOriginRef.current = "lrclib_plain";
        setLyricsSource("lrclib");
        const plainProj: Project = {
          ...latest,
          subtitle: nextSub,
          speakers: nextSpeakers,
          words: res.words,
          lyrics_raw: nextRaw,
        };
        commitProject(plainProj, true);
        setSourceStatus(
          `LRCLIB'de düz söz bulundu (${res.words.length} kelime) — Whisper Flow ile senkronlanıyor...`,
        );
        setSourceStatusLevel("busy");
        setStatusMsg(
          `LRCLIB düz sözleri (${res.words.length} kelime) Whisper Flow ile senkronlanıyor...`,
        );
        await runWhisperAlign(plainProj, false);
        return;
      }

      const dur = latest.duration_sec || analysisRef.current?.duration_sec || 12.0;
      const alignedPlain = await autoAlignLyrics(
        res.words,
        analysisRef.current,
        dur,
      ).catch(() => res.words);
      if (options.seq !== lrcSeqRef.current) return;

      lyricsOriginRef.current = "lrclib";
      setLyricsSource("lrclib");
      commitProject(
        {
          ...projectRef.current,
          subtitle: nextSub,
          speakers: nextSpeakers,
          words: alignedPlain,
          lyrics_raw: nextRaw,
        },
        true,
      );
      setSourceStatus(`LRCLIB düz sözleri yüklendi (${alignedPlain.length} kelime).`);
      setSourceStatusLevel("success");
      setStatusMsg(`LRCLIB düz sözleri yüklendi (${alignedPlain.length} kelime).`, "success");
    },
    [commitProject, runWhisperAlign, setStatusMsg],
  );

  const runAutoLrclibLookup = useCallback(
    async (targetProj: Project, targetDuration: number) => {
      if (!targetProj.audio_path) return;
      const meta = sourceMetaRef.current;
      const title = (meta?.title || targetProj.title || "").trim();
      const artist = (meta?.artist || targetProj.subtitle || "").trim();
      const album = (meta?.album || "").trim();

      if (!title) {
        if (autoWhisperRef.current) {
          await runWhisperAlign(targetProj, false);
        }
        return;
      }

      const seq = ++lrcSeqRef.current;
      const spkId =
        activeSpeakerOverrideRef.current || targetProj.speakers[0]?.id || "spk_1";
      setLrclibBusy(true);
      setActivityProgress(null);
      setSourceStatus(`LRCLIB'de senkronlu söz aranıyor: ${title}...`);
      setSourceStatusLevel("busy");
      setStatusMsg(`LRCLIB'de senkronlu söz aranıyor: ${title}...`);

      try {
        const res = await fetchLyricsLrclib(
          title,
          artist,
          album,
          targetDuration > 1.0 ? targetDuration : null,
          spkId,
        );
        setLrclibBusy(false);
        await applyLrclibResult(res, { autoFallback: true, seq });
      } catch (err) {
        setLrclibBusy(false);
        if (seq !== lrcSeqRef.current) return;
        if (autoWhisperRef.current) {
          setSourceStatus("LRCLIB erişilemedi — Whisper Flow ile senkronlanıyor...");
          setSourceStatusLevel("busy");
          setStatusMsg("LRCLIB erişilemedi — Whisper Flow ile senkronlanıyor...");
          await runWhisperAlign(projectRef.current, false);
          return;
        }
        const msg = errorMessage(err);
        setSourceStatus(`LRCLIB hatası: ${msg}`);
        setSourceStatusLevel("error");
        notifyError("LRCLIB Söz Çekme Hatası", msg);
      }
    },
    [applyLrclibResult, notifyError, runWhisperAlign, setStatusMsg],
  );

  const analyzeAndLoadBuffer = useCallback(
    async (
      targetProj: Project,
      audioPath: string,
      options: {
        preserveExistingWords: boolean;
        pendingAutoLrclib: boolean;
        pendingAutoWhisper: boolean;
        sourceKind: SourceKind;
        sourceLabel: string;
        sourceDetail: string;
        seq: number;
      },
    ) => {
      setActivityBusy(true);
      setActivityProgress(0.08);
      setSourceStatus(`Ses analiz ediliyor: ${options.sourceLabel}...`);
      setSourceStatusLevel("busy");
      setStatusMsg(`Ses yükleniyor ve analiz ediliyor: ${options.sourceLabel}...`);

      try {
        const trackAnalysis = await loadAndAnalyzeAudio(audioPath, null, null);
        if (options.seq !== audioLoadSeqRef.current) return;

        const pcm = await getAudioPcm();
        if (options.seq !== audioLoadSeqRef.current) return;

        playbackRef.current.loadBufferFromPcmBytes(pcm);
        playbackRef.current.setSpeed(playbackSpeed);
        analysisRef.current = trackAnalysis;
        setAnalysis(trackAnalysis);
        setDurationSec(trackAnalysis.duration_sec);
        setCurrentTime(0);
        setIsPlaying(false);
        setActiveSourceDurationSec(trackAnalysis.duration_sec);

        let updatedWords = targetProj.words;
        if (!options.preserveExistingWords && updatedWords.length > 0) {
          updatedWords = await autoAlignLyrics(
            updatedWords,
            trackAnalysis,
            trackAnalysis.duration_sec,
          ).catch(() => updatedWords);
          if (options.seq !== audioLoadSeqRef.current) return;
        }

        const readyProj: Project = {
          ...projectRef.current,
          audio_path: audioPath,
          duration_sec: trackAnalysis.duration_sec,
          words: updatedWords,
        };
        commitProject(readyProj, true);
        setActiveSourceKind(options.sourceKind);
        setActiveSourceTitle(options.sourceLabel);
        setActiveSourceDetail(options.sourceDetail);
        setActivityBusy(false);
        setActivityProgress(null);

        if (options.pendingAutoLrclib) {
          await runAutoLrclibLookup(readyProj, trackAnalysis.duration_sec);
        } else if (options.pendingAutoWhisper) {
          await runWhisperAlign(readyProj, false);
        } else {
          const origin = lyricsOriginRef.current;
          if (origin === "lrclib" && readyProj.words.length > 0) {
            setSourceStatus(
              `LRCLIB senkronlu sözler hazır: ${options.sourceLabel} (${trackAnalysis.duration_sec.toFixed(1)} sn)`,
            );
          } else {
            setSourceStatus(
              `Ses hazır: ${options.sourceLabel} (${trackAnalysis.duration_sec.toFixed(1)} sn)`,
            );
          }
          setSourceStatusLevel("success");
          setStatusMsg(
            `Ses hazır (${trackAnalysis.duration_sec.toFixed(1)} sn) — Space ile oynatın veya sözleri hizalayın.`,
            "success",
          );
        }
      } catch (err) {
        if (options.seq !== audioLoadSeqRef.current) return;
        setActivityBusy(false);
        setActivityProgress(null);
        const msg = errorMessage(err);
        setSourceStatus(`Ses yükleme hatası: ${msg}`);
        setSourceStatusLevel("error");
        notifyError("Ses Yükleme Hatası", msg);
      }
    },
    [
      commitProject,
      notifyError,
      playbackSpeed,
      runAutoLrclibLookup,
      runWhisperAlign,
      setStatusMsg,
    ],
  );

  const stopLiveMicIfActive = useCallback(async () => {
    if (!micActiveRef.current) return;
    if (micWavRecordingRef.current) {
      await stopMicWavRecord().catch(() => null);
      micWavRecordingRef.current = false;
      setMicWavRecording(false);
    }
    await stopLiveMic().catch(() => {});
    micActiveRef.current = false;
    setMicActive(false);
    setVuLevel(0);
    micPitchRingRef.current = [];
    latestMicPayloadRef.current = null;
  }, []);

  const loadLocalAudioFile = useCallback(
    async (
      path: string,
      opts?: { sourceKind?: "local" | "mic"; allowAutoLrclib?: boolean },
    ) => {
      if (!path.trim()) return;
      const seq = ++audioLoadSeqRef.current;
      lrcSeqRef.current += 1;

      await stopLiveMicIfActive();
      stopPlayback();
      analysisRef.current = null;
      setAnalysis(null);
      setLrclibResults([]);
      setDurationSec(0);
      setActiveSourceDurationSec(0);

      let working = clearDemoLyricsIfNeeded(projectRef.current);
      working = { ...working, youtube_url: "" };

      const filename = fileNameFromPath(path);
      const stem = fileStemFromPath(path);
      let meta: AudioMetadata = { title: stem, artist: "", album: "", duration_sec: 0 };
      try {
        meta = await extractAudioMetadata(path);
      } catch {
        // Fallback to filename stem when tag metadata is missing or unreadable.
      }
      if (seq !== audioLoadSeqRef.current) return;
      sourceMetaRef.current = meta;

      const hadUserLyrics = userEditedLyricsRef.current;
      let preserveWords = false;
      let pendingAutoLrclib = false;
      let pendingAutoWhisper = false;

      if (hadUserLyrics) {
        if (hasCoarseTimingsRef.current && working.words.length > 0) {
          preserveWords = true;
        } else {
          const [parsedWords, parsedSpeakers] = parseLyricsScript(
            working.lyrics_raw,
            working.speakers,
          );
          working = {
            ...working,
            words: parsedWords,
            speakers: parsedSpeakers,
          };
      hasCoarseTimingsRef.current = false;
          pendingAutoWhisper = autoWhisperRef.current;
        }
      } else {
        working = { ...working, words: [], lyrics_raw: "" };
    hasCoarseTimingsRef.current = false;
        lyricsOriginRef.current = "";
        setLyricsSource("");
        const allowLrc = opts?.allowAutoLrclib ?? true;
        pendingAutoLrclib = allowLrc && autoLrclibRef.current;
        pendingAutoWhisper = !pendingAutoLrclib && autoWhisperRef.current;
      }

      const nextTitle =
        hadUserLyrics && working.title.trim()
          ? working.title
          : trUpper(meta.title || stem);
      const nextSub =
        hadUserLyrics && working.title.trim() ? working.subtitle : meta.artist;

      const nextProj: Project = {
        ...working,
        title: nextTitle,
        subtitle: nextSub,
        audio_path: path,
      };
      const kind = opts?.sourceKind ?? "local";
      commitProject(nextProj, true);
      setSourceMode("local");
      setActiveSourceKind(kind);
      setActiveSourceTitle(filename);
      setActiveSourceDetail(path);

      await analyzeAndLoadBuffer(nextProj, path, {
        preserveExistingWords: preserveWords,
        pendingAutoLrclib,
        pendingAutoWhisper,
        sourceKind: kind,
        sourceLabel: filename,
        sourceDetail: path,
        seq,
      });
    },
    [
      analyzeAndLoadBuffer,
      clearDemoLyricsIfNeeded,
      commitProject,
      stopLiveMicIfActive,
      stopPlayback,
    ],
  );

  const importLyricsByPath = useCallback(
    async (path: string) => {
      try {
        const res = await importLyricsFile(path, projectRef.current.speakers);
        isDemoRef.current = false;
        userEditedLyricsRef.current = true;
        const latest = projectRef.current;
        const filename = fileNameFromPath(path);
        const nextSpeakers =
          res.speakers.length > 0 ? res.speakers : latest.speakers;
        const nextTitle = latest.title.trim()
          ? latest.title
          : res.suggested_title || trUpper(fileStemFromPath(path));

        if (res.is_lrc && res.words.length > 0) {
          hasCoarseTimingsRef.current = true;
          lyricsOriginRef.current = "lrc_file";
          setLyricsSource("lrc_file");
          commitProject(
            {
              ...latest,
              title: nextTitle,
              speakers: nextSpeakers,
              words: res.words,
              lyrics_raw: res.lyrics_raw,
            },
            true,
          );
          setSourceStatus(
            `LRC sözleri içe aktarıldı: ${filename} (${res.words.length} kelime)`,
          );
          setSourceStatusLevel("success");
          setStatusMsg(
            `LRC içe aktarıldı: ${filename} (${res.words.length} kelime).`,
            "success",
          );
          return;
        }

    hasCoarseTimingsRef.current = false;
        lyricsOriginRef.current = "manual";
        setLyricsSource("manual");
        const dur =
          latest.duration_sec || analysisRef.current?.duration_sec || 12.0;
        const aligned =
          res.words.length > 0
            ? await autoAlignLyrics(res.words, analysisRef.current, dur).catch(
                () => res.words,
              )
            : [];
        commitProject(
          {
            ...latest,
            title: nextTitle,
            speakers: nextSpeakers,
            words: aligned,
            lyrics_raw: res.lyrics_raw,
          },
          true,
        );
        setSourceStatus(
          `Söz dosyası içe aktarıldı: ${filename} (${aligned.length} kelime)`,
        );
        setSourceStatusLevel("success");
        setStatusMsg(
          `Söz dosyası yüklendi: ${filename} (${aligned.length} kelime).`,
          "success",
        );
      } catch (err) {
        notifyError("Söz Okuma Hatası", errorMessage(err));
      }
    },
    [commitProject, notifyError, setStatusMsg],
  );

  const loadProjectByPath = useCallback(
    async (path: string) => {
      const seq = ++audioLoadSeqRef.current;
      lrcSeqRef.current += 1;
      try {
        await stopLiveMicIfActive();
        stopPlayback();
        isDemoRef.current = false;
    hasCoarseTimingsRef.current = false;
        userEditedLyricsRef.current = false;
        sourceMetaRef.current = null;
        analysisRef.current = null;
        setAnalysis(null);
        setLrclibResults([]);

        const loaded = await loadProjectFile(path);
        const origin = loaded.words.length > 0 ? "manual" : "";
        lyricsOriginRef.current = origin;
        setLyricsSource(origin);
        if (loaded.words.length > 0) {
          userEditedLyricsRef.current = true;
        }

        let kind: SourceKind = "none";
        let label = "";
        let detail = "";
        if (loaded.youtube_url) {
          kind = "youtube";
          label = loaded.title || fileNameFromPath(loaded.audio_path);
          detail = loaded.youtube_url;
        } else if (loaded.audio_path) {
          kind = "local";
          label = fileNameFromPath(loaded.audio_path);
          detail = loaded.audio_path;
        }

        setActiveSourceKind(kind);
        setActiveSourceTitle(label);
        setActiveSourceDetail(detail);
        setActiveSourceDurationSec(loaded.duration_sec);
        setDurationSec(loaded.duration_sec);
        commitProject(loaded, true);

        if (loaded.audio_path) {
          await analyzeAndLoadBuffer(loaded, loaded.audio_path, {
            preserveExistingWords: true,
            pendingAutoLrclib: false,
            pendingAutoWhisper: false,
            sourceKind: kind,
            sourceLabel: label,
            sourceDetail: detail,
            seq,
          });
        }
        setStatusMsg(`Proje açıldı: ${fileNameFromPath(path)}`, "success");
      } catch (err) {
        notifyError("Proje Açma Hatası", errorMessage(err));
      }
    },
    [
      analyzeAndLoadBuffer,
      commitProject,
      notifyError,
      setStatusMsg,
      stopLiveMicIfActive,
      stopPlayback,
    ],
  );

  // ---------------- Startup & Tauri Events ---------------- //

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [prefsRes, dirRes] = await Promise.allSettled([
        loadPreferences(),
        getOutputDir(),
      ]);
      if (cancelled) return;

      if (dirRes.status === "fulfilled" && dirRes.value) {
        outputDirRef.current = dirRes.value;
        setOutputDir(dirRes.value);
      }

      if (prefsRes.status === "fulfilled" && prefsRes.value) {
        const prefs = prefsRes.value;
        setAutoLrclib(prefs.auto_lrclib);
        setAutoWhisper(prefs.auto_whisper);
        autoLrclibRef.current = prefs.auto_lrclib;
        autoWhisperRef.current = prefs.auto_whisper;
        const cur = projectRef.current;
        const hasLoadedMedia = Boolean(
          cur.audio_path || cur.words.length > 0 || cur.lyrics_raw.trim(),
        );
        if (hasLoadedMedia) {
          const merged = applyPrefsToProject(cur, prefs, false);
          commitProject(merged, false);
        } else {
          const fresh = makeInitialBlankProject(prefs);
          userSpeakersRef.current = fresh.speakers.map((s) => ({ ...s }));
          commitProject(fresh, true);
          setRenderState(createInitialRenderState(fresh));
        }
      }
      initializingRef.current = false;
    })();

    return () => {
      cancelled = true;
    };
  }, [commitProject]);

  useEffect(() => {
    let active = true;
    const unlisteners: Array<() => void> = [];

    const track = (promise: Promise<() => void>) => {
      promise
        .then((fn) => {
          if (active) {
            unlisteners.push(fn);
          } else {
            fn();
          }
        })
        .catch(() => {});
    };

    track(
      onAudioProgress((payload) => {
        setActivityProgress(normalizeProgress(payload.progress));
        if (payload.message) {
          setSourceStatus(payload.message);
          setStatusMsg(payload.message);
        }
      }),
    );

    track(
      onYoutubeProgress((payload) => {
        setActivityProgress(normalizeProgress(payload.progress));
        if (payload.message) {
          setSourceStatus(payload.message);
          setStatusMsg(payload.message);
        }
      }),
    );

    // Model catalog removed (AI-free build)

    track(
      onMicFrame((payload) => {
        latestMicPayloadRef.current = payload;
      }),
    );

    track(
      onDragDrop((paths) => {
        if (!Array.isArray(paths) || paths.length === 0) return;
        const first = paths[0];
        if (!first) return;
        const ext = fileExtLower(first);
        if (ext === ".sesproj") {
          void loadProjectByPath(first);
        } else if (ext === ".lrc" || ext === ".txt") {
          void importLyricsByPath(first);
        } else if (hasSupportedMediaExt(first)) {
          void loadLocalAudioFile(first);
        }
      }),
    );

    return () => {
      active = false;
      for (const unlisten of unlisteners) {
        try {
          unlisten();
        } catch {
          // Ignore teardown errors when runtime window has already closed.
        }
      }
    };
  }, [importLyricsByPath, loadLocalAudioFile, loadProjectByPath, setStatusMsg]);

  useEffect(() => {
    const engine = playbackRef.current;
    return () => {
      toast.dismiss();
      if (isRecordingRef.current) {
        engine.setAudioTap(null);
        void liveRecStop().catch(() => null);
      }
      if (micActiveRef.current) {
        void stopLiveMic().catch(() => {});
      }
      engine.close();
    };
  }, []);

  // ---------------- Toolbar & Dialog Actions ---------------- //

  const handleNewProject = useCallback(async () => {
    audioLoadSeqRef.current += 1;
    lrcSeqRef.current += 1;
    await stopLiveMicIfActive();
    stopPlayback();
    playbackRef.current.loadBuffer(new Float32Array(0), new Float32Array(0), 44100);
    void clearAudioBuffer().catch(() => {});

    isDemoRef.current = false;
hasCoarseTimingsRef.current = false;
    userEditedLyricsRef.current = false;
    sourceMetaRef.current = null;
    lyricsOriginRef.current = "";

    analysisRef.current = null;
    setAnalysis(null);
    setDurationSec(0);
    setCurrentTime(0);
    setYoutubeResults([]);
    setLrclibResults([]);
    setActivityBusy(false);
    setActivityProgress(null);
    setYoutubeBusy(false);
    setLrclibBusy(false);
    setWhisperBusy(false);
    setLyricsSource("");
    setActiveSourceKind("none");
    setActiveSourceTitle("");
    setActiveSourceDetail("");
    setActiveSourceDurationSec(0);
    setSourceStatus(
      "Adım 1: Yerel bir ses/video dosyası seçin veya YouTube'dan parça çekin.",
    );
    setSourceStatusLevel("info");

    const cur = projectRef.current;
    const blank = createDefaultProject({
      title: "",
      subtitle: "",
      audio_path: "",
      youtube_url: "",
      lyrics_raw: "",
      words: [],
      speakers:
        userSpeakersRef.current.length > 0
          ? userSpeakersRef.current.map((s) => ({ ...s }))
          : [{ id: "spk_1", name: "KONUŞMACI 1", color: "#E86B43" }],
      render_options: { ...cur.render_options },
      theme: resolveThemeForOptions(cur.render_options, cur.theme),
      sync_offset_ms: cur.sync_offset_ms,
      whisper_model: cur.whisper_model,
    });
    commitProject(blank, true);
    setStatusMsg(
      "Yeni proje hazır — Yerel dosya açın, YouTube'dan parça çekin veya Canlı Mic (M) başlatın.",
    );
  }, [commitProject, setStatusMsg, stopLiveMicIfActive, stopPlayback]);

  const handleLoadDemo = useCallback(async () => {
    const seq = ++audioLoadSeqRef.current;
    lrcSeqRef.current += 1;
    await stopLiveMicIfActive();
    stopPlayback();

    isDemoRef.current = true;
hasCoarseTimingsRef.current = false;
    userEditedLyricsRef.current = false;
    sourceMetaRef.current = null;
    lyricsOriginRef.current = "manual";
    setLyricsSource("manual");
    setYoutubeResults([]);
    setLrclibResults([]);

    try {
      const demoProj = await buildDemoProject();
      if (seq !== audioLoadSeqRef.current) return;

      const cur = projectRef.current;
      // Preserve user visual theme, render options, watermark and offset while keeping demo speakers.
      const mergedDemo: Project = {
        ...demoProj,
        render_options: { ...cur.render_options },
        theme: resolveThemeForOptions(cur.render_options, cur.theme),
        sync_offset_ms: cur.sync_offset_ms,
        whisper_model: cur.whisper_model,
      };
      commitProject(mergedDemo, true);
      setSourceMode("local");
      setActiveSourceKind("demo");
      setActiveSourceTitle(mergedDemo.title);
      setActiveSourceDetail("Yerleşik Demo Parça");
      setActiveSourceDurationSec(mergedDemo.duration_sec);

      if (mergedDemo.audio_path) {
        await analyzeAndLoadBuffer(mergedDemo, mergedDemo.audio_path, {
          preserveExistingWords: true,
          pendingAutoLrclib: false,
          pendingAutoWhisper: false,
          sourceKind: "demo",
          sourceLabel: mergedDemo.title,
          sourceDetail: "Yerleşik Demo Parça",
          seq,
        });
      }
      setStatusMsg(
        "Demo proje yüklendi — Oynat (Space) veya Video Kaydet (R) tuşuna basın.",
        "success",
      );
    } catch (err) {
      notifyError("Demo Yükleme Hatası", errorMessage(err));
    }
  }, [
    analyzeAndLoadBuffer,
    commitProject,
    notifyError,
    setStatusMsg,
    stopLiveMicIfActive,
    stopPlayback,
  ]);

  const handleOpenProject = useCallback(async () => {
    try {
      const selected = await open({
        title: "Ses Anatomisi Projesi Aç",
        defaultPath: outputDirRef.current || undefined,
        multiple: false,
        filters: [
          { name: "Ses Anatomisi Projesi", extensions: ["sesproj"] },
          { name: "JSON", extensions: ["json"] },
        ],
      });
      if (typeof selected === "string" && selected) {
        await loadProjectByPath(selected);
      }
    } catch (err) {
      notifyError("Proje Açma Hatası", errorMessage(err));
    }
  }, [loadProjectByPath, notifyError]);

  const handleSaveProject = useCallback(async () => {
    try {
      const cur = projectRef.current;
      const dir = outputDirRef.current || (await getOutputDir().catch(() => ""));
      const defaultName = `${sanitizeFileSlug(cur.title || "proje")}.sesproj`;
      const selected = await save({
        title: "Projeyi Kaydet",
        defaultPath: dir ? joinPath(dir, defaultName) : defaultName,
        filters: [{ name: "Ses Anatomisi Projesi", extensions: ["sesproj"] }],
      });
      if (!selected) return;
      const saved = await saveProjectFile(cur, selected);
      setStatusMsg(`Proje kaydedildi: ${saved}`, "success");
      toast.success("Proje Kaydedildi", {
        description: saved,
        action: {
          label: "Klasörde Göster",
          onClick: () => {
            void revealItemInDir(saved).catch(() => {});
          },
        },
      });
    } catch (err) {
      notifyError("Proje Kaydetme Hatası", errorMessage(err));
    }
  }, [notifyError, setStatusMsg]);

  const handleOpenAudioDialog = useCallback(async () => {
    try {
      const selected = await open({
        title: "Ses veya Video Dosyası Seç",
        multiple: false,
        filters: [
          {
            name: "Medya Dosyaları",
            extensions: ["mp3", "wav", "flac", "ogg", "m4a", "mp4", "webm", "opus", "aac"],
          },
        ],
      });
      if (typeof selected === "string" && selected) {
        await loadLocalAudioFile(selected);
      }
    } catch (err) {
      notifyError("Dosya Seçme Hatası", errorMessage(err));
    }
  }, [loadLocalAudioFile, notifyError]);

  const handleImportLyricsDialog = useCallback(async () => {
    try {
      const selected = await open({
        title: "Söz Dosyası Aç (.txt / .lrc)",
        multiple: false,
        filters: [{ name: "Söz Dosyaları", extensions: ["txt", "lrc"] }],
      });
      if (typeof selected === "string" && selected) {
        await importLyricsByPath(selected);
      }
    } catch (err) {
      notifyError("Söz Dosyası Açma Hatası", errorMessage(err));
    }
  }, [importLyricsByPath, notifyError]);

  const handleOpenOutputFolder = useCallback(async () => {
    const dir = outputDirRef.current || (await getOutputDir().catch(() => ""));
    if (!dir) {
      notifyError("Klasör Bulunamadı", "Çıktı klasörü belirlenemedi.");
      return;
    }
    outputDirRef.current = dir;
    setOutputDir(dir);
    try {
      await openPath(dir);
    } catch {
      toast.info("Kayıt Klasörü", {
        description: dir,
      });
    }
  }, [notifyError]);

  // ---------------- Source, YouTube & LRCLIB Handlers ---------------- //

  const handleClearSource = useCallback(() => {
    audioLoadSeqRef.current += 1;
    lrcSeqRef.current += 1;
    stopPlayback();
    playbackRef.current.loadBuffer(new Float32Array(0), new Float32Array(0), 44100);
    void clearAudioBuffer().catch(() => {});

    analysisRef.current = null;
    setAnalysis(null);
    sourceMetaRef.current = null;
    setDurationSec(0);
    setCurrentTime(0);
    setActiveSourceKind("none");
    setActiveSourceTitle("");
    setActiveSourceDetail("");
    setActiveSourceDurationSec(0);
    setActivityBusy(false);
    setActivityProgress(null);
    commitProject(
      {
        ...projectRef.current,
        audio_path: "",
        youtube_url: "",
        duration_sec: 0,
      },
      true,
    );
    setSourceStatus("Ses kaynağı kaldırıldı. Yeni bir dosya seçin veya YouTube'dan çekin.");
    setSourceStatusLevel("info");
    setStatusMsg("Ses kaynağı kaldırıldı — sözleriniz korundu.");
  }, [commitProject, setStatusMsg, stopPlayback]);

  const handleYoutubeSearch = useCallback(
    async (query: string) => {
      if (!query.trim() || youtubeBusyRef.current) return;
      youtubeBusyRef.current = true;
      setYoutubeBusy(true);
      setActivityProgress(0.25);
      setSourceStatus(`YouTube'da aranıyor: ${query}...`);
      setSourceStatusLevel("busy");
      try {
        const results = await searchYoutube(query.trim());
        setYoutubeResults(results);
        setSourceStatus(
          results.length > 0
            ? `${results.length} YouTube sonucu bulundu.`
            : "YouTube aramasında sonuç bulunamadı.",
        );
        setSourceStatusLevel("info");
      } catch (err) {
        const msg = errorMessage(err);
        setSourceStatus(`YouTube hatası: ${msg}`);
        setSourceStatusLevel("error");
        notifyError("YouTube Arama Hatası", msg);
      } finally {
        youtubeBusyRef.current = false;
        setYoutubeBusy(false);
        setActivityProgress(null);
      }
    },
    [notifyError],
  );

  const handleYoutubeDownload = useCallback(
    async (queryOrUrl: string, startStr: string, endStr: string) => {
      if (youtubeBusyRef.current || !queryOrUrl.trim()) return;
      const startParsed = parseTimestampStr(startStr);
      const endParsed = parseTimestampStr(endStr);
      if (!startParsed.valid || !endParsed.valid) {
        notifyError(
          "Geçersiz Zaman Aralığı",
          "Başlangıç ve bitiş süreleri mm:ss veya saniye biçiminde olmalıdır.",
        );
        return;
      }
      if (
        startParsed.value !== null &&
        endParsed.value !== null &&
        endParsed.value <= startParsed.value
      ) {
        notifyError(
          "Geçersiz Zaman Aralığı",
          "Bitiş süresi başlangıç süresinden büyük olmalıdır.",
        );
        return;
      }

      const seq = ++audioLoadSeqRef.current;
      lrcSeqRef.current += 1;
      await stopLiveMicIfActive();
      stopPlayback();

      youtubeBusyRef.current = true;
      setYoutubeBusy(true);
      setActivityProgress(0.05);
      setSourceStatus("YouTube bağlantısı başlatılıyor...");
      setSourceStatusLevel("busy");

      try {
        const res = await downloadYoutube(
          queryOrUrl.trim(),
          startParsed.value,
          endParsed.value,
        );
        youtubeBusyRef.current = false;
        setYoutubeBusy(false);
        setActivityProgress(null);
        if (seq !== audioLoadSeqRef.current) return;

        let working = clearDemoLyricsIfNeeded(projectRef.current);
        sourceMetaRef.current = {
          title: res.title,
          artist: res.artist || res.channel,
          album: "",
          duration_sec: res.raw_duration_sec || res.duration_sec,
        };

        let statusNote = `İndirildi: ${res.title} (${res.duration_sec.toFixed(1)} sn)`;
        if (res.lyrics_source === "lrclib_synced" && res.words.length > 0) {
          statusNote += ` — LRCLIB senkronlu sözler yüklendi (${res.words.length} kelime)!`;
        } else if (res.lyrics_source === "youtube_caption" && res.words.length > 0) {
          statusNote += ` — ${res.words.length} YouTube altyazı kelimesi çekildi!`;
        } else if (res.words.length > 0) {
          statusNote += ` — LRCLIB düz sözleri çekildi (${res.words.length} kelime)!`;
        }

        const hadUserLyrics = userEditedLyricsRef.current;
        let preserveWords = false;
        let pendingAutoWhisper = false;
        let pendingAutoLrclib = false;

        if (hadUserLyrics) {
          if (hasCoarseTimingsRef.current && working.words.length > 0) {
            preserveWords = true;
          } else {
            const [parsedWords, parsedSpeakers] = parseLyricsScript(
              working.lyrics_raw,
              working.speakers,
            );
            working = { ...working, words: parsedWords, speakers: parsedSpeakers };
        hasCoarseTimingsRef.current = false;
            pendingAutoWhisper = autoWhisperRef.current;
          }
        } else if (res.words.length > 0 && res.has_synced_lyrics) {
          const origin =
            res.lyrics_source === "lrclib_synced" ? "lrclib" : "youtube";
          working = {
            ...working,
            words: res.words,
            lyrics_raw: wordsToRawText(res.words, working.speakers),
          };
          preserveWords = true;
          hasCoarseTimingsRef.current = true;
          lyricsOriginRef.current = origin;
          setLyricsSource(origin);
        } else if (res.words.length > 0) {
          working = {
            ...working,
            words: res.words,
            lyrics_raw: wordsToRawText(res.words, working.speakers),
          };
          preserveWords = true;
      hasCoarseTimingsRef.current = false;
          lyricsOriginRef.current = "lrclib_plain";
          setLyricsSource("lrclib");
          pendingAutoWhisper = autoWhisperRef.current;
        } else {
          working = { ...working, words: [], lyrics_raw: "" };
      hasCoarseTimingsRef.current = false;
          lyricsOriginRef.current = "";
          setLyricsSource("");
          pendingAutoLrclib = autoLrclibRef.current;
          pendingAutoWhisper = !pendingAutoLrclib && autoWhisperRef.current;
        }

        const nextProj: Project = {
          ...working,
          title: trUpper(res.title),
          subtitle: res.artist || res.channel,
          youtube_url: res.webpage_url,
          audio_path: res.audio_path,
        };
        const detail = res.webpage_url || res.channel;
        commitProject(nextProj, true);
        setLrclibResults([]);
        setActiveSourceKind("youtube");
        setActiveSourceTitle(res.title);
        setActiveSourceDetail(detail);
        setActiveSourceDurationSec(res.duration_sec);
        setSourceStatus(statusNote);
        setSourceStatusLevel("success");

        await analyzeAndLoadBuffer(nextProj, res.audio_path, {
          preserveExistingWords: preserveWords,
          pendingAutoLrclib,
          pendingAutoWhisper,
          sourceKind: "youtube",
          sourceLabel: res.title,
          sourceDetail: detail,
          seq,
        });
      } catch (err) {
        youtubeBusyRef.current = false;
        setYoutubeBusy(false);
        setActivityProgress(null);
        const msg = errorMessage(err);
        setSourceStatus(`YouTube hatası: ${msg}`);
        setSourceStatusLevel("error");
        notifyError("YouTube İndirme Hatası", msg);
      }
    },
    [
      analyzeAndLoadBuffer,
      clearDemoLyricsIfNeeded,
      commitProject,
      notifyError,
      stopLiveMicIfActive,
      stopPlayback,
    ],
  );

  const handleFetchLrclib = useCallback(
    async (query: string) => {
      if (!query.trim()) {
        notifyError(
          "Başlık Boş",
          "Söz aramak için önce Parça Başlığı veya YouTube alanı doldurun.",
        );
        return;
      }

      const seq = ++lrcSeqRef.current;
      const cur = projectRef.current;
      const spkId = activeSpeakerOverrideRef.current || cur.speakers[0]?.id || "spk_1";
      setLrclibResults([]);
      setLrclibBusy(true);
      setActivityProgress(null);
      setSourceStatus(`LRCLIB'de söz aranıyor: ${query.trim()}...`);
      setSourceStatusLevel("busy");
      setStatusMsg(`LRCLIB'de söz aranıyor: ${query.trim()}...`);

      try {
        const trackId = extractLrclibTrackId(query);
        if (trackId !== null) {
          const res = await fetchLrclibById(trackId, spkId);
          setLrclibBusy(false);
          await applyLrclibResult(res, { autoFallback: false, seq });
          return;
        }

        const dur = cur.duration_sec > 1.0 ? cur.duration_sec : null;
        const candidates = await searchLrclibTracks(query.trim(), cur.subtitle, dur);
        if (seq !== lrcSeqRef.current) return;

        if (candidates.length === 1) {
          const converted = await candidateToLrcFetchResult(
            candidates[0],
            spkId,
            cur.speakers,
          );
          setLrclibBusy(false);
          await applyLrclibResult(converted.result, {
            autoFallback: false,
            seq,
            speakersOverride: converted.speakers,
          });
          return;
        }

        if (candidates.length > 1) {
          setLrclibBusy(false);
          setLrclibResults(candidates);
          setSourceStatus(
            `LRCLIB'de ${candidates.length} sonuç bulundu — bir kayıt seçin.`,
          );
          setSourceStatusLevel("info");
          setStatusMsg(`LRCLIB: ${candidates.length} eşleşme listelendi.`);
          return;
        }

        const fallback = await fetchLyricsLrclib(
          query.trim(),
          cur.subtitle,
          sourceMetaRef.current?.album ?? "",
          dur,
          spkId,
        );
        setLrclibBusy(false);
        await applyLrclibResult(fallback, { autoFallback: false, seq });
      } catch (err) {
        setLrclibBusy(false);
        if (seq !== lrcSeqRef.current) return;
        const msg = errorMessage(err);
        setSourceStatus(`LRCLIB hatası: ${msg}`);
        setSourceStatusLevel("error");
        notifyError("LRCLIB Söz Çekme Hatası", msg);
      }
    },
    [applyLrclibResult, notifyError, setStatusMsg],
  );

  const handleSelectLrclibCandidate = useCallback(
    async (candidate: LrcSearchCandidate) => {
      const seq = ++lrcSeqRef.current;
      const cur = projectRef.current;
      const spkId = activeSpeakerOverrideRef.current || cur.speakers[0]?.id || "spk_1";
      setLrclibResults([]);
      setLrclibBusy(true);
      setSourceStatus(`LRCLIB seçimi uygulanıyor: ${candidate.trackName}...`);
      setSourceStatusLevel("busy");

      try {
        const converted = await candidateToLrcFetchResult(
          candidate,
          spkId,
          cur.speakers,
        );
        setLrclibBusy(false);
        await applyLrclibResult(converted.result, {
          autoFallback: false,
          seq,
          speakersOverride: converted.speakers,
        });
      } catch (err) {
        setLrclibBusy(false);
        notifyError("LRCLIB Seçim Hatası", errorMessage(err));
      }
    },
    [applyLrclibResult, notifyError],
  );

  // ---------------- Lyrics, Speakers & Settings Handlers ---------------- //

  const handleTitleChange = useCallback((title: string) => {
    setProject((prev) => {
      const next = { ...prev, title };
      projectRef.current = next;
      return next;
    });
    dirtyFramesRef.current = Math.max(dirtyFramesRef.current, 4);
  }, []);

  const handleLyricsRawChange = useCallback((rawLyrics: string) => {
    userEditedLyricsRef.current = rawLyrics.trim().length > 0;
    const timed = hasTimedLyrics(rawLyrics);
    hasCoarseTimingsRef.current = timed;
    setProject((prev) => {
      if (timed) {
        const dur = prev.duration_sec || playbackRef.current.durationSec || 0;
        const [parsedWords, parsedSpeakers] = parseTimedLyrics(
          rawLyrics,
          prev.speakers,
          dur,
        );
        if (parsedWords.length > 0) {
          evaluatorRef.current.clearCache();
          dirtyFramesRef.current = Math.max(dirtyFramesRef.current, 10);
          const next = {
            ...prev,
            lyrics_raw: rawLyrics,
            words: parsedWords,
            speakers: parsedSpeakers,
          };
          projectRef.current = next;
          return next;
        }
      }
      const next = { ...prev, lyrics_raw: rawLyrics };
      projectRef.current = next;
      return next;
    });
  }, []);

  const handleSpeakersChange = useCallback(
    (speakers: Speaker[]) => {
      if (speakers.length === 0) return;
      const cur = projectRef.current;
      const nextProj = { ...cur, speakers };
      commitProject(nextProj, false);
      persistPreferences(nextProj);
    },
    [commitProject, persistPreferences],
  );

  const handleApplyLyrics = useCallback(
    async (title: string, rawLyrics: string) => {
      isDemoRef.current = false;
      userEditedLyricsRef.current = rawLyrics.trim().length > 0;

      const cur = projectRef.current;

      if (hasTimedLyrics(rawLyrics)) {
        const dur = cur.duration_sec || playbackRef.current.durationSec || 0;
        const [parsedWords, parsedSpeakers] = parseTimedLyrics(
          rawLyrics,
          cur.speakers,
          dur,
        );
        if (parsedWords.length > 0) {
          hasCoarseTimingsRef.current = true;
          lyricsOriginRef.current = "lrc_file";
          setLyricsSource("lrc_file");
          commitProject(
            {
              ...cur,
              title,
              lyrics_raw: rawLyrics,
              speakers: parsedSpeakers,
              words: parsedWords,
            },
            true,
          );
          setStatusMsg(
            `${parsedWords.length} kelime zaman damgalarıyla uygulandı.`,
            "success",
          );
          toast.success("Sözler Uygulandı", {
            description: `${parsedWords.length} kelime zaman damgalarıyla sahneye aktarıldı.`,
          });
          return;
        }
      }

      if (!rawLyrics.trim()) {
        toast.warning("Söz kutusu boş", {
          description: "Önce şarkı sözlerini yazın veya yapıştırın.",
        });
      }

      hasCoarseTimingsRef.current = false;
      lyricsOriginRef.current = "manual";
      setLyricsSource("manual");

      const [parsedWords, parsedSpeakers] = parseLyricsScript(rawLyrics, cur.speakers);
      const dur = cur.duration_sec || playbackRef.current.durationSec || 12.0;
      const aligned =
        parsedWords.length > 0
          ? await autoAlignLyrics(parsedWords, analysisRef.current, dur).catch(
              () => parsedWords,
            )
          : [];
      commitProject(
        {
          ...cur,
          title,
          lyrics_raw: rawLyrics,
          speakers: parsedSpeakers,
          words: aligned,
        },
        true,
      );
      setStatusMsg(
        `${aligned.length} kelime Türkçe fonetik motoruna uygulandı.`,
        "success",
      );
      if (aligned.length > 0) {
        toast.success("Sözler Uygulandı", {
          description: `${aligned.length} kelime Türkçe fonetik motora uygulandı.`,
        });
      }
    },
    [commitProject, setStatusMsg],
  );

  const handleTrimClip = useCallback(
    async (startStr: string, endStr: string, trimAudio: boolean) => {
      const s = parseTimestampStr(startStr);
      const e = parseTimestampStr(endStr);
      if (!s.valid || !e.valid || (s.value === null && e.value === null)) {
        toast.warning("Geçersiz Aralık", {
          description: "Örneğin 0:30 – 1:15 şeklinde geçerli bir başlangıç/bitiş girin.",
        });
        return;
      }
      if (s.value !== null && e.value !== null && e.value <= s.value) {
        toast.warning("Geçersiz Aralık", {
          description: "Bitiş zamanı başlangıçtan büyük olmalıdır.",
        });
        return;
      }

      const cur = projectRef.current;
      let sourceWords = cur.words;
      let nextSpeakers = cur.speakers;
      if (hasTimedLyrics(cur.lyrics_raw)) {
        const dur = cur.duration_sec || playbackRef.current.durationSec || 0;
        const [parsed, spks] = parseTimedLyrics(cur.lyrics_raw, cur.speakers, dur);
        if (parsed.length > 0) {
          sourceWords = parsed;
          nextSpeakers = spks;
        }
      }

      const sliced = sliceWordsToRange(sourceWords, s.value, e.value);
      if (sliced.length === 0) {
        toast.warning("Aralıkta Söz Bulunamadı", {
          description: "Seçili zaman aralığında zaman damgalı kelime yok.",
        });
        return;
      }

      const nextRaw = wordsToRawText(sliced, nextSpeakers);
      hasCoarseTimingsRef.current = true;
      const nextProj: Project = {
        ...cur,
        speakers: nextSpeakers,
        words: sliced,
        lyrics_raw: nextRaw,
      };
      commitProject(nextProj, true);

      const audioPath =
        cur.audio_path ||
        (activeSourceKindRef.current === "local" || activeSourceKindRef.current === "mic"
          ? activeSourceDetailRef.current
          : "");
      if (trimAudio && audioPath) {
        try {
          const trackAnalysis = await loadAndAnalyzeAudio(audioPath, s.value, e.value);
          const pcm = await getAudioPcm();
          playbackRef.current.loadBufferFromPcmBytes(pcm);
          playbackRef.current.setSpeed(playbackSpeed);
          analysisRef.current = trackAnalysis;
          setAnalysis(trackAnalysis);
          setDurationSec(trackAnalysis.duration_sec);
          setCurrentTime(0);
          setIsPlaying(false);
          setActiveSourceDurationSec(trackAnalysis.duration_sec);
          commitProject(
            {
              ...projectRef.current,
              duration_sec: trackAnalysis.duration_sec,
            },
            true,
          );
        } catch (err) {
          notifyError("Ses Kesme Hatası", errorMessage(err));
          return;
        }
      }

      toast.success("Klip Kesildi", {
        description: `${sliced.length} kelime 00:00 başlangıcına kaydırıldı.`,
      });
    },
    [commitProject, notifyError, playbackSpeed],
  );

  const handleAutoLrclibChange = useCallback(
    (enabled: boolean) => {
      autoLrclibRef.current = enabled;
      setAutoLrclib(enabled);
      persistPreferences(undefined, enabled, autoWhisperRef.current);
    },
    [persistPreferences],
  );

  const handleMusicLanguageChange = useCallback(
    (language: MusicLanguage) => {
      const cur = projectRef.current;
      const nextProj = { ...cur, language };
      evaluatorRef.current.clearCache();
      commitProject(nextProj, false);
      persistPreferences(nextProj);
      const label =
        language === "en" ? "English (EN)" : language === "auto" ? "Otomatik" : "Türkçe (TR)";
      setStatusMsg(`Müzik dili güncellendi: ${label}`);
      toast.info("Müzik Dili Güncellendi", { description: label });
    },
    [commitProject, persistPreferences, setStatusMsg],
  );

  const handleOptionsChange = useCallback(
    (nextOptions: RenderOptions, nextTheme: ThemeConfig) => {
      const nextProj: Project = {
        ...projectRef.current,
        render_options: nextOptions,
        theme: nextTheme,
      };
      commitProject(nextProj, false);
      persistPreferences(nextProj);
    },
    [commitProject, persistPreferences],
  );

  const handleSyncOffsetChange = useCallback(
    (offsetMs: number) => {
      evaluatorRef.current.reset();
      const nextProj = { ...projectRef.current, sync_offset_ms: offsetMs };
      commitProject(nextProj, false);
      persistPreferences(nextProj);
      const sign = offsetMs >= 0 ? "+" : "";
      setStatusMsg(`Genel senkron kaydırma: ${sign}${Math.round(offsetMs)} ms`);
    },
    [commitProject, persistPreferences, setStatusMsg],
  );

  const handleWordsModified = useCallback(
    (words: WordEvent[]) => {
      evaluatorRef.current.clearCache();
      const cur = projectRef.current;
      commitProject(
        {
          ...cur,
          words,
          lyrics_raw:
            words.length > 0 ? wordsToRawText(words, cur.speakers) : cur.lyrics_raw,
        },
        false,
      );
    },
    [commitProject],
  );

  const handleAutoAlign = useCallback(async () => {
    const cur = projectRef.current;
    if (cur.words.length === 0) {
      await handleApplyLyrics(cur.title, cur.lyrics_raw);
      return;
    }
    const dur = cur.duration_sec || playbackRef.current.durationSec || 12.0;
    const aligned = await autoAlignLyrics(cur.words, analysisRef.current, dur).catch(
      () => cur.words,
    );
    evaluatorRef.current.clearCache();
    commitProject(
      {
        ...cur,
        words: aligned,
        lyrics_raw:
          aligned.length > 0
            ? wordsToRawText(aligned, cur.speakers)
            : cur.lyrics_raw,
      },
      false,
    );
    setStatusMsg("Kelimeler ses enerjisi ve Türkçe hece ağırlığına göre hizalandı.", "success");
    toast.success("Oto-Hizala Tamamlandı", {
      description: `${aligned.length} kelime ses enerjisine göre hizalandı.`,
    });
  }, [commitProject, handleApplyLyrics, setStatusMsg]);

  const handleSelectSpeaker = useCallback(
    (speakerId: string) => {
      activeSpeakerOverrideRef.current = speakerId;
      setActiveSpeakerOverride(speakerId);
      dirtyFramesRef.current = Math.max(dirtyFramesRef.current, 18);
      const spk = speakerById(projectRef.current, speakerId);
      setStatusMsg(`Aktif konuşmacı: ${trUpper(spk.name)}`);
    },
    [setStatusMsg],
  );

  const cycleSpeaker = useCallback(() => {
    const speakers = projectRef.current.speakers;
    if (speakers.length === 0) return;
    const ids = speakers.map((s) => s.id);
    const curIdx = ids.indexOf(activeSpeakerOverrideRef.current);
    const nextId = ids[(curIdx + 1) % ids.length];
    handleSelectSpeaker(nextId);
  }, [handleSelectSpeaker]);

  // ---------------- Transport, Tap-Sync, Mic, Recording, Export ---------------- //

  const handleSeek = useCallback((timeSec: number) => {
    const prevT = playbackRef.current.currentTime();
    playbackRef.current.seek(timeSec);
    evaluatorRef.current.reset();
    if (Math.abs(timeSec - prevT) > 0.6) {
      sceneTrackerRef.current.reset(projectRef.current.speakers);
    }
    setCurrentTime(Math.max(0, timeSec));
    dirtyFramesRef.current = Math.max(dirtyFramesRef.current, 8);
  }, []);

  const handleSpeedChange = useCallback((speed: number) => {
    playbackRef.current.setSpeed(speed);
    setPlaybackSpeed(playbackRef.current.speed);
  }, []);

  const toggleMicMode = useCallback(
    async (desired?: boolean) => {
      const target = desired ?? !micActiveRef.current;
      if (!target) {
        await stopLiveMicIfActive();
        dirtyFramesRef.current = Math.max(dirtyFramesRef.current, 10);
        setStatusMsg("Canlı mikrofon kapatıldı.");
        return;
      }

      if (playbackRef.current.isPlaying) {
        playbackRef.current.pause();
        setIsPlaying(false);
      }
      if (tapSessionRef.current?.active) {
        finishTapSync();
      }
      try {
        await startLiveMic();
        micPitchRingRef.current = [];
        latestMicPayloadRef.current = null;
        micStartWallRef.current = performance.now() / 1000;
        sceneTrackerRef.current.reset(projectRef.current.speakers);
        micActiveRef.current = true;
        setMicActive(true);
        setMicWavRecording(false);
        setVuLevel(0);
        setStatusMsg(
          "Canlı mikrofon aktif — konuşun veya rap yapın; ] ile konuşmacı değişir.",
        );
      } catch (err) {
        await stopLiveMic().catch(() => {});
        micActiveRef.current = false;
        setMicActive(false);
        notifyError("Mikrofon Hatası", errorMessage(err));
      }
    },
    [finishTapSync, notifyError, setStatusMsg, stopLiveMicIfActive],
  );

  const togglePlayPause = useCallback(async () => {
    if (micActiveRef.current) {
      await toggleMicMode(false);
    }
    if (playbackRef.current.isPlaying) {
      playbackRef.current.pause();
      setIsPlaying(false);
    } else {
      playbackRef.current.play();
      setIsPlaying(true);
    }
    dirtyFramesRef.current = Math.max(dirtyFramesRef.current, 6);
  }, [toggleMicMode]);

  const toggleMicWavRecording = useCallback(
    async (desired?: boolean) => {
      if (!micActiveRef.current) return;
      const target = desired ?? !micWavRecordingRef.current;
      if (target) {
        try {
          const dir = outputDirRef.current || (await getOutputDir().catch(() => ""));
          const outWav = dir ? joinPath(dir, `vokal_${makeTimestampStamp()}.wav`) : "";
          const actualPath = await startMicWavRecord(outWav);
          micWavRecordingRef.current = true;
          setMicWavRecording(true);
          setStatusMsg(
            `Mikrofondan WAV kaydediliyor: ${fileNameFromPath(actualPath || outWav)}`,
          );
        } catch (err) {
          notifyError("WAV Kayıt Hatası", errorMessage(err));
        }
        return;
      }

      try {
        const savedPath = await stopMicWavRecord();
        micWavRecordingRef.current = false;
        setMicWavRecording(false);
        if (savedPath) {
          userEditedLyricsRef.current = false;
          await loadLocalAudioFile(savedPath, {
            sourceKind: "mic",
            allowAutoLrclib: false,
          });
          setStatusMsg(`Vokal kaydı stüdyoya yüklendi: ${savedPath}`, "success");
          toast.success("Vokal WAV Kaydedildi", {
            description: savedPath,
            action: {
              label: "Klasörde Göster",
              onClick: () => {
                void revealItemInDir(savedPath).catch(() => {});
              },
            },
          });
        }
      } catch (err) {
        micWavRecordingRef.current = false;
        setMicWavRecording(false);
        notifyError("WAV Kayıt Durdurma Hatası", errorMessage(err));
      }
    },
    [loadLocalAudioFile, notifyError, setStatusMsg],
  );

  const startTapSync = useCallback(async () => {
    const cur = projectRef.current;
    let words = cur.words;
    if (words.length === 0) {
      if (!cur.lyrics_raw.trim()) {
        notifyError("Söz Yok", "Önce Sözler sekmesine kelimeleri yazın.");
        return;
      }
      const [parsedWords, parsedSpeakers] = parseLyricsScript(cur.lyrics_raw, cur.speakers);
      if (parsedWords.length === 0) {
        notifyError("Söz Yok", "Önce Sözler sekmesine kelimeleri yazın.");
        return;
      }
      const dur = cur.duration_sec || playbackRef.current.durationSec || 12.0;
      words = await autoAlignLyrics(parsedWords, analysisRef.current, dur).catch(
        () => parsedWords,
      );
      commitProject({ ...cur, words, speakers: parsedSpeakers }, true);
    }

    const t = playbackRef.current.currentTime();
    let startIdx = 0;
    for (let i = 0; i < words.length; i++) {
      if (words[i].start >= t - 0.15) {
        startIdx = i;
        break;
      }
    }
    const sess = new TapSyncSession(words);
    sess.start(startIdx);
    tapSessionRef.current = sess;
    setTapSyncActive(true);
    setTapSyncNextWord(
      startIdx < sess.words.length
        ? trUpper(effectiveWordDisplay(sess.words[startIdx]))
        : "",
    );
    if (!playbackRef.current.isPlaying) {
      playbackRef.current.play();
      setIsPlaying(true);
    }
    setStatusMsg("Tap-Sync başladı! Her kelimenin başlangıcında [T] tuşuna basın.");
  }, [commitProject, notifyError, setStatusMsg]);

  const toggleTapSync = useCallback(
    (desired?: boolean) => {
      const target = desired ?? !tapSessionRef.current?.active;
      if (target) {
        void startTapSync();
      } else {
        finishTapSync();
      }
    },
    [finishTapSync, startTapSync],
  );

  const handleTapKey = useCallback(() => {
    const sess = tapSessionRef.current;
    if (!sess || !sess.active) {
      void startTapSync();
      return;
    }
    const stamped = sess.tapNext(
      playbackRef.current.currentTime(),
      activeSpeakerOverrideRef.current,
    );
    if (stamped === null || sess.cursor >= sess.words.length) {
      finishTapSync();
      return;
    }
    setTapSyncNextWord(trUpper(effectiveWordDisplay(sess.words[sess.cursor])));
    dirtyFramesRef.current = Math.max(dirtyFramesRef.current, 4);
  }, [finishTapSync, startTapSync]);

  const undoTapSync = useCallback(() => {
    const sess = tapSessionRef.current;
    if (!sess || !sess.active) return;
    const idx = sess.undo();
    if (idx !== null && idx < sess.words.length) {
      setTapSyncNextWord(trUpper(effectiveWordDisplay(sess.words[idx])));
    }
  }, []);

  const toggleVideoRecording = useCallback(
    async (desired?: boolean) => {
      const target = desired ?? !isRecordingRef.current;
      if (!target) {
        playbackRef.current.setAudioTap(null);
        isRecordingRef.current = false;
        recFrameInFlightRef.current = false;
        setIsRecordingVideo(false);
        setRecordingElapsedSec(0);
        try {
          const out = await liveRecStop();
          if (out) {
            setStatusMsg(`Canlı video kaydedildi: ${out}`, "success");
            toast.success("Kayıt Tamamlandı", {
              description: out,
              action: {
                label: "Klasörde Göster",
                onClick: () => {
                  void revealItemInDir(out).catch(() => {});
                },
              },
            });
          } else {
            setStatusMsg("Canlı kayıt sonlandırıldı.");
          }
        } catch (err) {
          notifyError("Kayıt Sonlandırma Hatası", errorMessage(err));
        }
        return;
      }

      const dir = outputDirRef.current || (await getOutputDir().catch(() => ""));
      const fileName = `ses_anatomisi_canli_${makeTimestampStamp()}.mp4`;
      const outPath = dir ? joinPath(dir, fileName) : fileName;
      const cur = projectRef.current;
      const [w, h] = resolutionForRatio(cur.render_options.aspect_ratio);
      const fps = cur.render_options.fps || 30;
      const inMicMode = micActiveRef.current;

      if (!inMicMode && !playbackRef.current.isPlaying) {
        playbackRef.current.play();
        setIsPlaying(true);
      }
      // Rust attaches LiveMicEngine at 44100 Hz automatically; Studio mode uses WebAudio rate.
      const sampleRate = inMicMode
        ? 44100
        : Math.round(playbackRef.current.outputSampleRate || 44100);

      try {
        await liveRecStart(outPath, w, h, fps, sampleRate);
      } catch (err) {
        playbackRef.current.setAudioTap(null);
        isRecordingRef.current = false;
        setIsRecordingVideo(false);
        notifyError("Kayıt Başlatılamadı", errorMessage(err));
        return;
      }

      // Always attached so Studio audio is recorded even after leaving Mic mode mid-recording.
      playbackRef.current.setAudioTap((stereo) => {
        if (!isRecordingRef.current) return;
        const bytes = new Uint8Array(
          stereo.buffer,
          stereo.byteOffset,
          stereo.byteLength,
        );
        void liveRecPushAudio(bytes).catch(() => {});
      });

      recStartWallRef.current = performance.now() / 1000;
      lastRecFrameWallRef.current = 0;
      recFrameInFlightRef.current = false;
      isRecordingRef.current = true;
      setIsRecordingVideo(true);
      setRecordingElapsedSec(0);
      setStatusMsg(`Canlı MP4 kaydediliyor -> ${fileName} (Durdurmak için R)`);
    },
    [notifyError, setStatusMsg],
  );

  const handleExportMp4 = useCallback(async () => {
    if (exportingRef.current) return;
    const cur = projectRef.current;
    try {
      const dir = outputDirRef.current || (await getOutputDir().catch(() => ""));
      const defaultName = `${sanitizeFileSlug(cur.title || "video")}_${makeTimestampStamp()}.mp4`;
      const outPath = await save({
        title: "HQ MP4 Dışa Aktar",
        defaultPath: dir ? joinPath(dir, defaultName) : defaultName,
        filters: [{ name: "MP4 Video", extensions: ["mp4"] }],
      });
      if (!outPath) return;

      if (playbackRef.current.isPlaying) {
        playbackRef.current.pause();
        setIsPlaying(false);
      }
      if (micActiveRef.current) {
        await stopLiveMicIfActive();
      }

      const controller = new AbortController();
      exportAbortRef.current = controller;
      exportingRef.current = true;
      let lastPct = -1;
      const exportTitle = dict.exportDialog.title;
      const cancelLabel = dict.exportDialog.cancel;
      const cancelExport = () => controller.abort();
      renderExportToast(
        0,
        dict.exportDialog.defaultStatus,
        cancelExport,
        exportTitle,
        cancelLabel,
      );

      const finalPath = await runOfflineHqExport(
        cur,
        analysisRef.current,
        outPath,
        (frac) => {
          const pct = Math.round(Math.max(0, Math.min(1, frac)) * 100);
          if (pct !== lastPct) {
            lastPct = pct;
            renderExportToast(
              pct,
              dict.exportDialog.framesProgress(pct),
              cancelExport,
              exportTitle,
              cancelLabel,
            );
          }
        },
        controller.signal,
      );

      toast.dismiss(EXPORT_TOAST_ID);
      setStatusMsg(`${dict.exportDialog.completedTitle}: ${finalPath}`, "success");
      toast.success(dict.exportDialog.completedTitle, {
        description: finalPath,
        action: {
          label: dict.exportDialog.showInFolder,
          onClick: () => {
            void revealItemInDir(finalPath).catch(() => {});
          },
        },
      });
    } catch (err) {
      toast.dismiss(EXPORT_TOAST_ID);
      if (err instanceof DOMException && err.name === "AbortError") {
        setStatusMsg(dict.exportDialog.cancelled);
        toast.info(dict.exportDialog.cancelled);
      } else {
        notifyError("MP4 İhraç Hatası", errorMessage(err));
      }
    } finally {
      toast.dismiss(EXPORT_TOAST_ID);
      exportAbortRef.current = null;
      exportingRef.current = false;
    }
  }, [dict.exportDialog, notifyError, setStatusMsg, stopLiveMicIfActive]);

  const handleScreenshot = useCallback(async () => {
    try {
      const pngBytes = await captureScenePngBytes(
        projectRef.current,
        renderStateRef.current,
      );
      const savedPath = await saveScreenshotPng(pngBytes);
      setStatusMsg(`PNG sahne kaydedildi: ${savedPath}`, "success");
      toast.success("PNG Kaydedildi", {
        description: savedPath,
        action: {
          label: "Klasörde Göster",
          onClick: () => {
            void revealItemInDir(savedPath).catch(() => {});
          },
        },
      });
    } catch (err) {
      notifyError("Ekran Görüntüsü Hatası", errorMessage(err));
    }
  }, [notifyError, setStatusMsg]);

  // ---------------- 60 FPS Animation & Live Capture Loop ---------------- //

  useEffect(() => {
    let rafId = 0;
    let prevWall = 0;
    let lastRecClockUi = 0;
    let lastUiTime = -1;
    let lastUiDur = -1;
    let lastUiPlaying = false;
    let lastVu = 0;

    const tick = (nowMs: number) => {
      const nowWall = nowMs / 1000.0;
      const dt =
        prevWall > 0 ? Math.max(0.004, Math.min(0.05, nowWall - prevWall)) : 1 / 60;
      prevWall = nowWall;

      const proj = projectRef.current;

      if (micActiveRef.current) {
        const mic = latestMicPayloadRef.current;
        const tMic = Math.max(0, nowWall - micStartWallRef.current);
        const f0 = mic?.f0_hz ?? 0;
        const sps = mic?.sps ?? 0;
        const vu = mic?.vu_level ?? 0;
        if (mic) {
          const ring = micPitchRingRef.current;
          ring.push([tMic, f0]);
          const cutoff = tMic - 2.5;
          while (ring.length > 0 && (ring[0][0] < cutoff || ring.length > 180)) {
            ring.shift();
          }
        }
        const winStart = tMic - 2.5;
        const trail: Array<[number, number]> = micPitchRingRef.current
          .filter(([ptT]) => ptT >= winStart)
          .map(([ptT, ptF0]) => [(ptT - winStart) / 2.5, ptF0]);

        const nextState = sceneTrackerRef.current.step(
          tMic,
          proj,
          mic?.frame ?? createDefaultFrame(),
          -1,
          0.0,
          f0,
          trail,
          sps,
          null,
          null,
          activeSpeakerOverrideRef.current,
          null,
          true,
          dt,
        );
        renderStateRef.current = nextState;
        setRenderState(nextState);
        if (Math.abs(vu - lastVu) > 0.015) {
          lastVu = vu;
          setVuLevel(vu);
        }
      } else {
        const engine = playbackRef.current;
        const playingNow = engine.isPlaying;
        const t = engine.currentTime();
        const dur = proj.duration_sec || engine.durationSec || 10.0;

        const needsUpdate =
          playingNow ||
          isRecordingRef.current ||
          dirtyFramesRef.current > 0 ||
          lastUiPlaying !== playingNow ||
          Math.abs(t - lastUiTime) > 0.004 ||
          Math.abs(dur - lastUiDur) > 0.01;

        if (needsUpdate) {
          if (dirtyFramesRef.current > 0) {
            dirtyFramesRef.current -= 1;
          }
          const curAnalysis = analysisRef.current;
          let rmsNorm: number | null = null;
          let f0Hz = 0.0;
          let voicing: number | null = null;
          let f1Hz = 450.0;
          let f2Hz = 1400.0;
          let trail: Array<[number, number]> = [];
          let wfSlice: number[] = [];

          if (curAnalysis !== null) {
            const sample = sampleAnalysisAt(curAnalysis, t);
            rmsNorm = sample.rmsNorm;
            f0Hz = sample.f0Hz;
            voicing = sample.voicing;
            f1Hz = sample.f1Hz;
            f2Hz = sample.f2Hz;
            trail = samplePitchTrail(curAnalysis, t, 2.5);
            wfSlice = sampleWaveformWindow(curAnalysis, t);
          }

          const wordsSrc = tapSessionRef.current?.active
            ? tapSessionRef.current.words
            : proj.words;
          const tWords = Math.max(0.0, t + proj.sync_offset_ms / 1000.0);
          const [frame, activeIdx, wordProg] = evaluatorRef.current.evaluate(
            tWords,
            wordsSrc,
            rmsNorm,
            voicing,
            dt,
            proj.language ?? "tr",
          );
          if (curAnalysis !== null && activeIdx < 0) {
            frame.f1_hz = f1Hz;
            frame.f2_hz = f2Hz;
          }

          const [sps, peakSps, spsTrail] = evaluatorRef.current.spsTelemetry(
            tWords,
            wordsSrc,
          );
          const explicitSpk =
            tapSessionRef.current?.active || wordsSrc.length === 0
              ? activeSpeakerOverrideRef.current
              : null;

          const nextState = sceneTrackerRef.current.step(
            tWords,
            proj,
            frame,
            activeIdx,
            wordProg,
            f0Hz,
            trail,
            sps,
            peakSps,
            spsTrail,
            explicitSpk,
            wfSlice,
            false,
            dt,
          );
          renderStateRef.current = nextState;
          setRenderState(nextState);

          if (lastUiPlaying !== playingNow) {
            lastUiPlaying = playingNow;
            setIsPlaying(playingNow);
          }
          if (Math.abs(t - lastUiTime) > 0.004) {
            lastUiTime = t;
            setCurrentTime(t);
          }
          if (Math.abs(dur - lastUiDur) > 0.01) {
            lastUiDur = dur;
            setDurationSec(dur);
          }
        }
      }

      if (isRecordingRef.current) {
        const elapsed = Math.max(0, nowWall - recStartWallRef.current);
        if (nowWall - lastRecClockUi >= 0.1) {
          lastRecClockUi = nowWall;
          setRecordingElapsedSec(elapsed);
        }
        const fps = Math.max(15, proj.render_options.fps || 30);
        const interval = 1.0 / fps;
        if (
          !recFrameInFlightRef.current &&
          (lastRecFrameWallRef.current === 0 ||
            nowWall - lastRecFrameWallRef.current >= interval * 0.9)
        ) {
          lastRecFrameWallRef.current = nowWall;
          recFrameInFlightRef.current = true;
          if (!offscreenRecCanvasRef.current) {
            offscreenRecCanvasRef.current = document.createElement("canvas");
          }
          const rgba = captureSceneRgbaBytes(
            proj,
            renderStateRef.current,
            offscreenRecCanvasRef.current,
          );
          void liveRecPushFrame(rgba)
            .catch(() => {})
            .finally(() => {
              recFrameInFlightRef.current = false;
            });
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, []);

  // ---------------- Global Keyboard Shortcuts ---------------- //

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableElement(document.activeElement) || isEditableElement(e.target)) {
        return;
      }
      if (exportingRef.current) return;

      const modCtrl = e.ctrlKey || e.metaKey;
      const lowerKey = e.key.toLowerCase();

      if (modCtrl && !e.altKey && lowerKey === "e") {
        e.preventDefault();
        void handleExportMp4();
        return;
      }
      if (e.key === "F12") {
        e.preventDefault();
        void handleScreenshot();
        return;
      }
      if (modCtrl || e.altKey) return;
      if (e.defaultPrevented || isWidgetFocused(document.activeElement, e.target)) return;
      if (e.code === "Space" || e.key === " ") {
        e.preventDefault();
        void togglePlayPause();
      } else if (lowerKey === "s") {
        e.preventDefault();
        stopPlayback();
      } else if (e.key === "Home") {
        e.preventDefault();
        handleSeek(0);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        const step = e.shiftKey ? 0.25 : 2.0;
        handleSeek(Math.max(0, playbackRef.current.currentTime() - step));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        const step = e.shiftKey ? 0.25 : 2.0;
        const dur =
          projectRef.current.duration_sec || playbackRef.current.durationSec || 10.0;
        handleSeek(Math.min(dur, playbackRef.current.currentTime() + step));
      } else if (lowerKey === "r") {
        e.preventDefault();
        void toggleVideoRecording();
      } else if (lowerKey === "m") {
        e.preventDefault();
        void toggleMicMode();
      } else if (lowerKey === "t") {
        e.preventDefault();
        handleTapKey();
      } else if (e.key === "]") {
        e.preventDefault();
        cycleSpeaker();
      } else if (e.key === "1" || e.key === "2" || e.key === "3" || e.key === "4") {
        const idx = Number(e.key) - 1;
        const speakers = projectRef.current.speakers;
        if (idx < speakers.length) {
          e.preventDefault();
          handleSelectSpeaker(speakers[idx].id);
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [
    cycleSpeaker,
    handleExportMp4,
    handleScreenshot,
    handleSeek,
    handleSelectSpeaker,
    handleTapKey,
    stopPlayback,
    toggleMicMode,
    togglePlayPause,
    toggleVideoRecording,
  ]);

  const effectiveSpeakerId =
    tapSyncActive || micActive || project.words.length === 0
      ? activeSpeakerOverride
      : renderState.active_speaker_id;

  return (
    <div className="studio-shell">
      <StudioToolbar
        liveMicActive={micActive}
        outputDir={outputDir}
        onNewProject={() => {
          void handleNewProject();
        }}
        onLoadDemo={() => {
          void handleLoadDemo();
        }}
        onOpenProject={() => {
          void handleOpenProject();
        }}
        onSaveProject={() => {
          void handleSaveProject();
        }}
        onOpenAudio={() => {
          void handleOpenAudioDialog();
        }}
        onOpenOutputFolder={() => {
          void handleOpenOutputFolder();
        }}
      />

      <main className="studio-workspace">
        <Resizable orientation="horizontal" className="studio-split">
          <ResizablePanel defaultSize={45} minSize={25} className="studio-left-pane">
            <StageCanvas
              project={project}
              renderState={renderState}
              isRecordingVideo={isRecordingVideo}
              recordingElapsedSec={recordingElapsedSec}
              tapSyncActive={tapSyncActive}
              tapSyncNextWord={tapSyncNextWord}
            />
            <TransportBar
              isPlaying={isPlaying}
              currentTime={currentTime}
              durationSec={durationSec}
              playbackSpeed={playbackSpeed}
              isRecordingVideo={isRecordingVideo}
              recordingElapsedSec={recordingElapsedSec}
              micActive={micActive}
              micWavRecording={micWavRecording}
              vuLevel={vuLevel}
              tapSyncActive={tapSyncActive}
              speakers={project.speakers}
              activeSpeakerId={effectiveSpeakerId}
              onRewind={() => {
                handleSeek(0);
              }}
              onTogglePlayPause={() => {
                void togglePlayPause();
              }}
              onStop={stopPlayback}
              onSeek={handleSeek}
              onSpeedChange={handleSpeedChange}
              onToggleVideoRecording={(pressed) => {
                void toggleVideoRecording(pressed);
              }}
              onToggleMic={(pressed) => {
                void toggleMicMode(pressed);
              }}
              onToggleMicWav={(pressed) => {
                void toggleMicWavRecording(pressed);
              }}
              onToggleTapSync={toggleTapSync}
              onScreenshot={() => {
                void handleScreenshot();
              }}
              onExportMp4={() => {
                void handleExportMp4();
              }}
              onSelectSpeaker={handleSelectSpeaker}
            />
          </ResizablePanel>

          <ResizableHandle aria-label="Sahne ve stüdyo paneli genişliğini ayarla" />

          <ResizablePanel defaultSize={55} minSize={30} className="studio-right-pane">
            <Tabs
              className="studio-tabs"
              value={activeTab}
              onValueChange={(val) => {
                if (
                  val === "lyrics" ||
                  val === "timeline" ||
                  val === "settings" ||
                  val === "models"
                ) {
                  setActiveTab(val);
                }
              }}
            >
              <div className="studio-tabs-bar">
                <TabsList aria-label={dict.tabs.ariaLabel}>
                  <TabsTab value="lyrics">{dict.tabs.lyrics}</TabsTab>
                  <TabsTab value="timeline">{dict.tabs.timeline}</TabsTab>
                  <TabsTab value="settings">{dict.tabs.settings}</TabsTab>
                  <TabsIndicator />
                </TabsList>
              </div>

              <TabsPanel value="lyrics" keepMounted className="studio-tab-panel">
                <LyricsSourcePanel
                  project={project}
                  sourceMode={sourceMode}
                  onSourceModeChange={setSourceMode}
                  activeSourceKind={activeSourceKind}
                  activeSourceTitle={activeSourceTitle}
                  activeSourceDetail={activeSourceDetail}
                  activeSourceDurationSec={activeSourceDurationSec}
                  sourceStatus={sourceStatus}
                  sourceStatusLevel={sourceStatusLevel}
                  activityBusy={activityBusy}
                  activityProgress={activityProgress}
                  youtubeBusy={youtubeBusy}
                  youtubeResults={youtubeResults}
                  lrclibBusy={lrclibBusy}
                  lrclibResults={lrclibResults}
                  lyricsSource={lyricsSource}
                  autoLrclib={autoLrclib}
                  onOpenAudioFile={() => {
                    void handleOpenAudioDialog();
                  }}
                  onLocalFileDrop={(path) => {
                    const ext = fileExtLower(path);
                    if (ext === ".sesproj") {
                      void loadProjectByPath(path);
                    } else if (ext === ".lrc" || ext === ".txt") {
                      void importLyricsByPath(path);
                    } else {
                      void loadLocalAudioFile(path);
                    }
                  }}
                  onClearSource={handleClearSource}
                  onYoutubeSearch={(q) => {
                    void handleYoutubeSearch(q);
                  }}
                  onYoutubeDownload={(q, s, end) => {
                    void handleYoutubeDownload(q, s, end);
                  }}
                  onFetchLrclib={(q) => {
                    void handleFetchLrclib(q);
                  }}
                  onTrimClip={(s, e, trimAudio) => {
                    void handleTrimClip(s, e, trimAudio);
                  }}
                  onSelectLrclibCandidate={(candidate) => {
                    void handleSelectLrclibCandidate(candidate);
                  }}
                  onImportLyricsFile={() => {
                    void handleImportLyricsDialog();
                  }}
                  onTitleChange={handleTitleChange}
                  onLyricsRawChange={handleLyricsRawChange}
                  onSpeakersChange={handleSpeakersChange}
                  onApplyLyrics={(title, raw) => {
                    void handleApplyLyrics(title, raw);
                  }}
                  onAutoLrclibChange={handleAutoLrclibChange}
                  musicLanguage={project.language ?? "tr"}
                  onMusicLanguageChange={handleMusicLanguageChange}
                />
              </TabsPanel>

              <TabsPanel
                value="timeline"
                keepMounted
                className="studio-tab-panel studio-tab-panel-timeline"
              >
                <TimelinePanel
                  project={project}
                  analysis={analysis}
                  playheadSec={currentTime}
                  isPlaying={isPlaying}
                  tapSyncActive={tapSyncActive}
                  onSeek={handleSeek}
                  onAutoAlign={() => {
                    void handleAutoAlign();
                  }}
                  onToggleTapSync={toggleTapSync}
                  onUndoTapSync={undoTapSync}
                  onSyncOffsetChange={handleSyncOffsetChange}
                  onWordsModified={handleWordsModified}
                />
              </TabsPanel>

              <TabsPanel value="settings" keepMounted className="studio-tab-panel">
                <SettingsPanel
                  renderOptions={project.render_options}
                  theme={project.theme}
                  onOptionsChange={handleOptionsChange}
                />
              </TabsPanel>
            </Tabs>
          </ResizablePanel>
        </Resizable>
      </main>

      <footer className="studio-statusbar" role="status" aria-live="polite">
        <span className="studio-status-message" data-level={bottomStatusLevel}>
          {bottomStatus || dict.status.ready}
        </span>
        <span className="studio-status-meta">
          {project.words.length > 0 ? dict.status.wordsCount(project.words.length) : dict.status.noLyrics} ·{" "}
          {project.render_options.aspect_ratio} · {project.render_options.fps} FPS
        </span>
      </footer>

      <Toaster
        theme={resolvedTheme === "dark" ? "dark" : "light"}
        position="bottom-right"
        richColors
        closeButton
      />
    </div>
  );
}

export function App() {
  return (
    <DialexProvider
      dictionaries={{ studio: studioDict.dictionary }}
      config={{ defaultLocale: "tr", locales: ["tr", "en"] }}
      defaultLocale="tr"
      persist="localStorage"
      storageKey="ses-anatomisi-locale"
      onLocaleChange={(loc) => {
        if (typeof document !== "undefined") {
          document.documentElement.lang = loc;
        }
      }}
    >
      <StudioAppInner />
    </DialexProvider>
  );
}

export default App;
