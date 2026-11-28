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

<!-- impeccable:design-map -->
Name: Ses Anatomisi Studio
Colors: primary: primary #c84323; neutral: archival-bone #f3efe6; neutral: obsidian-well #111214
Fonts: Source Sans 3 (title, body); JetBrains Mono (label)
Spacing: xs 6px, sm 8px, md 12px, lg 16px
Radius: sm 4px, md 5px, lg 6px, pill 999px
North Star: "Anatomical Lithograph Plate"
Rules:
- The Canvas Separation Rule. Studio chrome tokens never alter the Canvas 2D export renderer (`src/lib/renderer.ts`) or its export theme presets.
Don't:
- Don't introduce hardcoded dark-navy hex values in component inline styles; always use `--ui-*` tokens or Tailwind theme utilities.
- Don't modify `src/lib/renderer.ts` export themes when styling studio chrome.
Do:
- Do use Lucide monochrome stroke icons (14px, 1.75 stroke) instead of emoji glyphs.
- Do preserve accessible labels and keyboard shortcuts across all studio controls.
Map: src/App.css
Map: src/lib/renderer.ts
Map: src/App.tsx
Full: .impeccable/design-full.md (read a section when you need its detail)
