export interface ArticulatoryFrame {
  jaw_open: number;
  lip_close: number;
  lip_round: number;
  lip_dental: number;
  tongue_tip_x: number;
  tongue_tip_y: number;
  tongue_blade_y: number;
  tongue_body_x: number;
  tongue_body_y: number;
  velum_open: number;
  voicing: number;
  constriction: number;
  constriction_place: number;
  energy: number;
  ipa: string;
  turkish_char: string;
  manner_label: string;
  place_label: string;
  f1_hz: number;
  f2_hz: number;
}

export interface Speaker {
  id: string;
  name: string;
  color: string;
}

export interface WordEvent {
  text: string;
  display_text: string;
  start: number;
  end: number;
  speaker_id: string;
  line_index: number;
}

export interface ThemeConfig {
  name: string;
  bg_color: string;
  stage_border: string;
  skull_stroke: string;
  inactive_stroke: string;
  glottis_color: string;
  melody_color: string;
  melody_glow: string;
  velum_glow: string;
  watermark_color: string;
  title_color: string;
  lyrics_spoken: string;
  lyrics_upcoming: string;
  sps_low: string;
  sps_mid: string;
  sps_high: string;
  speaker_palette: string[];
}

export type AspectRatio = "9:16" | "4:5" | "16:9" | "1:1";
export type MusicLanguage = "tr" | "en" | "auto";

export interface RenderOptions {
  aspect_ratio: string;
  watermark: string;
  fps: number;
  show_airflow_particles: boolean;
  show_ipa_badge: boolean;
  show_formant_chart: boolean;
  show_waveform_bar: boolean;
  show_sps_graph: boolean;
  show_watermark: boolean;
  show_instagram_icon: boolean;
  theme_name: string;
}

export interface Project {
  version: number;
  title: string;
  subtitle: string;
  audio_path: string;
  youtube_url: string;
  lyrics_raw: string;
  speakers: Speaker[];
  words: WordEvent[];
  theme: ThemeConfig;
  render_options: RenderOptions;
  duration_sec: number;
  sync_offset_ms: number;
  whisper_model: string;
  diction_model?: string;
  language?: MusicLanguage;
}

export interface AppPreferences {
  version: number;
  render_options: RenderOptions;
  auto_lrclib: boolean;
  auto_whisper: boolean;
  whisper_model: string;
  diction_model?: string;
  language?: MusicLanguage;
  sync_offset_ms: number;
  speakers: Speaker[];
  window_width: number;
  window_height: number;
}

export interface TrackAnalysis {
  sr: number;
  duration_sec: number;
  hop_sec: number;
  times: number[];
  rms: number[];
  rms_norm: number[];
  f0_hz: number[];
  voicing: number[];
  f1_hz: number[];
  f2_hz: number[];
  zcr: number[];
  centroid: number[];
  onset_env: number[];
  waveform_min: number[];
  waveform_max: number[];
}

export interface AudioMetadata {
  title: string;
  artist: string;
  album: string;
  duration_sec: number;
}

export interface LrcFetchResult {
  track_name: string;
  artist_name: string;
  duration_sec: number;
  synced_lrc: string;
  plain_lyrics: string;
  words: WordEvent[];
  has_synced_timings: boolean;
  album_name: string;
  instrumental: boolean;
  track_id: number;
}

export interface LrcSearchCandidate {
  id: number;
  trackName: string;
  artistName: string;
  albumName: string;
  duration: number;
  instrumental: boolean;
  syncedLyrics: string;
  plainLyrics: string;
}

export interface YouTubeSearchResult {
  video_id: string;
  title: string;
  channel: string;
  duration_sec: number;
  url: string;
}

export interface YouTubeDownloadResult {
  video_id: string;
  title: string;
  artist: string;
  channel: string;
  duration_sec: number;
  audio_path: string;
  caption_path: string | null;
  webpage_url: string;
  words: WordEvent[];
  raw_duration_sec: number;
  has_synced_lyrics: boolean;
  lyrics_source: string;
}

export interface MicFramePayload {
  frame: ArticulatoryFrame;
  f0_hz: number;
  sps: number;
  vu_level: number;
}

export interface ModelCatalogEntry {
  id: string;
  kind: "stt" | "diction" | string;
  provider?: string;
  name: string;
  size_label: string;
  size_bytes_est: number;
  description_tr: string;
  description_en: string;
  filename: string;
  url: string;
  installed: boolean;
  disk_bytes: number;
  recommended: boolean;
}

export interface ModelDownloadProgress {
  model_id: string;
  progress: number;
  message: string;
}

export interface ImportedLyricsResult {
  is_lrc: boolean;
  words: WordEvent[];
  speakers: Speaker[];
  lyrics_raw: string;
  suggested_title: string;
}

export interface ParsedLyricsResult {
  words: WordEvent[];
  speakers: Speaker[];
}

export interface AirflowParticle {
  progress: number;
  lateral: number;
  nasal: boolean;
  speed: number;
  size: number;
}

export interface RenderState {
  time_sec: number;
  active_speaker_id: string;
  speaker_focus: Record<string, number>;
  speaker_prev_focus: Record<string, number>;
  frame: ArticulatoryFrame;
  f0_hz: number;
  pitch_history: Array<[number, number]>;
  sps: number;
  peak_sps: number;
  sps_history: Array<[number, number]>;
  active_word_index: number;
  last_spoken_index: number;
  word_progress: number;
  particles: AirflowParticle[];
  waveform_slice: number[];
  live_mic_mode: boolean;
}

export const THEME_PRESETS: Record<string, ThemeConfig> = {
  "Ses Anatomisi Classic": {
    name: "Ses Anatomisi Classic",
    bg_color: "#050507",
    stage_border: "#262833",
    skull_stroke: "#C78E78",
    inactive_stroke: "#384252",
    glottis_color: "#58E888",
    melody_color: "#78C2FF",
    melody_glow: "#3B82F6",
    velum_glow: "#F59E0B",
    watermark_color: "#A0A3B1",
    title_color: "#FFFFFF",
    lyrics_spoken: "#F4F4F7",
    lyrics_upcoming: "#4D505C",
    sps_low: "#EAB308",
    sps_mid: "#F97316",
    sps_high: "#EF4444",
    speaker_palette: ["#E86B43", "#5BB4FF", "#58E888", "#E879F9"],
  },
  "Neon Cyber": {
    name: "Neon Cyber",
    bg_color: "#05060D",
    stage_border: "#1F2B48",
    skull_stroke: "#7EE7FF",
    inactive_stroke: "#2D3A58",
    glottis_color: "#38F8B8",
    melody_color: "#FF4DFF",
    melody_glow: "#C026D3",
    velum_glow: "#22D3EE",
    watermark_color: "#8CA4D4",
    title_color: "#F8FAFC",
    lyrics_spoken: "#F8FAFC",
    lyrics_upcoming: "#465272",
    sps_low: "#22D3EE",
    sps_mid: "#A855F7",
    sps_high: "#F43F5E",
    speaker_palette: ["#00F5D4", "#FF4DFF", "#FEE440", "#4EA8DE"],
  },
  "Medical Blueprint": {
    name: "Medical Blueprint",
    bg_color: "#071322",
    stage_border: "#1E3A5F",
    skull_stroke: "#8CC8FF",
    inactive_stroke: "#284A70",
    glottis_color: "#4ADE80",
    melody_color: "#38BDF8",
    melody_glow: "#0284C7",
    velum_glow: "#FBBF24",
    watermark_color: "#7DA2C8",
    title_color: "#E2F1FF",
    lyrics_spoken: "#FFFFFF",
    lyrics_upcoming: "#4C6F94",
    sps_low: "#38BDF8",
    sps_mid: "#FBBF24",
    sps_high: "#FB7185",
    speaker_palette: ["#60A5FA", "#FBBF24", "#34D399", "#F472B6"],
  },
  "Crimson Studio": {
    name: "Crimson Studio",
    bg_color: "#090406",
    stage_border: "#361B24",
    skull_stroke: "#E08A8A",
    inactive_stroke: "#4D2B34",
    glottis_color: "#FB923C",
    melody_color: "#FDE047",
    melody_glow: "#EAB308",
    velum_glow: "#F87171",
    watermark_color: "#B38A92",
    title_color: "#FFF5F5",
    lyrics_spoken: "#FFF1F2",
    lyrics_upcoming: "#61424A",
    sps_low: "#FCD34D",
    sps_mid: "#FB923C",
    sps_high: "#EF4444",
    speaker_palette: ["#FB7185", "#FBBF24", "#38BDF8", "#C084FC"],
  },
};

export function createDefaultFrame(): ArticulatoryFrame {
  return {
    jaw_open: 0.08,
    lip_close: 0.15,
    lip_round: 0.05,
    lip_dental: 0.0,
    tongue_tip_x: 0.45,
    tongue_tip_y: 0.2,
    tongue_blade_y: 0.25,
    tongue_body_x: 0.48,
    tongue_body_y: 0.3,
    velum_open: 0.0,
    voicing: 0.0,
    constriction: 0.05,
    constriction_place: 0.35,
    energy: 0.0,
    ipa: "∅",
    turkish_char: "",
    manner_label: "Dinlenme",
    place_label: "Nötr",
    f1_hz: 450.0,
    f2_hz: 1400.0,
  };
}

export function createDefaultRenderOptions(): RenderOptions {
  return {
    aspect_ratio: "9:16",
    watermark: "@sesanatomisi",
    fps: 30,
    show_airflow_particles: false,
    show_ipa_badge: false,
    show_formant_chart: false,
    show_waveform_bar: false,
    show_sps_graph: true,
    show_watermark: true,
    show_instagram_icon: true,
    theme_name: "Ses Anatomisi Classic",
  };
}

export function createDefaultProject(overrides: Partial<Project> = {}): Project {
  const opts = overrides.render_options ?? createDefaultRenderOptions();
  const theme =
    overrides.theme ?? THEME_PRESETS[opts.theme_name] ?? THEME_PRESETS["Ses Anatomisi Classic"];
  return {
    version: 1,
    title: "SES ANATOMİSİ",
    subtitle: "Vokal Trakt Analizi",
    audio_path: "",
    youtube_url: "",
    lyrics_raw: "",
    speakers: [{ id: "spk_1", name: "KONUŞMACI 1", color: "#E86B43" }],
    words: [],
    theme: { ...theme, speaker_palette: [...theme.speaker_palette] },
    render_options: { ...opts },
    duration_sec: 0.0,
    sync_offset_ms: 0.0,
    whisper_model: "small",
    ...overrides,
  };
}

export function resolutionForRatio(aspectRatio: string): [number, number] {
  if (aspectRatio === "4:5") return [1080, 1350];
  if (aspectRatio === "16:9") return [1920, 1080];
  if (aspectRatio === "1:1") return [1080, 1080];
  return [1080, 1920];
}

export function effectiveWordDisplay(w: WordEvent): string {
  return w.display_text ? w.display_text : w.text;
}

export function wordDuration(w: WordEvent): number {
  return Math.max(0.01, w.end - w.start);
}

export function speakerById(project: Project, speakerId: string): Speaker {
  return (
    project.speakers.find((s) => s.id === speakerId) ??
    project.speakers[0] ?? { id: "spk_1", name: "KONUŞMACI", color: "#E86B43" }
  );
}
