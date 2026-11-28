use std::sync::LazyLock;

use regex::Regex;
use serde::{Deserialize, Serialize};

use crate::models::{ArticulatoryFrame, Speaker, WordEvent};

static STRIP_EDGE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[\W_]+|[\W_]+$").expect("valid STRIP_EDGE_RE"));
static SPEAKER_BRACKET_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\s*\[([^\[\]]+)\]\s*:?\s*(.*)$").expect("valid SPEAKER_BRACKET_RE"));
static SPEAKER_COLON_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^\s*([A-ZÇĞIİÖŞÜ0-9 _.-]{2,28}):\s*(.*)$").expect("valid SPEAKER_COLON_RE")
});
static LRC_LINE_TAG_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\[\d+:\d+(?:[.,]\d+)?\]|<\d+:\d+(?:[.,]\d+)?>").expect("valid LRC_LINE_TAG_RE")
});
static LEADING_TIME_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^\s*[\[<(]?\s*\d{1,3}:\d{1,2}(?:[:.,]\d{1,3})?\s*[\]>)]?\s*")
        .expect("valid LEADING_TIME_RE")
});
static TIME_LABEL_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^\s*\d{1,3}(?::\d{1,2}){1,2}(?:[.,]\d{1,3})?\s*$").expect("valid TIME_LABEL_RE")
});
static SECTION_LABEL_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)^\s*(intro|outro|verse|chorus|pre[- ]?chorus|post[- ]?chorus|hook|bridge|refrain|interlude|instrumental|enstr[üu]mantal|music|m[üu]zik|beat|skit|solo|sample|scratch|applause|nakarat|k[öo]pr[üu]|koro|k[ıi]ta|b[öo]l[üu]m|giri[şs]|[çc][ıi]k[ıi][şs]|biti[şs]|sav|d[öo]rtl[üu]k|part|x\d+|\d+x)(\s*[-–—:]?\s*\d*)?\s*$",
    )
    .expect("valid SECTION_LABEL_RE")
});

/// Timestamps, section markers like `[Nakarat]`, and long lyric lines are never speaker names.
pub fn is_non_speaker_label(label: &str) -> bool {
    let trimmed = label.trim();
    if trimmed.is_empty()
        || trimmed.chars().count() > 28
        || trimmed.split_whitespace().count() > 3
        || !trimmed.chars().any(|c| c.is_alphabetic())
    {
        return true;
    }
    TIME_LABEL_RE.is_match(trimmed) || SECTION_LABEL_RE.is_match(trimmed)
}

static LRC_META_TAG_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^\s*\[(?:ar|ti|al|au|by|offset|length|re|ve|id)\s*:.*\]\s*$")
        .expect("valid LRC_META_TAG_RE")
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PhonemeSpec {
    pub frame: ArticulatoryFrame,
    pub rel_duration: f32,
    pub is_vowel: bool,
}

fn map_stylized_char(ch: char) -> char {
    match ch {
        'ᴀ' => 'a',
        'ʙ' => 'b',
        'ᴄ' => 'c',
        'ᴅ' => 'd',
        'ᴇ' => 'e',
        'ꜰ' => 'f',
        'ɢ' | 'ɡ' => 'g',
        'ʜ' => 'h',
        'ɪ' => 'ı',
        'ᴊ' => 'j',
        'ᴋ' => 'k',
        'ʟ' | 'Ɩ' => 'l',
        'ᴍ' => 'm',
        'ɴ' => 'n',
        'ᴏ' => 'o',
        'ᴘ' => 'p',
        'ʀ' => 'r',
        'ꜱ' => 's',
        'ᴛ' => 't',
        'ᴜ' => 'u',
        'ᴠ' => 'v',
        'ᴡ' => 'w',
        'ʏ' => 'y',
        'ᴢ' => 'z',
        _ => ch,
    }
}

/// Normalize stylized Unicode small-caps and IPA homoglyphs back to standard letters.
pub fn normalize_stylized_text(text: &str) -> String {
    text.chars().map(map_stylized_char).collect()
}

/// Locale-safe Turkish lowercase conversion preserving I->ı and İ->i.
pub fn tr_lower(text: &str) -> String {
    let cleaned = normalize_stylized_text(text)
        .replace("i\u{0307}", "i")
        .replace("I\u{0307}", "i");
    let mut out = String::with_capacity(cleaned.len());
    for ch in cleaned.chars() {
        match ch {
            'I' => out.push('ı'),
            'İ' => out.push('i'),
            _ => {
                for lc in ch.to_lowercase() {
                    out.push(lc);
                }
            }
        }
    }
    out
}

/// Locale-safe Turkish uppercase conversion preserving i->İ and ı->I.
pub fn tr_upper(text: &str) -> String {
    let normalized = normalize_stylized_text(text);
    let mut out = String::with_capacity(normalized.len());
    for ch in normalized.chars() {
        match ch {
            'i' => out.push('İ'),
            'ı' => out.push('I'),
            _ => {
                for uc in ch.to_uppercase() {
                    out.push(uc);
                }
            }
        }
    }
    out
}

fn is_turkish_vowel(ch: char) -> bool {
    matches!(
        ch,
        'a' | 'e' | 'ı' | 'i' | 'o' | 'ö' | 'u' | 'ü' | 'â' | 'î' | 'û'
    )
}

fn is_front_vowel(ch: char) -> bool {
    matches!(ch, 'e' | 'i' | 'ö' | 'ü' | 'î' | 'û')
}

fn clean_phonetic_core(word: &str) -> String {
    let lowered = tr_lower(word.trim());
    STRIP_EDGE_RE.replace_all(&lowered, "").into_owned()
}

fn syllabify_simple_token(token: &str) -> Vec<String> {
    let letters: Vec<char> = token.chars().filter(|ch| ch.is_alphabetic()).collect();
    if letters.is_empty() {
        return if token.chars().any(|ch| ch.is_alphanumeric()) {
            vec![token.to_string()]
        } else {
            Vec::new()
        };
    }

    let vowel_indices: Vec<usize> = letters
        .iter()
        .enumerate()
        .filter_map(|(i, &ch)| is_turkish_vowel(ch).then_some(i))
        .collect();

    if vowel_indices.len() <= 1 {
        return vec![letters.into_iter().collect()];
    }

    let mut syllables = Vec::with_capacity(vowel_indices.len());
    let mut start = 0usize;
    for idx in 0..(vowel_indices.len() - 1) {
        let v1 = vowel_indices[idx];
        let v2 = vowel_indices[idx + 1];
        let consonants_between = v2 - v1 - 1;
        // Standard TDK rule: between two vowels, the last consonant starts the next syllable
        let split_at = if consonants_between == 0 { v2 } else { v2 - 1 };
        if split_at > start {
            syllables.push(letters[start..split_at].iter().collect::<String>());
        }
        start = split_at;
    }
    if start < letters.len() {
        syllables.push(letters[start..].iter().collect::<String>());
    }
    syllables.into_iter().filter(|s| !s.is_empty()).collect()
}

/// Split a Turkish word into phonetic syllables.
pub fn syllabify_turkish(word: &str) -> Vec<String> {
    let core = clean_phonetic_core(word);
    if core.is_empty() {
        return Vec::new();
    }

    let mut all_syllables: Vec<String> = Vec::new();
    for part in core.split('-').filter(|p| !p.is_empty()) {
        for sub in part.split('\'').filter(|sp| !sp.is_empty()) {
            let sub_sylls = syllabify_simple_token(sub);
            if !sub_sylls.is_empty()
                && !all_syllables.is_empty()
                && !sub_sylls[0].chars().any(is_turkish_vowel)
            {
                if let Some(last) = all_syllables.last_mut() {
                    last.push_str(&sub_sylls[0]);
                }
                all_syllables.extend(sub_sylls.into_iter().skip(1));
            } else {
                all_syllables.extend(sub_sylls);
            }
        }
    }
    all_syllables
}

/// Count phonetic syllables in a Turkish word.
pub fn count_syllables(word: &str) -> usize {
    syllabify_turkish(word).len()
}

#[allow(clippy::too_many_arguments)]
fn make_target(
    ch: &str,
    ipa: &str,
    manner: &str,
    place: &str,
    jaw: f32,
    lip_close: f32,
    lip_round: f32,
    lip_dental: f32,
    tip_x: f32,
    tip_y: f32,
    blade_y: f32,
    body_x: f32,
    body_y: f32,
    velum: f32,
    voicing: f32,
    constriction: f32,
    constriction_place: f32,
    energy: f32,
    f1: f32,
    f2: f32,
    rel_dur: f32,
    is_vowel: bool,
) -> PhonemeSpec {
    PhonemeSpec {
        frame: ArticulatoryFrame {
            jaw_open: jaw,
            lip_close,
            lip_round,
            lip_dental,
            tongue_tip_x: tip_x,
            tongue_tip_y: tip_y,
            tongue_blade_y: blade_y,
            tongue_body_x: body_x,
            tongue_body_y: body_y,
            velum_open: velum,
            voicing,
            constriction,
            constriction_place,
            energy,
            ipa: ipa.to_string(),
            turkish_char: ch.to_string(),
            manner_label: manner.to_string(),
            place_label: place.to_string(),
            f1_hz: f1,
            f2_hz: f2,
        },
        rel_duration: rel_dur,
        is_vowel,
    }
}

fn lookup_phoneme(ch: char) -> Option<PhonemeSpec> {
    let spec = match ch {
        // Vowels (8 core Turkish vowels)
        'a' => make_target(
            "a", "ɑ", "Açık Ünlü", "Arka",
            0.88, 0.0, 0.05, 0.0, 0.35, 0.08, 0.14, 0.22, 0.14,
            0.04, 1.0, 0.05, 0.70, 0.95, 760.0, 1180.0, 1.65, true,
        ),
        'e' => make_target(
            "e", "e", "Orta Ünlü", "Ön",
            0.55, 0.0, 0.0, 0.0, 0.68, 0.36, 0.58, 0.78, 0.56,
            0.02, 1.0, 0.08, 0.45, 0.90, 500.0, 1950.0, 1.55, true,
        ),
        'ı' => make_target(
            "ı", "ɯ", "Kapalı Ünlü", "Arka Düz",
            0.24, 0.05, 0.0, 0.0, 0.36, 0.26, 0.38, 0.24, 0.74,
            0.0, 1.0, 0.18, 0.72, 0.82, 360.0, 1280.0, 1.45, true,
        ),
        'i' => make_target(
            "i", "i", "Kapalı Ünlü", "Ön Düz",
            0.22, 0.05, 0.0, 0.0, 0.76, 0.55, 0.82, 0.92, 0.84,
            0.0, 1.0, 0.18, 0.48, 0.86, 290.0, 2320.0, 1.50, true,
        ),
        'o' => make_target(
            "o", "o", "Orta Ünlü", "Arka Yuvarlak",
            0.48, 0.18, 0.84, 0.0, 0.28, 0.16, 0.24, 0.18, 0.52,
            0.02, 1.0, 0.14, 0.74, 0.88, 480.0, 920.0, 1.60, true,
        ),
        'ö' => make_target(
            "ö", "ø", "Orta Ünlü", "Ön Yuvarlak",
            0.46, 0.16, 0.78, 0.0, 0.66, 0.36, 0.58, 0.76, 0.56,
            0.02, 1.0, 0.14, 0.46, 0.88, 460.0, 1620.0, 1.55, true,
        ),
        'u' => make_target(
            "u", "u", "Kapalı Ünlü", "Arka Yuvarlak",
            0.24, 0.26, 0.96, 0.0, 0.24, 0.22, 0.32, 0.16, 0.80,
            0.0, 1.0, 0.22, 0.76, 0.84, 320.0, 820.0, 1.50, true,
        ),
        'ü' => make_target(
            "ü", "y", "Kapalı Ünlü", "Ön Yuvarlak",
            0.22, 0.24, 0.92, 0.0, 0.74, 0.54, 0.80, 0.90, 0.84,
            0.0, 1.0, 0.22, 0.48, 0.85, 295.0, 1880.0, 1.50, true,
        ),
        // Plosives
        'p' => make_target(
            "p", "p", "Ötümsüz Patlamalı", "Çift Dudak",
            0.04, 1.0, 0.05, 0.0, 0.45, 0.24, 0.30, 0.46, 0.34,
            0.0, 0.0, 1.0, 0.02, 0.72, 320.0, 1100.0, 0.85, false,
        ),
        'b' => make_target(
            "b", "b", "Ötümlü Patlamalı", "Çift Dudak",
            0.05, 1.0, 0.05, 0.0, 0.45, 0.24, 0.30, 0.46, 0.34,
            0.0, 1.0, 1.0, 0.02, 0.78, 320.0, 1150.0, 0.88, false,
        ),
        't' => make_target(
            "t", "t", "Ötümsüz Patlamalı", "Diş-Diş Eti",
            0.14, 0.0, 0.0, 0.0, 0.96, 0.98, 0.74, 0.58, 0.46,
            0.0, 0.0, 1.0, 0.22, 0.74, 340.0, 1750.0, 0.85, false,
        ),
        'd' => make_target(
            "d", "d", "Ötümlü Patlamalı", "Diş-Diş Eti",
            0.15, 0.0, 0.0, 0.0, 0.95, 0.98, 0.74, 0.58, 0.46,
            0.0, 1.0, 1.0, 0.22, 0.80, 340.0, 1750.0, 0.88, false,
        ),
        'k' => make_target(
            "k", "k", "Ötümsüz Patlamalı", "Art Damak",
            0.24, 0.0, 0.0, 0.0, 0.32, 0.18, 0.42, 0.20, 0.98,
            0.0, 0.0, 1.0, 0.78, 0.76, 350.0, 1450.0, 0.90, false,
        ),
        'g' => make_target(
            "g", "ɡ", "Ötümlü Patlamalı", "Art Damak",
            0.24, 0.0, 0.0, 0.0, 0.32, 0.18, 0.42, 0.20, 0.98,
            0.0, 1.0, 1.0, 0.78, 0.82, 350.0, 1450.0, 0.92, false,
        ),
        // Affricates
        'ç' => make_target(
            "ç", "tʃ", "Ötümsüz Patlamalı-Sürtünmeli", "Ön Damak",
            0.18, 0.05, 0.36, 0.0, 0.82, 0.88, 0.94, 0.72, 0.68,
            0.0, 0.0, 0.94, 0.38, 0.80, 360.0, 1980.0, 1.05, false,
        ),
        'c' => make_target(
            "c", "dʒ", "Ötümlü Patlamalı-Sürtünmeli", "Ön Damak",
            0.18, 0.05, 0.36, 0.0, 0.82, 0.88, 0.94, 0.72, 0.68,
            0.0, 1.0, 0.94, 0.38, 0.84, 360.0, 1980.0, 1.05, false,
        ),
        // Fricatives
        'f' => make_target(
            "f", "f", "Ötümsüz Sürtünmeli", "Diş-Dudak",
            0.08, 0.52, 0.0, 0.98, 0.45, 0.22, 0.28, 0.46, 0.32,
            0.0, 0.0, 0.78, 0.10, 0.68, 380.0, 1350.0, 1.05, false,
        ),
        'v' => make_target(
            "v", "v", "Ötümlü Sürtünmeli", "Diş-Dudak",
            0.09, 0.48, 0.0, 0.94, 0.45, 0.22, 0.28, 0.46, 0.32,
            0.0, 1.0, 0.72, 0.10, 0.76, 380.0, 1350.0, 0.95, false,
        ),
        's' => make_target(
            "s", "s", "Ötümsüz Sürtünmeli", "Diş Eti",
            0.10, 0.0, 0.0, 0.0, 0.92, 0.86, 0.70, 0.60, 0.48,
            0.0, 0.0, 0.82, 0.24, 0.75, 330.0, 1820.0, 1.10, false,
        ),
        'z' => make_target(
            "z", "z", "Ötümlü Sürtünmeli", "Diş Eti",
            0.10, 0.0, 0.0, 0.0, 0.92, 0.84, 0.70, 0.60, 0.48,
            0.0, 1.0, 0.78, 0.24, 0.80, 330.0, 1820.0, 1.00, false,
        ),
        'ş' => make_target(
            "ş", "ʃ", "Ötümsüz Sürtünmeli", "Arka Diş Eti",
            0.16, 0.06, 0.48, 0.0, 0.78, 0.74, 0.88, 0.70, 0.66,
            0.0, 0.0, 0.80, 0.40, 0.78, 360.0, 1960.0, 1.10, false,
        ),
        'j' => make_target(
            "j", "ʒ", "Ötümlü Sürtünmeli", "Arka Diş Eti",
            0.16, 0.06, 0.48, 0.0, 0.78, 0.74, 0.88, 0.70, 0.66,
            0.0, 1.0, 0.76, 0.40, 0.82, 360.0, 1960.0, 1.00, false,
        ),
        'h' => make_target(
            "h", "h", "Ötümsüz Sürtünmeli", "Gırtlak",
            0.42, 0.0, 0.08, 0.0, 0.42, 0.22, 0.30, 0.44, 0.34,
            0.0, 0.0, 0.50, 0.96, 0.62, 520.0, 1450.0, 0.92, false,
        ),
        // Nasals
        'm' => make_target(
            "m", "m", "Genizsil", "Çift Dudak",
            0.04, 0.98, 0.04, 0.0, 0.44, 0.24, 0.30, 0.46, 0.34,
            0.96, 1.0, 0.96, 0.02, 0.82, 300.0, 1100.0, 1.00, false,
        ),
        'n' => make_target(
            "n", "n", "Genizsil", "Diş-Diş Eti",
            0.14, 0.0, 0.0, 0.0, 0.94, 0.96, 0.72, 0.58, 0.44,
            0.96, 1.0, 0.95, 0.22, 0.82, 310.0, 1680.0, 1.00, false,
        ),
        // Liquids & Glides
        'l' => make_target(
            "l", "ɫ", "Yansız Akıcı", "Diş Eti",
            0.24, 0.0, 0.0, 0.0, 0.92, 0.92, 0.60, 0.42, 0.48,
            0.0, 1.0, 0.52, 0.24, 0.80, 390.0, 1420.0, 0.95, false,
        ),
        'r' => make_target(
            "r", "ɾ", "Tek Vuruşlu", "Diş Eti",
            0.24, 0.0, 0.05, 0.0, 0.88, 0.78, 0.56, 0.52, 0.42,
            0.0, 1.0, 0.58, 0.26, 0.80, 420.0, 1500.0, 0.90, false,
        ),
        'y' => make_target(
            "y", "j", "Sürtünmesiz Akıcı", "Ön Damak",
            0.20, 0.0, 0.0, 0.0, 0.72, 0.50, 0.86, 0.90, 0.88,
            0.0, 1.0, 0.38, 0.52, 0.82, 290.0, 2280.0, 0.95, false,
        ),
        'ğ' => make_target(
            "ğ", "ː", "Uzatma / Yumuşak G", "Art Damak",
            0.38, 0.0, 0.10, 0.0, 0.40, 0.22, 0.32, 0.26, 0.58,
            0.0, 1.0, 0.08, 0.75, 0.86, 440.0, 1350.0, 1.20, true,
        ),
        // Circumflex & loan character aliases
        'â' => make_target(
            "â", "aː", "İnce Açık Ünlü", "Ön-Orta",
            0.82, 0.0, 0.02, 0.0, 0.52, 0.14, 0.26, 0.52, 0.22,
            0.03, 1.0, 0.06, 0.55, 0.95, 720.0, 1520.0, 1.75, true,
        ),
        'î' => return lookup_phoneme('i'),
        'û' => return lookup_phoneme('ü'),
        'q' => return lookup_phoneme('k'),
        'w' => return lookup_phoneme('v'),
        'x' => return lookup_phoneme('s'),
        _ => return None,
    };
    Some(spec)
}

/// Convert a Turkish word into contextualized phoneme specs.
pub fn word_to_phonemes(word: &str) -> Vec<PhonemeSpec> {
    let core = clean_phonetic_core(word);
    let chars: Vec<(char, PhonemeSpec)> = core
        .chars()
        .filter_map(|ch| lookup_phoneme(ch).map(|spec| (ch, spec)))
        .collect();
    if chars.is_empty() {
        return Vec::new();
    }

    let mut specs = Vec::with_capacity(chars.len());
    for idx in 0..chars.len() {
        let (ch, ref base) = chars[idx];
        let prev = if idx > 0 { Some(&chars[idx - 1]) } else { None };
        let next_ch = chars.get(idx + 1).map(|(c, _)| *c);

        // yumuşak g lengthens/glides from the previous vowel
        if ch == 'ğ' {
            if let Some((_, prev_spec)) = prev {
                let mut frame = prev_spec.frame.clone();
                frame.ipa = format!("{}ː", prev_spec.frame.ipa);
                frame.turkish_char = "ğ".to_string();
                frame.manner_label = "Ünlü Uzaması".to_string();
                specs.push(PhonemeSpec {
                    frame,
                    rel_duration: 1.15,
                    is_vowel: true,
                });
                continue;
            }
        }

        let mut frame = base.frame.clone();
        // Palatalization of k / g / l adjacent to front vowels
        let adjacent_front = prev.is_some_and(|(c, _)| is_front_vowel(*c))
            || next_ch.is_some_and(is_front_vowel);
        if matches!(ch, 'k' | 'g' | 'l') && adjacent_front {
            frame.tongue_body_x = (frame.tongue_body_x + 0.36).min(1.0);
            frame.constriction_place = if ch == 'l' { 0.28 } else { 0.56 };
            match ch {
                'k' => {
                    frame.ipa = "c".to_string();
                    frame.place_label = "Ön Damak".to_string();
                }
                'g' => {
                    frame.ipa = "ɟ".to_string();
                    frame.place_label = "Ön Damak".to_string();
                }
                _ => {
                    frame.ipa = "lʲ".to_string();
                    frame.place_label = "Ön Diş Eti".to_string();
                }
            }
        }

        specs.push(PhonemeSpec {
            frame,
            rel_duration: base.rel_duration,
            is_vowel: base.is_vowel,
        });
    }
    specs
}

fn resolve_speaker(updated_speakers: &mut Vec<Speaker>, raw_name: &str, current: &str) -> String {
    const PALETTE: [&str; 4] = ["#E86B43", "#5BB4FF", "#58E888", "#E879F9"];
    let trimmed = raw_name.trim();
    let norm = tr_lower(trimmed);
    for spk in updated_speakers.iter() {
        if tr_lower(spk.name.trim()) == norm {
            return spk.id.clone();
        }
    }
    if updated_speakers.len() >= PALETTE.len() {
        return current.to_string();
    }
    let new_id = format!("spk_{}", updated_speakers.len() + 1);
    let color = PALETTE[updated_speakers.len() % PALETTE.len()];
    updated_speakers.push(Speaker::new(new_id.clone(), tr_upper(trimmed), color));
    new_id
}

/// Parse raw lyrics with optional `[SPEAKER]` / `SPEAKER:` headers and `spoken|DISPLAY` masks.
pub fn parse_lyrics_script(raw_text: &str, speakers: &[Speaker]) -> (Vec<WordEvent>, Vec<Speaker>) {
    let mut updated_speakers = speakers.to_vec();
    if updated_speakers.is_empty() {
        updated_speakers.push(Speaker::default());
    }

    let mut current_speaker_id = updated_speakers[0].id.clone();
    let mut events = Vec::new();
    let mut cursor_time = 0.25_f64;
    let mut line_idx = 0usize;

    for raw_line in raw_text.lines() {
        let trimmed = normalize_stylized_text(raw_line.trim());
        if trimmed.is_empty() || LRC_META_TAG_RE.is_match(&trimmed) {
            continue;
        }
        let stripped = LRC_LINE_TAG_RE.replace_all(&trimmed, "");
        let stripped = LEADING_TIME_RE.replace(&stripped, "");
        let mut line = stripped.trim().to_string();
        if line.is_empty() {
            continue;
        }

        if let Some(caps) = SPEAKER_BRACKET_RE.captures(&line) {
            if !is_non_speaker_label(&caps[1]) {
                current_speaker_id =
                    resolve_speaker(&mut updated_speakers, &caps[1], &current_speaker_id);
            }
            let rest = caps[2].trim().to_string();
            if rest.is_empty() {
                continue;
            }
            line = rest;
        } else if let Some(caps) = SPEAKER_COLON_RE.captures(&line) {
            let candidate = caps[1].trim();
            if !is_non_speaker_label(candidate)
                && candidate == tr_upper(candidate)
                && candidate.split_whitespace().count() <= 3
            {
                current_speaker_id =
                    resolve_speaker(&mut updated_speakers, candidate, &current_speaker_id);
                let rest = caps[2].trim().to_string();
                if rest.is_empty() {
                    continue;
                }
                line = rest;
            }
        }

        let mut added_any = false;
        for token in line.split_whitespace() {
            let (spoken, display) = if let Some((left, right)) = token.split_once('|') {
                let s = left.trim();
                let d = right.trim();
                let spoken = if s.is_empty() {
                    d.to_string()
                } else {
                    s.to_string()
                };
                (spoken, d.to_string())
            } else {
                (token.trim().to_string(), String::new())
            };
            if spoken.is_empty() {
                continue;
            }
            let sylls = count_syllables(&spoken).max(1) as f64;
            let dur = (sylls * 0.17).max(0.14);
            events.push(WordEvent::new(
                spoken,
                display,
                cursor_time,
                cursor_time + dur,
                current_speaker_id.clone(),
                line_idx,
            ));
            cursor_time += dur + 0.04;
            added_any = true;
        }

        if added_any {
            line_idx += 1;
            cursor_time += 0.12;
        }
    }

    (events, updated_speakers)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_normalize_stylized_text() {
        assert_eq!(normalize_stylized_text("ꜱᴇꜱ ᴀɴᴀᴛᴏᴍɪꜱɪ"), "ses anatomısı");
        assert_eq!(normalize_stylized_text("ɡʟɪᴛ"), "glıt");
        assert_eq!(normalize_stylized_text("ɡʟƖᴛ"), "gllt");
    }

    #[test]
    fn test_turkish_case_mapping() {
        assert_eq!(tr_lower("İSTANBUL IĞDIR"), "istanbul ığdır");
        assert_eq!(tr_lower("i\u{0307}stanbul I\u{0307}ğdır"), "istanbul iğdır");
        assert_eq!(tr_upper("istanbul ığdır"), "İSTANBUL IĞDIR");
        assert_eq!(tr_upper("vikipedi'l"), "VİKİPEDİ'L");
    }

    #[test]
    fn test_turkish_syllabification() {
        assert_eq!(syllabify_turkish("delü"), vec!["de", "lü"]);
        assert_eq!(syllabify_turkish("bakalım"), vec!["ba", "ka", "lım"]);
        assert_eq!(
            syllabify_turkish("türkiye'nin"),
            vec!["tür", "ki", "ye", "nin"]
        );
        assert_eq!(syllabify_turkish("saat"), vec!["sa", "at"]);
        assert_eq!(count_syllables("VİKİPEDİ'L"), 4);
        assert_eq!(count_syllables("pezevenk"), 3);
        assert_eq!(count_syllables("..."), 0);
    }

    #[test]
    fn test_lyrics_script_speaker_and_censor_mask() {
        let raw = "[ALLAME]\nTara beni bakalım\n[LEŞKER AŞAKIR]\ndepolara pezevenk|P******K";
        let speakers = vec![Speaker::new("spk_1", "ALLAME", "#E86B43")];
        let (words, out_speakers) = parse_lyrics_script(raw, &speakers);

        assert_eq!(out_speakers.len(), 2);
        assert_eq!(out_speakers[1].name, "LEŞKER AŞAKIR");

        let word_texts: Vec<&str> = words.iter().map(|w| w.text.as_str()).collect();
        assert_eq!(
            word_texts,
            vec!["Tara", "beni", "bakalım", "depolara", "pezevenk"]
        );
        let last = words.last().unwrap();
        assert_eq!(last.display_text, "P******K");
        assert_eq!(last.effective_display(), "P******K");
        assert_eq!(words[0].speaker_id, "spk_1");
        assert_eq!(last.speaker_id, "spk_2");
    }

    #[test]
    fn test_lyrics_script_colon_and_lrc_tags() {
        let raw = "[ar:Allame]\n[00:12.34]ALLAME: Merhaba <00:12.80>dünya\n[00:15.00] |GİZLİ";
        let (words, out_speakers) = parse_lyrics_script(raw, &[]);
        assert_eq!(out_speakers.len(), 2);
        assert_eq!(out_speakers[0].name, "KONUŞMACI 1");
        assert_eq!(out_speakers[1].name, "ALLAME");
        assert_eq!(words.len(), 3);
        assert_eq!(words[0].text, "Merhaba");
        assert_eq!(words[0].speaker_id, "spk_2");
        assert_eq!(words[1].text, "dünya");
        assert_eq!(words[2].text, "GİZLİ");
        assert_eq!(words[2].display_text, "GİZLİ");
    }

    #[test]
    fn test_non_speaker_labels_ignored_and_capped() {
        let raw = "\
[ 00:04.43 ] Merhaba\n\
00:04.43 dünya\n\
[Nakarat]\n\
[Verse 2]\n\
[x2]\n\
[Müzik]\n\
[bu satır uzun bir şarkı sözüdür]\n\
2024: bir şey\n\
[ALLAME]\n\
söz\n\
[S2]\n\
a\n\
[S3]\n\
b\n\
[S4]\n\
c\n\
[S5]\n\
d";
        let (words, out_speakers) = parse_lyrics_script(raw, &[]);
        assert_eq!(out_speakers.len(), 4);
        assert_eq!(out_speakers[0].name, "KONUŞMACI 1");
        assert_eq!(out_speakers[1].name, "ALLAME");
        assert!(words.iter().any(|w| w.text == "Merhaba"));
        assert!(!out_speakers.iter().any(|s| s.name.contains("00:04")));
        assert!(!out_speakers.iter().any(|s| s.name == "NAKARAT"));
    }

    #[test]
    fn test_articulatory_targets_and_palatalization() {
        let ka = word_to_phonemes("ka");
        let ki = word_to_phonemes("ki");
        assert_eq!(ka[0].frame.ipa, "k");
        assert_eq!(ki[0].frame.ipa, "c");
        assert!(ki[0].frame.tongue_body_x > ka[0].frame.tongue_body_x);

        let ma = word_to_phonemes("ma");
        assert!(ma[0].frame.velum_open > 0.8);
        assert!(ma[0].frame.lip_close > 0.8);
        assert!(ma[1].frame.jaw_open > 0.7);

        let ga = word_to_phonemes("ga");
        let gel = word_to_phonemes("gel");
        assert_eq!(ga[0].frame.ipa, "ɡ");
        assert_eq!(gel[0].frame.ipa, "ɟ");
        assert_eq!(gel[2].frame.ipa, "lʲ");

        let dag = word_to_phonemes("dağ");
        assert_eq!(dag[2].frame.ipa, "ɑː");
        assert_eq!(dag[2].frame.turkish_char, "ğ");
        assert!(dag[2].is_vowel);

        let aliases = word_to_phonemes("âîûqwx");
        assert_eq!(aliases.len(), 6);
        assert_eq!(aliases[0].frame.ipa, "aː");
        assert_eq!(aliases[1].frame.ipa, "i");
        assert_eq!(aliases[2].frame.ipa, "y");
        assert_eq!(aliases[3].frame.ipa, "k");
        assert_eq!(aliases[4].frame.ipa, "v");
        assert_eq!(aliases[5].frame.ipa, "s");
    }
}
