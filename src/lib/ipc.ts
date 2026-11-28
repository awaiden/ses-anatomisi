import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import {
  open,
  save,
  type DialogFilter,
  type OpenDialogOptions,
  type SaveDialogOptions,
} from "@tauri-apps/plugin-dialog";
import { openPath, revealItemInDir } from "@tauri-apps/plugin-opener";
import type {
  AppPreferences,
  MusicLanguage,
  AudioMetadata,
  ImportedLyricsResult,
  LrcFetchResult,
  LrcSearchCandidate,
  MicFramePayload,
  ModelCatalogEntry,
  ModelDownloadProgress,
  ParsedLyricsResult,
  Project,
  Speaker,
  TrackAnalysis,
  WordEvent,
  YouTubeDownloadResult,
  YouTubeSearchResult,
} from "../types/studio";

export interface ProgressPayload {
  progress: number;
  message: string;
}

export interface AudioProgressPayload {
  progress: number;
  message?: string;
}

// ---------------- Preferences & Project ---------------- //

export function loadPreferences(): Promise<AppPreferences> {
  return invoke<AppPreferences>("load_preferences");
}

export function savePreferences(prefs: AppPreferences): Promise<string> {
  return invoke<string>("save_preferences", { prefs });
}

export function loadProjectFile(path: string): Promise<Project> {
  return invoke<Project>("load_project_file", { path });
}

export function saveProjectFile(
  project: Project,
  path: string,
): Promise<string> {
  return invoke<string>("save_project_file", { project, path });
}

export function buildDemoProject(): Promise<Project> {
  return invoke<Project>("build_demo_project");
}

export function getOutputDir(): Promise<string> {
  return invoke<string>("get_output_dir");
}

export function importLyricsFile(
  path: string,
  speakers: Speaker[] = [],
): Promise<ImportedLyricsResult> {
  return invoke<ImportedLyricsResult>("import_lyrics_file", {
    path,
    speakers,
  });
}

// ---------------- Audio & Live Mic ---------------- //

export function extractAudioMetadata(
  audioPath: string,
): Promise<AudioMetadata> {
  return invoke<AudioMetadata>("extract_audio_metadata", { audioPath });
}

export function loadAndAnalyzeAudio(
  audioPath: string,
  startSec: number | null = null,
  endSec: number | null = null,
): Promise<TrackAnalysis> {
  return invoke<TrackAnalysis>("load_and_analyze_audio", {
    audioPath,
    startSec,
    endSec,
  });
}

export function clearAudioBuffer(): Promise<void> {
  return invoke<void>("clear_audio_buffer");
}

export function getAudioPcm(): Promise<ArrayBuffer> {
  return invoke<ArrayBuffer>("get_audio_pcm");
}

export function startLiveMic(sampleRate?: number): Promise<void> {
  return invoke<void>(
    "start_live_mic",
    sampleRate !== undefined ? { sampleRate } : undefined,
  );
}

export function stopLiveMic(): Promise<void> {
  return invoke<void>("stop_live_mic");
}

export function startMicWavRecord(outputPath: string): Promise<string> {
  return invoke<string>("start_mic_wav_record", { outputPath });
}

export function stopMicWavRecord(): Promise<string | null> {
  return invoke<string | null>("stop_mic_wav_record");
}

// ---------------- YouTube & LRCLIB ---------------- //

export function searchYoutube(query: string): Promise<YouTubeSearchResult[]> {
  return invoke<YouTubeSearchResult[]>("search_youtube", { query });
}

export function downloadYoutube(
  queryOrUrl: string,
  startSec: number | null = null,
  endSec: number | null = null,
): Promise<YouTubeDownloadResult> {
  return invoke<YouTubeDownloadResult>("download_youtube", {
    queryOrUrl,
    startSec,
    endSec,
  });
}

export function fetchLyricsLrclib(
  title: string,
  artist = "",
  album = "",
  targetDuration: number | null = null,
  speakerId = "spk_1",
): Promise<LrcFetchResult | null> {
  return invoke<LrcFetchResult | null>("fetch_lyrics_lrclib", {
    title,
    artist,
    album,
    targetDuration,
    speakerId,
  });
}

export function searchLrclibTracks(
  query: string,
  artist = "",
  targetDuration: number | null = null,
): Promise<LrcSearchCandidate[]> {
  return invoke<LrcSearchCandidate[]>("search_lrclib_tracks", {
    query,
    artist,
    targetDuration,
  });
}

export function fetchLrclibById(
  trackId: number,
  speakerId = "spk_1",
): Promise<LrcFetchResult | null> {
  return invoke<LrcFetchResult | null>("fetch_lrclib_by_id", {
    trackId,
    speakerId,
  });
}

// ---------------- Alignment & LRC ---------------- //

export function autoAlignLyrics(
  words: WordEvent[],
  analysis: TrackAnalysis | null,
  durationSec: number,
): Promise<WordEvent[]> {
  return invoke<WordEvent[]>("auto_align_lyrics", {
    words,
    analysis,
    durationSec,
  });
}

export function whisperAlign(
  audioPath: string,
  existingWords: WordEvent[] | null = null,
  modelSize = "small",
  speakerId = "spk_1",
  hasCoarseTimings = false,
  language: MusicLanguage = "tr",
): Promise<WordEvent[]> {
  return invoke<WordEvent[]>("whisper_align", {
    audioPath,
    existingWords,
    modelSize,
    speakerId,
    hasCoarseTimings,
    language,
  });
}

export function listModelCatalog(): Promise<ModelCatalogEntry[]> {
  return invoke<ModelCatalogEntry[]>("list_model_catalog");
}

export function downloadCatalogModel(modelId: string): Promise<ModelCatalogEntry> {
  return invoke<ModelCatalogEntry>("download_catalog_model", { modelId });
}

export function deleteCatalogModel(modelId: string): Promise<void> {
  return invoke<void>("delete_catalog_model", { modelId });
}

export function onModelDownloadProgress(
  cb: (payload: ModelDownloadProgress) => void,
): Promise<UnlistenFn> {
  return listen<ModelDownloadProgress>("model-download-progress", (ev) =>
    cb(ev.payload),
  );
}

export function parseLrc(
  syncedLrc: string,
  activeSpeakerId = "spk_1",
  speakers: Speaker[] = [],
): Promise<ParsedLyricsResult> {
  return invoke<ParsedLyricsResult>("parse_lrc", {
    syncedLrc,
    activeSpeakerId,
    speakers,
  });
}

// ---------------- Live Recording & HQ Export ---------------- //

export function liveRecStart(
  outputPath: string,
  width: number,
  height: number,
  fps: number,
  sampleRate: number,
): Promise<void> {
  return invoke<void>("live_rec_start", {
    outputPath,
    width,
    height,
    fps,
    sampleRate,
  });
}

export function liveRecPushFrame(rgba: Uint8Array): Promise<void> {
  return invoke<void>("live_rec_push_frame", rgba);
}

export function liveRecPushAudio(pcmBytes: Uint8Array): Promise<void> {
  return invoke<void>("live_rec_push_audio", pcmBytes);
}

export function liveRecStop(): Promise<string | null> {
  return invoke<string | null>("live_rec_stop");
}

export function exportStart(
  outputPath: string,
  width: number,
  height: number,
  fps: number,
  audioPath: string | null = null,
): Promise<void> {
  return invoke<void>("export_start", {
    outputPath,
    width,
    height,
    fps,
    audioPath,
  });
}

export function exportPushFrame(rgba: Uint8Array): Promise<void> {
  return invoke<void>("export_push_frame", rgba);
}

export function exportFinish(): Promise<string> {
  return invoke<string>("export_finish");
}

export function exportCancel(): Promise<void> {
  return invoke<void>("export_cancel");
}

export function saveScreenshotPng(pngBytes: Uint8Array): Promise<string> {
  return invoke<string>("save_screenshot_png", pngBytes);
}

// ---------------- Event Subscriptions ---------------- //

export function onAudioProgress(
  cb: (payload: AudioProgressPayload) => void,
): Promise<UnlistenFn> {
  return listen<AudioProgressPayload | number>("audio-progress", (event) => {
    const p = event.payload;
    cb(typeof p === "number" ? { progress: p } : p);
  });
}

export function onYoutubeProgress(
  cb: (payload: ProgressPayload) => void,
): Promise<UnlistenFn> {
  return listen<ProgressPayload>("youtube-progress", (event) => {
    cb(event.payload);
  });
}

export function onWhisperProgress(
  cb: (payload: ProgressPayload) => void,
): Promise<UnlistenFn> {
  return listen<ProgressPayload>("whisper-progress", (event) => {
    cb(event.payload);
  });
}

export function onMicFrame(
  cb: (payload: MicFramePayload) => void,
): Promise<UnlistenFn> {
  return listen<MicFramePayload>("mic-frame", (event) => {
    cb(event.payload);
  });
}

export function onDragDrop(
  cb: (paths: string[]) => void,
): Promise<UnlistenFn> {
  return listen<{ paths?: string[] } | string[]>(
    "tauri://drag-drop",
    (event) => {
      const p = event.payload;
      const paths = Array.isArray(p) ? p : (p?.paths ?? []);
      cb(paths);
    },
  );
}

// ---------------- Native Dialogs & Opener ---------------- //

export { open, save, openPath, revealItemInDir };
export type { OpenDialogOptions, SaveDialogOptions, DialogFilter, UnlistenFn };
