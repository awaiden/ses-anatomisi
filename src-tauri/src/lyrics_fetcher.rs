//! Synced LRC, Enhanced LRC, direct track URL, and multi-result search via LRCLIB API.

use crate::models::{AudioMetadata, LrcFetchResult, LrcSearchCandidate, Speaker, WordEvent};
use crate::phonetics::{count_syllables, normalize_stylized_text, tr_lower, tr_upper};
use regex::Regex;
use reqwest::Client;
use serde_json::Value;
use std::collections::HashSet;
use std::path::Path;
use std::process::Command;
use std::sync::LazyLock;
use std::time::Duration;

const LRCLIB_USER_AGENT: &str = "SesAnatomisiStudio/0.2 (https://github.com/sesanatomisi)";
const SPEAKER_PALETTE: [&str; 4] = ["#E86B43", "#5BB4FF", "#58E888", "#E879F9"];
const NOISE_TOKENS: &[&str] = &[
    "mp3",
    "wav",
    "flac",
    "m4a",
    "ogg",
    "mp4",
    "webm",
    "opus",
    "audio",
    "video",
    "official",
    "lyrics",
    "mastered",
    "remastered",
];

static LRC_TAG_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\[(\d+):(\d+(?:[.,]\d+)?)\]").expect("valid LRC_TAG_RE"));
static LRC_META_LINE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^\s*\[(?:ar|ti|al|au|by|offset|length|re|ve|id)\s*:.*\]\s*$")
        .expect("valid LRC_META_LINE_RE")
});
static SPEAKER_HEADER_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\s*\[([^\[\]]+)\]\s*:?\s*$").expect("valid SPEAKER_HEADER_RE"));
static ENHANCED_LRC_TS_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"<(\d+):(\d+(?:[.,]\d+)?)>").expect("valid ENHANCED_LRC_TS_RE"));
static LRCLIB_URL_ID_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(?:https?://)?(?:www\.)?lrclib\.net/(?:tracks|api/get)/(\d+)")
        .expect("valid LRCLIB_URL_ID_RE")
});
static PURE_TRACK_ID_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^#?(\d{4,10})$").expect("valid PURE_TRACK_ID_RE"));
static YT_BRACKET_ID_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\s*\[[A-Za-z0-9_-]{11}\]\s*").expect("valid YT_BRACKET_ID_RE"));
static YT_NOISE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)\s*[(\[](?:official\s*(?:music\s*)?(?:video|audio|lyric\s*video|visualizer|hd|4k)?|lyrics?|sözleri|hd|4k|hq|flac|wav|mp3|320\s*kbps|remastered|clean|explicit|prod\.?[^)\]]*|ft\.?[^)\]]*|feat\.?[^)\]]*)[)\]]",
    )
    .expect("valid YT_NOISE_RE")
});
static ANY_PARENS_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\s*[(\[][^)\]]*[)\]]").expect("valid ANY_PARENS_RE"));
static FEAT_TAIL_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\s+(?:feat\.?|ft\.?|prod\.?)\s+.*$").expect("valid FEAT_TAIL_RE")
});
static TOPIC_SUFFIX_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\s*-\s*Topic$").expect("valid TOPIC_SUFFIX_RE"));
static TOKEN_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"[a-zçğıöşüâîû0-9]+").expect("valid TOKEN_RE"));
static MULTI_SPACE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\s+").expect("valid MULTI_SPACE_RE"));
static UNDERSCORE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"_+").expect("valid UNDERSCORE_RE"));
static TRACK_NUM_DASH_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\d{1,3}\s*[-.)]+\s*").expect("valid TRACK_NUM_DASH_RE"));
static TRACK_NUM_SPACE_LETTER_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^\d{1,2}\s+([A-Za-zÇĞİÖŞÜçğıöşü])").expect("valid TRACK_NUM_SPACE_LETTER_RE")
});
static ARTIST_TITLE_SPLIT_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\s+[-–—]\s+").expect("valid ARTIST_TITLE_SPLIT_RE"));

/// Extract numeric track ID from `https://lrclib.net/tracks/<id>`, `/api/get/<id>`, or `#<id>`.
pub fn extract_lrclib_track_id(text: &str) -> Option<i64> {
    let s = text.trim();
    if s.is_empty() {
        return None;
    }
    if let Some(caps) = LRCLIB_URL_ID_RE.captures(s) {
        return caps.get(1).and_then(|m| m.as_str().parse::<i64>().ok());
    }
    if let Some(caps) = PURE_TRACK_ID_RE.captures(s) {
        return caps.get(1).and_then(|m| m.as_str().parse::<i64>().ok());
    }
    None
}

/// Return `true` if at least one line has `[MM:SS.xx]` LRC timestamps followed by lyric text.
pub fn has_lrc_timestamps(text: &str) -> bool {
    for raw_line in text.lines() {
        if LRC_TAG_RE.is_match(raw_line) {
            let cleaned = LRC_TAG_RE.replace_all(raw_line, "");
            if !cleaned.trim().is_empty() {
                return true;
            }
        }
    }
    false
}

/// Infer `(artist, title)` from a local media filename cleanly.
pub fn parse_filename_metadata(path: &Path) -> (String, String) {
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or_default();
    let s = stem
        .replace("_-_", " - ")
        .replace("_–_", " - ")
        .replace("_—_", " - ");
    let s = UNDERSCORE_RE.replace_all(&s, " ");
    let s = s.trim();
    let s = TRACK_NUM_DASH_RE.replace(s, "");
    let s = TRACK_NUM_SPACE_LETTER_RE.replace(&s, "$1");
    let s = YT_BRACKET_ID_RE.replace_all(&s, " ");
    let s = YT_NOISE_RE.replace_all(&s, "");
    let s = MULTI_SPACE_RE.replace_all(&s, " ");
    let s = s
        .trim_matches(&[' ', '-', '–', '—', '|', '•', '·'][..])
        .to_string();

    let parts: Vec<&str> = ARTIST_TITLE_SPLIT_RE.splitn(&s, 2).collect();
    if parts.len() == 2 {
        let left = parts[0].trim();
        let right = parts[1].trim();
        if !left.is_empty() && !right.is_empty() {
            return (left.to_string(), right.to_string());
        }
    }
    (String::new(), s)
}

/// Read embedded audio tags via `ffprobe` and fill missing fields from the filename.
pub fn extract_audio_metadata(path: &Path) -> AudioMetadata {
    let mut title = String::new();
    let mut artist = String::new();
    let mut album = String::new();
    let mut duration_sec = 0.0_f64;

    if let Ok(output) = Command::new("ffprobe")
        .args(["-v", "quiet", "-print_format", "json", "-show_format"])
        .arg(path)
        .output()
    {
        if output.status.success() && !output.stdout.is_empty() {
            if let Ok(data) = serde_json::from_slice::<Value>(&output.stdout) {
                if let Some(fmt) = data.get("format") {
                    duration_sec = fmt
                        .get("duration")
                        .and_then(|v| {
                            v.as_f64()
                                .or_else(|| v.as_str().and_then(|s| s.parse::<f64>().ok()))
                        })
                        .unwrap_or(0.0);

                    if let Some(raw_tags) = fmt.get("tags").and_then(|v| v.as_object()) {
                        let get_tag = |keys: &[&str]| -> String {
                            for key in keys {
                                for (k, v) in raw_tags {
                                    if k.eq_ignore_ascii_case(key) {
                                        if let Some(s) = v.as_str() {
                                            let trimmed = s.trim();
                                            if !trimmed.is_empty() {
                                                return trimmed.to_string();
                                            }
                                        }
                                    }
                                }
                            }
                            String::new()
                        };
                        title = get_tag(&["title", "track"]);
                        artist = get_tag(&["artist", "album_artist", "albumartist", "performer"]);
                        album = get_tag(&["album"]);
                    }
                }
            }
        }
    }

    let (fn_artist, fn_title) = parse_filename_metadata(path);
    if artist.is_empty() && title.is_empty() {
        artist = fn_artist;
        title = fn_title;
    } else {
        if title.is_empty() {
            title = fn_title;
        }
        if artist.is_empty() {
            artist = fn_artist;
        }
    }

    AudioMetadata {
        title: title.trim().to_string(),
        artist: artist.trim().to_string(),
        album: album.trim().to_string(),
        duration_sec,
    }
}

fn split_artist_title_from_string(text: &str) -> (String, String) {
    let clean = YT_BRACKET_ID_RE.replace_all(text, " ");
    let clean = YT_NOISE_RE.replace_all(&clean, "");
    let clean = clean.trim_matches(&[' ', '-', '–', '—', '|', '•', '·'][..]);
    let clean = MULTI_SPACE_RE.replace_all(clean, " ").trim().to_string();
    let parts: Vec<&str> = ARTIST_TITLE_SPLIT_RE.splitn(&clean, 2).collect();
    if parts.len() == 2 {
        let left = parts[0].trim();
        let right = parts[1].trim();
        if !left.is_empty() && !right.is_empty() {
            return (left.to_string(), right.to_string());
        }
    }
    (String::new(), clean)
}

fn strip_youtube_noise_and_parens(text: &str) -> (String, String) {
    let clean = YT_BRACKET_ID_RE.replace_all(text, " ");
    let clean = YT_NOISE_RE.replace_all(&clean, "");
    let clean = clean.trim_matches(&[' ', '-', '|', '•', '·'][..]);
    let clean = MULTI_SPACE_RE.replace_all(clean, " ").trim().to_string();

    let simple = ANY_PARENS_RE.replace_all(&clean, "");
    let simple = FEAT_TAIL_RE.replace(&simple, "");
    let simple = simple.trim_matches(&[' ', '-', '|', '•', '·'][..]);
    let simple = MULTI_SPACE_RE.replace_all(simple, " ").trim().to_string();
    (clean, simple)
}

/// Build primary and simplified LRCLIB search queries from noisy YouTube or file titles.
pub fn clean_track_query(title: &str, artist: &str) -> (String, String) {
    let t_clean = YT_BRACKET_ID_RE.replace_all(title, " ");
    let t_clean = YT_NOISE_RE.replace_all(&t_clean, "");
    let t_clean = t_clean.trim_matches(&[' ', '-', '|', '•', '·'][..]);
    let t_clean = MULTI_SPACE_RE.replace_all(t_clean, " ").trim().to_string();
    let a_clean = TOPIC_SUFFIX_RE.replace(artist, "").trim().to_string();

    let primary = if !a_clean.is_empty() && !tr_lower(&t_clean).contains(&tr_lower(&a_clean)) {
        format!("{a_clean} {t_clean}").trim().to_string()
    } else {
        t_clean
    };

    let simplified = ANY_PARENS_RE.replace_all(&primary, "");
    let simplified = FEAT_TAIL_RE.replace(&simplified, "");
    let simplified = simplified.trim_matches(&[' ', '-', '|', '•', '·'][..]);
    let simplified = MULTI_SPACE_RE
        .replace_all(simplified, " ")
        .trim()
        .to_string();
    (primary, simplified)
}

fn parse_lrc_timestamp(mins_s: &str, secs_s: &str) -> f64 {
    let mins = mins_s.parse::<f64>().unwrap_or(0.0);
    let secs = secs_s.replace(',', ".").parse::<f64>().unwrap_or(0.0);
    mins * 60.0 + secs
}

fn distribute_enhanced_line(
    line_text: &str,
    line_t: f64,
    line_end: f64,
) -> Vec<(String, f64, f64)> {
    let matches: Vec<_> = ENHANCED_LRC_TS_RE.captures_iter(line_text).collect();
    if matches.is_empty() {
        return Vec::new();
    }

    let mut slices: Vec<(f64, &str)> = Vec::new();
    let first_start = matches[0].get(0).map(|m| m.start()).unwrap_or(0);
    if first_start > 0 {
        let pre = line_text[..first_start].trim();
        if !pre.is_empty() {
            slices.push((line_t, pre));
        }
    }

    for (idx, cap) in matches.iter().enumerate() {
        let ts = parse_lrc_timestamp(&cap[1], &cap[2]);
        let seg_start = cap.get(0).map(|m| m.end()).unwrap_or(0);
        let seg_end = if idx + 1 < matches.len() {
            matches[idx + 1]
                .get(0)
                .map(|m| m.start())
                .unwrap_or(line_text.len())
        } else {
            line_text.len()
        };
        let chunk = line_text[seg_start..seg_end].trim();
        if !chunk.is_empty() {
            slices.push((ts, chunk));
        }
    }

    if slices.is_empty() {
        return Vec::new();
    }

    let mut word_spans = Vec::new();
    for (idx, &(ts, chunk)) in slices.iter().enumerate() {
        let tokens: Vec<&str> = chunk.split_whitespace().collect();
        if tokens.is_empty() {
            continue;
        }
        let mut next_ts = if idx + 1 < slices.len() {
            slices[idx + 1].0
        } else {
            line_end
        };
        if next_ts <= ts + 0.04 {
            let est: f64 = tokens
                .iter()
                .map(|t| (count_syllables(t).max(1)) as f64)
                .sum::<f64>()
                * 0.20;
            next_ts = line_end.max(ts + est.max(0.16));
        }
        let span = (next_ts - ts).max(0.08 * tokens.len() as f64);
        let syll_weights: Vec<f64> = tokens
            .iter()
            .map(|t| count_syllables(t).max(1) as f64)
            .collect();
        let tot_w = syll_weights.iter().sum::<f64>().max(1.0);
        let mut cur = ts;
        for (tok, wt) in tokens.iter().zip(syll_weights.iter()) {
            let seg = span * (wt / tot_w);
            let ws = cur;
            let we = (cur + seg - 0.01).max(ws + 0.06);
            cur += seg;
            word_spans.push(((*tok).to_string(), ws, we));
        }
    }
    word_spans
}

fn resolve_speaker_id(
    raw_name: &str,
    default_speaker_id: &str,
    speakers: &mut Option<&mut Vec<Speaker>>,
) -> String {
    let Some(list) = speakers.as_deref_mut() else {
        return default_speaker_id.to_string();
    };
    let norm = tr_lower(raw_name.trim());
    if let Some(existing) = list.iter().find(|s| tr_lower(s.name.trim()) == norm) {
        return existing.id.clone();
    }
    let idx = list.len();
    if idx >= SPEAKER_PALETTE.len() {
        return default_speaker_id.to_string();
    }
    let new_id = format!("spk_{}", idx + 1);
    let color = SPEAKER_PALETTE[idx % SPEAKER_PALETTE.len()];
    list.push(Speaker::new(
        new_id.clone(),
        tr_upper(raw_name.trim()),
        color,
    ));
    new_id
}

/// Parse synced `[MM:SS.xx]` LRC and Enhanced `<MM:SS.xx>` LRC into `WordEvent` values.
pub fn parse_lrc_to_words(
    synced_lrc: &str,
    offset_sec: f64,
    max_duration: Option<f64>,
    speaker_id: &str,
    mut speakers: Option<&mut Vec<Speaker>>,
) -> Vec<WordEvent> {
    let clean_lrc = normalize_stylized_text(synced_lrc);
    let mut cur_speaker_id = speaker_id.to_string();
    let mut entries: Vec<(f64, String, String)> = Vec::new();

    for raw_line in clean_lrc.lines() {
        let stripped = raw_line.trim();
        if stripped.is_empty() || LRC_META_LINE_RE.is_match(stripped) {
            continue;
        }
        let tags: Vec<(String, String)> = LRC_TAG_RE
            .captures_iter(stripped)
            .map(|c| (c[1].to_string(), c[2].to_string()))
            .collect();
        if tags.is_empty() {
            if let Some(caps) = SPEAKER_HEADER_RE.captures(stripped) {
                if !crate::phonetics::is_non_speaker_label(&caps[1]) {
                    cur_speaker_id = resolve_speaker_id(&caps[1], speaker_id, &mut speakers);
                }
            }
            continue;
        }
        let text = LRC_TAG_RE.replace_all(stripped, "").trim().to_string();
        if text.is_empty() {
            continue;
        }
        for (mins_s, secs_s) in tags {
            let t_sec = parse_lrc_timestamp(&mins_s, &secs_s);
            entries.push((t_sec, cur_speaker_id.clone(), text.clone()));
        }
    }

    if entries.is_empty() {
        return Vec::new();
    }

    entries.sort_by(|a, b| a.0.total_cmp(&b.0));

    let mut out = Vec::new();
    let mut line_idx = 0usize;

    for (idx, (line_t, row_spk_id, line_text)) in entries.iter().enumerate() {
        let plain_text = ENHANCED_LRC_TS_RE.replace_all(line_text, " ");
        let tokens: Vec<&str> = plain_text.split_whitespace().collect();
        if tokens.is_empty() {
            continue;
        }

        let syll_weights: Vec<f64> = tokens
            .iter()
            .map(|tok| {
                let spoken_part = tok.split('|').next().unwrap_or(tok);
                count_syllables(spoken_part).max(1) as f64
            })
            .collect();
        let tot_sylls: f64 = syll_weights.iter().sum();

        let natural_span = (tot_sylls * 0.24).max(1.0);
        let line_end = if idx + 1 < entries.len() {
            let next_t = entries[idx + 1].0;
            let cand = (next_t - 0.03).min(line_t + (tot_sylls * 0.38).max(2.2));
            if cand <= line_t + 0.25 {
                (line_t + 0.35).max(next_t - 0.01)
            } else {
                cand
            }
        } else {
            line_t + natural_span
        };

        let enhanced_spans = distribute_enhanced_line(line_text, *line_t, line_end);
        let raw_spans = if !enhanced_spans.is_empty() {
            enhanced_spans
        } else {
            let span = (line_end - line_t).max(0.25);
            let denom = tot_sylls.max(1.0);
            let mut cur = *line_t;
            let mut v = Vec::with_capacity(tokens.len());
            for (tok, wt) in tokens.iter().zip(syll_weights.iter()) {
                let seg = span * (wt / denom);
                v.push(((*tok).to_string(), cur, cur + seg - 0.01));
                cur += seg;
            }
            v
        };

        let mut added_line = false;
        for (tok, raw_ws, raw_we) in raw_spans {
            let (spoken, display) = if let Some((left, right)) = tok.split_once('|') {
                let l = left.trim();
                let r = right.trim();
                let sp = if l.is_empty() { r } else { l };
                (sp.to_string(), r.to_string())
            } else {
                (tok, String::new())
            };
            if spoken.is_empty() {
                continue;
            }

            let mut ws = raw_ws - offset_sec;
            let mut we = raw_we - offset_sec;
            if we <= 0.0 {
                continue;
            }
            if let Some(max_d) = max_duration {
                if ws >= max_d {
                    continue;
                }
            }
            ws = ws.max(0.0);
            if let Some(max_d) = max_duration {
                we = we.min(max_d);
            }
            if we <= ws + 0.04 {
                we = ws + 0.08;
            }
            out.push(WordEvent::new(
                spoken,
                display,
                ws,
                we,
                row_spk_id.clone(),
                line_idx,
            ));
            added_line = true;
        }

        if added_line {
            line_idx += 1;
        }
    }

    out
}

/// Convert plain multi-line lyrics into placeholder `WordEvent`s preserving line breaks.
pub fn parse_plain_lyrics_to_words(plain_lyrics: &str, speaker_id: &str) -> Vec<WordEvent> {
    let clean_plain = normalize_stylized_text(plain_lyrics);
    let mut out = Vec::new();
    let mut cursor = 0.2_f64;
    let mut line_idx = 0usize;

    for raw_line in clean_plain.lines() {
        let tokens: Vec<&str> = raw_line.split_whitespace().collect();
        if tokens.is_empty() {
            continue;
        }
        for tok in tokens {
            let dur = (0.16 * (count_syllables(tok).max(1) as f64)).max(0.14);
            out.push(WordEvent::new(
                tok,
                "",
                cursor,
                cursor + dur,
                speaker_id,
                line_idx,
            ));
            cursor += dur + 0.03;
        }
        line_idx += 1;
    }

    out
}

fn extract_query_tokens(text: &str) -> Vec<String> {
    let lowered = tr_lower(text);
    TOKEN_RE
        .find_iter(&lowered)
        .map(|m| m.as_str().to_string())
        .filter(|tok| {
            let char_len = tok.chars().count();
            let all_digits = tok.chars().all(|c| c.is_ascii_digit());
            char_len >= 2 && !(all_digits && char_len >= 4) && !NOISE_TOKENS.contains(&tok.as_str())
        })
        .collect()
}

fn score_candidate(
    item: &LrcSearchCandidate,
    q_tokens: &HashSet<String>,
    target_duration: Option<f64>,
    require_overlap: bool,
) -> Option<f64> {
    let synced = item.synced_lyrics.trim();
    let plain = item.plain_lyrics.trim();
    if synced.is_empty() && plain.is_empty() {
        return None;
    }

    let meta_str = tr_lower(&format!(
        "{} {} {}",
        item.artist_name, item.track_name, item.album_name
    ));
    let overlap = q_tokens
        .iter()
        .filter(|tok| meta_str.contains(tok.as_str()))
        .count();
    if require_overlap && !q_tokens.is_empty() && overlap == 0 {
        return None;
    }

    let mut score = if !synced.is_empty() { 100.0 } else { 15.0 };
    score += overlap as f64 * 8.0;

    let cand_dur = item.duration;
    if let Some(td) = target_duration {
        if td > 1.0 && cand_dur > 1.0 {
            let diff = (cand_dur - td).abs();
            score -= diff * 1.8;
            if diff <= 4.0 {
                score += 25.0;
            } else if td > 10.0 && cand_dur > 10.0 && diff > (td * 0.5).max(30.0) {
                score -= 120.0;
            }
        }
    }

    Some(score)
}

/// Rank LRCLIB records preferring synced LRC, relevance overlap, and close duration.
pub fn select_best_lrclib_match<'a>(
    candidates: &'a [LrcSearchCandidate],
    query_text: &str,
    target_duration: Option<f64>,
) -> Option<&'a LrcSearchCandidate> {
    let q_tokens: HashSet<String> = extract_query_tokens(query_text).into_iter().collect();
    let mut best: Option<&'a LrcSearchCandidate> = None;
    let mut best_score = f64::NEG_INFINITY;

    for item in candidates {
        if let Some(score) = score_candidate(item, &q_tokens, target_duration, true) {
            if score > best_score {
                best_score = score;
                best = Some(item);
            }
        }
    }
    best
}

/// Convert a raw LRCLIB candidate record into a normalized `LrcFetchResult`.
pub fn lrc_record_to_result(
    record: &LrcSearchCandidate,
    fallback_title: &str,
    fallback_artist: &str,
    offset_sec: f64,
    max_duration: Option<f64>,
    speaker_id: &str,
) -> LrcFetchResult {
    let synced_lrc = normalize_stylized_text(record.synced_lyrics.trim());
    let plain_lyrics = normalize_stylized_text(record.plain_lyrics.trim());
    let mut words = Vec::new();
    let mut has_synced = false;

    if !synced_lrc.is_empty() {
        words = parse_lrc_to_words(&synced_lrc, offset_sec, max_duration, speaker_id, None);
        has_synced = !words.is_empty();
    }
    if words.is_empty() && !plain_lyrics.is_empty() {
        words = parse_plain_lyrics_to_words(&plain_lyrics, speaker_id);
    }

    let track_name = if record.track_name.is_empty() {
        fallback_title.to_string()
    } else {
        record.track_name.clone()
    };
    let artist_name = if record.artist_name.is_empty() {
        fallback_artist.to_string()
    } else {
        record.artist_name.clone()
    };

    LrcFetchResult {
        track_name,
        artist_name,
        duration_sec: record.duration,
        instrumental: record.instrumental && synced_lrc.is_empty() && plain_lyrics.is_empty(),
        synced_lrc,
        plain_lyrics,
        words,
        has_synced_timings: has_synced,
        album_name: record.album_name.clone(),
        track_id: record.id,
    }
}

fn build_lrclib_client(timeout_secs: u64) -> Result<Client, String> {
    Client::builder()
        .user_agent(LRCLIB_USER_AGENT)
        .timeout(Duration::from_secs(timeout_secs))
        .build()
        .map_err(|e| format!("LRCLIB HTTP istemcisi oluşturulamadı: {e}"))
}

async fn query_lrclib_by_id(client: &Client, track_id: i64) -> Option<LrcSearchCandidate> {
    let url = format!("https://lrclib.net/api/get/{track_id}");
    let resp = client.get(url).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    resp.json::<LrcSearchCandidate>().await.ok()
}

async fn query_lrclib_get(
    client: &Client,
    track_name: &str,
    artist_name: &str,
    album_name: &str,
    duration_sec: Option<f64>,
) -> Option<LrcSearchCandidate> {
    let t = track_name.trim();
    let a = artist_name.trim();
    if t.is_empty() || a.is_empty() {
        return None;
    }
    let mut params: Vec<(&str, String)> = vec![
        ("artist_name", a.to_string()),
        ("track_name", t.to_string()),
    ];
    let alb = album_name.trim();
    if !alb.is_empty() {
        params.push(("album_name", alb.to_string()));
    }
    if let Some(dur) = duration_sec {
        if dur > 1.0 {
            params.push(("duration", (dur.round() as i64).to_string()));
        }
    }

    let resp = client
        .get("https://lrclib.net/api/get")
        .query(&params)
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    resp.json::<LrcSearchCandidate>().await.ok()
}

async fn query_lrclib_search(
    client: &Client,
    query: &str,
    track_name: &str,
    artist_name: &str,
) -> Result<Vec<LrcSearchCandidate>, String> {
    let mut params: Vec<(&str, &str)> = Vec::new();
    let t = track_name.trim();
    let a = artist_name.trim();
    let q = query.trim();

    if !t.is_empty() {
        params.push(("track_name", t));
        if !a.is_empty() {
            params.push(("artist_name", a));
        }
    } else if !q.is_empty() {
        params.push(("q", q));
    } else {
        return Ok(Vec::new());
    }

    let resp = client
        .get("https://lrclib.net/api/search")
        .query(&params)
        .send()
        .await
        .map_err(|e| format!("LRCLIB arama bağlantı hatası: {e}"))?;

    if resp.status().as_u16() == 404 {
        return Ok(Vec::new());
    }
    if !resp.status().is_success() {
        return Err(format!("LRCLIB HTTP {} hatası", resp.status().as_u16()));
    }

    resp.json::<Vec<LrcSearchCandidate>>()
        .await
        .map_err(|e| format!("LRCLIB JSON ayrıştırma hatası: {e}"))
}

fn push_unique_candidates(
    candidates: &mut Vec<LrcSearchCandidate>,
    seen_keys: &mut HashSet<(i64, String, String)>,
    items: Vec<LrcSearchCandidate>,
    require_lyrics: bool,
) {
    for it in items {
        if require_lyrics && it.synced_lyrics.trim().is_empty() && it.plain_lyrics.trim().is_empty()
        {
            continue;
        }
        let key = (it.id, tr_lower(&it.artist_name), tr_lower(&it.track_name));
        if seen_keys.insert(key) {
            candidates.push(it);
        }
    }
}

/// Fetch synced or plain lyrics directly by LRCLIB numeric track ID.
pub async fn fetch_lrclib_by_id(
    track_id: i64,
    offset_sec: f64,
    max_duration: Option<f64>,
    speaker_id: &str,
) -> Option<LrcFetchResult> {
    let client = build_lrclib_client(8).ok()?;
    let rec = query_lrclib_by_id(&client, track_id).await?;
    Some(lrc_record_to_result(
        &rec,
        "",
        "",
        offset_sec,
        max_duration,
        speaker_id,
    ))
}

/// Search LRCLIB interactively and return deduplicated, ranked track candidates.
pub async fn search_lrclib_tracks(
    query: &str,
    artist: &str,
    target_duration: Option<f64>,
    max_results: usize,
) -> Result<Vec<LrcSearchCandidate>, String> {
    let client = build_lrclib_client(8)?;
    if let Some(tid) = extract_lrclib_track_id(query) {
        return Ok(query_lrclib_by_id(&client, tid).await.into_iter().collect());
    }

    let mut candidates = Vec::new();
    let mut seen_keys = HashSet::new();
    let mut any_ok = false;
    let mut last_err: Option<String> = None;

    let (parsed_a, parsed_t) = split_artist_title_from_string(query);
    let clean_a = TOPIC_SUFFIX_RE.replace(artist, "").trim().to_string();
    let eff_a = if clean_a.is_empty() {
        parsed_a
    } else {
        clean_a
    };
    let eff_t = if artist.trim().is_empty() && !eff_a.is_empty() {
        parsed_t
    } else {
        strip_youtube_noise_and_parens(query).0
    };
    let eff_t_simple = strip_youtube_noise_and_parens(&eff_t).1;

    if !eff_a.is_empty() && !eff_t_simple.is_empty() {
        match query_lrclib_search(&client, "", &eff_t_simple, &eff_a).await {
            Ok(hits) => {
                any_ok = true;
                push_unique_candidates(&mut candidates, &mut seen_keys, hits, true);
            }
            Err(e) => last_err = Some(e),
        }
    }

    let (primary, simplified) = clean_track_query(query, artist);
    let mut queries = Vec::new();
    if !primary.is_empty() {
        queries.push(primary.clone());
    }
    if !simplified.is_empty() && simplified != primary {
        queries.push(simplified.clone());
    }
    for q in &queries {
        match query_lrclib_search(&client, q, "", "").await {
            Ok(hits) => {
                any_ok = true;
                push_unique_candidates(&mut candidates, &mut seen_keys, hits, true);
            }
            Err(e) => last_err = Some(e),
        }
    }

    if !any_ok && candidates.is_empty() {
        if let Some(err) = last_err {
            return Err(err);
        }
    }

    let q_for_tokens = if !simplified.is_empty() {
        simplified.as_str()
    } else if !primary.is_empty() {
        primary.as_str()
    } else {
        query
    };
    let q_tokens: HashSet<String> = extract_query_tokens(q_for_tokens).into_iter().collect();

    let mut scored: Vec<(f64, LrcSearchCandidate)> = candidates
        .into_iter()
        .filter_map(|item| {
            score_candidate(&item, &q_tokens, target_duration, false).map(|s| (s, item))
        })
        .collect();
    scored.sort_by(|a, b| b.0.total_cmp(&a.0));
    Ok(scored
        .into_iter()
        .take(max_results)
        .map(|(_, item)| item)
        .collect())
}

/// Fetch synced LRC or plain lyrics from LRCLIB (direct ID/URL, `/api/get`, then `/api/search`).
pub async fn fetch_lyrics_lrclib(
    title: &str,
    artist: &str,
    album: &str,
    target_duration: Option<f64>,
    offset_sec: f64,
    max_duration: Option<f64>,
    speaker_id: &str,
) -> Result<Option<LrcFetchResult>, String> {
    if let Some(direct_id) = extract_lrclib_track_id(title) {
        return Ok(fetch_lrclib_by_id(direct_id, offset_sec, max_duration, speaker_id).await);
    }

    let client = build_lrclib_client(8)?;
    let clean_artist_in = TOPIC_SUFFIX_RE.replace(artist, "").trim().to_string();
    let (parsed_artist, parsed_title) = split_artist_title_from_string(title);
    let eff_artist = if clean_artist_in.is_empty() {
        parsed_artist
    } else {
        clean_artist_in
    };
    let raw_t = if artist.trim().is_empty() && !eff_artist.is_empty() {
        parsed_title
    } else {
        title.to_string()
    };
    let (eff_title, eff_title_simple) = strip_youtube_noise_and_parens(&raw_t);

    let mut candidates: Vec<LrcSearchCandidate> = Vec::new();
    let mut seen_keys: HashSet<(i64, String, String)> = HashSet::new();
    let mut any_ok = false;
    let mut last_err: Option<String> = None;

    // Strategy 1: Official exact lookup via /api/get
    if !eff_artist.is_empty() && !eff_title.is_empty() {
        let mut title_gets = vec![eff_title.clone()];
        if !eff_title_simple.is_empty() && eff_title_simple != eff_title {
            title_gets.push(eff_title_simple.clone());
        }
        for t_get in title_gets {
            if let Some(exact) =
                query_lrclib_get(&client, &t_get, &eff_artist, album, target_duration).await
            {
                any_ok = true;
                if !exact.synced_lyrics.trim().is_empty()
                    || (exact.instrumental && exact.plain_lyrics.trim().is_empty())
                {
                    return Ok(Some(lrc_record_to_result(
                        &exact,
                        title,
                        &eff_artist,
                        offset_sec,
                        max_duration,
                        speaker_id,
                    )));
                }
                push_unique_candidates(&mut candidates, &mut seen_keys, vec![exact], false);
            }
        }
    }

    let has_any_synced = |cands: &[LrcSearchCandidate]| -> bool {
        cands.iter().any(|c| !c.synced_lyrics.trim().is_empty())
    };

    // Strategy 2: Structured /api/search by track_name + artist_name
    if !eff_artist.is_empty() && !eff_title.is_empty() {
        let mut title_variants = vec![eff_title.clone()];
        if !eff_title_simple.is_empty() && eff_title_simple != eff_title {
            title_variants.push(eff_title_simple.clone());
        }
        for t_var in title_variants {
            match query_lrclib_search(&client, "", &t_var, &eff_artist).await {
                Ok(hits) => {
                    any_ok = true;
                    push_unique_candidates(&mut candidates, &mut seen_keys, hits, false);
                }
                Err(e) => last_err = Some(e),
            }
            if has_any_synced(&candidates) {
                break;
            }
        }
    }

    // Strategy 3: Free-text /api/search fallback
    let (primary, simplified) = clean_track_query(title, artist);
    if !has_any_synced(&candidates) {
        let mut qs = Vec::new();
        if !primary.is_empty() {
            qs.push(primary.clone());
        }
        if !simplified.is_empty() && simplified != primary {
            qs.push(simplified.clone());
        }
        for q in qs {
            match query_lrclib_search(&client, &q, "", "").await {
                Ok(hits) => {
                    any_ok = true;
                    push_unique_candidates(&mut candidates, &mut seen_keys, hits, false);
                }
                Err(e) => last_err = Some(e),
            }
            if has_any_synced(&candidates) {
                break;
            }
        }
    }

    if candidates.is_empty() {
        if !any_ok {
            if let Some(err) = last_err {
                return Err(err);
            }
        }
        return Ok(None);
    }

    let fallback_query = format!("{eff_artist} {eff_title}");
    let match_query = if !simplified.is_empty() {
        simplified.as_str()
    } else if !primary.is_empty() {
        primary.as_str()
    } else {
        fallback_query.as_str()
    };

    let Some(best) = select_best_lrclib_match(&candidates, match_query, target_duration) else {
        return Ok(None);
    };

    let fallback_artist = if eff_artist.is_empty() {
        artist
    } else {
        eff_artist.as_str()
    };
    Ok(Some(lrc_record_to_result(
        best,
        title,
        fallback_artist,
        offset_sec,
        max_duration,
        speaker_id,
    )))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lrclib_track_id_extraction() {
        assert_eq!(
            extract_lrclib_track_id("https://lrclib.net/tracks/123456"),
            Some(123456)
        );
        assert_eq!(
            extract_lrclib_track_id("http://www.lrclib.net/api/get/98765"),
            Some(98765)
        );
        assert_eq!(extract_lrclib_track_id("#424242"), Some(424242));
        assert_eq!(extract_lrclib_track_id("55123"), Some(55123));
        assert_eq!(extract_lrclib_track_id("123"), None);
        assert_eq!(extract_lrclib_track_id("Allame Delü"), None);
    }

    #[test]
    fn lrc_timestamp_detection() {
        assert!(has_lrc_timestamps("[00:10.00] Doktor bey"));
        assert!(!has_lrc_timestamps("[00:10.00]\nDüz satır"));
        assert!(!has_lrc_timestamps("Sadece düz sözler"));
    }

    #[test]
    fn filename_metadata_extraction() {
        let (artist, title) =
            parse_filename_metadata(Path::new("01 - Allame - Delü (Official Audio).mp3"));
        assert_eq!(artist, "Allame");
        assert_eq!(title, "Delü");

        let (artist2, title2) = parse_filename_metadata(Path::new("sadece_parca_320kbps.wav"));
        assert_eq!(artist2, "");
        assert!(title2.contains("sadece parca"));

        let (artist3, title3) = parse_filename_metadata(Path::new("03 Allame - Kalbe İniş [dQw4w9WgXcQ].flac"));
        assert_eq!(artist3, "Allame");
        assert_eq!(title3, "Kalbe İniş");
    }

    #[test]
    fn clean_track_query_strips_youtube_noise() {
        let (p, s) = clean_track_query(
            "Allame - Delü (Interlude) [Official Audio] (feat. X)",
            "Allame - Topic",
        );
        assert!(!p.contains("Official"));
        assert!(p.contains("(Interlude)"));
        assert!(!s.contains("(Interlude)"));
        assert!(!s.contains("feat."));
    }

    #[test]
    fn parse_lrc_standard_offsets_and_masks() {
        let sample_lrc = "\
[ar:Allame]
[ALLAME]
[00:10.00] Doktor bey korkumu bağışlayın
[00:12.50] Tara beni bakalım o deli|DELÜ gibi
[00:15.00] Kornerin taramalı gel
";
        let mut speakers = vec![Speaker::default()];
        let full_words = parse_lrc_to_words(sample_lrc, 0.0, None, "spk_1", Some(&mut speakers));
        assert_eq!(full_words[0].text, "Doktor");
        assert_eq!(full_words[1].text, "bey");
        assert!((full_words[0].start - 10.0).abs() < 1e-4);
        assert_eq!(speakers.len(), 2);
        assert_eq!(speakers[1].name, "ALLAME");
        assert!(full_words.iter().all(|w| w.speaker_id == "spk_2"));
        let masked = full_words.iter().find(|w| w.text == "deli").unwrap();
        assert_eq!(masked.display_text, "DELÜ");

        let clip_words = parse_lrc_to_words(sample_lrc, 12.5, Some(3.2), "spk_1", None);
        assert_eq!(clip_words[0].text, "Tara");
        assert!((clip_words[0].start - 0.0).abs() < 1e-4);
        assert!(clip_words.iter().all(|w| w.end <= 3.2 + 1e-4));
    }

    #[test]
    fn parse_enhanced_lrc_word_timestamps() {
        let enhanced = "[00:05.00] <00:05.00> Tara <00:05.35> beni <00:05.70> bakalım\n[00:07.50] Devam\n";
        let ew = parse_lrc_to_words(enhanced, 0.0, None, "spk_1", None);
        let texts: Vec<&str> = ew.iter().map(|w| w.text.as_str()).collect();
        assert_eq!(texts, vec!["Tara", "beni", "bakalım", "Devam"]);
        assert!((ew[0].start - 5.00).abs() < 1e-4);
        assert!((ew[1].start - 5.35).abs() < 1e-4);
        assert!((ew[2].start - 5.70).abs() < 1e-4);
        assert_eq!(ew[0].line_index, 0);
        assert_eq!(ew[3].line_index, 1);
    }

    #[test]
    fn parse_plain_lyrics_preserves_lines() {
        let words = parse_plain_lyrics_to_words("Bir iki\nÜç dört\n", "spk_2");
        assert_eq!(words.len(), 4);
        assert_eq!(words[0].line_index, 0);
        assert_eq!(words[1].line_index, 0);
        assert_eq!(words[2].line_index, 1);
        assert_eq!(words[3].line_index, 1);
        assert!(words.iter().all(|w| w.speaker_id == "spk_2"));
        assert!(words[0].end < words[1].start);
    }

    #[test]
    fn candidate_scoring_and_zero_overlap_rejection() {
        let cands = vec![
            LrcSearchCandidate {
                id: 1,
                track_name: "Delü".to_string(),
                artist_name: "Allame".to_string(),
                duration: 200.0,
                plain_lyrics: "abc".to_string(),
                ..Default::default()
            },
            LrcSearchCandidate {
                id: 2,
                track_name: "Delü (Interlude)".to_string(),
                artist_name: "Allame".to_string(),
                duration: 121.0,
                synced_lyrics: "[00:10.00] Tara beni\n".to_string(),
                ..Default::default()
            },
        ];
        let best = select_best_lrclib_match(&cands, "Allame Delü", Some(121.0));
        assert!(best.is_some());
        assert_eq!(best.unwrap().id, 2);

        let unrelated = vec![LrcSearchCandidate {
            id: 99,
            track_name: "Love Story".to_string(),
            artist_name: "Taylor".to_string(),
            duration: 200.0,
            synced_lyrics: "[00:01.00] hi".to_string(),
            ..Default::default()
        }];
        assert!(select_best_lrclib_match(&unrelated, "vokal_20261124", None).is_none());
    }

    #[test]
    fn lrc_record_to_result_normalizes_and_falls_back() {
        let rec = LrcSearchCandidate {
            id: 777,
            track_name: String::new(),
            artist_name: String::new(),
            album_name: "Albüm".to_string(),
            duration: 95.0,
            instrumental: false,
            synced_lyrics: String::new(),
            plain_lyrics: "ᴛᴀʀᴀ beni".to_string(),
        };
        let res = lrc_record_to_result(&rec, "Fallback Title", "Fallback Artist", 0.0, None, "spk_1");
        assert_eq!(res.track_name, "Fallback Title");
        assert_eq!(res.artist_name, "Fallback Artist");
        assert!(!res.has_synced_timings);
        assert_eq!(res.words.len(), 2);
        assert_eq!(res.words[0].text, "tara");
        assert_eq!(res.track_id, 777);
    }
}
