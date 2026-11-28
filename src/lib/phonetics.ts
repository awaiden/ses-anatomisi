import {
  type ArticulatoryFrame,
  type MusicLanguage,
  type Speaker,
  type WordEvent,
  createDefaultFrame,
} from "../types/studio";

const STYLIZED_LATIN_MAP: Record<string, string> = {
  "ᴀ": "a",
  "ʙ": "b",
  "ᴄ": "c",
  "ᴅ": "d",
  "ᴇ": "e",
  "ꜰ": "f",
  "ɢ": "g",
  "ɡ": "g",
  "ʜ": "h",
  "ɪ": "ı",
  "ᴊ": "j",
  "ᴋ": "k",
  "ʟ": "l",
  "Ɩ": "l",
  "ᴍ": "m",
  "ɴ": "n",
  "ᴏ": "o",
  "ᴘ": "p",
  "ʀ": "r",
  "ꜱ": "s",
  "ᴛ": "t",
  "ᴜ": "u",
  "ᴠ": "v",
  "ᴡ": "w",
  "ʏ": "y",
  "ᴢ": "z",
};

const STYLIZED_RE = /[ᴀʙᴄᴅᴇꜰɢɡʜɪᴊᴋʟƖᴍɴᴏᴘʀꜱᴛᴜᴠᴡʏᴢ]/g;

export const TURKISH_VOWELS = new Set([
  "a",
  "e",
  "ı",
  "i",
  "o",
  "ö",
  "u",
  "ü",
  "â",
  "î",
  "û",
]);

export const FRONT_VOWELS = new Set(["e", "i", "ö", "ü", "î", "û"]);

const STRIP_EDGE_RE = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;
const IS_LETTER_RE = /\p{L}/u;
const IS_ALNUM_RE = /[\p{L}\p{N}]/u;
const SPEAKER_BRACKET_RE = /^\s*\[([^\[\]]+)\]\s*:?\s*(.*)$/;
const SPEAKER_COLON_RE = /^\s*([A-ZÇĞIİÖŞÜ0-9 _.-]{2,28}):\s*(.*)$/;
const LRC_LINE_TAG_RE = /\[\d+:\d+(?:[.,]\d+)?\]|<\d+:\d+(?:[.,]\d+)?>/g;
const LEADING_TIME_RE = /^\s*[[<(]?\s*\d{1,3}:\d{1,2}(?:[:.,]\d{1,3})?\s*[\]>)]?\s*/;
const TIME_LABEL_RE = /^\s*\d{1,3}(?::\d{1,2}){1,2}(?:[.,]\d{1,3})?\s*$/;
const SECTION_LABEL_RE =
  /^\s*(intro|outro|verse|chorus|pre[- ]?chorus|post[- ]?chorus|hook|bridge|refrain|interlude|instrumental|enstr[üu]mantal|music|m[üu]zik|beat|skit|solo|sample|scratch|applause|nakarat|k[öo]pr[üu]|koro|k[ıi]ta|b[öo]l[üu]m|giri[şs]|[çc][ıi]k[ıi][şs]|biti[şs]|sav|d[öo]rtl[üu]k|part|x\d+|\d+x)(\s*[-–—:]?\s*\d*)?\s*$/i;

/** Timestamps, section markers like `[Nakarat]`, and long lyric lines are never speaker names. */
export function isNonSpeakerLabel(label: string): boolean {
  const trimmed = label.trim();
  if (
    !trimmed ||
    trimmed.length > 28 ||
    trimmed.split(/\s+/).length > 3 ||
    !IS_LETTER_RE.test(trimmed)
  ) {
    return true;
  }
  return TIME_LABEL_RE.test(trimmed) || SECTION_LABEL_RE.test(trimmed);
}
const LRC_META_TAG_RE =
  /^\s*\[(?:ar|ti|al|au|by|offset|length|re|ve|id)\s*:.*\]\s*$/i;

export function cloneFrame(f: ArticulatoryFrame): ArticulatoryFrame {
  return { ...f };
}

export function lerpFrame(
  src: ArticulatoryFrame,
  target: ArticulatoryFrame,
  alpha: number,
): ArticulatoryFrame {
  const t = Math.max(0.0, Math.min(1.0, alpha));
  const inv = 1.0 - t;
  const chosen = t >= 0.5 ? target : src;
  return {
    jaw_open: src.jaw_open * inv + target.jaw_open * t,
    lip_close: src.lip_close * inv + target.lip_close * t,
    lip_round: src.lip_round * inv + target.lip_round * t,
    lip_dental: src.lip_dental * inv + target.lip_dental * t,
    tongue_tip_x: src.tongue_tip_x * inv + target.tongue_tip_x * t,
    tongue_tip_y: src.tongue_tip_y * inv + target.tongue_tip_y * t,
    tongue_blade_y: src.tongue_blade_y * inv + target.tongue_blade_y * t,
    tongue_body_x: src.tongue_body_x * inv + target.tongue_body_x * t,
    tongue_body_y: src.tongue_body_y * inv + target.tongue_body_y * t,
    velum_open: src.velum_open * inv + target.velum_open * t,
    voicing: src.voicing * inv + target.voicing * t,
    constriction: src.constriction * inv + target.constriction * t,
    constriction_place:
      src.constriction_place * inv + target.constriction_place * t,
    energy: src.energy * inv + target.energy * t,
    ipa: chosen.ipa,
    turkish_char: chosen.turkish_char,
    manner_label: chosen.manner_label,
    place_label: chosen.place_label,
    f1_hz: src.f1_hz * inv + target.f1_hz * t,
    f2_hz: src.f2_hz * inv + target.f2_hz * t,
  };
}

/** Normalize stylized Unicode small-caps and IPA homoglyphs back to standard letters. */
export function normalizeStylizedText(text: string): string {
  return text.replace(STYLIZED_RE, (ch) => STYLIZED_LATIN_MAP[ch] ?? ch);
}

/** Locale-safe Turkish lowercase conversion preserving I->ı and İ->i. */
export function trLower(text: string): string {
  const cleaned = normalizeStylizedText(text)
    .replace(/i\u0307/g, "i")
    .replace(/I\u0307/g, "i");
  return cleaned.replace(/I/g, "ı").replace(/İ/g, "i").toLowerCase();
}

/** Locale-safe Turkish uppercase conversion preserving i->İ and ı->I. */
export function trUpper(text: string): string {
  return normalizeStylizedText(text)
    .replace(/i/g, "İ")
    .replace(/ı/g, "I")
    .toUpperCase();
}

export function upperForLanguage(
  text: string,
  language: MusicLanguage = "tr",
): string {
  if (language === "en") {
    return normalizeStylizedText(text).toUpperCase();
  }
  if (language === "auto") {
    return /[çğıöşüÇĞİÖŞÜ]/.test(text)
      ? trUpper(text)
      : normalizeStylizedText(text).toUpperCase();
  }
  return trUpper(text);
}

function cleanPhoneticCore(word: string): string {
  const lowered = trLower(word.trim());
  return lowered.replace(STRIP_EDGE_RE, "");
}

function syllabifySimpleToken(token: string): string[] {
  let letters = "";
  for (const ch of token) {
    if (IS_LETTER_RE.test(ch)) {
      letters += ch;
    }
  }
  if (!letters) {
    return IS_ALNUM_RE.test(token) ? [token] : [];
  }

  const chars = [...letters];
  const vowelIndices: number[] = [];
  for (let i = 0; i < chars.length; i++) {
    if (TURKISH_VOWELS.has(chars[i])) {
      vowelIndices.push(i);
    }
  }
  if (vowelIndices.length <= 1) {
    return [letters];
  }

  const syllables: string[] = [];
  let start = 0;
  for (let idx = 0; idx < vowelIndices.length - 1; idx++) {
    const v1 = vowelIndices[idx];
    const v2 = vowelIndices[idx + 1];
    const consonantsBetween = v2 - v1 - 1;
    // Standard TDK rule: between two vowels, the last consonant starts the next syllable
    const splitAt = consonantsBetween === 0 ? v2 : v2 - 1;
    const seg = chars.slice(start, splitAt).join("");
    if (seg) {
      syllables.push(seg);
    }
    start = splitAt;
  }
  const tail = chars.slice(start).join("");
  if (tail) {
    syllables.push(tail);
  }
  return syllables;
}

/** Split a Turkish word into phonetic syllables. */
export function syllabifyTurkish(word: string): string[] {
  const core = cleanPhoneticCore(word);
  if (!core) {
    return [];
  }

  const parts = core.split(/-+/).filter(Boolean);
  const allSyllables: string[] = [];
  for (const part of parts) {
    const subparts = part.split("'").filter(Boolean);
    for (const sub of subparts) {
      const subSylls = syllabifySimpleToken(sub);
      if (
        subSylls.length > 0 &&
        allSyllables.length > 0 &&
        ![...subSylls[0]].some((ch) => TURKISH_VOWELS.has(ch))
      ) {
        allSyllables[allSyllables.length - 1] += subSylls[0];
        for (let i = 1; i < subSylls.length; i++) {
          allSyllables.push(subSylls[i]);
        }
      } else {
        for (const s of subSylls) {
          allSyllables.push(s);
        }
      }
    }
  }
  return allSyllables;
}

/** Count phonetic syllables in a word (Turkish or English). */
export function countSyllables(
  word: string,
  language: MusicLanguage = "tr",
): number {
  if (language === "en") {
    let clean = word.toLowerCase().replace(/[^a-z]/g, "");
    if (!clean) {
      return 0;
    }
    if (clean.length > 3 && clean.endsWith("e")) {
      const isConsonantLe =
        clean.endsWith("le") && !/[aeiouy]/.test(clean[clean.length - 3] ?? "");
      if (!isConsonantLe) {
        clean = clean.slice(0, -1);
      }
    }
    const groups = clean.match(/[aeiouy]+/g);
    return Math.max(1, groups ? groups.length : 0);
  }
  return syllabifyTurkish(word).length;
}

export interface PhonemeSpec {
  frame: ArticulatoryFrame;
  rel_duration: number;
  is_vowel: boolean;
}

interface TargetParams {
  jaw: number;
  lip_close: number;
  lip_round: number;
  lip_dental: number;
  tip_x: number;
  tip_y: number;
  blade_y: number;
  body_x: number;
  body_y: number;
  velum: number;
  voicing: number;
  constriction: number;
  constriction_place: number;
  energy: number;
  f1: number;
  f2: number;
  rel_dur: number;
  is_vowel?: boolean;
}

function makeTarget(
  ch: string,
  ipa: string,
  manner: string,
  place: string,
  p: TargetParams,
): PhonemeSpec {
  return {
    frame: {
      jaw_open: p.jaw,
      lip_close: p.lip_close,
      lip_round: p.lip_round,
      lip_dental: p.lip_dental,
      tongue_tip_x: p.tip_x,
      tongue_tip_y: p.tip_y,
      tongue_blade_y: p.blade_y,
      tongue_body_x: p.body_x,
      tongue_body_y: p.body_y,
      velum_open: p.velum,
      voicing: p.voicing,
      constriction: p.constriction,
      constriction_place: p.constriction_place,
      energy: p.energy,
      ipa,
      turkish_char: ch,
      manner_label: manner,
      place_label: place,
      f1_hz: p.f1,
      f2_hz: p.f2,
    },
    rel_duration: p.rel_dur,
    is_vowel: Boolean(p.is_vowel),
  };
}

export const TURKISH_PHONEME_TABLE: Record<string, PhonemeSpec> = {
  // Vowels (8 core Turkish vowels + circumflex variants)
  a: makeTarget("a", "ɑ", "Açık Ünlü", "Arka", {
    jaw: 0.88, lip_close: 0.0, lip_round: 0.05, lip_dental: 0.0,
    tip_x: 0.35, tip_y: 0.08, blade_y: 0.14, body_x: 0.22, body_y: 0.14,
    velum: 0.04, voicing: 1.0, constriction: 0.05, constriction_place: 0.70, energy: 0.95,
    f1: 760.0, f2: 1180.0, rel_dur: 1.65, is_vowel: true,
  }),
  e: makeTarget("e", "e", "Orta Ünlü", "Ön", {
    jaw: 0.55, lip_close: 0.0, lip_round: 0.0, lip_dental: 0.0,
    tip_x: 0.68, tip_y: 0.36, blade_y: 0.58, body_x: 0.78, body_y: 0.56,
    velum: 0.02, voicing: 1.0, constriction: 0.08, constriction_place: 0.45, energy: 0.90,
    f1: 500.0, f2: 1950.0, rel_dur: 1.55, is_vowel: true,
  }),
  "ı": makeTarget("ı", "ɯ", "Kapalı Ünlü", "Arka Düz", {
    jaw: 0.24, lip_close: 0.05, lip_round: 0.0, lip_dental: 0.0,
    tip_x: 0.36, tip_y: 0.26, blade_y: 0.38, body_x: 0.24, body_y: 0.74,
    velum: 0.0, voicing: 1.0, constriction: 0.18, constriction_place: 0.72, energy: 0.82,
    f1: 360.0, f2: 1280.0, rel_dur: 1.45, is_vowel: true,
  }),
  i: makeTarget("i", "i", "Kapalı Ünlü", "Ön Düz", {
    jaw: 0.22, lip_close: 0.05, lip_round: 0.0, lip_dental: 0.0,
    tip_x: 0.76, tip_y: 0.55, blade_y: 0.82, body_x: 0.92, body_y: 0.84,
    velum: 0.0, voicing: 1.0, constriction: 0.18, constriction_place: 0.48, energy: 0.86,
    f1: 290.0, f2: 2320.0, rel_dur: 1.50, is_vowel: true,
  }),
  o: makeTarget("o", "o", "Orta Ünlü", "Arka Yuvarlak", {
    jaw: 0.48, lip_close: 0.18, lip_round: 0.84, lip_dental: 0.0,
    tip_x: 0.28, tip_y: 0.16, blade_y: 0.24, body_x: 0.18, body_y: 0.52,
    velum: 0.02, voicing: 1.0, constriction: 0.14, constriction_place: 0.74, energy: 0.88,
    f1: 480.0, f2: 920.0, rel_dur: 1.60, is_vowel: true,
  }),
  "ö": makeTarget("ö", "ø", "Orta Ünlü", "Ön Yuvarlak", {
    jaw: 0.46, lip_close: 0.16, lip_round: 0.78, lip_dental: 0.0,
    tip_x: 0.66, tip_y: 0.36, blade_y: 0.58, body_x: 0.76, body_y: 0.56,
    velum: 0.02, voicing: 1.0, constriction: 0.14, constriction_place: 0.46, energy: 0.88,
    f1: 460.0, f2: 1620.0, rel_dur: 1.55, is_vowel: true,
  }),
  u: makeTarget("u", "u", "Kapalı Ünlü", "Arka Yuvarlak", {
    jaw: 0.24, lip_close: 0.26, lip_round: 0.96, lip_dental: 0.0,
    tip_x: 0.24, tip_y: 0.22, blade_y: 0.32, body_x: 0.16, body_y: 0.80,
    velum: 0.0, voicing: 1.0, constriction: 0.22, constriction_place: 0.76, energy: 0.84,
    f1: 320.0, f2: 820.0, rel_dur: 1.50, is_vowel: true,
  }),
  "ü": makeTarget("ü", "y", "Kapalı Ünlü", "Ön Yuvarlak", {
    jaw: 0.22, lip_close: 0.24, lip_round: 0.92, lip_dental: 0.0,
    tip_x: 0.74, tip_y: 0.54, blade_y: 0.80, body_x: 0.90, body_y: 0.84,
    velum: 0.0, voicing: 1.0, constriction: 0.22, constriction_place: 0.48, energy: 0.85,
    f1: 295.0, f2: 1880.0, rel_dur: 1.50, is_vowel: true,
  }),
  // Plosives
  p: makeTarget("p", "p", "Ötümsüz Patlamalı", "Çift Dudak", {
    jaw: 0.04, lip_close: 1.0, lip_round: 0.05, lip_dental: 0.0,
    tip_x: 0.45, tip_y: 0.24, blade_y: 0.30, body_x: 0.46, body_y: 0.34,
    velum: 0.0, voicing: 0.0, constriction: 1.0, constriction_place: 0.02, energy: 0.72,
    f1: 320.0, f2: 1100.0, rel_dur: 0.85,
  }),
  b: makeTarget("b", "b", "Ötümlü Patlamalı", "Çift Dudak", {
    jaw: 0.05, lip_close: 1.0, lip_round: 0.05, lip_dental: 0.0,
    tip_x: 0.45, tip_y: 0.24, blade_y: 0.30, body_x: 0.46, body_y: 0.34,
    velum: 0.0, voicing: 1.0, constriction: 1.0, constriction_place: 0.02, energy: 0.78,
    f1: 320.0, f2: 1150.0, rel_dur: 0.88,
  }),
  t: makeTarget("t", "t", "Ötümsüz Patlamalı", "Diş-Diş Eti", {
    jaw: 0.14, lip_close: 0.0, lip_round: 0.0, lip_dental: 0.0,
    tip_x: 0.96, tip_y: 0.98, blade_y: 0.74, body_x: 0.58, body_y: 0.46,
    velum: 0.0, voicing: 0.0, constriction: 1.0, constriction_place: 0.22, energy: 0.74,
    f1: 340.0, f2: 1750.0, rel_dur: 0.85,
  }),
  d: makeTarget("d", "d", "Ötümlü Patlamalı", "Diş-Diş Eti", {
    jaw: 0.15, lip_close: 0.0, lip_round: 0.0, lip_dental: 0.0,
    tip_x: 0.95, tip_y: 0.98, blade_y: 0.74, body_x: 0.58, body_y: 0.46,
    velum: 0.0, voicing: 1.0, constriction: 1.0, constriction_place: 0.22, energy: 0.80,
    f1: 340.0, f2: 1750.0, rel_dur: 0.88,
  }),
  k: makeTarget("k", "k", "Ötümsüz Patlamalı", "Art Damak", {
    jaw: 0.24, lip_close: 0.0, lip_round: 0.0, lip_dental: 0.0,
    tip_x: 0.32, tip_y: 0.18, blade_y: 0.42, body_x: 0.20, body_y: 0.98,
    velum: 0.0, voicing: 0.0, constriction: 1.0, constriction_place: 0.78, energy: 0.76,
    f1: 350.0, f2: 1450.0, rel_dur: 0.90,
  }),
  g: makeTarget("g", "ɡ", "Ötümlü Patlamalı", "Art Damak", {
    jaw: 0.24, lip_close: 0.0, lip_round: 0.0, lip_dental: 0.0,
    tip_x: 0.32, tip_y: 0.18, blade_y: 0.42, body_x: 0.20, body_y: 0.98,
    velum: 0.0, voicing: 1.0, constriction: 1.0, constriction_place: 0.78, energy: 0.82,
    f1: 350.0, f2: 1450.0, rel_dur: 0.92,
  }),
  // Affricates
  "ç": makeTarget("ç", "tʃ", "Ötümsüz Patlamalı-Sürtünmeli", "Ön Damak", {
    jaw: 0.18, lip_close: 0.05, lip_round: 0.36, lip_dental: 0.0,
    tip_x: 0.82, tip_y: 0.88, blade_y: 0.94, body_x: 0.72, body_y: 0.68,
    velum: 0.0, voicing: 0.0, constriction: 0.94, constriction_place: 0.38, energy: 0.80,
    f1: 360.0, f2: 1980.0, rel_dur: 1.05,
  }),
  c: makeTarget("c", "dʒ", "Ötümlü Patlamalı-Sürtünmeli", "Ön Damak", {
    jaw: 0.18, lip_close: 0.05, lip_round: 0.36, lip_dental: 0.0,
    tip_x: 0.82, tip_y: 0.88, blade_y: 0.94, body_x: 0.72, body_y: 0.68,
    velum: 0.0, voicing: 1.0, constriction: 0.94, constriction_place: 0.38, energy: 0.84,
    f1: 360.0, f2: 1980.0, rel_dur: 1.05,
  }),
  // Fricatives
  f: makeTarget("f", "f", "Ötümsüz Sürtünmeli", "Diş-Dudak", {
    jaw: 0.08, lip_close: 0.52, lip_round: 0.0, lip_dental: 0.98,
    tip_x: 0.45, tip_y: 0.22, blade_y: 0.28, body_x: 0.46, body_y: 0.32,
    velum: 0.0, voicing: 0.0, constriction: 0.78, constriction_place: 0.10, energy: 0.68,
    f1: 380.0, f2: 1350.0, rel_dur: 1.05,
  }),
  v: makeTarget("v", "v", "Ötümlü Sürtünmeli", "Diş-Dudak", {
    jaw: 0.09, lip_close: 0.48, lip_round: 0.0, lip_dental: 0.94,
    tip_x: 0.45, tip_y: 0.22, blade_y: 0.28, body_x: 0.46, body_y: 0.32,
    velum: 0.0, voicing: 1.0, constriction: 0.72, constriction_place: 0.10, energy: 0.76,
    f1: 380.0, f2: 1350.0, rel_dur: 0.95,
  }),
  s: makeTarget("s", "s", "Ötümsüz Sürtünmeli", "Diş Eti", {
    jaw: 0.10, lip_close: 0.0, lip_round: 0.0, lip_dental: 0.0,
    tip_x: 0.92, tip_y: 0.86, blade_y: 0.70, body_x: 0.60, body_y: 0.48,
    velum: 0.0, voicing: 0.0, constriction: 0.82, constriction_place: 0.24, energy: 0.75,
    f1: 330.0, f2: 1820.0, rel_dur: 1.10,
  }),
  z: makeTarget("z", "z", "Ötümlü Sürtünmeli", "Diş Eti", {
    jaw: 0.10, lip_close: 0.0, lip_round: 0.0, lip_dental: 0.0,
    tip_x: 0.92, tip_y: 0.84, blade_y: 0.70, body_x: 0.60, body_y: 0.48,
    velum: 0.0, voicing: 1.0, constriction: 0.78, constriction_place: 0.24, energy: 0.80,
    f1: 330.0, f2: 1820.0, rel_dur: 1.00,
  }),
  "ş": makeTarget("ş", "ʃ", "Ötümsüz Sürtünmeli", "Arka Diş Eti", {
    jaw: 0.16, lip_close: 0.06, lip_round: 0.48, lip_dental: 0.0,
    tip_x: 0.78, tip_y: 0.74, blade_y: 0.88, body_x: 0.70, body_y: 0.66,
    velum: 0.0, voicing: 0.0, constriction: 0.80, constriction_place: 0.40, energy: 0.78,
    f1: 360.0, f2: 1960.0, rel_dur: 1.10,
  }),
  j: makeTarget("j", "ʒ", "Ötümlü Sürtünmeli", "Arka Diş Eti", {
    jaw: 0.16, lip_close: 0.06, lip_round: 0.48, lip_dental: 0.0,
    tip_x: 0.78, tip_y: 0.74, blade_y: 0.88, body_x: 0.70, body_y: 0.66,
    velum: 0.0, voicing: 1.0, constriction: 0.76, constriction_place: 0.40, energy: 0.82,
    f1: 360.0, f2: 1960.0, rel_dur: 1.00,
  }),
  h: makeTarget("h", "h", "Ötümsüz Sürtünmeli", "Gırtlak", {
    jaw: 0.42, lip_close: 0.0, lip_round: 0.08, lip_dental: 0.0,
    tip_x: 0.42, tip_y: 0.22, blade_y: 0.30, body_x: 0.44, body_y: 0.34,
    velum: 0.0, voicing: 0.0, constriction: 0.50, constriction_place: 0.96, energy: 0.62,
    f1: 520.0, f2: 1450.0, rel_dur: 0.92,
  }),
  // Nasals (velum opens)
  m: makeTarget("m", "m", "Genizsil", "Çift Dudak", {
    jaw: 0.04, lip_close: 0.98, lip_round: 0.04, lip_dental: 0.0,
    tip_x: 0.44, tip_y: 0.24, blade_y: 0.30, body_x: 0.46, body_y: 0.34,
    velum: 0.96, voicing: 1.0, constriction: 0.96, constriction_place: 0.02, energy: 0.82,
    f1: 300.0, f2: 1100.0, rel_dur: 1.00,
  }),
  n: makeTarget("n", "n", "Genizsil", "Diş-Diş Eti", {
    jaw: 0.14, lip_close: 0.0, lip_round: 0.0, lip_dental: 0.0,
    tip_x: 0.94, tip_y: 0.96, blade_y: 0.72, body_x: 0.58, body_y: 0.44,
    velum: 0.96, voicing: 1.0, constriction: 0.95, constriction_place: 0.22, energy: 0.82,
    f1: 310.0, f2: 1680.0, rel_dur: 1.00,
  }),
  // Liquids & Glides
  l: makeTarget("l", "ɫ", "Yansız Akıcı", "Diş Eti", {
    jaw: 0.24, lip_close: 0.0, lip_round: 0.0, lip_dental: 0.0,
    tip_x: 0.92, tip_y: 0.92, blade_y: 0.60, body_x: 0.42, body_y: 0.48,
    velum: 0.0, voicing: 1.0, constriction: 0.52, constriction_place: 0.24, energy: 0.80,
    f1: 390.0, f2: 1420.0, rel_dur: 0.95,
  }),
  r: makeTarget("r", "ɾ", "Tek Vuruşlu", "Diş Eti", {
    jaw: 0.24, lip_close: 0.0, lip_round: 0.05, lip_dental: 0.0,
    tip_x: 0.88, tip_y: 0.78, blade_y: 0.56, body_x: 0.52, body_y: 0.42,
    velum: 0.0, voicing: 1.0, constriction: 0.58, constriction_place: 0.26, energy: 0.80,
    f1: 420.0, f2: 1500.0, rel_dur: 0.90,
  }),
  y: makeTarget("y", "j", "Sürtünmesiz Akıcı", "Ön Damak", {
    jaw: 0.20, lip_close: 0.0, lip_round: 0.0, lip_dental: 0.0,
    tip_x: 0.72, tip_y: 0.50, blade_y: 0.86, body_x: 0.90, body_y: 0.88,
    velum: 0.0, voicing: 1.0, constriction: 0.38, constriction_place: 0.52, energy: 0.82,
    f1: 290.0, f2: 2280.0, rel_dur: 0.95,
  }),
  "ğ": makeTarget("ğ", "ː", "Uzatma / Yumuşak G", "Art Damak", {
    jaw: 0.38, lip_close: 0.0, lip_round: 0.10, lip_dental: 0.0,
    tip_x: 0.40, tip_y: 0.22, blade_y: 0.32, body_x: 0.26, body_y: 0.58,
    velum: 0.0, voicing: 1.0, constriction: 0.08, constriction_place: 0.75, energy: 0.86,
    f1: 440.0, f2: 1350.0, rel_dur: 1.20, is_vowel: true,
  }),
  "â": makeTarget("â", "aː", "İnce Açık Ünlü", "Ön-Orta", {
    jaw: 0.82, lip_close: 0.0, lip_round: 0.02, lip_dental: 0.0,
    tip_x: 0.52, tip_y: 0.14, blade_y: 0.26, body_x: 0.52, body_y: 0.22,
    velum: 0.03, voicing: 1.0, constriction: 0.06, constriction_place: 0.55, energy: 0.95,
    f1: 720.0, f2: 1520.0, rel_dur: 1.75, is_vowel: true,
  }),
};

TURKISH_PHONEME_TABLE["î"] = TURKISH_PHONEME_TABLE["i"];
TURKISH_PHONEME_TABLE["û"] = TURKISH_PHONEME_TABLE["ü"];
TURKISH_PHONEME_TABLE["q"] = TURKISH_PHONEME_TABLE["k"];
TURKISH_PHONEME_TABLE["w"] = TURKISH_PHONEME_TABLE["v"];
TURKISH_PHONEME_TABLE["x"] = TURKISH_PHONEME_TABLE["s"];

export const REST_FRAME: ArticulatoryFrame = createDefaultFrame();

const EN_TH_TARGET = makeTarget("th", "θ", "Dişler Arası Sürtünmeli", "Diş", {
  jaw: 0.14, lip_close: 0.0, lip_round: 0.0, lip_dental: 0.12,
  tip_x: 0.98, tip_y: 0.88, blade_y: 0.62, body_x: 0.56, body_y: 0.44,
  velum: 0.0, voicing: 0.0, constriction: 0.78, constriction_place: 0.12, energy: 0.68,
  f1: 320.0, f2: 1650.0, rel_dur: 1.0,
});

const EN_W_TARGET = makeTarget("w", "w", "Dudak-Arka Damak Akıcı", "Çift Dudak", {
  jaw: 0.22, lip_close: 0.32, lip_round: 0.94, lip_dental: 0.0,
  tip_x: 0.26, tip_y: 0.20, blade_y: 0.30, body_x: 0.18, body_y: 0.78,
  velum: 0.0, voicing: 1.0, constriction: 0.36, constriction_place: 0.85, energy: 0.82,
  f1: 310.0, f2: 720.0, rel_dur: 0.95,
});

const EN_NG_TARGET = makeTarget("ng", "ŋ", "Genizsil", "Art Damak", {
  jaw: 0.22, lip_close: 0.0, lip_round: 0.0, lip_dental: 0.0,
  tip_x: 0.32, tip_y: 0.18, blade_y: 0.42, body_x: 0.20, body_y: 0.98,
  velum: 0.96, voicing: 1.0, constriction: 0.98, constriction_place: 0.82, energy: 0.78,
  f1: 280.0, f2: 1120.0, rel_dur: 1.05,
});

function hasPhoneme(ch: string): boolean {
  return Object.prototype.hasOwnProperty.call(TURKISH_PHONEME_TABLE, ch);
}

function englishWordToPhonemes(word: string): PhonemeSpec[] {
  const core = cleanPhoneticCore(word).replace(/[^a-z]/g, "");
  if (!core) return [];

  const specs: PhonemeSpec[] = [];
  const pushSpec = (spec: PhonemeSpec, chLabel?: string) => {
    const frame = cloneFrame(spec.frame);
    if (chLabel) frame.turkish_char = chLabel;
    specs.push({
      frame,
      rel_duration: spec.rel_duration,
      is_vowel: spec.is_vowel,
    });
  };

  let i = 0;
  const n = core.length;
  while (i < n) {
    const rest = core.slice(i);
    if (i === 0 && (rest.startsWith("kn") || rest.startsWith("wr"))) {
      i += 1;
      continue;
    }
    if (rest.startsWith("tch")) {
      pushSpec(TURKISH_PHONEME_TABLE["ç"], "tch");
      i += 3;
      continue;
    }
    if (rest.startsWith("sh")) {
      pushSpec(TURKISH_PHONEME_TABLE["ş"], "sh");
      i += 2;
      continue;
    }
    if (rest.startsWith("ch")) {
      pushSpec(TURKISH_PHONEME_TABLE["ç"], "ch");
      i += 2;
      continue;
    }
    if (rest.startsWith("th")) {
      pushSpec(EN_TH_TARGET);
      i += 2;
      continue;
    }
    if (rest.startsWith("ph")) {
      pushSpec(TURKISH_PHONEME_TABLE["f"], "ph");
      i += 2;
      continue;
    }
    if (rest.startsWith("wh")) {
      pushSpec(EN_W_TARGET, "wh");
      i += 2;
      continue;
    }
    if (rest.startsWith("ng")) {
      pushSpec(EN_NG_TARGET);
      i += 2;
      continue;
    }
    if (rest.startsWith("ck")) {
      pushSpec(TURKISH_PHONEME_TABLE["k"], "ck");
      i += 2;
      continue;
    }
    if (rest.startsWith("qu")) {
      pushSpec(TURKISH_PHONEME_TABLE["k"], "q");
      pushSpec(EN_W_TARGET, "u");
      i += 2;
      continue;
    }
    if (rest.startsWith("gh")) {
      i += 2;
      continue;
    }
    if (rest.startsWith("ee") || rest.startsWith("ea")) {
      pushSpec(TURKISH_PHONEME_TABLE["i"], rest.slice(0, 2));
      i += 2;
      continue;
    }
    if (rest.startsWith("oo")) {
      pushSpec(TURKISH_PHONEME_TABLE["u"], "oo");
      i += 2;
      continue;
    }
    if (rest.startsWith("ou") || rest.startsWith("ow")) {
      pushSpec(TURKISH_PHONEME_TABLE["a"], rest[0]);
      pushSpec(TURKISH_PHONEME_TABLE["u"], rest[1]);
      i += 2;
      continue;
    }
    if (rest.startsWith("ai") || rest.startsWith("ay")) {
      pushSpec(TURKISH_PHONEME_TABLE["e"], rest[0]);
      pushSpec(TURKISH_PHONEME_TABLE["i"], rest[1]);
      i += 2;
      continue;
    }
    if (rest.startsWith("oi") || rest.startsWith("oy")) {
      pushSpec(TURKISH_PHONEME_TABLE["o"], rest[0]);
      pushSpec(TURKISH_PHONEME_TABLE["i"], rest[1]);
      i += 2;
      continue;
    }

    const ch = core[i];
    const nextCh = i + 1 < n ? core[i + 1] : "";
    if (ch === "e" && i === n - 1 && n >= 3 && /[aeiouy]/.test(core.slice(0, -1))) {
      i += 1;
      continue;
    }
    if (ch === "w") {
      pushSpec(EN_W_TARGET);
    } else if (ch === "c") {
      pushSpec(
        nextCh === "e" || nextCh === "i" || nextCh === "y"
          ? TURKISH_PHONEME_TABLE["s"]
          : TURKISH_PHONEME_TABLE["k"],
        "c",
      );
    } else if (ch === "j") {
      pushSpec(TURKISH_PHONEME_TABLE["c"], "j");
    } else if (ch === "x") {
      pushSpec(TURKISH_PHONEME_TABLE["k"], "x");
      pushSpec(TURKISH_PHONEME_TABLE["s"], "x");
    } else if (hasPhoneme(ch)) {
      pushSpec(TURKISH_PHONEME_TABLE[ch]);
    }
    i += 1;
  }
  return specs;
}

const EN_AUTO_HINT_RE = /(?:th|sh|ch|ph|wh|ck|qu|ee|oo|[qwx])/i;

/** Convert a word into contextualized phoneme specs for `tr`, `en`, or `auto`. */
export function wordToPhonemes(
  word: string,
  language: MusicLanguage = "tr",
): PhonemeSpec[] {
  const core = cleanPhoneticCore(word);
  if (
    language === "en" ||
    (language === "auto" &&
      !/[çğıöşü]/i.test(core) &&
      EN_AUTO_HINT_RE.test(core))
  ) {
    return englishWordToPhonemes(word);
  }
  const chars = [...core].filter(hasPhoneme);
  if (chars.length === 0) {
    return [];
  }

  const specs: PhonemeSpec[] = [];
  for (let idx = 0; idx < chars.length; idx++) {
    const ch = chars[idx];
    const base = TURKISH_PHONEME_TABLE[ch];
    const prevCh = idx > 0 ? chars[idx - 1] : "";
    const nextCh = idx + 1 < chars.length ? chars[idx + 1] : "";

    // yumuşak g lengthens/glides from the previous vowel
    if (ch === "ğ" && prevCh && hasPhoneme(prevCh)) {
      const prevSpec = TURKISH_PHONEME_TABLE[prevCh];
      const frame = cloneFrame(prevSpec.frame);
      frame.ipa = `${prevSpec.frame.ipa}ː`;
      frame.turkish_char = "ğ";
      frame.manner_label = "Ünlü Uzaması";
      specs.push({ frame, rel_duration: 1.15, is_vowel: true });
      continue;
    }

    const frame = cloneFrame(base.frame);
    // Palatalization of k / g / l adjacent to front vowels
    if (
      (ch === "k" || ch === "g" || ch === "l") &&
      (FRONT_VOWELS.has(prevCh) || FRONT_VOWELS.has(nextCh))
    ) {
      frame.tongue_body_x = Math.min(1.0, frame.tongue_body_x + 0.36);
      frame.constriction_place = ch === "k" || ch === "g" ? 0.56 : 0.28;
      if (ch === "k") {
        frame.ipa = "c";
        frame.place_label = "Ön Damak";
      } else if (ch === "g") {
        frame.ipa = "ɟ";
        frame.place_label = "Ön Damak";
      } else {
        frame.ipa = "lʲ";
        frame.place_label = "Ön Diş Eti";
      }
    }

    specs.push({
      frame,
      rel_duration: base.rel_duration,
      is_vowel: base.is_vowel,
    });
  }
  return specs;
}

/**
 * Parse raw lyrics with optional `[SPEAKER]` / `SPEAKER:` headers and `spoken|DISPLAY` masks.
 * Returns `[wordsWithPlaceholderTimes, updatedSpeakers]`.
 */
export function parseLyricsScript(
  rawText: string,
  speakers: Speaker[] = [],
): [WordEvent[], Speaker[]] {
  const updatedSpeakers: Speaker[] = speakers.map((s) => ({ ...s }));
  if (updatedSpeakers.length === 0) {
    updatedSpeakers.push({
      id: "spk_1",
      name: "KONUŞMACI 1",
      color: "#E86B43",
    });
  }

  const palette = ["#E86B43", "#5BB4FF", "#58E888", "#E879F9"];

  const resolveSpeaker = (rawName: string): string => {
    const norm = trLower(rawName.trim());
    for (const spk of updatedSpeakers) {
      if (trLower(spk.name.trim()) === norm) {
        return spk.id;
      }
    }
    if (updatedSpeakers.length >= 4) {
      return currentSpeakerId;
    }
    const newId = `spk_${updatedSpeakers.length + 1}`;
    const color = palette[updatedSpeakers.length % palette.length];
    updatedSpeakers.push({
      id: newId,
      name: trUpper(rawName.trim()),
      color,
    });
    return newId;
  };

  let currentSpeakerId = updatedSpeakers[0].id;
  const events: WordEvent[] = [];
  let cursorTime = 0.25;
  let lineIdx = 0;

  for (const rawLine of rawText.split(/\r\n|\r|\n/)) {
    let line = normalizeStylizedText(rawLine.trim());
    if (!line || LRC_META_TAG_RE.test(line)) {
      continue;
    }
    line = line
      .replace(LRC_LINE_TAG_RE, "")
      .replace(/<\d{1,3}:\d{2}(?:[.,]\d{1,3})?>/g, " ")
      .replace(LEADING_TIME_RE, "")
      .trim();
    if (!line) {
      continue;
    }

    const mBracket = SPEAKER_BRACKET_RE.exec(line);
    if (mBracket) {
      if (!isNonSpeakerLabel(mBracket[1])) {
        currentSpeakerId = resolveSpeaker(mBracket[1]);
      }
      const rest = mBracket[2].trim();
      if (!rest) {
        continue;
      }
      line = rest;
    } else {
      const mColon = SPEAKER_COLON_RE.exec(line);
      if (mColon) {
        const candidate = mColon[1].trim();
        if (
          !isNonSpeakerLabel(candidate) &&
          candidate === trUpper(candidate) &&
          candidate.split(/\s+/).length <= 3
        ) {
          currentSpeakerId = resolveSpeaker(candidate);
          const rest = mColon[2].trim();
          if (!rest) {
            continue;
          }
          line = rest;
        }
      }
    }

    const tokens = line.split(/\s+/).filter(Boolean);
    let addedAny = false;
    for (const token of tokens) {
      let spoken: string;
      let display: string;
      const pipeIdx = token.indexOf("|");
      if (pipeIdx !== -1) {
        display = token.slice(pipeIdx + 1).trim();
        spoken = token.slice(0, pipeIdx).trim() || display;
      } else {
        spoken = token.trim();
        display = "";
      }
      if (!spoken) {
        continue;
      }
      const sylls = Math.max(1, countSyllables(spoken));
      const dur = Math.max(0.14, sylls * 0.17);
      events.push({
        text: spoken,
        display_text: display,
        start: cursorTime,
        end: cursorTime + dur,
        speaker_id: currentSpeakerId,
        line_index: lineIdx,
      });
      cursorTime += dur + 0.04;
      addedAny = true;
    }

    if (addedAny) {
      lineIdx += 1;
      cursorTime += 0.12;
    }
  }

  return [events, updatedSpeakers];
}

const ENHANCED_WORD_TAG_RE = /<(\d{1,3}):(\d{2}(?:[.,]\d{1,3})?)>/g;
const ANY_TIME_TAG_RE =
  /(?:\[\d{1,3}:\d{2}(?:[.,]\d{1,3})?\]|<\d{1,3}:\d{2}(?:[.,]\d{1,3})?>)/;

/** Format seconds as `MM:SS.xx` for LRC and enhanced word-level tags. */
export function formatLrcTimestamp(sec: number): string {
  const safe = Number.isFinite(sec) ? Math.max(0, sec) : 0;
  const totalCs = Math.round(safe * 100);
  const mins = Math.floor(totalCs / 6000);
  const remCs = totalCs % 6000;
  const secs = Math.floor(remCs / 100);
  const cs = remCs % 100;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

/** Return true when raw lyrics contain `[MM:SS.xx]` or `<MM:SS.xx>` time markers. */
export function hasTimedLyrics(rawText: string): boolean {
  return ANY_TIME_TAG_RE.test(rawText);
}

/** Format timed `WordEvent[]` into `[MM:SS.xx] <MM:SS.xx>word` lines. */
export function formatWordsToTimedLrc(
  words: WordEvent[],
  speakers: Speaker[],
): string {
  if (words.length === 0) return "";
  const hasTimings = words.some((w) => w.end > w.start);
  const defaultId = speakers[0]?.id ?? "";
  const hasOtherSpeaker = words.some((w) => w.speaker_id !== defaultId);
  const lines: string[] = [];
  let buf: WordEvent[] = [];
  let curLine = words[0].line_index;
  let curSpk = words[0].speaker_id;
  let lastEmitted: string | null = null;

  const flush = () => {
    if (buf.length === 0) return;
    if (hasOtherSpeaker && lastEmitted !== curSpk) {
      const spk = speakers.find((s) => s.id === curSpk);
      if (spk) lines.push(`[${spk.name}]`);
      lastEmitted = curSpk;
    }
    const tokens = buf.map((w) => {
      const token =
        w.display_text && w.display_text !== w.text
          ? `${w.text}|${w.display_text}`
          : w.text;
      return hasTimings ? `<${formatLrcTimestamp(w.start)}>${token}` : token;
    });
    if (hasTimings) {
      lines.push(`[${formatLrcTimestamp(buf[0].start)}] ${tokens.join(" ")}`);
    } else {
      lines.push(tokens.join(" "));
    }
    buf = [];
  };

  for (const w of words) {
    if (w.line_index !== curLine || w.speaker_id !== curSpk) {
      flush();
      curLine = w.line_index;
      curSpk = w.speaker_id;
    }
    buf.push(w);
  }
  flush();
  return lines.join("\n");
}

function splitWordMask(token: string): [string, string] {
  const idx = token.indexOf("|");
  if (idx < 0) return [token, ""];
  return [token.slice(0, idx), token.slice(idx + 1)];
}

function parseLrcTs(minsStr: string, secsStr: string): number {
  const mins = Number.parseFloat(minsStr) || 0;
  const secs = Number.parseFloat(secsStr.replace(",", ".")) || 0;
  return Math.max(0, mins * 60 + secs);
}

/**
 * Parse lyrics containing `[MM:SS.xx]` line markers and/or `<MM:SS.xx>`
 * word-by-word markers into `WordEvent[]` + `Speaker[]`.
 */
export function parseTimedLyrics(
  rawText: string,
  speakers: Speaker[] = [],
  durationSec = 0,
): [WordEvent[], Speaker[]] {
  const updatedSpeakers: Speaker[] = speakers.map((s) => ({ ...s }));
  if (updatedSpeakers.length === 0) {
    updatedSpeakers.push({
      id: "spk_1",
      name: "KONUŞMACI 1",
      color: "#E86B43",
    });
  }
  const palette = ["#E86B43", "#5BB4FF", "#58E888", "#E879F9"];
  let currentSpeakerId = updatedSpeakers[0].id;

  const resolveSpeaker = (rawName: string): string => {
    const norm = trLower(rawName.trim());
    for (const spk of updatedSpeakers) {
      if (trLower(spk.name.trim()) === norm) return spk.id;
    }
    if (updatedSpeakers.length >= 4) return currentSpeakerId;
    const newId = `spk_${updatedSpeakers.length + 1}`;
    const color = palette[updatedSpeakers.length % palette.length];
    updatedSpeakers.push({
      id: newId,
      name: trUpper(rawName.trim()),
      color,
    });
    return newId;
  };

  interface TimedEntry {
    lineT: number;
    speakerId: string;
    body: string;
  }
  const entries: TimedEntry[] = [];

  for (const rawLine of rawText.split(/\r\n|\r|\n/)) {
    const line = normalizeStylizedText(rawLine.trim());
    if (!line || LRC_META_TAG_RE.test(line)) continue;

    const lineTagRe = /\[(\d{1,3}):(\d{2}(?:[.,]\d{1,3})?)\]/g;
    const lineTags: number[] = [];
    let m: RegExpExecArray | null;
    while ((m = lineTagRe.exec(line)) !== null) {
      lineTags.push(parseLrcTs(m[1], m[2]));
    }

    let body = line.replace(lineTagRe, "").trim();
    if (!body) continue;

    const mBracket = SPEAKER_BRACKET_RE.exec(body);
    if (mBracket) {
      if (!isNonSpeakerLabel(mBracket[1])) {
        currentSpeakerId = resolveSpeaker(mBracket[1]);
      }
      body = mBracket[2].trim();
      if (!body) continue;
    } else if (lineTags.length === 0) {
      const mColon = SPEAKER_COLON_RE.exec(body);
      if (mColon) {
        const candidate = mColon[1].trim();
        if (
          !isNonSpeakerLabel(candidate) &&
          candidate === trUpper(candidate) &&
          candidate.split(/\s+/).length <= 3
        ) {
          currentSpeakerId = resolveSpeaker(candidate);
          body = mColon[2].trim();
          if (!body) continue;
        }
      }
    }

    if (lineTags.length > 0) {
      for (const lt of lineTags) {
        entries.push({ lineT: lt, speakerId: currentSpeakerId, body });
      }
    } else {
      const wordTagMatch = /<(\d{1,3}):(\d{2}(?:[.,]\d{1,3})?)>/.exec(body);
      if (wordTagMatch) {
        entries.push({
          lineT: parseLrcTs(wordTagMatch[1], wordTagMatch[2]),
          speakerId: currentSpeakerId,
          body,
        });
      }
    }
  }

  if (entries.length === 0) {
    return parseLyricsScript(rawText, speakers);
  }

  entries.sort((a, b) => a.lineT - b.lineT);

  const out: WordEvent[] = [];
  let lineIdx = 0;

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const nextLineT =
      i + 1 < entries.length ? entries[i + 1].lineT : Number.POSITIVE_INFINITY;

    const wordTagRe = new RegExp(ENHANCED_WORD_TAG_RE.source, "g");
    const matches: Array<{ ts: number; start: number; end: number }> = [];
    let wm: RegExpExecArray | null;
    while ((wm = wordTagRe.exec(entry.body)) !== null) {
      matches.push({
        ts: parseLrcTs(wm[1], wm[2]),
        start: wm.index,
        end: wm.index + wm[0].length,
      });
    }

    if (matches.length > 0) {
      const slices: Array<{ ts: number; chunk: string }> = [];
      if (matches[0].start > 0) {
        const pre = entry.body.slice(0, matches[0].start).trim();
        if (pre) slices.push({ ts: entry.lineT, chunk: pre });
      }
      for (let j = 0; j < matches.length; j++) {
        const segStart = matches[j].end;
        const segEnd =
          j + 1 < matches.length ? matches[j + 1].start : entry.body.length;
        const chunk = entry.body.slice(segStart, segEnd).trim();
        if (chunk) slices.push({ ts: matches[j].ts, chunk });
      }

      let added = false;
      for (let j = 0; j < slices.length; j++) {
        const { ts, chunk } = slices[j];
        const tokens = chunk.split(/\s+/).filter(Boolean);
        if (tokens.length === 0) continue;

        let nextTs =
          j + 1 < slices.length
            ? slices[j + 1].ts
            : Number.isFinite(nextLineT)
              ? Math.max(ts + 0.16, nextLineT - 0.02)
              : ts +
                Math.max(
                  0.24,
                  tokens.reduce(
                    (acc, t) =>
                      acc + Math.max(1, countSyllables(t.split("|", 1)[0])) * 0.22,
                    0,
                  ),
                );
        if (durationSec > 0 && i === entries.length - 1 && j === slices.length - 1) {
          nextTs = Math.min(nextTs, Math.max(ts + 0.12, durationSec));
        }
        const span = Math.max(0.08 * tokens.length, nextTs - ts);
        const weights = tokens.map((t) =>
          Math.max(1, countSyllables(t.split("|", 1)[0])),
        );
        const totW = weights.reduce((a, b) => a + b, 0) || 1;
        let cur = ts;
        for (let k = 0; k < tokens.length; k++) {
          const [spoken, disp] = splitWordMask(tokens[k]);
          if (!spoken) continue;
          const seg = span * (weights[k] / totW);
          const ws = cur;
          const we = Math.max(ws + 0.06, cur + seg - 0.01);
          cur += seg;
          out.push({
            text: spoken,
            display_text: disp,
            start: Number(ws.toFixed(3)),
            end: Number(we.toFixed(3)),
            speaker_id: entry.speakerId,
            line_index: lineIdx,
          });
          added = true;
        }
      }
      if (added) lineIdx += 1;
    } else {
      const tokens = entry.body.split(/\s+/).filter(Boolean);
      if (tokens.length === 0) continue;
      const weights = tokens.map((t) =>
        Math.max(1, countSyllables(t.split("|", 1)[0])),
      );
      const totSylls = weights.reduce((a, b) => a + b, 0) || 1;
      let lineEnd = Number.isFinite(nextLineT)
        ? Math.min(nextLineT - 0.03, entry.lineT + Math.max(2.2, totSylls * 0.38))
        : entry.lineT + Math.max(1.0, totSylls * 0.24);
      if (lineEnd <= entry.lineT + 0.2) {
        lineEnd = Number.isFinite(nextLineT)
          ? Math.max(entry.lineT + 0.25, nextLineT - 0.01)
          : entry.lineT + 0.6;
      }
      const span = Math.max(0.08 * tokens.length, lineEnd - entry.lineT);
      let cur = entry.lineT;
      let added = false;
      for (let k = 0; k < tokens.length; k++) {
        const [spoken, disp] = splitWordMask(tokens[k]);
        if (!spoken) continue;
        const seg = span * (weights[k] / totSylls);
        const ws = cur;
        const we = Math.max(ws + 0.06, cur + seg - 0.01);
        cur += seg;
        out.push({
          text: spoken,
          display_text: disp,
          start: Number(ws.toFixed(3)),
          end: Number(we.toFixed(3)),
          speaker_id: entry.speakerId,
          line_index: lineIdx,
        });
        added = true;
      }
      if (added) lineIdx += 1;
    }
  }

  out.sort((a, b) => a.start - b.start);
  return [out, updatedSpeakers];
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) {
    return x >= edge1 ? 1.0 : 0.0;
  }
  const t = Math.max(0.0, Math.min(1.0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3.0 - 2.0 * t);
}

function wordDur(w: WordEvent): number {
  return Math.max(0.01, w.end - w.start);
}

type PhonemeSlice = [number, number, ArticulatoryFrame];

/** Computes smooth coarticulated vocal-tract frames and sliding-window SPS. */
export class ArticulationEvaluator {
  private _cache = new Map<string, PhonemeSlice[]>();
  private _currentFrame: ArticulatoryFrame = cloneFrame(REST_FRAME);
  private _lastTime = -1.0;
  private _spsSmoothed = 0.0;
  private _spsCacheKey: string | null = null;
  private _spsStep = 0.05;
  private _spsVals: number[] = [];
  private _spsCumPeak: number[] = [];

  reset(): void {
    this._currentFrame = cloneFrame(REST_FRAME);
    this._lastTime = -1.0;
    this._spsSmoothed = 0.0;
  }

  clearCache(): void {
    this._cache.clear();
    this._spsCacheKey = null;
  }

  private _phonemeSlices(
    word: WordEvent,
    language: MusicLanguage = "tr",
  ): PhonemeSlice[] {
    const key = `${language}\0${word.text}\0${word.start.toFixed(4)}\0${word.end.toFixed(4)}`;
    const cached = this._cache.get(key);
    if (cached) {
      return cached;
    }

    const specs = wordToPhonemes(word.text, language);
    if (specs.length === 0) {
      const slices: PhonemeSlice[] = [
        [word.start, word.end, cloneFrame(REST_FRAME)],
      ];
      this._cache.set(key, slices);
      return slices;
    }

    const totalWeight =
      specs.reduce((acc, s) => acc + s.rel_duration, 0) || 1.0;
    const dur = wordDur(word);
    let t = word.start;
    const slices: PhonemeSlice[] = [];
    for (const s of specs) {
      const segDur = dur * (s.rel_duration / totalWeight);
      slices.push([t, t + segDur, s.frame]);
      t += segDur;
    }
    const last = slices[slices.length - 1];
    slices[slices.length - 1] = [last[0], word.end, last[2]];
    this._cache.set(key, slices);
    return slices;
  }

  /** Return `[targetFrame, activeWordIndex, wordProgress]` without temporal damping. */
  rawTargetAt(
    timeSec: number,
    words: WordEvent[],
    language: MusicLanguage = "tr",
  ): [ArticulatoryFrame, number, number] {
    if (words.length === 0) {
      return [cloneFrame(REST_FRAME), -1, 0.0];
    }

    let lo = 0;
    let hi = words.length - 1;
    let activeIdx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const w = words[mid];
      if (timeSec < w.start) {
        hi = mid - 1;
      } else if (timeSec > w.end) {
        lo = mid + 1;
      } else {
        activeIdx = mid;
        break;
      }
    }

    if (activeIdx === -1) {
      if (lo < words.length) {
        const nxt = words[lo];
        const gap = nxt.start - timeSec;
        if (gap >= 0.0 && gap <= 0.055) {
          const slices = this._phonemeSlices(nxt, language);
          const blend = smoothstep(0.055, 0.0, gap) * 0.65;
          return [lerpFrame(REST_FRAME, slices[0][2], blend), -1, 0.0];
        }
      }
      return [cloneFrame(REST_FRAME), -1, 0.0];
    }

    const word = words[activeIdx];
    const wordProg = Math.max(
      0.0,
      Math.min(1.0, (timeSec - word.start) / wordDur(word)),
    );
    const slices = this._phonemeSlices(word, language);

    let pIdx = slices.length - 1;
    for (let i = 0; i < slices.length; i++) {
      if (slices[i][0] <= timeSec && timeSec <= slices[i][1]) {
        pIdx = i;
        break;
      }
    }

    const [ps, pe, pFrame] = slices[pIdx];
    const segDur = Math.max(0.015, pe - ps);
    const rel = (timeSec - ps) / segDur;
    let frame = cloneFrame(pFrame);

    if (rel < 0.22 && pIdx > 0) {
      const prevFrame = slices[pIdx - 1][2];
      frame = lerpFrame(prevFrame, frame, smoothstep(0.0, 0.22, rel));
    } else if (rel > 0.78 && pIdx + 1 < slices.length) {
      const nextFrame = slices[pIdx + 1][2];
      frame = lerpFrame(frame, nextFrame, smoothstep(0.78, 1.0, rel) * 0.55);
    }

    return [frame, activeIdx, wordProg];
  }

  /** Evaluate smoothed articulatory frame at `timeSec`. */
  evaluate(
    timeSec: number,
    words: WordEvent[],
    audioEnergy: number | null = null,
    audioVoicing: number | null = null,
    dt = 1.0 / 60.0,
    language: MusicLanguage = "tr",
  ): [ArticulatoryFrame, number, number] {
    let activeIdx: number;
    let wordProg: number;

    if (this._lastTime < 0 || Math.abs(timeSec - this._lastTime) > 0.35) {
      let target: ArticulatoryFrame;
      [target, activeIdx, wordProg] = this.rawTargetAt(timeSec, words, language);
      this._currentFrame = cloneFrame(target);
      this._lastTime = timeSec;
    } else {
      const stepDt = Math.max(
        0.002,
        Math.min(
          0.08,
          timeSec > this._lastTime ? timeSec - this._lastTime : dt,
        ),
      );
      let target: ArticulatoryFrame;
      [target, activeIdx, wordProg] = this.rawTargetAt(timeSec, words, language);
      const tau = activeIdx >= 0 ? 0.022 : 0.055;
      const alpha = 1.0 - Math.exp(-stepDt / tau);
      this._currentFrame = lerpFrame(this._currentFrame, target, alpha);
      this._lastTime = timeSec;
    }

    const out = cloneFrame(this._currentFrame);
    if (audioEnergy !== null) {
      const env = Math.max(0.0, Math.min(1.0, audioEnergy));
      out.energy =
        activeIdx >= 0
          ? Math.max(out.energy * 0.55, env * 0.95)
          : env * 0.35;
    }
    if (audioVoicing !== null && activeIdx >= 0 && out.voicing > 0.2) {
      out.voicing = Math.max(
        0.35,
        Math.min(1.0, 0.55 * out.voicing + 0.45 * audioVoicing),
      );
    }
    return [out, activeIdx, wordProg];
  }

  /** Compute syllables-per-second (HECE / SANİYE) in a sliding window. */
  computeSps(
    timeSec: number,
    words: WordEvent[],
    windowSec = 1.35,
    smooth = true,
  ): number {
    if (words.length === 0) {
      this._spsSmoothed = 0.0;
      return 0.0;
    }

    const winStart = Math.max(0.0, timeSec - windowSec);
    let totalSylls = 0.0;
    let firstOverlapStart: number | null = null;

    for (const w of words) {
      if (w.end <= winStart) {
        continue;
      }
      if (w.start >= timeSec) {
        break;
      }
      const ovStart = Math.max(w.start, winStart);
      const ovEnd = Math.min(w.end, timeSec);
      if (ovEnd > ovStart) {
        if (firstOverlapStart === null) {
          firstOverlapStart = ovStart;
        }
        const sylls = Math.max(1, countSyllables(w.text));
        totalSylls += sylls * ((ovEnd - ovStart) / wordDur(w));
      }
    }

    let rawSps: number;
    if (firstOverlapStart === null || totalSylls <= 0.0) {
      rawSps = 0.0;
    } else {
      const effSpan = Math.max(
        0.75,
        Math.min(windowSec, timeSec - words[0].start + 0.35),
      );
      rawSps = totalSylls / effSpan;
    }

    if (!smooth) {
      return Math.round(rawSps * 10) / 10;
    }

    this._spsSmoothed = this._spsSmoothed * 0.72 + rawSps * 0.28;
    return Math.round(this._spsSmoothed * 10) / 10;
  }

  private _ensureSpsCurve(
    words: WordEvent[],
    windowSec = 1.0,
    stepSec = 0.05,
    language: MusicLanguage = "tr",
  ): void {
    if (words.length === 0) {
      this._spsCacheKey = "";
      this._spsVals = [];
      this._spsCumPeak = [];
      return;
    }

    const mid = words[words.length >> 1];
    const key = `${language}|${words.length}|${words[0].start.toFixed(3)}|${words[words.length - 1].end.toFixed(3)}|${mid.start.toFixed(3)}`;
    if (key === this._spsCacheKey && this._spsVals.length > 0) {
      return;
    }

    const maxT = Math.max(2.0, words[words.length - 1].end + 1.5);
    const nSteps = Math.ceil(maxT / stepSec) + 1;
    const binSylls = new Float64Array(nSteps);

    for (const w of words) {
      const sylls = Math.max(1, countSyllables(w.text, language));
      const rate = sylls / wordDur(w);
      const b0 = Math.max(0, Math.floor(w.start / stepSec));
      const b1 = Math.min(nSteps - 1, Math.floor(w.end / stepSec));
      for (let b = b0; b <= b1; b++) {
        const bs = b * stepSec;
        const be = bs + stepSec;
        const ov = Math.min(w.end, be) - Math.max(w.start, bs);
        if (ov > 0.0) {
          binSylls[b] += rate * ov;
        }
      }
    }

    // Zero-phase symmetric Gaussian kernel centered at t (no causal EMA lag)
    const sigmaSec = Math.max(0.18, windowSec * 0.28);
    const radiusBins = Math.max(1, Math.round((windowSec * 0.75) / stepSec));
    const weights = new Float64Array(radiusBins * 2 + 1);
    let wSum = 0.0;
    for (let d = -radiusBins; d <= radiusBins; d++) {
      const wt = Math.exp(-0.5 * Math.pow((d * stepSec) / sigmaSec, 2));
      weights[d + radiusBins] = wt;
      wSum += wt;
    }
    if (wSum > 0.0) {
      for (let i = 0; i < weights.length; i++) {
        weights[i] /= wSum;
      }
    }

    const spsVals = new Array<number>(nSteps);
    const spsCumPeak = new Array<number>(nSteps);
    let runningPeak = 0.0;
    for (let k = 0; k < nSteps; k++) {
      let val = 0.0;
      for (let d = -radiusBins; d <= radiusBins; d++) {
        const idx = k + d;
        if (idx >= 0 && idx < nSteps) {
          val += weights[d + radiusBins] * (binSylls[idx] / stepSec);
        }
      }
      spsVals[k] = val;
      if (val > runningPeak) {
        runningPeak = val;
      }
      spsCumPeak[k] = runningPeak;
    }

    this._spsCacheKey = key;
    this._spsStep = stepSec;
    this._spsVals = spsVals;
    this._spsCumPeak = spsCumPeak;
  }

  /** Return `[currentSps, peakSpsUpToT, rollingTrail]` in O(1) after cache. */
  spsTelemetry(
    timeSec: number,
    words: WordEvent[],
    trailSec = 5.0,
    maxPoints = 55,
    language: MusicLanguage = "tr",
  ): [number, number, Array<[number, number]>] {
    if (words.length === 0) {
      return [0.0, 0.0, []];
    }

    this._ensureSpsCurve(words, 1.0, 0.05, language);
    const n = this._spsVals.length;
    if (n === 0) {
      return [0.0, 0.0, []];
    }

    const step = this._spsStep;
    const pos = Math.max(0, Math.min(n - 1, Math.max(0.0, timeSec) / step));
    const i0 = Math.floor(pos);
    const i1 = Math.min(n - 1, i0 + 1);
    const frac = pos - i0;
    const curSps =
      this._spsVals[i0] + (this._spsVals[i1] - this._spsVals[i0]) * frac;
    const peakSps = Math.max(this._spsCumPeak[i0], curSps);
    const idx = Math.round(pos);

    const tStart = timeSec - trailSec;
    const trailI0 = Math.max(0, Math.floor(tStart / step));
    const span = Math.max(1, idx - trailI0 + 1);
    const stride = Math.max(1, Math.floor(span / maxPoints));
    const trail: Array<[number, number]> = [];
    for (let k = trailI0; k <= idx; k += stride) {
      const relX = (k * step - tStart) / trailSec;
      if (relX >= 0.0 && relX <= 1.0) {
        trail.push([relX, Math.round(this._spsVals[k] * 10) / 10]);
      }
    }
    if (trail.length === 0 || trail[trail.length - 1][0] < 0.99) {
      trail.push([1.0, Math.round(curSps * 10) / 10]);
    }
    return [
      Math.round(curSps * 100) / 100,
      Math.round(peakSps * 10) / 10,
      trail,
    ];
  }
}

/** Interactive tap-to-sync recorder for precision alignment during playback. */
export class TapSyncSession {
  words: WordEvent[];
  active = false;
  cursor = 0;
  private _history: Array<[number, number, number, string]> = [];

  constructor(words: WordEvent[]) {
    this.words = words.map((w) => ({ ...w }));
  }

  start(startIndex = 0): void {
    this.active = true;
    this.cursor = Math.max(0, Math.min(this.words.length, startIndex));
    this._history = [];
  }

  /** Stamp the next word at `timeSec` and close the previous stamped word. */
  tapNext(timeSec: number, speakerId: string | null = null): number | null {
    if (!this.active || this.cursor >= this.words.length) {
      return null;
    }
    const idx = this.cursor;
    const w = this.words[idx];
    this._history.push([idx, w.start, w.end, w.speaker_id]);

    const t = Math.max(0.0, timeSec);
    if (idx > 0 && this.words[idx - 1].start < t) {
      this.words[idx - 1].end = Math.max(
        this.words[idx - 1].start + 0.04,
        t - 0.01,
      );
    }

    const estDur = Math.max(0.12, 0.14 * Math.max(1, countSyllables(w.text)));
    w.start = t;
    w.end = t + estDur;
    if (speakerId) {
      w.speaker_id = speakerId;
    }
    this.cursor += 1;
    return idx;
  }

  undo(): number | null {
    const prev = this._history.pop();
    if (!prev) {
      return null;
    }
    const [idx, oldS, oldE, oldSpk] = prev;
    this.words[idx].start = oldS;
    this.words[idx].end = oldE;
    this.words[idx].speaker_id = oldSpk;
    this.cursor = idx;
    return idx;
  }

  finalize(totalDuration: number): WordEvent[] {
    this.active = false;
    for (let i = 0; i < this.words.length - 1; i++) {
      if (this.words[i].end > this.words[i + 1].start - 0.005) {
        this.words[i].end = Math.max(
          this.words[i].start + 0.04,
          this.words[i + 1].start - 0.01,
        );
      }
    }
    if (this.words.length > 0 && totalDuration > 0) {
      const last = this.words[this.words.length - 1];
      last.end = Math.min(totalDuration, Math.max(last.start + 0.08, last.end));
    }
    return this.words;
  }
}

const PHONETIC_LABEL_EN: Record<string, string> = {
  "Dinlenme": "Rest",
  "Nötr": "Neutral",
  "Açık Ünlü": "Open Vowel",
  "Orta Ünlü": "Mid Vowel",
  "Kapalı Ünlü": "Close Vowel",
  "İnce Açık Ünlü": "Front Open Vowel",
  "Ünlü Uzaması": "Vowel Lengthening",
  "Ötümsüz Patlamalı": "Voiceless Plosive",
  "Ötümlü Patlamalı": "Voiced Plosive",
  "Ötümsüz Patlamalı-Sürtünmeli": "Voiceless Affricate",
  "Ötümlü Patlamalı-Sürtünmeli": "Voiced Affricate",
  "Ötümsüz Sürtünmeli": "Voiceless Fricative",
  "Ötümlü Sürtünmeli": "Voiced Fricative",
  "Dişler Arası Sürtünmeli": "Interdental Fricative",
  "Genizsil": "Nasal",
  "Yansız Akıcı": "Lateral Approximant",
  "Tek Vuruşlu": "Alveolar Tap",
  "Sürtünmesiz Akıcı": "Approximant",
  "Dudak-Arka Damak Akıcı": "Labial-Velar Approximant",
  "Uzatma / Yumuşak G": "Lengthening / Soft G",
  "Arka": "Back",
  "Ön": "Front",
  "Ön-Orta": "Front-Mid",
  "Arka Düz": "Back Unrounded",
  "Ön Düz": "Front Unrounded",
  "Arka Yuvarlak": "Back Rounded",
  "Ön Yuvarlak": "Front Rounded",
  "Çift Dudak": "Bilabial",
  "Diş-Dudak": "Labiodental",
  "Diş": "Dental",
  "Diş-Diş Eti": "Denti-Alveolar",
  "Diş Eti": "Alveolar",
  "Ön Diş Eti": "Front Alveolar",
  "Arka Diş Eti": "Postalveolar",
  "Ön Damak": "Palatal",
  "Art Damak": "Velar",
  "Gırtlak": "Glottal",
};

export function localizePhoneticLabel(label: string, locale: string): string {
  if (locale !== "en") return label;
  return PHONETIC_LABEL_EN[label] ?? label;
}

export function sliceWordsToRange(
  words: WordEvent[],
  startSec: number | null,
  endSec: number | null,
): WordEvent[] {
  const s0 = startSec !== null && Number.isFinite(startSec) ? Math.max(0, startSec) : 0;
  const e0 =
    endSec !== null && Number.isFinite(endSec) && endSec > s0 ? endSec : null;

  const kept: WordEvent[] = [];
  let lastOrigLine = -1;
  let nextLine = -1;

  for (const w of words) {
    const mid = (w.start + w.end) * 0.5;
    if (mid < s0 || (e0 !== null && mid > e0)) {
      continue;
    }
    if (w.line_index !== lastOrigLine) {
      lastOrigLine = w.line_index;
      nextLine += 1;
    }
    const start = Math.max(0, w.start - s0);
    const rawEnd = e0 !== null ? Math.min(w.end, e0) : w.end;
    const end = Math.max(start + 0.05, rawEnd - s0);
    kept.push({
      ...w,
      start,
      end,
      line_index: Math.max(0, nextLine),
    });
  }
  return kept;
}
