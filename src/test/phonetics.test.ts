import { describe, expect, it } from "vitest";
import {
  ArticulationEvaluator,
  TapSyncSession,
  countSyllables,
  formatWordsToTimedLrc,
  hasTimedLyrics,
  normalizeStylizedText,
  parseLyricsScript,
  parseTimedLyrics,
  sliceWordsToRange,
  syllabifyTurkish,
  trLower,
  trUpper,
  upperForLanguage,
  wordToPhonemes,
} from "../lib/phonetics";
import {
  effectiveWordDisplay,
  type Speaker,
  type WordEvent,
} from "../types/studio";

describe("Turkish casing and stylized text normalization", () => {
  it("preserves Turkish dotted and dotless I/ı and İ/i mappings", () => {
    expect(trLower("İSTANBUL IĞDIR")).toBe("istanbul ığdır");
    expect(trUpper("istanbul ığdır")).toBe("İSTANBUL IĞDIR");
    expect(trUpper("vikipedi'l")).toBe("VİKİPEDİ'L");
    expect(trLower("I\u0307STANBUL")).toBe("istanbul");
  });

  it("normalizes Unicode small-caps and IPA homoglyphs", () => {
    expect(normalizeStylizedText("ᴛᴀʀᴀ ʙᴇɴɪ")).toBe("tara benı");
    expect(trUpper("ꜱᴇꜱ ᴀɴᴀᴛᴏᴍɪꜱɪ")).toBe("SES ANATOMISI");
    expect(trLower("ᴅᴇʟÜ")).toBe("delü");
  });
});

describe("Turkish syllabification", () => {
  it("splits Turkish words according to TDK syllable boundaries", () => {
    expect(syllabifyTurkish("delü")).toEqual(["de", "lü"]);
    expect(syllabifyTurkish("bakalım")).toEqual(["ba", "ka", "lım"]);
    expect(syllabifyTurkish("türkiye'nin")).toEqual(["tür", "ki", "ye", "nin"]);
    expect(syllabifyTurkish("saat")).toEqual(["sa", "at"]);
    expect(syllabifyTurkish("...")).toEqual([]);
  });

  it("counts syllables accurately across apostrophes and punctuation", () => {
    expect(countSyllables("VİKİPEDİ'L")).toBe(4);
    expect(countSyllables("pezevenk")).toBe(3);
    expect(countSyllables("...")).toBe(0);
  });
});

describe("Turkish articulatory targets (wordToPhonemes)", () => {
  it("applies front-vowel palatalization to k, g, and l", () => {
    const ka = wordToPhonemes("ka");
    const ki = wordToPhonemes("ki");
    expect(ka[0].frame.ipa).toBe("k");
    expect(ki[0].frame.ipa).toBe("c");
    expect(ki[0].frame.tongue_body_x).toBeGreaterThan(ka[0].frame.tongue_body_x);

    const ga = wordToPhonemes("ga");
    const gi = wordToPhonemes("gi");
    expect(ga[0].frame.ipa).toBe("ɡ");
    expect(gi[0].frame.ipa).toBe("ɟ");

    const la = wordToPhonemes("la");
    const li = wordToPhonemes("li");
    expect(la[0].frame.ipa).toBe("ɫ");
    expect(li[0].frame.ipa).toBe("lʲ");
  });

  it("models nasals, vowels, and yumuşak g vowel lengthening", () => {
    const ma = wordToPhonemes("ma");
    expect(ma[0].frame.velum_open).toBeGreaterThan(0.8);
    expect(ma[0].frame.lip_close).toBeGreaterThan(0.8);
    expect(ma[1].frame.jaw_open).toBeGreaterThan(0.7);

    const dag = wordToPhonemes("dağ");
    expect(dag).toHaveLength(3);
    expect(dag[2].frame.turkish_char).toBe("ğ");
    expect(dag[2].frame.ipa).toBe("ɑː");
    expect(dag[2].frame.manner_label).toBe("Ünlü Uzaması");
    expect(dag[2].is_vowel).toBe(true);

    expect(wordToPhonemes("...")).toEqual([]);
  });
});

describe("Lyrics script parser", () => {
  it("parses bracket and colon speaker headers and preserves censor masks", () => {
    const raw = `[ti:Test]
[00:01.00] [ALLAME]
Tara beni bakalım
LEŞKER AŞAKIR: depolara pezevenk|P******K
[leşker aşakır]
devam`;
    const initialSpeakers: Speaker[] = [
      { id: "spk_1", name: "ALLAME", color: "#E86B43" },
    ];
    const [words, outSpeakers] = parseLyricsScript(raw, initialSpeakers);

    expect(outSpeakers).toHaveLength(2);
    expect(outSpeakers[0].name).toBe("ALLAME");
    expect(outSpeakers[1].name).toBe("LEŞKER AŞAKIR");

    expect(words.map((w) => w.text)).toEqual([
      "Tara",
      "beni",
      "bakalım",
      "depolara",
      "pezevenk",
      "devam",
    ]);

    const censored = words[4];
    expect(censored.text).toBe("pezevenk");
    expect(censored.display_text).toBe("P******K");
    expect(effectiveWordDisplay(censored)).toBe("P******K");
    expect(words[0].speaker_id).toBe("spk_1");
    expect(censored.speaker_id).toBe("spk_2");
    expect(words[5].speaker_id).toBe("spk_2");
  });
});

describe("ArticulationEvaluator and TapSyncSession", () => {
  it("smooths frames across a word with zero silent mid-word gaps", () => {
    const ev = new ArticulationEvaluator();
    const words: WordEvent[] = [
      {
        text: "Bilemedi",
        display_text: "",
        start: 1.0,
        end: 1.48,
        speaker_id: "spk_1",
        line_index: 0,
      },
      {
        text: "beni",
        display_text: "",
        start: 1.5,
        end: 1.78,
        speaker_id: "spk_1",
        line_index: 0,
      },
      {
        text: "bile",
        display_text: "",
        start: 1.8,
        end: 2.08,
        speaker_id: "spk_1",
        line_index: 0,
      },
      {
        text: "kaybeder",
        display_text: "",
        start: 2.1,
        end: 2.52,
        speaker_id: "spk_1",
        line_index: 0,
      },
    ];

    // Step through the first word at 60 FPS and confirm energy never drops to zero mid-word.
    for (let t = 1.02; t <= 1.46; t += 1 / 60) {
      const [frame, idx, prog] = ev.evaluate(t, words, null, null, 1 / 60);
      expect(idx).toBe(0);
      expect(prog).toBeGreaterThan(0);
      expect(prog).toBeLessThan(1);
      expect(frame.energy).toBeGreaterThan(0.2);
      expect(frame.turkish_char).not.toBe("");
    }

    // Short 20ms gap between "Bilemedi" (1.48) and "beni" (1.50) uses pre-coarticulation blending.
    const [gapFrame, gapIdx] = ev.rawTargetAt(1.49, words);
    expect(gapIdx).toBe(-1);
    expect(gapFrame.energy).toBeGreaterThan(0.1);

    // Override with external audio energy & voicing.
    const [audioFrame, activeIdx] = ev.evaluate(1.55, words, 0.9, 0.85, 1 / 60);
    expect(activeIdx).toBe(1);
    expect(audioFrame.energy).toBeGreaterThan(0.5);

    ev.reset();
    const [restFrame, restIdx] = ev.evaluate(0.1, words, null, null, 1 / 60);
    expect(restIdx).toBe(-1);
    expect(restFrame.ipa).toBe("∅");
  });

  it("computes SPS and cached spsTelemetry with monotonic peak", () => {
    const ev = new ArticulationEvaluator();
    const words: WordEvent[] = [
      { text: "Bilemedi", display_text: "", start: 1.0, end: 1.35, speaker_id: "spk_1", line_index: 0 },
      { text: "beni", display_text: "", start: 1.37, end: 1.57, speaker_id: "spk_1", line_index: 0 },
      { text: "bile", display_text: "", start: 1.59, end: 1.8, speaker_id: "spk_1", line_index: 0 },
      { text: "kaybeder", display_text: "", start: 1.82, end: 2.12, speaker_id: "spk_1", line_index: 0 },
    ];

    let sps = 0;
    for (let step = 0; step < 20; step++) {
      sps = ev.computeSps(1.0 + step * 0.055, words);
    }
    expect(sps).toBeGreaterThanOrEqual(4.0);
    expect(sps).toBeLessThanOrEqual(14.0);

    const [, peak1] = ev.spsTelemetry(1.2, words);
    const [cur2, peak2, trail2] = ev.spsTelemetry(2.0, words);
    const [curEnd, peakEnd] = ev.spsTelemetry(3.5, words);

    expect(peak1).toBeLessThanOrEqual(peak2);
    expect(peak2).toBeLessThanOrEqual(peakEnd);
    expect(peak2).toBeGreaterThanOrEqual(cur2);
    expect(peakEnd).toBeGreaterThanOrEqual(5.0);
    expect(curEnd).toBeLessThan(peakEnd);
    expect(trail2.length).toBeGreaterThanOrEqual(5);
    expect(trail2.every(([rx, sv]) => rx >= 0 && rx <= 1 && sv >= 0)).toBe(
      true,
    );

    ev.clearCache();
    expect(ev.spsTelemetry(2.0, [])).toEqual([0, 0, []]);
  });

  it("supports TapSyncSession stamping, undo, and finalize", () => {
    const words: WordEvent[] = [
      { text: "Tara", display_text: "", start: 0.2, end: 0.5, speaker_id: "spk_1", line_index: 0 },
      { text: "beni", display_text: "", start: 0.6, end: 0.9, speaker_id: "spk_1", line_index: 0 },
    ];
    const sess = new TapSyncSession(words);
    sess.start(0);
    expect(sess.tapNext(1.0, "spk_2")).toBe(0);
    expect(sess.tapNext(1.4, "spk_1")).toBe(1);
    expect(sess.undo()).toBe(1);
    expect(sess.tapNext(1.5, "spk_2")).toBe(1);
    const out = sess.finalize(2.0);
    expect(sess.active).toBe(false);
    expect(out[0].end).toBeCloseTo(1.49, 2);
    expect(out[1].start).toBe(1.5);
    expect(out[1].speaker_id).toBe("spk_2");
  });

  it("formats and parses word-by-word <MM:SS.xx> time markers with speakers and masks", () => {
    const speakers = [
      { id: "spk_1", name: "ALLAME", color: "#E86B43" },
      { id: "spk_2", name: "LEŞKER", color: "#5BB4FF" },
    ];
    const words: WordEvent[] = [
      { text: "Tara", display_text: "", start: 1.2, end: 1.55, speaker_id: "spk_1", line_index: 0 },
      { text: "beni", display_text: "", start: 1.56, end: 1.95, speaker_id: "spk_1", line_index: 0 },
      { text: "pezevenk", display_text: "P******K", start: 2.1, end: 2.75, speaker_id: "spk_2", line_index: 1 },
    ];

    const formatted = formatWordsToTimedLrc(words, speakers);
    expect(formatted).toContain("[ALLAME]");
    expect(formatted).toContain("[00:01.20] <00:01.20>Tara <00:01.56>beni");
    expect(formatted).toContain("[LEŞKER]");
    expect(formatted).toContain("[00:02.10] <00:02.10>pezevenk|P******K");
    expect(hasTimedLyrics(formatted)).toBe(true);

    const edited = formatted
      .replace("<00:01.56>beni", "<00:01.70>seni")
      .replace("<00:02.10>pezevenk|P******K", "<00:02.30>kelime|K****E");
    const [reparsed, reparsedSpeakers] = parseTimedLyrics(edited, speakers, 4.0);
    expect(reparsed).toHaveLength(3);
    expect(reparsedSpeakers).toHaveLength(2);
    expect(reparsed[1].text).toBe("seni");
    expect(reparsed[1].start).toBeCloseTo(1.7, 2);
    expect(reparsed[2].text).toBe("kelime");
    expect(reparsed[2].display_text).toBe("K****E");
    expect(reparsed[2].start).toBeCloseTo(2.3, 2);
  });

  it("parses standalone <MM:SS.xx> lines and line-level [MM:SS.xx] fallback", () => {
    const [standalone] = parseTimedLyrics("<00:04.10>Merhaba <00:04.60>dünya");
    expect(standalone).toHaveLength(2);
    expect(standalone[0].start).toBeCloseTo(4.1, 2);
    expect(standalone[1].start).toBeCloseTo(4.6, 2);

    const [lineOnly] = parseTimedLyrics("[00:05.00] İlk satır\n[00:07.00] İkinci");
    expect(lineOnly).toHaveLength(3);
    expect(lineOnly[0].start).toBeCloseTo(5.0, 2);
    expect(lineOnly[2].start).toBeCloseTo(7.0, 2);
  });

  it("articulates English digraphs, contextual c, and silent final e when language is en", () => {
    expect(wordToPhonemes("the", "en").map((s) => s.frame.ipa)).toEqual(["θ", "e"]);
    expect(wordToPhonemes("phone", "en").map((s) => s.frame.ipa)).toEqual(["f", "o", "n"]);
    expect(wordToPhonemes("cat", "en").map((s) => s.frame.ipa)).toEqual(["k", "ɑ", "t"]);
    expect(wordToPhonemes("city", "en").map((s) => s.frame.ipa)).toEqual(["s", "i", "t", "j"]);
    expect(wordToPhonemes("shake", "en").map((s) => s.frame.ipa)).toEqual(["ʃ", "ɑ", "k"]);
    expect(wordToPhonemes("the", "auto")[0].frame.ipa).toBe("θ");
  });

  it("uses standard ASCII uppercase for English words so no Turkish İ appears", () => {
    expect(upperForLanguage("time fire life", "en")).toBe("TIME FIRE LIFE");
    expect(upperForLanguage("istanbul", "tr")).toBe("İSTANBUL");
    expect(upperForLanguage("time", "auto")).toBe("TIME");
    expect(upperForLanguage("işik", "auto")).toBe("İŞİK");
  });
});

describe("sliceWordsToRange", () => {
  it("filters words to the selected range and shifts timestamps to 0", () => {
    const words = [
      { text: "bir", display_text: "", start: 5.0, end: 5.4, speaker_id: "spk_1", line_index: 0 },
      { text: "iki", display_text: "", start: 10.0, end: 10.5, speaker_id: "spk_1", line_index: 1 },
      { text: "üç", display_text: "", start: 12.0, end: 12.4, speaker_id: "spk_1", line_index: 1 },
      { text: "dört", display_text: "", start: 25.0, end: 25.5, speaker_id: "spk_1", line_index: 2 },
    ];
    const sliced = sliceWordsToRange(words, 9.0, 15.0);
    expect(sliced.map((w) => w.text)).toEqual(["iki", "üç"]);
    expect(sliced[0].start).toBeCloseTo(1.0, 3);
    expect(sliced[0].end).toBeCloseTo(1.5, 3);
    expect(sliced[0].line_index).toBe(0);
    expect(sliced[1].line_index).toBe(0);
  });
});
