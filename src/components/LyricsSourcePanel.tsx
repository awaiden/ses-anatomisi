import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, DragEvent, KeyboardEvent } from "react";
import { Button } from "@ui-sdk/react/button";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import {
  ColorPicker,
  ColorPickerInput,
  ColorPickerSwatch,
  ColorPickerSwatchItem,
  ColorPickerSwatches,
} from "@ui-sdk/react/color-picker";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import {
  Listbox,
  ListboxItem,
  ListboxItemIndicator,
} from "@ui-sdk/react/listbox";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@ui-sdk/react/popover";
import {
  Progress,
  ProgressIndicator,
  ProgressTrack,
} from "@ui-sdk/react/progress";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import { Separator } from "@ui-sdk/react/separator";
import { Textarea } from "@ui-sdk/react/textarea";
import {
  Check,
  ChevronDown,
  Download,
  FileText,
  Music,
  Plus,
  Scissors,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
  UserPlus,
  X,
  PlayCircle,
} from "lucide-react";
import { useDictionary } from "dialexjs/react";
import { countSyllables, trUpper } from "../lib/phonetics";
import type studioDict from "../studio.content";
import type {
  LrcSearchCandidate,
  MusicLanguage,
  Project,
  Speaker,
  YouTubeSearchResult,
} from "../types/studio";

export type SourceMode = "local" | "youtube";
export type SourceKind = "none" | "local" | "youtube" | "mic" | "demo";
export type SourceStatusLevel = "info" | "busy" | "success" | "error";
export type LyricsSourceBadgeKind =
  | "lrclib"
  | "lrclib_whisper"
  | "whisper"
  | "youtube"
  | "lrc_file"
  | "manual"
  | "";

export interface LyricsSourcePanelProps {
  project: Project;
  sourceMode?: SourceMode;
  onSourceModeChange?: (mode: SourceMode) => void;
  activeSourceKind?: SourceKind;
  activeSourceTitle?: string;
  activeSourceDetail?: string;
  activeSourceDurationSec?: number;
  sourceStatus?: string;
  sourceStatusLevel?: SourceStatusLevel;
  activityBusy?: boolean;
  activityProgress?: number | null;
  youtubeBusy?: boolean;
  youtubeResults?: YouTubeSearchResult[];
  lrclibBusy?: boolean;
  lrclibResults?: LrcSearchCandidate[];
  lyricsSource?: LyricsSourceBadgeKind | string;
  autoLrclib: boolean;
  onOpenAudioFile: () => void;
  onLocalFileDrop?: (path: string) => void;
  onClearSource: () => void;
  onYoutubeSearch: (query: string) => void;
  onYoutubeDownload: (
    queryOrUrl: string,
    startStr: string,
    endStr: string,
  ) => void;
  onFetchLrclib: (query: string) => void;
  onTrimClip?: (startStr: string, endStr: string, trimAudio: boolean) => void;
  onSelectLrclibCandidate?: (candidate: LrcSearchCandidate) => void;
  onImportLyricsFile: () => void;
  onTitleChange?: (title: string) => void;
  onLyricsRawChange?: (rawLyrics: string) => void;
  onSpeakersChange: (speakers: Speaker[]) => void;
  onApplyLyrics: (title: string, rawLyrics: string) => void;
  onAutoLrclibChange: (enabled: boolean) => void;
  musicLanguage?: MusicLanguage;
  onMusicLanguageChange?: (language: MusicLanguage) => void;
}

const SUPPORTED_MEDIA_EXTS = new Set([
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

const SPEAKER_PALETTE = ["#E86B43", "#5BB4FF", "#58E888", "#E879F9"];

const SPEAKER_COLOR_SWATCHES = [
  "#E86B43",
  "#5BB4FF",
  "#58E888",
  "#E879F9",
  "#FBBF24",
  "#EF4444",
  "#22D3EE",
  "#A855F7",
];


const SOURCE_THEMES: Record<
  Exclude<SourceKind, "none">,
  {
    badge: string;
    border: string;
    bg: string;
    badgeBg: string;
    badgeFg: string;
  }
> = {
  local: {
    badge: "YEREL DOSYA",
    border: "color-mix(in srgb, #15803d 45%, var(--ui-border))",
    bg: "color-mix(in srgb, #15803d 8%, var(--ui-card))",
    badgeBg: "#15803d",
    badgeFg: "#fbf9f4",
  },
  youtube: {
    badge: "YOUTUBE",
    border: "color-mix(in srgb, #b91c1c 45%, var(--ui-border))",
    bg: "color-mix(in srgb, #b91c1c 8%, var(--ui-card))",
    badgeBg: "#b91c1c",
    badgeFg: "#fbf9f4",
  },
  mic: {
    badge: "MİKROFON KAYDI",
    border: "color-mix(in srgb, #15803d 45%, var(--ui-border))",
    bg: "color-mix(in srgb, #15803d 8%, var(--ui-card))",
    badgeBg: "#15803d",
    badgeFg: "#fbf9f4",
  },
  demo: {
    badge: "DEMO",
    border: "color-mix(in srgb, var(--ui-primary) 45%, var(--ui-border))",
    bg: "color-mix(in srgb, var(--ui-primary) 8%, var(--ui-card))",
    badgeBg: "var(--ui-primary)",
    badgeFg: "var(--ui-primary-foreground)",
  },
};

const LYRICS_BADGES: Record<
  Exclude<LyricsSourceBadgeKind, "">,
  { text: string; bg: string; fg: string; border: string; tip: string }
> = {
  lrclib: {
    text: "LRCLIB ✓",
    bg: "color-mix(in srgb, #15803d 12%, var(--ui-card))",
    fg: "#15803d",
    border: "color-mix(in srgb, #15803d 40%, var(--ui-border))",
    tip: "Senkronlu sözler LRCLIB'den alındı",
  },
  lrclib_whisper: {
    text: "LRCLIB + WHISPER",
    bg: "color-mix(in srgb, #0369a1 12%, var(--ui-card))",
    fg: "#0369a1",
    border: "color-mix(in srgb, #0369a1 40%, var(--ui-border))",
    tip: "Sözler LRCLIB'den, zamanlama Whisper Flow'dan",
  },
  whisper: {
    text: "WHISPER FLOW",
    bg: "color-mix(in srgb, var(--ui-primary) 12%, var(--ui-card))",
    fg: "var(--ui-primary)",
    border: "color-mix(in srgb, var(--ui-primary) 40%, var(--ui-border))",
    tip: "Sözler ve zamanlama Whisper Flow ile oluşturuldu",
  },
  youtube: {
    text: "YOUTUBE ALTYAZI",
    bg: "color-mix(in srgb, #b91c1c 12%, var(--ui-card))",
    fg: "#b91c1c",
    border: "color-mix(in srgb, #b91c1c 40%, var(--ui-border))",
    tip: "Sözler YouTube altyazısından alındı",
  },
  lrc_file: {
    text: "LRC DOSYA",
    bg: "color-mix(in srgb, #0f766e 12%, var(--ui-card))",
    fg: "#0f766e",
    border: "color-mix(in srgb, #0f766e 40%, var(--ui-border))",
    tip: "Zaman damgalı yerel .lrc dosyasından alındı",
  },
  manual: {
    text: "MANUEL",
    bg: "var(--ui-muted)",
    fg: "var(--ui-muted-foreground)",
    border: "var(--ui-border)",
    tip: "Manuel söz girişi / .txt dosyası",
  },
};

const STATUS_COLORS: Record<SourceStatusLevel, string> = {
  info: "var(--ui-muted-foreground)",
  busy: "var(--ui-primary)",
  success: "#15803d",
  error: "var(--ui-destructive)",
};

const cardStyle: CSSProperties = {
  backgroundColor: "var(--ui-card)",
  border: "1px solid var(--ui-border)",
  borderRadius: 6,
  padding: "10px 12px",
  display: "flex",
  flexDirection: "column",
  gap: 8,
};

const inputStyle: CSSProperties = {
  backgroundColor: "var(--studio-input-bg)",
  border: "1px solid var(--ui-input)",
  borderRadius: 5,
  padding: "5px 8px",
  color: "var(--ui-foreground)",
  fontSize: 12,
  outline: "none",
  minWidth: 0,
};

const buttonStyle: CSSProperties = {
  backgroundColor: "var(--ui-card)",
  border: "1px solid var(--ui-border)",
  borderRadius: 5,
  padding: "5px 10px",
  color: "var(--ui-foreground)",
  fontSize: 12,
  fontWeight: 500,
  cursor: "pointer",
  whiteSpace: "nowrap",
};


function formatDurationMmSs(seconds: number): string {
  if (seconds <= 0) return "";
  const total = Math.round(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function extractExt(pathOrName: string): string {
  const clean = pathOrName.split(/[\\/]/).pop() ?? "";
  const dotIdx = clean.lastIndexOf(".");
  return dotIdx > 0 ? clean.slice(dotIdx).toLowerCase() : "";
}

function computeLyricsStats(text: string): { words: number; syllables: number } {
  let words = 0;
  let syllables = 0;
  for (const rawLine of text.split(/\r\n|\r|\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
      continue;
    }
    const line = trimmed
      .replace(/\[\d{1,3}:\d{2}(?:[.,]\d{1,3})?\]/g, " ")
      .replace(/<\d{1,3}:\d{2}(?:[.,]\d{1,3})?>/g, " ")
      .trim();
    if (!line) continue;
    for (const tok of line.split(/\s+/)) {
      const spoken = tok.split("|", 1)[0];
      if (spoken) {
        words += 1;
        syllables += Math.max(1, countSyllables(spoken));
      }
    }
  }
  return { words, syllables };
}

function StepHeader({
  step,
  title,
  accent,
  children,
}: {
  step: number;
  title: string;
  accent: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 7,
        flexWrap: "wrap",
      }}
    >
      <span
        style={{
          width: 20,
          height: 20,
          borderRadius: 10,
          backgroundColor: accent,
          color: "#0B0F1A",
          fontWeight: 700,
          fontSize: 11,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        {step}
      </span>
      <span
        style={{
          color: "#F1F5F9",
          fontWeight: 700,
          fontSize: 11,
          letterSpacing: "0.6px",
        }}
      >
        {title}
      </span>
      <div style={{ flex: 1 }} />
      {children}
    </div>
  );
}

export function LyricsSourcePanel({
  project,
  sourceMode: controlledSourceMode,
  onSourceModeChange,
  activeSourceKind = "none",
  activeSourceTitle = "",
  activeSourceDetail = "",
  activeSourceDurationSec,
  sourceStatus,
  sourceStatusLevel = "info",
  activityBusy = false,
  activityProgress = null,
  youtubeBusy = false,
  youtubeResults,
  lrclibBusy = false,
  lrclibResults,
  lyricsSource = "",
  autoLrclib,
  onOpenAudioFile,
  onLocalFileDrop,
  onClearSource,
  onYoutubeSearch,
  onYoutubeDownload,
  onFetchLrclib,
  onTrimClip,
  onSelectLrclibCandidate,
  onImportLyricsFile,
  onTitleChange,
  onLyricsRawChange,
  onSpeakersChange,
  onApplyLyrics,
  onAutoLrclibChange,
  musicLanguage = "tr",
  onMusicLanguageChange,
}: LyricsSourcePanelProps) {
  const [internalMode, setInternalMode] = useState<SourceMode>("local");
  const sourceMode = controlledSourceMode ?? internalMode;

  const [ytQuery, setYtQuery] = useState(project.youtube_url);
  const [ytStart, setYtStart] = useState("");
  const [ytEnd, setYtEnd] = useState("");
  const [selectedYtUrl, setSelectedYtUrl] = useState<string | null>(null);
  const [ytResultsHidden, setYtResultsHidden] = useState(false);

  const [lrclibQuery, setLrclibQuery] = useState("");
  const [lrcClipStart, setLrcClipStart] = useState("");
  const [lrcClipEnd, setLrcClipEnd] = useState("");
  const [alsoTrimAudio, setAlsoTrimAudio] = useState(false);
  const [selectedLrcId, setSelectedLrcId] = useState<string | null>(null);
  const [lrcResultsHidden, setLrcResultsHidden] = useState(false);

  const [title, setTitle] = useState(project.title);
  const [lyricsText, setLyricsText] = useState(project.lyrics_raw);
  const [editingSpeakerIdx, setEditingSpeakerIdx] = useState<number | null>(
    null,
  );
  const [speakerNameDraft, setSpeakerNameDraft] = useState("");
  const [isDragOver, setIsDragOver] = useState(false);

  const lyricsTextareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setTitle(project.title);
  }, [project.title]);

  useEffect(() => {
    setLyricsText(project.lyrics_raw);
  }, [project.lyrics_raw]);

  useEffect(() => {
    if (project.youtube_url) {
      setYtQuery(project.youtube_url);
    }
  }, [project.youtube_url]);

  useEffect(() => {
    if (controlledSourceMode === undefined) {
      if (activeSourceKind === "local" || activeSourceKind === "mic") {
        setInternalMode("local");
      } else if (activeSourceKind === "youtube") {
        setInternalMode("youtube");
      }
    }
  }, [activeSourceKind, controlledSourceMode]);

  useEffect(() => {
    setYtResultsHidden(false);
    setSelectedYtUrl(null);
  }, [youtubeResults]);

  useEffect(() => {
    setLrcResultsHidden(false);
    setSelectedLrcId(null);
  }, [lrclibResults]);

  const activeEditingIdx =
    editingSpeakerIdx !== null && editingSpeakerIdx < project.speakers.length
      ? editingSpeakerIdx
      : null;

  const editingSpeaker =
    activeEditingIdx !== null ? project.speakers[activeEditingIdx] : null;

  const lyricsStats = useMemo(() => computeLyricsStats(lyricsText), [lyricsText]);

  const setSourceMode = (mode: SourceMode) => {
    if (controlledSourceMode === undefined) {
      setInternalMode(mode);
    }
    onSourceModeChange?.(mode);
  };

  const handleTitleChange = (nextTitle: string) => {
    setTitle(nextTitle);
    onTitleChange?.(nextTitle);
  };

  const handleLyricsChange = (nextLyrics: string) => {
    setLyricsText(nextLyrics);
    onLyricsRawChange?.(nextLyrics);
  };

  const insertAtCursor = (snippet: string, replaceSelection = false) => {
    const el = lyricsTextareaRef.current;
    if (!el) {
      handleLyricsChange(lyricsText + snippet);
      return;
    }
    const start = el.selectionStart ?? lyricsText.length;
    const end = replaceSelection ? (el.selectionEnd ?? start) : start;
    const next = lyricsText.slice(0, start) + snippet + lyricsText.slice(end);
    handleLyricsChange(next);
    requestAnimationFrame(() => {
      const target = lyricsTextareaRef.current;
      if (target) {
        const pos = start + snippet.length;
        target.focus();
        target.setSelectionRange(pos, pos);
      }
    });
  };

  const handleDropZoneDragOver = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDragOver(true);
  };

  const handleDropZoneDragLeave = () => {
    setIsDragOver(false);
  };

  const handleDropZoneDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    if (!onLocalFileDrop) return;
    const files = e.dataTransfer?.files;
    if (!files) return;
    for (let i = 0; i < files.length; i++) {
      const file = files[i] as File & { path?: string };
      const candidate = file.path ?? file.name;
      if (SUPPORTED_MEDIA_EXTS.has(extractExt(candidate))) {
        onLocalFileDrop(candidate);
        return;
      }
    }
  };

  const handleYtSearch = () => {
    const q = ytQuery.trim();
    if (q) {
      onYoutubeSearch(q);
    }
  };

  const handleYtDownload = (overrideUrl?: string) => {
    const q = (overrideUrl ?? ytQuery).trim();
    if (q) {
      setYtResultsHidden(true);
      onYoutubeDownload(q, ytStart.trim(), ytEnd.trim());
    }
  };

  const handleFetchLrclib = () => {
    const q = lrclibQuery.trim();
    if (q) {
      onFetchLrclib(q);
    }
  };

  const handleToggleSpeakerEditor = (idx: number) => {
    if (activeEditingIdx === idx) {
      setEditingSpeakerIdx(null);
      return;
    }
    const spk = project.speakers[idx];
    if (!spk) return;
    setEditingSpeakerIdx(idx);
    setSpeakerNameDraft(spk.name);
  };

  const commitSpeakerRename = (idx: number, rawName: string) => {
    const current = project.speakers[idx];
    if (!current) return;
    const cleaned = trUpper(rawName.trim()) || `KONUŞMACI ${idx + 1}`;
    setSpeakerNameDraft(cleaned);
    if (current.name !== cleaned) {
      onSpeakersChange(
        project.speakers.map((s, i) =>
          i === idx ? { ...s, name: cleaned } : s,
        ),
      );
    }
  };

  const handleSpeakerColorChange = (idx: number, color: string) => {
    const current = project.speakers[idx];
    if (!current || current.color === color) return;
    onSpeakersChange(
      project.speakers.map((s, i) => (i === idx ? { ...s, color } : s)),
    );
  };

  const handleAddSpeaker = () => {
    if (project.speakers.length >= 4) return;
    const usedIds = new Set(project.speakers.map((s) => s.id));
    let num = project.speakers.length + 1;
    while (usedIds.has(`spk_${num}`)) {
      num += 1;
    }
    const newSpk: Speaker = {
      id: `spk_${num}`,
      name: `KONUŞMACI ${num}`,
      color: SPEAKER_PALETTE[project.speakers.length % SPEAKER_PALETTE.length],
    };
    const next = [...project.speakers, newSpk];
    onSpeakersChange(next);
    setEditingSpeakerIdx(next.length - 1);
    setSpeakerNameDraft(newSpk.name);
  };

  const handleRemoveSpeaker = (idx: number) => {
    if (project.speakers.length <= 1) return;
    const next = project.speakers.filter((_, i) => i !== idx);
    setEditingSpeakerIdx(null);
    onSpeakersChange(next);
  };

  const handleInsertSpeakerTag = (idx?: number) => {
    const targetIdx = idx ?? activeEditingIdx ?? 0;
    const spkName =
      project.speakers[targetIdx]?.name ??
      project.speakers[0]?.name ??
      "KONUŞMACI 1";
    insertAtCursor(`\n[${spkName}]\n`);
  };

  const handleInsertMask = () => {
    const el = lyricsTextareaRef.current;
    if (el) {
      const start = el.selectionStart ?? 0;
      const end = el.selectionEnd ?? 0;
      const selected = lyricsText.slice(start, end).trim();
      if (selected && !selected.includes("|") && !/\s/.test(selected)) {
        const up = trUpper(selected);
        const masked =
          up.length >= 3
            ? `${up[0]}${"*".repeat(Math.max(2, up.length - 2))}${up[up.length - 1]}`
            : `${up[0]}*`;
        insertAtCursor(`${selected}|${masked}`, true);
        return;
      }
    }
    insertAtCursor(" kelime|K****E ");
  };

  const activeTheme =
    activeSourceKind !== "none" ? SOURCE_THEMES[activeSourceKind] : null;
  const durationSec = activeSourceDurationSec ?? project.duration_sec;
  const metaParts: string[] = [];
  const durStr = formatDurationMmSs(durationSec);
  if (durStr) metaParts.push(durStr);
  if (activeSourceKind === "local" || activeSourceKind === "mic") {
    const ext = extractExt(activeSourceDetail || activeSourceTitle)
      .replace(/^\./, "")
      .toUpperCase();
    if (ext) metaParts.push(ext);
  }
  if (activityBusy) {
    metaParts.push("Analiz ediliyor...");
  } else if (metaParts.length === 0) {
    metaParts.push("Hazır");
  }

  const showDropzone =
    sourceMode === "local" &&
    activeSourceKind !== "local" &&
    activeSourceKind !== "mic";
  const showActivity =
    activityBusy || youtubeBusy || lrclibBusy;
  const progressValue =
    activityProgress === null || activityProgress === undefined
      ? null
      : Math.round(Math.max(0, Math.min(1, activityProgress)) * 100);

  const lrcBadge =
    lyricsSource && lyricsSource in LYRICS_BADGES
      ? LYRICS_BADGES[lyricsSource as Exclude<LyricsSourceBadgeKind, "">]
      : null;

  const dict = useDictionary<"studio", (typeof studioDict)["dictionary"]["tr"]>("studio");
  const effectiveSourceStatus = sourceStatus?.trim()
    ? sourceStatus
    : dict.lyrics.defaultSourceStatus;

  const musicLanguageItems = useMemo(
    () => [
      { value: "tr", label: "Türkçe (TR)" },
      { value: "en", label: "English (EN)" },
      { value: "auto", label: dict.lyrics.musicLangAuto },
    ],
    [dict],
  );

  const sourceBadgeLabels: Record<string, string> = {
    local: dict.lyrics.sourceBadgeLocal,
    youtube: dict.lyrics.sourceBadgeYoutube,
    demo: dict.lyrics.sourceBadgeDemo,
    mic: dict.lyrics.sourceBadgeMic,
  };

  const lrcBadgeMap: Record<string, { text: string; tip: string }> = {
    lrclib: { text: dict.lyrics.badgeLrclibSyncedText, tip: dict.lyrics.badgeLrclibSyncedTip },
    lrclib_whisper: { text: dict.lyrics.badgeLrclibWhisperText, tip: dict.lyrics.badgeLrclibWhisperTip },
    whisper: { text: dict.lyrics.badgeWhisperText, tip: dict.lyrics.badgeWhisperTip },
    yt_subs: { text: dict.lyrics.badgeYtSubsText, tip: dict.lyrics.badgeYtSubsTip },
    lrc_file: { text: dict.lyrics.badgeLrcFileText, tip: dict.lyrics.badgeLrcFileTip },
    manual: { text: dict.lyrics.badgeManualText, tip: dict.lyrics.badgeManualTip },
  };

  return (
    <div
      className="sa-lyrics-source-panel flex min-h-full flex-col gap-2.5 p-1 text-xs text-foreground"
    >
      {/* STEP 1: SES KAYNAĞI */}
      <section className="sa-step-card flex shrink-0 flex-col gap-2 rounded-md border border-border bg-card p-3">
        <StepHeader step={1} title={dict.lyrics.step1} accent="#c84323">
          <SegmentedControl
            aria-label={dict.lyrics.sourceTypeAria}
            value={sourceMode}
            onValueChange={(next) => {
              if (next === "local" || next === "youtube") {
                setSourceMode(next);
              }
            }}
            className="relative isolate inline-flex gap-0.5 rounded-md border border-border bg-muted p-0.5"
          >
            <SegmentedControlIndicator />
            <SegmentedControlItem
              value="local"
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-[5px] px-2.5 py-1 text-[11px] font-semibold text-muted-foreground data-[checked]:bg-card data-[checked]:text-foreground data-[checked]:shadow-xs"
            >
              <Music size={12} strokeWidth={1.75} aria-hidden="true" />
              {dict.lyrics.localTab}
            </SegmentedControlItem>
            <SegmentedControlItem
              value="youtube"
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-[5px] px-2.5 py-1 text-[11px] font-semibold text-muted-foreground data-[checked]:bg-card data-[checked]:text-foreground data-[checked]:shadow-xs"
            >
              <PlayCircle size={12} strokeWidth={1.75} aria-hidden="true" />
              {dict.lyrics.youtubeTab}
            </SegmentedControlItem>
          </SegmentedControl>
        </StepHeader>

        {activeTheme && (
          <div
            style={{
              backgroundColor: activeTheme.bg,
              border: `1.5px solid ${activeTheme.border}`,
              borderRadius: 8,
              padding: "8px 10px",
              display: "flex",
              flexDirection: "column",
              gap: 4,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 7,
              }}
            >
              <span
                style={{
                  backgroundColor: activeTheme.badgeBg,
                  color: activeTheme.badgeFg,
                  fontWeight: 700,
                  fontSize: 10,
                  padding: "3px 8px",
                  borderRadius: 5,
                  flexShrink: 0,
                }}
              >
                {sourceBadgeLabels[activeSourceKind] ?? activeTheme.badge}
              </span>
              <span
                title={activeSourceDetail || activeSourceTitle}
                style={{
                  color: "#F8FAFC",
                  fontWeight: 700,
                  fontSize: 13,
                  flex: 1,
                  minWidth: 0,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {activeSourceTitle || dict.lyrics.untitledSource}
              </span>
              <span
                style={{
                  backgroundColor: "rgba(15, 23, 42, 0.72)",
                  color: "#CBD5E1",
                  fontFamily: "monospace",
                  fontSize: 11,
                  padding: "2px 7px",
                  borderRadius: 4,
                  flexShrink: 0,
                }}
              >
                {metaParts.join(" · ")}
              </span>
              {(activeSourceKind === "local" || activeSourceKind === "mic") && (
                <Button
                  title={dict.lyrics.changeTip}
                  onClick={onOpenAudioFile}
                  style={{
                    backgroundColor: "rgba(16, 185, 129, 0.16)",
                    color: "#A7F3D0",
                    border: "1px solid rgba(16, 185, 129, 0.45)",
                    borderRadius: 5,
                    padding: "3px 9px",
                    fontWeight: 700,
                    fontSize: 11,
                    cursor: "pointer",
                  }}
                >
                  {dict.lyrics.change}
                </Button>
              )}
              <Button
                aria-label={dict.lyrics.removeSourceAria}
                title={dict.lyrics.removeSourceTip}
                onClick={onClearSource}
                className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded border border-border bg-background text-muted-foreground hover:bg-secondary hover:text-foreground"
              >
                <X size={13} strokeWidth={2} aria-hidden="true" />
              </Button>
            </div>
          </div>
        )}

        {showDropzone && (
          <Button
            onClick={onOpenAudioFile}
            onDragEnter={handleDropZoneDragOver}
            onDragOver={handleDropZoneDragOver}
            onDragLeave={handleDropZoneDragLeave}
            onDrop={handleDropZoneDrop}
            className={
              isDragOver
                ? "flex min-h-[76px] w-full cursor-pointer flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-primary bg-primary/10 px-3.5 py-3 text-center text-xs font-semibold text-foreground"
                : "flex min-h-[76px] w-full cursor-pointer flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-border bg-background/60 px-3.5 py-3 text-center text-xs font-semibold text-foreground hover:border-primary/60 hover:bg-secondary/40"
            }
          >
            <Upload size={16} strokeWidth={1.75} className="text-muted-foreground" aria-hidden="true" />
            <span>{isDragOver ? dict.lyrics.dropActive : dict.lyrics.dropIdle}</span>
          </Button>
        )}

        {sourceMode === "youtube" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <Input
                aria-label={dict.lyrics.ytQueryAria}
                placeholder={dict.lyrics.ytQueryPlaceholder}
                value={ytQuery}
                onValueChange={setYtQuery}
                onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleYtDownload();
                  }
                }}
                style={{ ...inputStyle, flex: 1 }}
              />
              <Button
                disabled={youtubeBusy}
                title={dict.lyrics.ytSearchTip}
                onClick={handleYtSearch}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-[5px] border border-border bg-secondary px-2.5 py-1.5 text-xs font-semibold text-foreground hover:bg-accent disabled:opacity-50"
              >
                <Search size={12} strokeWidth={1.75} aria-hidden="true" />
                {dict.lyrics.ytSearch}
              </Button>
              <Button
                disabled={youtubeBusy}
                title={dict.lyrics.ytDownloadTip}
                onClick={() => handleYtDownload()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-[5px] border border-primary bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50"
              >
                <Download size={12} strokeWidth={1.75} aria-hidden="true" />
                {dict.lyrics.ytDownload}
              </Button>
            </div>

            <div className="flex items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                <Scissors size={11} strokeWidth={1.75} aria-hidden="true" />
                {dict.lyrics.ytClipLabel}
              </span>
              <Input
                aria-label={dict.lyrics.ytStartAria}
                placeholder="0:00"
                value={ytStart}
                onValueChange={setYtStart}
                style={{ ...inputStyle, width: 74 }}
              />
              <span style={{ color: "#94A3B8" }}>–</span>
              <Input
                aria-label={dict.lyrics.ytEndAria}
                placeholder="0:30"
                value={ytEnd}
                onValueChange={setYtEnd}
                style={{ ...inputStyle, width: 74 }}
              />
              <span style={{ color: "#94A3B8", fontSize: 11 }}>
                {dict.lyrics.ytClipHint}
              </span>
            </div>

            {youtubeResults && youtubeResults.length > 0 && !ytResultsHidden && (
              <Listbox
                aria-label={dict.lyrics.ytResultsAria}
                value={selectedYtUrl}
                onValueChange={(url) => {
                  setSelectedYtUrl(url);
                  if (url) setYtQuery(url);
                }}
                style={{
                  maxHeight: 110,
                  overflowY: "auto",
                  backgroundColor: "#141722",
                  border: "1px solid #282E42",
                  borderRadius: 5,
                  padding: 3,
                  display: "flex",
                  flexDirection: "column",
                  gap: 2,
                }}
              >
                {youtubeResults.map((res) => {
                  const dur = formatDurationMmSs(res.duration_sec) || "--:--";
                  return (
                    <ListboxItem
                      key={res.video_id || res.url}
                      value={res.url}
                      onDoubleClick={() => {
                        setYtQuery(res.url);
                        handleYtDownload(res.url);
                      }}
                      style={(s) => ({
                        padding: "4px 8px",
                        borderRadius: 4,
                        fontSize: 11,
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        backgroundColor: s.selected
                          ? "#1E293B"
                          : s.highlighted
                            ? "#1A2234"
                            : "transparent",
                        color: "#F8FAFC",
                      })}
                    >
                      <span>{`[${dur}] ${res.title} — ${res.channel}`}</span>
                      <ListboxItemIndicator aria-hidden="true">
                        <Check size={12} strokeWidth={2.2} />
                      </ListboxItemIndicator>
                    </ListboxItem>
                  );
                })}
              </Listbox>
            )}
          </div>
        )}

        {showActivity && (
          <Progress
            aria-label={dict.lyrics.activityAria}
            value={progressValue}
            style={{ width: "100%" }}
          >
            <ProgressTrack
              style={{
                height: 6,
                borderRadius: 4,
                backgroundColor: "#141722",
                border: "1px solid #282E42",
                overflow: "hidden",
              }}
            >
              <ProgressIndicator
                style={{
                  height: "100%",
                  backgroundColor: "#22C55E",
                  borderRadius: 3,
                }}
              />
            </ProgressTrack>
          </Progress>
        )}

        {effectiveSourceStatus.trim() && (
          <div
            role="status"
            aria-live="polite"
            style={{
              color: STATUS_COLORS[sourceStatusLevel],
              fontSize: 11,
              lineHeight: 1.4,
            }}
          >
            {effectiveSourceStatus}
          </div>
        )}
      </section>

      {/* STEP 2: SÖZLER & LRCLIB */}
      <section
        className="sa-step-card"
        style={{ ...cardStyle, flex: "1 0 auto" }}
      >
        <StepHeader step={2} title={dict.lyrics.step2Lrclib} accent="#38BDF8">
          {lrcBadge && (
            <span
              title={lrcBadgeMap[lyricsSource]?.tip ?? lrcBadge.tip}
              style={{
                backgroundColor: lrcBadge.bg,
                color: lrcBadge.fg,
                border: `1px solid ${lrcBadge.border}`,
                borderRadius: 5,
                padding: "2px 7px",
                fontWeight: 700,
                fontSize: 10,
              }}
            >
              {lrcBadgeMap[lyricsSource]?.text ?? lrcBadge.text}
            </span>
          )}
          <span
            style={{
              backgroundColor: "#1F1A12",
              color: "#FBBF24",
              border: "1px solid #453517",
              borderRadius: 5,
              padding: "2px 8px",
              fontFamily: "monospace",
              fontSize: 11,
            }}
          >
            {dict.lyrics.stats(lyricsStats.words, lyricsStats.syllables)}
          </span>
        </StepHeader>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <Input
            aria-label={dict.lyrics.lrclibQueryAria}
            placeholder={dict.lyrics.lrclibPlaceholder}
            value={lrclibQuery}
            onValueChange={setLrclibQuery}
            onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleFetchLrclib();
              }
            }}
            style={{ ...inputStyle, flex: 1 }}
          />
          <Button
            disabled={lrclibBusy}
            title={dict.lyrics.lrclibFetchTip}
            onClick={handleFetchLrclib}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-[5px] border border-border bg-secondary px-2.5 py-1.5 text-xs font-semibold text-foreground hover:bg-accent disabled:opacity-50"
          >
            <Search size={12} strokeWidth={1.75} aria-hidden="true" />
            {dict.lyrics.lrclibFetch}
          </Button>
        </div>

        {onTrimClip && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
              <Scissors size={11} strokeWidth={1.75} aria-hidden="true" />
              {dict.lyrics.clipRangeLabel}
            </span>
            <Input
              aria-label={dict.lyrics.clipStartAria}
              placeholder="0:00"
              value={lrcClipStart}
              onValueChange={setLrcClipStart}
              style={{ ...inputStyle, width: 64 }}
            />
            <span className="text-xs text-muted-foreground">–</span>
            <Input
              aria-label={dict.lyrics.clipEndAria}
              placeholder="1:00"
              value={lrcClipEnd}
              onValueChange={setLrcClipEnd}
              style={{ ...inputStyle, width: 64 }}
            />
            <Field className="!flex !flex-row items-center gap-1.5 ml-1">
              <Checkbox
                checked={alsoTrimAudio}
                onCheckedChange={(checked) => setAlsoTrimAudio(checked === true)}
                className="inline-flex h-3.5 w-3.5 shrink-0 cursor-pointer items-center justify-center rounded border border-input bg-background text-primary-foreground data-[checked]:border-primary data-[checked]:bg-primary"
              >
                <CheckboxIndicator aria-hidden="true">
                  <Check size={10} strokeWidth={2.5} />
                </CheckboxIndicator>
              </Checkbox>
              <FieldLabel className="cursor-pointer text-[11px] text-muted-foreground">
                {dict.lyrics.alsoTrimAudio}
              </FieldLabel>
            </Field>
            <Button
              type="button"
              title={dict.lyrics.trimLyricsTip}
              onClick={() => onTrimClip(lrcClipStart, lrcClipEnd, alsoTrimAudio)}
              className="ml-auto inline-flex cursor-pointer items-center gap-1 rounded-[5px] border border-border bg-secondary px-2 py-1 text-[11px] font-semibold text-foreground hover:bg-accent"
            >
              <Scissors size={11} strokeWidth={1.75} aria-hidden="true" />
              {dict.lyrics.trimLyricsBtn}
            </Button>
          </div>
        )}

        {lrclibResults && lrclibResults.length > 0 && !lrcResultsHidden && (
          <Listbox
            aria-label={dict.lyrics.lrclibResultsAria}
            value={selectedLrcId}
            onValueChange={(idStr) => {
              setSelectedLrcId(idStr);
              if (!idStr) return;
              const match = lrclibResults.find(
                (item) => String(item.id) === idStr,
              );
              if (match) {
                setLrcResultsHidden(true);
                onSelectLrclibCandidate?.(match);
              }
            }}
            style={{
              maxHeight: 115,
              overflowY: "auto",
              backgroundColor: "#141722",
              border: "1px solid #282E42",
              borderRadius: 5,
              padding: 3,
              display: "flex",
              flexDirection: "column",
              gap: 2,
            }}
          >
            {lrclibResults.map((cand) => {
              const dur = formatDurationMmSs(cand.duration) || "--:--";
              const tag = cand.syncedLyrics
                ? dict.lyrics.lrclibTagSynced
                : cand.instrumental
                  ? dict.lyrics.lrclibTagInstrumental
                  : dict.lyrics.lrclibTagPlain;
              return (
                <ListboxItem
                  key={cand.id}
                  value={String(cand.id)}
                  style={(s) => ({
                    padding: "4px 8px",
                    borderRadius: 4,
                    fontSize: 11,
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    backgroundColor: s.selected
                      ? "#1E293B"
                      : s.highlighted
                        ? "#1A2234"
                        : "transparent",
                    color: "#F8FAFC",
                  })}
                >
                  <span>{`[${dur}] ${cand.artistName} — ${cand.trackName} (${tag})`}</span>
                  <ListboxItemIndicator aria-hidden="true">
                    <Check size={12} strokeWidth={2.2} />
                  </ListboxItemIndicator>
                </ListboxItem>
              );
            })}
          </Listbox>
        )}

        <Field
          style={{
            display: "flex",
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
          }}
        >
          <FieldLabel style={{ color: "#94A3B8", fontSize: 12, flexShrink: 0 }}>
            {dict.lyrics.titleLabel}
          </FieldLabel>
          <Input
            placeholder={dict.lyrics.titlePlaceholder}
            value={title}
            onValueChange={handleTitleChange}
            style={{ ...inputStyle, flex: 1 }}
          />
        </Field>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            flexWrap: "wrap",
            maxHeight: 64,
            overflowY: "auto",
          }}
        >
          <span style={{ color: "#94A3B8", fontSize: 12 }}>{dict.lyrics.speakerLabel}</span>
          {project.speakers.map((spk, idx) => {
            const selected = idx === activeEditingIdx;
            return (
              <Button
                key={spk.id}
                aria-pressed={selected}
                title={dict.lyrics.speakerEditTip}
                onClick={() => handleToggleSpeakerEditor(idx)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold"
                style={{
                  backgroundColor: selected ? "var(--ui-secondary)" : "var(--ui-background)",
                  color: spk.color,
                  borderColor: selected ? spk.color : "var(--ui-border)",
                }}
              >
                <span
                  className="inline-block h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: spk.color }}
                  aria-hidden="true"
                />
                {spk.name}
              </Button>
            );
          })}
          <Button
            aria-label={dict.lyrics.addSpeakerAria}
            disabled={project.speakers.length >= 4}
            title={dict.lyrics.addSpeakerTip}
            onClick={handleAddSpeaker}
            className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border border-dashed border-border bg-background text-muted-foreground hover:bg-secondary hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus size={12} strokeWidth={2} aria-hidden="true" />
          </Button>
        </div>

        {editingSpeaker && activeEditingIdx !== null && (
          <div
            style={{
              backgroundColor: "#0E121D",
              border: "1px solid #2A324B",
              borderRadius: 7,
              padding: "5px 8px",
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <Input
              aria-label={dict.lyrics.speakerNameAria}
              placeholder={dict.lyrics.speakerNamePlaceholder}
              value={speakerNameDraft}
              onValueChange={setSpeakerNameDraft}
              onBlur={() => commitSpeakerRename(activeEditingIdx, speakerNameDraft)}
              onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitSpeakerRename(activeEditingIdx, speakerNameDraft);
                }
              }}
              style={{ ...inputStyle, flex: 1 }}
            />

            <ColorPicker
              aria-label="Konuşmacı rengi"
              space="srgb"
              format="hex"
              value={editingSpeaker.color}
              onValueChange={(hex) =>
                handleSpeakerColorChange(activeEditingIdx, hex)
              }
            >
              <Popover>
                <PopoverTrigger
                  aria-label="Konuşmacı rengini seç"
                  title="Konuşmacı rengini değiştir"
                  style={{
                    width: 28,
                    height: 26,
                    padding: 2,
                    borderRadius: 5,
                    border: "1px solid #CBD5E1",
                    backgroundColor: "#0B0E17",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                  }}
                >
                  <ColorPickerSwatch
                    style={{
                      width: "100%",
                      height: "100%",
                      borderRadius: 3,
                      backgroundColor: editingSpeaker.color,
                    }}
                  />
                </PopoverTrigger>
                <PopoverContent
                  sideOffset={6}
                  style={{
                    backgroundColor: "#141722",
                    border: "1px solid #282E42",
                    borderRadius: 8,
                    padding: 10,
                    color: "#F8FAFC",
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                    zIndex: 50,
                    boxShadow: "0 12px 32px rgba(0, 0, 0, 0.6)",
                  }}
                >
                  <PopoverTitle
                    style={{ fontSize: 12, fontWeight: 700, margin: 0 }}
                  >
                    Konuşmacı Rengi
                  </PopoverTitle>
                  <ColorPickerSwatches
                    aria-label="Hazır konuşmacı renkleri"
                    style={{
                      display: "flex",
                      gap: 6,
                      flexWrap: "wrap",
                      maxWidth: 180,
                    }}
                  >
                    {SPEAKER_COLOR_SWATCHES.map((swatch) => (
                      <ColorPickerSwatchItem
                        key={swatch}
                        value={swatch}
                        style={{
                          width: 22,
                          height: 22,
                          borderRadius: 4,
                          backgroundColor: swatch,
                          border: "1.5px solid rgba(255, 255, 255, 0.25)",
                          cursor: "pointer",
                        }}
                      />
                    ))}
                  </ColorPickerSwatches>
                  <ColorPickerInput
                    aria-label="Hex renk kodu"
                    style={{ ...inputStyle, fontFamily: "monospace" }}
                  />
                </PopoverContent>
              </Popover>
            </ColorPicker>

            <Button
              title="İmlecin bulunduğu yere bu konuşmacının etiketini ekle"
              onClick={() => handleInsertSpeakerTag(activeEditingIdx)}
              style={buttonStyle}
            >
              + Etiket
            </Button>
            <Button
              disabled={project.speakers.length <= 1}
              onClick={() => handleRemoveSpeaker(activeEditingIdx)}
              style={buttonStyle}
            >
              Sil
            </Button>
            <Button
              onClick={() => {
                commitSpeakerRename(activeEditingIdx, speakerNameDraft);
                setEditingSpeakerIdx(null);
              }}
              style={buttonStyle}
            >
              Tamam
            </Button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            title={dict.lyrics.importFileTip}
            onClick={onImportLyricsFile}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-[5px] border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-secondary"
          >
            <FileText size={12} strokeWidth={1.75} aria-hidden="true" />
            {dict.lyrics.importFile}
          </Button>
          <Separator
            orientation="vertical"
            decorative
            className="h-4 w-px bg-border"
          />
          <Button
            title={dict.lyrics.addSpeakerTagTip}
            onClick={() => handleInsertSpeakerTag()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-[5px] border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-secondary"
          >
            <UserPlus size={12} strokeWidth={1.75} aria-hidden="true" />
            {dict.lyrics.addSpeakerTag}
          </Button>
          <Button
            title={dict.lyrics.addMaskTip}
            onClick={handleInsertMask}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-[5px] border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-secondary"
          >
            <ShieldAlert size={12} strokeWidth={1.75} aria-hidden="true" />
            {dict.lyrics.addMask}
          </Button>
          <div className="flex-1" />
          <Button
            title={dict.lyrics.clearTip}
            onClick={() => handleLyricsChange("")}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-[5px] border border-border bg-transparent px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-secondary hover:text-foreground"
          >
            <Trash2 size={12} strokeWidth={1.75} aria-hidden="true" />
            {dict.lyrics.clear}
          </Button>
        </div>

        <Field
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 4,
          }}
        >
          <FieldLabel style={{ color: "#94A3B8", fontSize: 11 }}>
            {dict.lyrics.lyricsLabel}
          </FieldLabel>
          <Textarea
            ref={lyricsTextareaRef}
            rows={8}
            value={lyricsText}
            onValueChange={handleLyricsChange}
            placeholder={dict.lyrics.lyricsPlaceholder}
            style={{
              ...inputStyle,
              flex: 1,
              minHeight: 200,
              resize: "vertical",
              lineHeight: 1.45,
            }}
          />
        </Field>
      </section>

      {/* STEP 3: UYGULA & DİL */}
      <section className="sa-step-card" style={{ ...cardStyle, flexShrink: 0 }}>
        <StepHeader step={3} title={dict.lyrics.step3} accent="#3B82F6" />

        <div className="flex items-center gap-1.5">
          <Button
            title={dict.lyrics.applyLyricsTip}
            onClick={() =>
              onApplyLyrics(title.trim() || "SES ANATOMİSİ", lyricsText)
            }
            className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[5px] border border-primary bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground"
          >
            <Check size={13} strokeWidth={2} aria-hidden="true" />
            {dict.lyrics.applyLyrics}
          </Button>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <Field className="!flex !flex-row items-center gap-2">
            <Checkbox
              checked={autoLrclib}
              onCheckedChange={(checked) =>
                onAutoLrclibChange(checked === true)
              }
              className="inline-flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded border border-input bg-background text-primary-foreground data-[checked]:border-primary data-[checked]:bg-primary"
            >
              <CheckboxIndicator aria-hidden="true">
                <Check size={11} strokeWidth={2.5} />
              </CheckboxIndicator>
            </Checkbox>
            <FieldLabel
              title={dict.lyrics.autoLrclibTip}
              className="cursor-pointer text-xs text-foreground"
            >
              {dict.lyrics.autoLrclib}
            </FieldLabel>
          </Field>

          <div style={{ flex: 1 }} />

          <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span style={{ color: "var(--ui-muted-foreground)", fontSize: 12 }}>{dict.lyrics.languageLabel}</span>
            <Select
              items={musicLanguageItems}
              value={musicLanguage}
              onValueChange={(next) => {
                if (next === "tr" || next === "en" || next === "auto") {
                  onMusicLanguageChange?.(next);
                }
              }}
            >
              <SelectTrigger
                aria-label={dict.lyrics.musicLanguageAria}
                style={{
                  ...inputStyle,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 6,
                  cursor: "pointer",
                }}
              >
                <SelectValue />
                <ChevronDown size={12} strokeWidth={1.75} className="text-muted-foreground" aria-hidden="true" />
              </SelectTrigger>
              <SelectContent
                style={{
                  backgroundColor: "var(--ui-popover)",
                  border: "1px solid var(--ui-border)",
                  borderRadius: 6,
                  padding: 4,
                  color: "var(--ui-popover-foreground)",
                  zIndex: 50,
                  boxShadow: "0 10px 28px rgba(26, 25, 23, 0.16)",
                }}
              >
                {musicLanguageItems.map((item) => (
                  <SelectItem
                    key={item.value}
                    value={item.value}
                    className="flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-1.5 text-xs text-foreground data-[highlighted]:bg-accent data-[selected]:font-semibold"
                  >
                    <span>{item.label}</span>
                    <SelectItemIndicator aria-hidden="true">
                      <Check size={12} strokeWidth={2.2} />
                    </SelectItemIndicator>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </section>
    </div>
  );
}
