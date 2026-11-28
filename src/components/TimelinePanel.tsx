import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { Button } from "@ui-sdk/react/button";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import {
  NumberInput,
  NumberInputControl,
  NumberInputDecrement,
  NumberInputGroup,
  NumberInputIncrement,
} from "@ui-sdk/react/number-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import { Toggle } from "@ui-sdk/react/toggle";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Minus,
  Plus,
  Undo2,
  Wand2,
} from "lucide-react";
import { useDictionary } from "dialexjs/react";
import { trUpper } from "../lib/phonetics";
import type studioDict from "../studio.content";
import {
  effectiveWordDisplay,
  speakerById,
  wordDuration,
  type Project,
  type TrackAnalysis,
  type WordEvent,
} from "../types/studio";

export interface TimelinePanelProps {
  project: Project;
  analysis: TrackAnalysis | null;
  playheadSec: number;
  isPlaying: boolean;
  tapSyncActive?: boolean;
  onSeek: (timeSec: number) => void;
  onAutoAlign: () => void;
  onToggleTapSync: (active: boolean) => void;
  onUndoTapSync: () => void;
  onSyncOffsetChange: (offsetMs: number) => void;
  onWordsModified: (words: WordEvent[]) => void;
}

type DragMode = "scrub" | "move" | "resize_l" | "resize_r";

interface DragState {
  mode: DragMode;
  idx: number;
  startX: number;
  origStart: number;
  origEnd: number;
}

const CANVAS_HEIGHT = 210;
const WORD_Y = 108;
const WORD_H = 54;
const EDGE_HIT_PX = 7;

const tlBtnClass =
  "inline-flex items-center gap-1.5 rounded-[5px] border border-border bg-card px-2.5 py-1 text-xs font-semibold text-foreground hover:bg-secondary cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed";

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.trim().replace(/^#/, "");
  let r = 232;
  let g = 107;
  let b = 67;
  if (clean.length === 3) {
    r = Number.parseInt(clean[0] + clean[0], 16) || r;
    g = Number.parseInt(clean[1] + clean[1], 16) || g;
    b = Number.parseInt(clean[2] + clean[2], 16) || b;
  } else if (clean.length >= 6) {
    const pr = Number.parseInt(clean.slice(0, 2), 16);
    const pg = Number.parseInt(clean.slice(2, 4), 16);
    const pb = Number.parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(pr) && !Number.isNaN(pg) && !Number.isNaN(pb)) {
      r = pr;
      g = pg;
      b = pb;
    }
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function hitTestWord(
  words: WordEvent[],
  x: number,
  y: number,
  pxPerSec: number,
): { idx: number; mode: Exclude<DragMode, "scrub"> | null } {
  if (y < WORD_Y || y > WORD_Y + WORD_H) {
    return { idx: -1, mode: null };
  }
  for (let idx = words.length - 1; idx >= 0; idx--) {
    const w = words[idx];
    const x1 = w.start * pxPerSec;
    const x2 = w.end * pxPerSec;
    const rw = Math.max(12, x2 - x1);
    if (x >= x1 && x <= x1 + rw) {
      if (x <= x1 + EDGE_HIT_PX) return { idx, mode: "resize_l" };
      if (x >= x1 + rw - EDGE_HIT_PX) return { idx, mode: "resize_r" };
      return { idx, mode: "move" };
    }
  }
  return { idx: -1, mode: null };
}

export function TimelinePanel({
  project,
  analysis,
  playheadSec,
  isPlaying,
  tapSyncActive = false,
  onSeek,
  onAutoAlign,
  onToggleTapSync,
  onUndoTapSync,
  onSyncOffsetChange,
  onWordsModified,
}: TimelinePanelProps) {
  const dict = useDictionary<"studio", (typeof studioDict)["dictionary"]["tr"]>("studio");
  const [pxPerSec, setPxPerSec] = useState(130);
  const [selectedIdx, setSelectedIdx] = useState(-1);
  const [draftWords, setDraftWords] = useState<WordEvent[] | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [cursorStyle, setCursorStyle] = useState<
    "default" | "grab" | "ew-resize"
  >("default");
  const [syncDraft, setSyncDraft] = useState<number | null>(
    project.sync_offset_ms,
  );

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const draftWordsRef = useRef<WordEvent[] | null>(null);
  const userScrollingRef = useRef(false);
  const programmaticScrollRef = useRef(false);
  const scrollTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setSyncDraft(project.sync_offset_ms);
  }, [project.sync_offset_ms]);

  useEffect(() => {
    draftWordsRef.current = draftWords;
  }, [draftWords]);

  const displayWords = draftWords ?? project.words;
  const effectiveSelectedIdx =
    selectedIdx >= 0 && selectedIdx < displayWords.length ? selectedIdx : -1;
  const selectedWord =
    effectiveSelectedIdx >= 0 ? displayWords[effectiveSelectedIdx] : null;

  const canvasWidth = useMemo(() => {
    const maxWordEnd = displayWords.reduce(
      (max, w) => (w.end > max ? w.end : max),
      0,
    );
    const dur = Math.max(
      10,
      project.duration_sec || (analysis ? analysis.duration_sec : 10),
      maxWordEnd > 0 ? maxWordEnd + 0.5 : 0,
    );
    return Math.max(600, Math.round(dur * pxPerSec) + 80);
  }, [analysis, displayWords, project.duration_sec, pxPerSec]);

  const speakerItems = useMemo(
    () =>
      project.speakers.map((s) => ({
        value: s.id,
        label: trUpper(s.name),
      })),
    [project.speakers],
  );

  // Paint ruler, waveform, word blocks, and yellow playhead
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.round(canvasWidth * dpr);
    const targetH = Math.round(CANVAS_HEIGHT * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const isDark =
      typeof document !== "undefined" &&
      document.documentElement.classList.contains("dark");
    const bgCanvas = isDark ? "#141311" : "#f8f5ee";
    const bgRuler = isDark ? "#1c1a17" : "#eae4d7";
    const borderRuler = isDark ? "#342f29" : "#cfc7b6";
    const tickColor = isDark ? "#474139" : "#b8ae9b";

    ctx.fillStyle = bgCanvas;
    ctx.fillRect(0, 0, canvasWidth, CANVAS_HEIGHT);

    // 1. Time Ruler (y: 0..24)
    ctx.fillStyle = bgRuler;
    ctx.fillRect(0, 0, canvasWidth, 24);
    ctx.strokeStyle = borderRuler;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, 24);
    ctx.lineTo(canvasWidth, 24);
    ctx.stroke();

    ctx.font = "9px monospace";
    const maxSec = Math.floor(canvasWidth / pxPerSec) + 1;
    const stepSec = pxPerSec >= 80 ? 1 : 2;
    for (let sec = 0; sec <= maxSec; sec += stepSec) {
      const x = sec * pxPerSec;
      ctx.strokeStyle = tickColor;
      ctx.beginPath();
      ctx.moveTo(x, 16);
      ctx.lineTo(x, 24);
      ctx.stroke();

      ctx.fillStyle = "#94A3B8";
      ctx.fillText(
        `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`,
        x + 4,
        14,
      );
    }

    // 2. Audio Waveform Track (y: 26..98)
    ctx.fillStyle = "#11141E";
    ctx.fillRect(0, 26, canvasWidth, 72);
    if (analysis && analysis.waveform_max.length > 0) {
      const n = analysis.waveform_max.length;
      const dur = Math.max(0.1, analysis.duration_sec);
      const midY = 26 + 36;
      const halfH = 72 * 0.44;
      ctx.strokeStyle = "#38BDF8";
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const t = (i / n) * dur;
        const x = t * pxPerSec;
        if (x > canvasWidth) break;
        const yMin = midY - analysis.waveform_max[i] * halfH;
        const yMax = midY - analysis.waveform_min[i] * halfH;
        ctx.moveTo(x, yMin);
        ctx.lineTo(x, yMax);
      }
      ctx.stroke();
    }

    // 3. Word Blocks Track (y: 102..172)
    ctx.fillStyle = "#0B0D14";
    ctx.fillRect(0, 102, canvasWidth, 70);
    ctx.font = "bold 11px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    for (let idx = 0; idx < displayWords.length; idx++) {
      const word = displayWords[idx];
      const rx = word.start * pxPerSec;
      const rw = Math.max(12, (word.end - word.start) * pxPerSec);
      if (rx + rw < 0 || rx > canvasWidth) continue;

      const spk = speakerById(project, word.speaker_id);
      const isSel = idx === effectiveSelectedIdx;
      const isActive = word.start <= playheadSec && playheadSec <= word.end;

      const alpha = isActive ? 225 / 255 : isSel ? 175 / 255 : 115 / 255;
      drawRoundedRectPath(ctx, rx, WORD_Y, rw, WORD_H, 4);
      ctx.fillStyle = hexToRgba(spk.color, alpha);
      ctx.fill();

      ctx.strokeStyle = isSel ? "#FFFFFF" : spk.color;
      ctx.lineWidth = isSel ? 2 : 1;
      ctx.stroke();

      ctx.save();
      ctx.beginPath();
      ctx.rect(rx + 4, WORD_Y + 2, Math.max(1, rw - 8), WORD_H - 4);
      ctx.clip();
      ctx.fillStyle = isActive ? "#050507" : "#F8FAFC";
      ctx.fillText(
        trUpper(effectiveWordDisplay(word)),
        rx + rw / 2,
        WORD_Y + WORD_H / 2,
      );
      ctx.restore();
    }

    // 4. Playhead Line
    const px = Math.max(0, playheadSec) * pxPerSec;
    ctx.strokeStyle = "#FACC15";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, CANVAS_HEIGHT);
    ctx.stroke();
  }, [
    analysis,
    canvasWidth,
    displayWords,
    effectiveSelectedIdx,
    playheadSec,
    project,
    pxPerSec,
  ]);

  // Follow playhead ONLY during active playback when user is neither dragging nor scrolling
  useEffect(() => {
    if (!isPlaying || isDragging || userScrollingRef.current) {
      return;
    }
    const el = scrollRef.current;
    if (!el) return;
    const vpW = el.clientWidth;
    if (vpW <= 0) return;
    const px = Math.max(0, playheadSec) * pxPerSec;
    if (px < el.scrollLeft + 40 || px > el.scrollLeft + vpW - 60) {
      programmaticScrollRef.current = true;
      el.scrollLeft = Math.max(0, px - Math.floor(vpW / 3));
    }
  }, [isDragging, isPlaying, playheadSec, pxPerSec]);

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current !== null) {
        window.clearTimeout(scrollTimerRef.current);
      }
    };
  }, []);

  const markUserScrolling = useCallback(() => {
    userScrollingRef.current = true;
    if (scrollTimerRef.current !== null) {
      window.clearTimeout(scrollTimerRef.current);
    }
    scrollTimerRef.current = window.setTimeout(() => {
      userScrollingRef.current = false;
      scrollTimerRef.current = null;
    }, 450);
  }, []);

  const finishDrag = useCallback(() => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    setIsDragging(false);
    setCursorStyle("default");

    if (
      drag.mode === "move" ||
      drag.mode === "resize_l" ||
      drag.mode === "resize_r"
    ) {
      const currentDraft = draftWordsRef.current;
      if (currentDraft) {
        const target = currentDraft[drag.idx];
        const sorted = [...currentDraft].sort((a, b) => a.start - b.start);
        const newIdx = target ? sorted.indexOf(target) : -1;
        setDraftWords(null);
        draftWordsRef.current = null;
        if (newIdx >= 0) {
          setSelectedIdx(newIdx);
        }
        onWordsModified(sorted.map((w) => ({ ...w })));
      }
    }
  }, [onWordsModified]);

  const applyDragMove = useCallback(
    (clientX: number) => {
      const drag = dragRef.current;
      const canvas = canvasRef.current;
      if (!drag || !canvas) return;
      const rect = canvas.getBoundingClientRect();
      const x = clientX - rect.left;

      if (drag.mode === "scrub") {
        onSeek(Math.max(0, x / pxPerSec));
        return;
      }

      const baseWords = draftWordsRef.current;
      if (!baseWords || drag.idx < 0 || drag.idx >= baseWords.length) return;

      const dt = (x - drag.startX) / pxPerSec;
      const nextWords = baseWords.map((w) => ({ ...w }));
      const target = nextWords[drag.idx];

      if (drag.mode === "move") {
        const dur = drag.origEnd - drag.origStart;
        const newStart = Math.max(0, drag.origStart + dt);
        target.start = newStart;
        target.end = newStart + dur;
      } else if (drag.mode === "resize_l") {
        target.start = Math.max(
          0,
          Math.min(drag.origEnd - 0.04, drag.origStart + dt),
        );
      } else if (drag.mode === "resize_r") {
        target.end = Math.max(target.start + 0.04, drag.origEnd + dt);
      }

      draftWordsRef.current = nextWords;
      setDraftWords(nextWords);
    },
    [onSeek, pxPerSec],
  );

  useEffect(() => {
    if (!isDragging) return;
    const onWinMove = (ev: MouseEvent) => {
      applyDragMove(ev.clientX);
    };
    const onWinUp = () => {
      finishDrag();
    };
    window.addEventListener("mousemove", onWinMove);
    window.addEventListener("mouseup", onWinUp);
    return () => {
      window.removeEventListener("mousemove", onWinMove);
      window.removeEventListener("mouseup", onWinUp);
    };
  }, [applyDragMove, finishDrag, isDragging]);

  const handleCanvasMouseDown = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const hit = hitTestWord(project.words, x, y, pxPerSec);
    if (hit.idx >= 0 && hit.mode) {
      const w = project.words[hit.idx];
      const cloned = project.words.map((item) => ({ ...item }));
      draftWordsRef.current = cloned;
      setDraftWords(cloned);
      setSelectedIdx(hit.idx);
      dragRef.current = {
        mode: hit.mode,
        idx: hit.idx,
        startX: x,
        origStart: w.start,
        origEnd: w.end,
      };
      setCursorStyle(hit.mode === "move" ? "grab" : "ew-resize");
      setIsDragging(true);
    } else {
      dragRef.current = {
        mode: "scrub",
        idx: -1,
        startX: x,
        origStart: 0,
        origEnd: 0,
      };
      setIsDragging(true);
      onSeek(Math.max(0, x / pxPerSec));
    }
  };

  const handleCanvasMouseMove = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    if (dragRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const hit = hitTestWord(
      displayWords,
      e.clientX - rect.left,
      e.clientY - rect.top,
      pxPerSec,
    );
    if (hit.idx >= 0 && (hit.mode === "resize_l" || hit.mode === "resize_r")) {
      setCursorStyle("ew-resize");
    } else if (hit.idx >= 0) {
      setCursorStyle("grab");
    } else {
      setCursorStyle("default");
    }
  };

  const handleAssignedSpeakerChange = (speakerId: string | null) => {
    if (!speakerId || effectiveSelectedIdx < 0) return;
    const updated = project.words.map((w, idx) =>
      idx === effectiveSelectedIdx ? { ...w, speaker_id: speakerId } : { ...w },
    );
    onWordsModified(updated);
  };

  const handleNudgeSelected = (deltaSec: number) => {
    if (effectiveSelectedIdx < 0) return;
    const updated = project.words.map((w) => ({ ...w }));
    const target = updated[effectiveSelectedIdx];
    const dur = wordDuration(target);
    target.start = Math.max(0, target.start + deltaSec);
    target.end = target.start + dur;
    const sorted = [...updated].sort((a, b) => a.start - b.start);
    const newIdx = sorted.indexOf(target);
    if (newIdx >= 0) setSelectedIdx(newIdx);
    onWordsModified(sorted);
  };

  return (
    <div className="sa-timeline-panel flex h-full flex-col gap-2.5 p-1 text-xs text-foreground">
      {/* Toolbar row */}
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          title="Türkçe hece ağırlıkları ve ses enerjisiyle kelimeleri otomatik yerleştir"
          onClick={onAutoAlign}
          className={tlBtnClass}
        >
          <Wand2 size={13} strokeWidth={1.75} aria-hidden="true" />
          {dict.timeline.autoAlign}
        </Button>

        <Toggle
          pressed={tapSyncActive}
          onPressedChange={(pressed) => onToggleTapSync(pressed)}
          className="inline-flex items-center gap-1.5 rounded-[5px] border border-border bg-card px-2.5 py-1 text-xs font-semibold text-foreground hover:bg-secondary cursor-pointer whitespace-nowrap data-[pressed]:border-primary data-[pressed]:bg-primary data-[pressed]:text-primary-foreground"
        >
          <Crosshair size={13} strokeWidth={1.75} aria-hidden="true" />
          {dict.timeline.tapSync}
        </Toggle>

        <Button onClick={onUndoTapSync} className={tlBtnClass}>
          <Undo2 size={13} strokeWidth={1.75} aria-hidden="true" />
          {dict.timeline.undo}
        </Button>

        <Field className="inline-flex items-center gap-1.5">
          <FieldLabel className="text-xs font-medium text-muted-foreground">
            {dict.timeline.syncOffset}
          </FieldLabel>
          <NumberInput
            min={-500}
            max={500}
            step={10}
            value={syncDraft}
            onValueChange={(next) => {
              setSyncDraft(next);
              if (next !== null) {
                onSyncOffsetChange(next);
              }
            }}
            onValueCommit={(next) => {
              const committed = next ?? 0;
              setSyncDraft(committed);
              onSyncOffsetChange(committed);
            }}
              title={dict.timeline.syncOffsetTip}
          >
            <NumberInputGroup className="inline-flex items-center overflow-hidden rounded-[5px] border border-input bg-background">
              <NumberInputDecrement
                aria-label={dict.timeline.decreaseSync}
                className="h-[26px] w-6 cursor-pointer border-r border-border bg-muted text-foreground hover:bg-secondary"
              >
                −
              </NumberInputDecrement>
              <NumberInputControl className="h-[26px] w-14 border-0 bg-transparent text-center font-mono text-xs text-foreground outline-none" />
              <NumberInputIncrement
                aria-label={dict.timeline.increaseSync}
                className="h-[26px] w-6 cursor-pointer border-l border-border bg-muted text-foreground hover:bg-secondary"
              >
                +
              </NumberInputIncrement>
            </NumberInputGroup>
          </NumberInput>
        </Field>

        <div className="flex-1" />

        <Button
          aria-label={dict.timeline.zoomOut}
          onClick={() => setPxPerSec((z) => Math.max(45, z * 0.8))}
          className={`${tlBtnClass} w-7 justify-center px-0`}
        >
          <Minus size={13} strokeWidth={2} aria-hidden="true" />
        </Button>
        <Button
          aria-label={dict.timeline.zoomIn}
          onClick={() => setPxPerSec((z) => Math.min(420, z * 1.25))}
          className={`${tlBtnClass} w-7 justify-center px-0`}
        >
          <Plus size={13} strokeWidth={2} aria-hidden="true" />
        </Button>
      </div>

      {/* Scrollable canvas */}
      <div
        ref={scrollRef}
        onScroll={() => {
          if (programmaticScrollRef.current) {
            programmaticScrollRef.current = false;
            return;
          }
          markUserScrolling();
        }}
        onWheel={() => markUserScrolling()}
        onMouseDown={(e) => {
          if (e.target === scrollRef.current) {
            markUserScrolling();
          }
        }}
        className="flex-1 overflow-x-auto overflow-y-hidden rounded-md border border-border bg-card"
        style={{ minHeight: CANVAS_HEIGHT + 14 }}
      >
        <canvas
          ref={canvasRef}
          aria-label={dict.timeline.canvasAria}
          onMouseDown={handleCanvasMouseDown}
          onMouseMove={handleCanvasMouseMove}
          style={{
            display: "block",
            width: canvasWidth,
            height: CANVAS_HEIGHT,
            cursor: cursorStyle,
          }}
        />
      </div>

      {/* Selected Word Inspector */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-[180px] flex-1 font-mono text-[11.5px] text-foreground">
          {selectedWord
            ? dict.timeline.selectedWord(
                trUpper(effectiveWordDisplay(selectedWord)),
                selectedWord.start.toFixed(2),
                selectedWord.end.toFixed(2),
                Math.round(wordDuration(selectedWord) * 1000),
              )
            : dict.timeline.noSelection}
        </div>

        <span className="text-xs font-medium text-muted-foreground">{dict.timeline.speaker}</span>
        <Select
          items={speakerItems}
          disabled={!selectedWord}
          value={
            selectedWord
              ? selectedWord.speaker_id
              : (project.speakers[0]?.id ?? null)
          }
          onValueChange={handleAssignedSpeakerChange}
        >
          <SelectTrigger
            aria-label={dict.timeline.selectedSpeakerAria}
            className="inline-flex min-w-[130px] cursor-pointer items-center justify-between gap-2 rounded-[5px] border border-input bg-card px-2.5 py-1 text-xs text-foreground disabled:cursor-not-allowed disabled:opacity-50"
          >
            <SelectValue />
            <ChevronDown size={13} strokeWidth={1.75} aria-hidden="true" className="text-muted-foreground" />
          </SelectTrigger>
          <SelectContent className="z-50 rounded-[5px] border border-border bg-popover p-1 text-popover-foreground shadow-lg">
            {speakerItems.map((item) => (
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

        <Button
          disabled={!selectedWord}
          onClick={() => handleNudgeSelected(-0.02)}
          className={tlBtnClass}
        >
          <ChevronLeft size={13} strokeWidth={1.75} aria-hidden="true" />
          -20ms
        </Button>
        <Button
          disabled={!selectedWord}
          onClick={() => handleNudgeSelected(0.02)}
          className={tlBtnClass}
        >
          +20ms
          <ChevronRight size={13} strokeWidth={1.75} aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
