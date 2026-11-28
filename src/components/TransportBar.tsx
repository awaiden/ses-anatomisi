import { type CSSProperties, useEffect, useRef, useState } from "react";
import { Button } from "@ui-sdk/react/button";
import { Meter, MeterIndicator, MeterTrack } from "@ui-sdk/react/meter";
import {
  type ListData,
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import {
  Slider,
  SliderControl,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
} from "@ui-sdk/react/slider";
import { Toggle } from "@ui-sdk/react/toggle";
import {
  Camera,
  CircleDot,
  Crosshair,
  Disc,
  Film,
  Mic,
  Pause,
  Play,
  SkipBack,
  Square,
} from "lucide-react";
import { useDialex, useDictionary } from "dialexjs/react";
import { trUpper } from "../lib/phonetics";
import studioDict from "../studio.content";
import type { Speaker } from "../types/studio";

function useTransportDict() {
  try {
    return useDictionary<"studio", (typeof studioDict)["dictionary"]["tr"]>("studio");
  } catch {
    return studioDict.dictionary.tr;
  }
}

function useTransportLocale() {
  try {
    return useDialex().locale;
  } catch {
    return "tr";
  }
}

export interface TransportBarProps {
  isPlaying: boolean;
  currentTime: number;
  durationSec: number;
  playbackSpeed?: number;
  isRecordingVideo: boolean;
  recordingElapsedSec?: number;
  micActive: boolean;
  micWavRecording: boolean;
  vuLevel: number;
  tapSyncActive: boolean;
  speakers: Speaker[];
  activeSpeakerId: string;
  onRewind: () => void;
  onTogglePlayPause: () => void;
  onStop: () => void;
  onSeek: (timeSec: number) => void;
  onSpeedChange: (speed: number) => void;
  onToggleVideoRecording: (pressed: boolean) => void;
  onToggleMic: (pressed: boolean) => void;
  onToggleMicWav: (pressed: boolean) => void;
  onToggleTapSync: (pressed: boolean) => void;
  onScreenshot: () => void;
  onExportMp4: () => void;
  onSelectSpeaker: (speakerId: string) => void;
  className?: string;
}

const SPEED_OPTIONS: ReadonlyArray<{ value: string; label: string; rate: number }> = [
  { value: "0.25", label: "0.25x", rate: 0.25 },
  { value: "0.5", label: "0.50x", rate: 0.5 },
  { value: "0.75", label: "0.75x", rate: 0.75 },
  { value: "1", label: "1.00x", rate: 1.0 },
  { value: "1.25", label: "1.25x", rate: 1.25 },
];

const SPEED_ITEMS: ListData<string> = SPEED_OPTIONS.map((opt) => ({
  value: opt.value,
  label: opt.label,
}));

function speedToOptionValue(speed: number): string {
  const match = SPEED_OPTIONS.find((opt) => Math.abs(opt.rate - speed) < 0.01);
  return match ? match.value : "1";
}

function formatTime(sec: number): string {
  const safe = Number.isFinite(sec) ? Math.max(0, sec) : 0;
  const totalTenths = Math.round(safe * 10);
  const mins = Math.floor(totalTenths / 600);
  const remTenths = totalTenths % 600;
  const wholeSecs = Math.floor(remTenths / 10);
  const tenth = remTenths % 10;
  return `${String(mins).padStart(2, "0")}:${String(wholeSecs).padStart(2, "0")}.${tenth}`;
}

export function TransportBar({
  isPlaying,
  currentTime,
  durationSec,
  playbackSpeed = 1.0,
  isRecordingVideo,
  recordingElapsedSec = 0,
  micActive,
  micWavRecording,
  vuLevel,
  tapSyncActive,
  speakers,
  activeSpeakerId,
  onRewind,
  onTogglePlayPause,
  onStop,
  onSeek,
  onSpeedChange,
  onToggleVideoRecording,
  onToggleMic,
  onToggleMicWav,
  onToggleTapSync,
  onScreenshot,
  onExportMp4,
  onSelectSpeaker,
  className,
}: TransportBarProps) {
  const dict = useTransportDict();
  const locale = useTransportLocale();
  const seekingRef = useRef(false);
  const [seeking, setSeeking] = useState(false);
  const [seekPreview, setSeekPreview] = useState(0);

  const safeDuration = Math.max(0.1, Number.isFinite(durationSec) ? durationSec : 0.1);
  const clampedCurrent = Math.max(
    0,
    Math.min(safeDuration, Number.isFinite(currentTime) ? currentTime : 0),
  );
  const displayTime = seeking
    ? Math.max(0, Math.min(safeDuration, seekPreview))
    : clampedCurrent;

  // Fallback release if pointer returns to exact drag start (where Slider skips onValueCommit).
  useEffect(() => {
    if (!seeking || typeof window === "undefined") {
      return;
    }
    const releaseOnPointerEnd = () => {
      if (seekingRef.current) {
        seekingRef.current = false;
        setSeeking(false);
      }
    };
    window.addEventListener("pointerup", releaseOnPointerEnd, { passive: true });
    window.addEventListener("pointercancel", releaseOnPointerEnd, { passive: true });
    return () => {
      window.removeEventListener("pointerup", releaseOnPointerEnd);
      window.removeEventListener("pointercancel", releaseOnPointerEnd);
    };
  }, [seeking]);

  const handleSeekChange = (val: number) => {
    seekingRef.current = true;
    setSeeking(true);
    setSeekPreview(val);
    onSeek(val);
  };

  const handleSeekCommit = (val: number) => {
    seekingRef.current = false;
    setSeeking(false);
    setSeekPreview(val);
    onSeek(val);
  };

  const vuPercent = Math.round(
    Math.max(0, Math.min(1, Number.isFinite(vuLevel) ? vuLevel : 0)) * 100,
  );
  const selectedSpeed = speedToOptionValue(playbackSpeed);

  return (
    <div
      className={className ? `transport-bar ${className}` : "transport-bar"}
      data-slot="transport-bar"
    >
      <div className="transport-row transport-seek-row" data-slot="transport-seek-row">
        <span className="transport-time-label" data-slot="transport-time-label">
          {`${formatTime(displayTime)} / ${formatTime(safeDuration)}`}
        </span>
        <Slider
          className="transport-seek-slider"
          min={0}
          max={safeDuration}
          step={0.05}
          value={displayTime}
          onValueChange={handleSeekChange}
          onValueCommit={handleSeekCommit}
        >
          <SliderControl className="transport-seek-control">
            <SliderTrack className="transport-seek-track">
              <SliderIndicator className="transport-seek-indicator" />
              <SliderThumb className="transport-seek-thumb" aria-label={dict.transport.seekPosition} />
            </SliderTrack>
          </SliderControl>
        </Slider>
        <Select
          items={SPEED_ITEMS}
          value={selectedSpeed}
          onValueChange={(val) => {
            if (!val) return;
            const parsed = Number(val);
            if (Number.isFinite(parsed)) {
              onSpeedChange(parsed);
            }
          }}
        >
          <SelectTrigger
            className="transport-speed-trigger"
            aria-label={dict.transport.playbackSpeed}
            title={dict.transport.speedTitle}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="transport-speed-content">
            {SPEED_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value} label={opt.label}>
                {opt.label}
                <SelectItemIndicator />
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="transport-row transport-controls-row" data-slot="transport-controls-row">
        <Button
          className="transport-btn transport-btn-icon"
          aria-label={dict.transport.rewind}
          title={dict.transport.rewindTitle}
          onClick={onRewind}
        >
          <SkipBack size={14} strokeWidth={1.75} aria-hidden="true" />
        </Button>
        <Button
          className="transport-btn transport-btn-play"
          aria-label={isPlaying ? dict.transport.pauseAria : dict.transport.playAria}
          title={dict.transport.playPauseTitle}
          onClick={onTogglePlayPause}
        >
          {isPlaying ? (
            <>
              <Pause size={13} strokeWidth={2} aria-hidden="true" />
              {dict.transport.pause}
            </>
          ) : (
            <>
              <Play size={13} strokeWidth={2} aria-hidden="true" />
              {dict.transport.play}
            </>
          )}
        </Button>
        <Button
          className="transport-btn transport-btn-icon"
          aria-label={dict.transport.stop}
          title={dict.transport.stopTitle}
          onClick={onStop}
        >
          <Square size={13} strokeWidth={1.75} aria-hidden="true" />
        </Button>
        <Toggle
          className="transport-toggle transport-toggle-rec"
          pressed={isRecordingVideo}
          onPressedChange={onToggleVideoRecording}
          title={dict.transport.recordTitle}
        >
          <CircleDot size={14} strokeWidth={1.75} aria-hidden="true" />
          {isRecordingVideo
            ? dict.transport.stopRecord(formatTime(recordingElapsedSec))
            : dict.transport.recordVideo}
        </Toggle>
        <Toggle
          className="transport-toggle transport-toggle-mic"
          pressed={micActive}
          onPressedChange={onToggleMic}
          title={dict.transport.liveMicTitle}
        >
          <Mic size={14} strokeWidth={1.75} aria-hidden="true" />
          {dict.transport.liveMic}
        </Toggle>
        <Toggle
          className="transport-toggle transport-toggle-wav"
          pressed={micWavRecording}
          disabled={!micActive}
          onPressedChange={onToggleMicWav}
          title={dict.transport.wavTitle}
        >
          <Disc size={14} strokeWidth={1.75} aria-hidden="true" />
          {micWavRecording ? dict.transport.wavStop : dict.transport.wavRecord}
        </Toggle>
        <Meter
          className="transport-vu-meter"
          aria-label={dict.transport.micLevel}
          value={vuPercent}
          min={0}
          max={100}
        >
          <MeterTrack className="transport-vu-track">
            <MeterIndicator className="transport-vu-indicator" />
          </MeterTrack>
        </Meter>
        <div className="transport-row-spacer" aria-hidden="true" />
        <Toggle
          className="transport-toggle transport-toggle-tapsync"
          pressed={tapSyncActive}
          onPressedChange={onToggleTapSync}
          title={dict.transport.tapSyncTitle}
        >
          <Crosshair size={14} strokeWidth={1.75} aria-hidden="true" />
          {tapSyncActive ? dict.transport.tapSyncStop : dict.transport.tapSync}
        </Toggle>
        <Button
          className="transport-btn transport-btn-shot"
          title={dict.transport.screenshotTitle}
          onClick={onScreenshot}
        >
          <Camera size={14} strokeWidth={1.75} aria-hidden="true" />
          {dict.transport.screenshot}
        </Button>
        <Button
          className="transport-btn transport-btn-export"
          data-variant="solid"
          aria-label={dict.transport.exportMp4Aria}
          title={dict.transport.exportTitle}
          onClick={onExportMp4}
        >
          <Film size={14} strokeWidth={1.75} aria-hidden="true" />
          {dict.transport.exportMp4}
        </Button>
      </div>

      <div
        className="transport-row transport-speaker-row"
        data-slot="transport-speaker-row"
        role="group"
        aria-label={dict.transport.activeSpeakerGroupAria}
      >
        <span className="transport-speaker-label">{dict.transport.activeSpeaker}</span>
        {speakers.slice(0, 4).map((spk, idx) => (
          <Toggle
            key={spk.id}
            className="transport-speaker-pill"
            pressed={spk.id === activeSpeakerId}
            onPressedChange={() => onSelectSpeaker(spk.id)}
            style={{ "--spk-color": spk.color } as CSSProperties}
          >
            {`[${idx + 1}] ${locale === "en" ? spk.name.toUpperCase() : trUpper(spk.name)}`}
          </Toggle>
        ))}
      </div>
    </div>
  );
}
