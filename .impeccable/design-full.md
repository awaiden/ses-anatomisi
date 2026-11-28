---
name: Ses Anatomisi Studio
description: Anatomical Lithograph Plate design system for a Turkish vocal-tract studio
colors:
  primary: "#c84323"
  primary-dark: "#e05a38"
  destructive: "#b91c1c"
  archival-bone: "#f3efe6"
  stone-chrome: "#eae4d7"
  paper-card: "#f8f5ee"
  iron-ink: "#1a1917"
  slate-ink: "#575249"
  hairline: "#cfc7b6"
  obsidian-well: "#111214"
  nocturnal-bg: "#141311"
  nocturnal-ink: "#f0ebe1"
typography:
  title:
    fontFamily: "Source Sans 3, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 700
    lineHeight: 1.3
  body:
    fontFamily: "Source Sans 3, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "JetBrains Mono, ui-monospace, monospace"
    fontSize: "0.6875rem"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "0.04em"
rounded:
  sm: "4px"
  md: "5px"
  lg: "6px"
  pill: "999px"
spacing:
  xs: "6px"
  sm: "8px"
  md: "12px"
  lg: "16px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.paper-card}"
    rounded: "{rounded.md}"
    padding: "0 9px"
    height: "28px"
  button-secondary:
    backgroundColor: "{colors.paper-card}"
    textColor: "{colors.iron-ink}"
    rounded: "{rounded.md}"
    padding: "0 9px"
    height: "26px"
  card-surface:
    backgroundColor: "{colors.paper-card}"
    textColor: "{colors.iron-ink}"
    rounded: "{rounded.lg}"
    padding: "12px"
---

# Design System: Ses Anatomisi Studio

## Overview

**Creative North Star: "Anatomical Lithograph Plate"**

Warm archival bone studio chrome frames a recessed obsidian vocal-tract specimen well so the 60 FPS anatomical canvas reads like a backlit plate. A nocturnal dark theme (toggled via next-themes) shifts the bone chrome into smoked charcoal-umber for late-night editing while keeping the stage recessed.

**Key Characteristics:**
- Archival bone and stone chrome paired with an obsidian specimen well
- Single vermilion accent reserved for playback, selection, and primary actions
- Monospace tabular telemetry in the Sagittal Specimen Callout Bar

## Colors

Tokens live in `src/App.css` for light (`:root`) and dark (`.dark`) modes.

### Primary
- **Vermilion Ink** (frontmatter `primary` / `primary-dark`): Play button, active tab indicator, slider fill, checked checkboxes, and HQ MP4 export affordance.

### Neutral
- **Archival Bone & Stone Chrome** (`archival-bone`, `stone-chrome`, `paper-card`): Workspace background, toolbar/tab rails, and elevated panels.
- **Iron & Slate Ink** (`iron-ink`, `slate-ink`): Primary and secondary labels (≥4.5:1 contrast).
- **Obsidian Well** (`obsidian-well`): Recessed chamber framing the Canvas 2D vocal-tract stage.

**The Canvas Separation Rule.** Studio chrome tokens never alter the Canvas 2D export renderer (`src/lib/renderer.ts`) or its export theme presets.

## Typography

**Body Font:** Source Sans 3 (with system sans fallback)
**Label/Mono Font:** JetBrains Mono (with ui-monospace fallback)

**Character:** Workhorse humanist grotesque with full Turkish diacritics paired with tabular monospace for timecodes, IPA, F1/F2 Hz, SPS, and sync offsets.

### Hierarchy
- **Title** (700, 14px, 1.3): Panel headings and dialog titles.
- **Body** (400–600, 13px, 1.45): Controls, lyrics editor, and settings rows.
- **Label** (600, 11px, 0.04em): Toolbar lockup, mode badge, specimen bar telemetry, and status bar metadata.

## Layout

100vh desktop split shell (`src/App.tsx`): 40px top toolbar, resizable 45/55 horizontal workspace (specimen bar + stage well + transport bar left; 3-tabbed inspector right), and 26px bottom status bar.

## Elevation & Depth

Tonal layering and 1px archival hairlines carry hierarchy at rest; soft offset shadows appear only on floating popovers, dialogs, toasts, and the recessed stage frame.

## Shapes

Crisp 5px controls (`--ui-radius`), 6px panel cards, 1px hairline borders, and pill badges for live mode and speaker selectors.

## Components

### Buttons
- **Shape:** Subtle rounded rectangle (5px radius).
- **Primary:** Vermilion fill with warm paper ink for Play and primary sync actions.
- **Secondary:** Archival paper surface with 1px hairline border; darkens to warm stone on hover.

### Cards / Containers
- **Corner Style:** 6px radius with 1px hairline border and 12px internal padding on elevated paper.

### Inputs / Fields
- **Style:** Parchment input fill (`--studio-input-bg`), 1px border, 5px radius, 2px vermilion focus-visible ring.

### Navigation
- **Tabs:** Flush archival hairline tab bar with 2px vermilion active indicator.

### Sagittal Specimen Callout Bar
- **Signature Component:** Dark obsidian-tinted monospace telemetry bar above the stage well showing live IPA, articulation manner, F1/F2 Hz, SPS, and aspect ratio.

## Do's and Don'ts

### Do:
- **Do** use Lucide monochrome stroke icons (14px, 1.75 stroke) instead of emoji glyphs.
- **Do** preserve accessible labels and keyboard shortcuts across all studio controls.

### Don't:
- **Don't** introduce hardcoded dark-navy hex values in component inline styles; always use `--ui-*` tokens or Tailwind theme utilities.
- **Don't** modify `src/lib/renderer.ts` export themes when styling studio chrome.
