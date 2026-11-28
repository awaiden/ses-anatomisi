# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Short-form music and rap content creators producing Turkish vocal-tract videos for Reels, Shorts, and TikTok.

## Product Purpose

Turn Turkish songs, vocal recordings, and live microphone input into 60 FPS phonetic vocal-tract articulation videos—visualizing jaw, lip, tongue (tip/blade/body), velum, and glottis motion synchronized with lyrics and audio—and export publication-ready MP4 videos and PNG frames.

## Positioning

A local-first desktop studio combining real-time 60 FPS Turkish phonetic vocal-tract articulation animation with automated lyrics/Whisper Flow alignment, interactive timeline and Tap-Sync editing, and native 9:16, 16:9, and 1:1 HQ MP4 export.

## Operating Context

- Desktop studio window (Tauri v2, default 1380×880, minimum 960×640, drag-and-drop media supported).
- End-to-end creator workflow: load local audio/video (`.mp3`, `.wav`, `.flac`, `.ogg`, `.m4a`, `.mp4`, `.webm`, `.opus`, `.aac`), search/download/trim from YouTube, or capture live microphone DSP/WAV -> pull synced lyrics from LRCLIB or align via Whisper Flow -> refine word timing on the interactive timeline, with global `ms` sync offset, or rhythm Tap-Sync (`T`) -> assign multi-speaker colors/focus (`[SPEAKER]`) and optional censored display text (`word|DISPLAY`) -> record live MP4 (`R`), export offline HQ MP4 (`Ctrl+E`), or capture a full-resolution PNG frame (`F12`).
- Keyboard-driven controls outside text/number inputs: `Space` (play/pause), `S` (stop), `Home` (rewind), `←`/`→` (`2.0s`, `Shift` `0.25s`), `R` (live MP4 record), `M` (live mic), `Ctrl+E`/`Cmd+E` (HQ offline MP4 export), `T` (Tap-Sync), `1`–`4`/`Tab` (speaker select/cycle), `F12` (PNG snapshot).

## Capabilities and Constraints

- **Confirmed constraints:** Desktop-only Tauri v2 application (web-rendered UI) with local-first, offline FFmpeg and Whisper processing; no cloud backend or user accounts.
- **Current codebase architecture:** React 19 + TypeScript + Vite frontend using `@ui-sdk/react` primitives and a 60 FPS Canvas 2D renderer; Rust/Tauri backend handling FFmpeg audio decoding/video encoding and Whisper alignment; Turkish UI (`lang="tr"`) and Turkish phonetic articulation model with IPA badge, F1/F2 formant chart, airflow particles, waveform bar, and SPS graph.
- **Open / undecided:** Public distribution vs. personal licensing/packaging terms, multilingual UI support beyond Turkish, and formal accessibility compliance targets.

## Brand Commitments

- Product name: **Ses Anatomisi Studio** (bundle identifier `com.awaiden.soundaffectstudio`).
- Primary UI language: Turkish (`lang="tr"`).
- No additional binding visual or brand-asset commitments were set during init.

## Evidence on Hand

- Working application codebase and built-in demo project in the repository (`README.md`, `src/App.tsx`, `src/types/studio.ts`, `src-tauri/tauri.conf.json`).
- No external testimonials, case studies, benchmarks, or press assets are on hand; future work must not fabricate them.

## Product Principles

- **Local-first and offline-capable:** Keep audio analysis, Whisper alignment, and FFmpeg video export local without cloud dependencies or account gates.
- **Phonetic fidelity over visual shortcuts:** Articulate actual spoken Turkish phonemes accurately even when on-screen captions use censored display text (`word|DISPLAY`).
- **Fast audio-to-export creator loop:** Minimize friction from ingesting a track to exporting clean 9:16, 16:9, or 1:1 MP4s.
- **Keyboard-first studio ergonomics:** Keep playback, Tap-Sync, speaker switching, recording, and export fast and reachable without hunting through menus.
