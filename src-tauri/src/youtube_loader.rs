//! YouTube audio extraction via yt-dlp CLI, search, timestamp trimming, and caption parsing.

use crate::lyrics_fetcher::fetch_lyrics_lrclib;
use crate::models::{WordEvent, YouTubeDownloadResult, YouTubeSearchResult};
use crate::phonetics::count_syllables;
use futures_util::StreamExt;
use regex::Regex;
use reqwest::Client;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

#[cfg(target_os = "linux")]
const YT_DLP_DOWNLOAD_URL: &str =
    "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux";
#[cfg(target_os = "macos")]
const YT_DLP_DOWNLOAD_URL: &str =
    "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp";
#[cfg(target_os = "windows")]
const YT_DLP_DOWNLOAD_URL: &str =
    "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe";
#[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
const YT_DLP_DOWNLOAD_URL: &str =
    "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp";

static YT_URL_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(?:https?://)?(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be)/.+")
        .expect("valid YT_URL_RE")
});
static VTT_TIME_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?:(\d+):)?(\d{2}):(\d{2})[.,](\d{3})\s*-->\s*(?:(\d+):)?(\d{2}):(\d{2})[.,](\d{3})",
    )
    .expect("valid VTT_TIME_RE")
});
static VTT_INLINE_TS_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"<(?:(\d+):)?(\d{2}):(\d{2})[.,](\d{3})>").expect("valid VTT_INLINE_TS_RE")
});
static HTML_TAG_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"<[^>]+>").expect("valid HTML_TAG_RE"));
static ANSI_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\x1b\[[0-9;]*m").expect("valid ANSI_RE"));

/// Strip ANSI terminal color codes from yt-dlp/CLI error messages.
pub fn clean_error(msg: &str) -> String {
    ANSI_RE.replace_all(msg, "").trim().to_string()
}

/// Return `true` if `text` looks like a YouTube or youtu.be URL.
pub fn is_youtube_url(text: &str) -> bool {
    YT_URL_RE.is_match(text.trim())
}

/// Parse `MM:SS`, `HH:MM:SS`, or seconds string into float seconds.
pub fn parse_timestamp_str(raw: &str) -> Option<f64> {
    let text = raw.strip_prefix('\u{feff}').unwrap_or(raw).trim();
    if text.is_empty() {
        return None;
    }
    if !text.contains(':') {
        let val = text.replace(',', ".").parse::<f64>().ok()?;
        return if val.is_finite() && val >= 0.0 {
            Some(val)
        } else {
            None
        };
    }

    let parts: Vec<&str> = text.split(':').collect();
    if parts.len() > 3 {
        return None;
    }
    let mut sec = 0.0_f64;
    for p in parts {
        let n = p.trim().replace(',', ".").parse::<f64>().ok()?;
        if !n.is_finite() || n < 0.0 {
            return None;
        }
        sec = sec * 60.0 + n;
    }
    if sec.is_finite() && sec >= 0.0 {
        Some(sec)
    } else {
        None
    }
}

fn is_executable_file(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = std::fs::metadata(path) {
            return (meta.permissions().mode() & 0o111) != 0;
        }
        false
    }
    #[cfg(not(unix))]
    {
        true
    }
}

fn find_on_path(bin_name: &str) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        let cand = dir.join(bin_name);
        if is_executable_file(&cand) {
            return Some(cand);
        }
        #[cfg(windows)]
        if !bin_name.to_ascii_lowercase().ends_with(".exe") {
            let cand_exe = dir.join(format!("{bin_name}.exe"));
            if cand_exe.is_file() {
                return Some(cand_exe);
            }
        }
    }
    None
}

fn detect_js_runtimes() -> Vec<(String, PathBuf)> {
    let mut runtimes = Vec::new();
    for key in ["node", "bun", "deno", "quickjs"] {
        if let Some(exe) = find_on_path(key) {
            runtimes.push((key.to_string(), exe));
        }
    }
    runtimes
}

fn cache_yt_dlp_path() -> PathBuf {
    let base = dirs::home_dir()
        .map(|h| h.join(".cache").join("ses-anatomisi"))
        .or_else(|| dirs::cache_dir().map(|c| c.join("ses-anatomisi")))
        .unwrap_or_else(|| std::env::temp_dir().join("ses-anatomisi"));
    #[cfg(windows)]
    let name = "yt-dlp.exe";
    #[cfg(not(windows))]
    let name = "yt-dlp";
    base.join("bin").join(name)
}

/// Ensure `yt-dlp` binary is available, searching `PATH` and `~/.cache/ses-anatomisi/bin/yt-dlp`
/// and downloading the official standalone release if missing.
pub async fn ensure_yt_dlp_binary(
    progress_cb: Option<&(dyn Fn(f32, &str) + Send + Sync)>,
) -> Result<PathBuf, String> {
    if let Some(path) = find_on_path("yt-dlp") {
        return Ok(path);
    }

    let cached = cache_yt_dlp_path();
    if is_executable_file(&cached) {
        return Ok(cached);
    }

    if let Some(parent) = cached.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| format!("yt-dlp klasörü oluşturulamadı: {e}"))?;
    }

    if let Some(cb) = progress_cb {
        cb(0.05, "yt-dlp indiriliyor...");
    }

    let client = Client::builder()
        .user_agent("SesAnatomisiStudio/0.2")
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| format!("HTTP istemcisi oluşturulamadı: {e}"))?;

    let resp = client
        .get(YT_DLP_DOWNLOAD_URL)
        .send()
        .await
        .map_err(|e| format!("yt-dlp indirilemedi: {e}"))?
        .error_for_status()
        .map_err(|e| format!("yt-dlp indirme HTTP hatası: {e}"))?;

    let total_bytes = resp.content_length().unwrap_or(0);
    let tmp_path = cached.with_extension("tmp");
    let _ = tokio::fs::remove_file(&tmp_path).await;

    let download_res: Result<u64, String> = async {
        let mut file = tokio::fs::File::create(&tmp_path)
            .await
            .map_err(|e| format!("yt-dlp geçici dosyası oluşturulamadı: {e}"))?;

        let mut stream = resp.bytes_stream();
        let mut downloaded = 0_u64;
        let mut last_pct = 0.0_f32;

        while let Some(chunk_res) = stream.next().await {
            let chunk = chunk_res.map_err(|e| format!("yt-dlp indirme akış hatası: {e}"))?;
            file.write_all(&chunk)
                .await
                .map_err(|e| format!("yt-dlp yazma hatası: {e}"))?;
            downloaded += chunk.len() as u64;
            if let Some(cb) = progress_cb {
                if total_bytes > 0 {
                    let frac = (downloaded as f32 / total_bytes as f32).clamp(0.0, 1.0);
                    if frac - last_pct >= 0.05 || frac >= 1.0 {
                        last_pct = frac;
                        cb(0.05 + 0.90 * frac, "yt-dlp indiriliyor...");
                    }
                }
            }
        }

        file.flush()
            .await
            .map_err(|e| format!("yt-dlp dosyası diske yazılamadı: {e}"))?;
        Ok(downloaded)
    }
    .await;

    let downloaded = match download_res {
        Ok(n) => n,
        Err(e) => {
            let _ = tokio::fs::remove_file(&tmp_path).await;
            return Err(e);
        }
    };

    if downloaded < 1024 {
        let _ = tokio::fs::remove_file(&tmp_path).await;
        return Err("İndirilen yt-dlp dosyası geçersiz görünüyor.".to_string());
    }

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let perms = std::fs::Permissions::from_mode(0o755);
        tokio::fs::set_permissions(&tmp_path, perms)
            .await
            .map_err(|e| format!("yt-dlp çalıştırma izni ayarlanamadı: {e}"))?;
    }

    tokio::fs::rename(&tmp_path, &cached)
        .await
        .map_err(|e| format!("yt-dlp dosyası taşınamadı: {e}"))?;

    if let Some(cb) = progress_cb {
        cb(1.0, "yt-dlp hazır.");
    }
    Ok(cached)
}

fn to_sec(h: Option<&str>, m: &str, s: &str, ms: &str) -> f64 {
    let hh = h.and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0);
    let mm = m.parse::<f64>().unwrap_or(0.0);
    let ss = s.parse::<f64>().unwrap_or(0.0);
    let mss = ms.parse::<f64>().unwrap_or(0.0);
    hh * 3600.0 + mm * 60.0 + ss + mss / 1000.0
}

fn clean_caption_token(tok: &str) -> String {
    let stripped = HTML_TAG_RE.replace_all(tok, "");
    let txt = stripped
        .replace("&amp;", "&")
        .replace("&nbsp;", " ")
        .trim()
        .to_string();
    if matches!(
        txt.as_str(),
        "[Müzik]" | "[Music]" | "[Alkış]" | "[Applause]"
    ) {
        String::new()
    } else {
        txt
    }
}

fn parse_json3(
    raw: &str,
    offset_sec: f64,
    max_duration: Option<f64>,
    speaker_id: &str,
) -> Vec<WordEvent> {
    let Ok(data) = serde_json::from_str::<Value>(raw) else {
        return Vec::new();
    };
    let Some(events) = data.get("events").and_then(|v| v.as_array()) else {
        return Vec::new();
    };

    let mut out = Vec::new();
    let mut line_idx = 0usize;

    for ev in events {
        let Some(segs) = ev.get("segs").and_then(|v| v.as_array()) else {
            continue;
        };
        if segs.is_empty() {
            continue;
        }
        let t_start = ev.get("tStartMs").and_then(|v| v.as_f64()).unwrap_or(0.0) / 1000.0;
        let t_dur = ev
            .get("dDurationMs")
            .and_then(|v| v.as_f64())
            .unwrap_or(1500.0)
            / 1000.0;
        let ev_end = t_start + t_dur.max(0.25);

        let mut seg_items: Vec<(f64, String)> = Vec::new();
        for seg in segs {
            let txt = seg
                .get("utf8")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .replace('\n', " ");
            if txt.trim().is_empty() {
                continue;
            }
            let seg_t =
                t_start + seg.get("tOffsetMs").and_then(|v| v.as_f64()).unwrap_or(0.0) / 1000.0;
            for tok in txt.split_whitespace() {
                let clean = clean_caption_token(tok);
                if !clean.is_empty() {
                    seg_items.push((seg_t, clean));
                }
            }
        }

        if seg_items.is_empty() {
            continue;
        }

        let mut added_here = false;
        for (i, (tok_t, tok)) in seg_items.iter().enumerate() {
            let mut next_t = if i + 1 < seg_items.len() {
                seg_items[i + 1].0
            } else {
                ev_end
            };
            if next_t <= tok_t + 0.04 {
                let est = (0.14 * count_syllables(tok).max(1) as f64).max(0.14);
                next_t = ev_end.min(tok_t + est);
            }

            let mut rel_s = tok_t - offset_sec;
            let mut rel_e = next_t - offset_sec;
            if rel_e <= 0.0 {
                continue;
            }
            if let Some(max_d) = max_duration {
                if rel_s >= max_d {
                    continue;
                }
            }
            rel_s = rel_s.max(0.0);
            if let Some(max_d) = max_duration {
                rel_e = rel_e.min(max_d);
            }
            if rel_e <= rel_s + 0.03 {
                rel_e = rel_s + 0.14;
            }
            out.push(WordEvent::new(
                tok.clone(),
                "",
                rel_s,
                rel_e,
                speaker_id,
                line_idx,
            ));
            added_here = true;
        }
        if added_here {
            line_idx += 1;
        }
    }

    out
}

fn parse_vtt(
    raw: &str,
    offset_sec: f64,
    max_duration: Option<f64>,
    speaker_id: &str,
) -> Vec<WordEvent> {
    let lines: Vec<&str> = raw.lines().collect();
    let mut out = Vec::new();
    let mut line_idx = 0usize;
    let mut i = 0usize;

    while i < lines.len() {
        let Some(caps) = VTT_TIME_RE.captures(lines[i]) else {
            i += 1;
            continue;
        };
        let cue_start = to_sec(
            caps.get(1).map(|m| m.as_str()),
            &caps[2],
            &caps[3],
            &caps[4],
        );
        let cue_end = to_sec(
            caps.get(5).map(|m| m.as_str()),
            &caps[6],
            &caps[7],
            &caps[8],
        );
        i += 1;

        let mut cue_lines = Vec::new();
        while i < lines.len() && !lines[i].trim().is_empty() {
            cue_lines.push(lines[i].trim());
            i += 1;
        }
        let cue_text = cue_lines.join(" ");
        let cue_text = cue_text.trim();
        if cue_text.is_empty() {
            continue;
        }

        let inline_caps: Vec<_> = VTT_INLINE_TS_RE.captures_iter(cue_text).collect();
        let mut tokens_timed: Vec<(f64, String)> = Vec::new();

        if !inline_caps.is_empty() {
            let first_start = inline_caps[0].get(0).map(|m| m.start()).unwrap_or(0);
            let head = clean_caption_token(&cue_text[..first_start]);
            for tok in head.split_whitespace() {
                let c = clean_caption_token(tok);
                if !c.is_empty() {
                    tokens_timed.push((cue_start, c));
                }
            }
            for (idx, cap) in inline_caps.iter().enumerate() {
                let cur_t = to_sec(
                    cap.get(1).map(|m| m.as_str()),
                    &cap[2],
                    &cap[3],
                    &cap[4],
                );
                let seg_start = cap.get(0).map(|m| m.end()).unwrap_or(0);
                let seg_end = if idx + 1 < inline_caps.len() {
                    inline_caps[idx + 1]
                        .get(0)
                        .map(|m| m.start())
                        .unwrap_or(cue_text.len())
                } else {
                    cue_text.len()
                };
                let chunk = clean_caption_token(&cue_text[seg_start..seg_end]);
                for tok in chunk.split_whitespace() {
                    let c = clean_caption_token(tok);
                    if !c.is_empty() {
                        tokens_timed.push((cur_t, c));
                    }
                }
            }
        } else {
            let cleaned = clean_caption_token(cue_text);
            let plain_tokens: Vec<&str> = cleaned.split_whitespace().collect();
            if !plain_tokens.is_empty() {
                let weights: Vec<f64> = plain_tokens
                    .iter()
                    .map(|t| count_syllables(t).max(1) as f64)
                    .collect();
                let total_w: f64 = weights.iter().sum::<f64>().max(1.0);
                let span = (cue_end - cue_start).max(0.2);
                let mut t_cur = cue_start;
                for (tok, w) in plain_tokens.iter().zip(weights.iter()) {
                    tokens_timed.push((t_cur, (*tok).to_string()));
                    t_cur += span * (w / total_w);
                }
            }
        }

        let mut added_here = false;
        for (k, (ts, tok)) in tokens_timed.iter().enumerate() {
            let mut te = if k + 1 < tokens_timed.len() {
                tokens_timed[k + 1].0
            } else {
                cue_end
            };
            if te <= ts + 0.04 {
                te = cue_end.min(ts + 0.16);
            }
            let mut rel_s = ts - offset_sec;
            let mut rel_e = te - offset_sec;
            if rel_e <= 0.0 {
                continue;
            }
            if let Some(max_d) = max_duration {
                if rel_s >= max_d {
                    continue;
                }
            }
            rel_s = rel_s.max(0.0);
            if let Some(max_d) = max_duration {
                rel_e = rel_e.min(max_d);
            }
            if rel_e <= rel_s + 0.03 {
                rel_e = rel_s + 0.14;
            }
            out.push(WordEvent::new(
                tok.clone(),
                "",
                rel_s,
                rel_e,
                speaker_id,
                line_idx,
            ));
            added_here = true;
        }
        if added_here {
            line_idx += 1;
        }
    }

    out
}

/// Parse YouTube `.json3` or `.vtt` subtitle files into `WordEvent` objects,
/// re-bucketing sparse cues into clean 7-word lines.
pub fn parse_youtube_captions(
    caption_path: &Path,
    offset_sec: f64,
    max_duration: Option<f64>,
    speaker_id: &str,
) -> Vec<WordEvent> {
    if !caption_path.exists() {
        return Vec::new();
    }
    let Ok(bytes) = std::fs::read(caption_path) else {
        return Vec::new();
    };
    let raw = String::from_utf8_lossy(&bytes);
    let is_json3 = caption_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.eq_ignore_ascii_case("json3"))
        .unwrap_or(false);

    let mut words = if is_json3 {
        parse_json3(&raw, offset_sec, max_duration, speaker_id)
    } else {
        parse_vtt(&raw, offset_sec, max_duration, speaker_id)
    };

    if !words.is_empty() {
        let mut line_idx = 0usize;
        let mut count_on_line = 0usize;
        let mut last_src_line = words[0].line_index;
        for w in &mut words {
            if w.line_index != last_src_line || count_on_line >= 7 {
                line_idx += 1;
                count_on_line = 0;
                last_src_line = w.line_index;
            }
            w.line_index = line_idx;
            count_on_line += 1;
        }
    }
    words
}

/// Search YouTube via `yt-dlp` and return flat metadata results.
pub async fn search_youtube(
    query: &str,
    max_results: usize,
) -> Result<Vec<YouTubeSearchResult>, String> {
    let yt_dlp = ensure_yt_dlp_binary(None).await?;
    let search_target = format!("ytsearch{}:{}", max_results.max(1), query.trim());

    let output = Command::new(&yt_dlp)
        .args([
            "--dump-single-json",
            "--flat-playlist",
            "--no-playlist",
            "--quiet",
            "--no-warnings",
            "--no-color",
            &search_target,
        ])
        .output()
        .await
        .map_err(|e| format!("yt-dlp arama başlatılamadı: {e}"))?;

    if !output.status.success() {
        let err = clean_error(&String::from_utf8_lossy(&output.stderr));
        return Err(if err.is_empty() {
            format!("yt-dlp arama hatası (kod {:?})", output.status.code())
        } else {
            err
        });
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let data: Value = serde_json::from_str(stdout.trim())
        .map_err(|e| format!("yt-dlp arama JSON ayrıştırma hatası: {e}"))?;

    let entries = data
        .get("entries")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    let mut results = Vec::with_capacity(entries.len());
    for e in entries {
        let vid = e
            .get("id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let mut url = e
            .get("url")
            .and_then(|v| v.as_str())
            .or_else(|| e.get("webpage_url").and_then(|v| v.as_str()))
            .unwrap_or("")
            .to_string();
        if !vid.is_empty() && !url.starts_with("http") {
            url = format!("https://www.youtube.com/watch?v={vid}");
        }
        let title = e
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("Bilinmeyen Video")
            .to_string();
        let channel = e
            .get("channel")
            .and_then(|v| v.as_str())
            .or_else(|| e.get("uploader").and_then(|v| v.as_str()))
            .unwrap_or("")
            .to_string();
        let duration_sec = e.get("duration").and_then(|v| v.as_f64()).unwrap_or(0.0);

        results.push(YouTubeSearchResult {
            video_id: vid,
            title,
            channel,
            duration_sec,
            url,
        });
    }

    Ok(results)
}

async fn run_yt_dlp_with_optional_js(
    yt_dlp: &Path,
    base_args: &[String],
    js_runtimes: &[(String, PathBuf)],
) -> Result<std::process::Output, String> {
    let mut args = base_args.to_vec();
    if !js_runtimes.is_empty() {
        for (rt, path) in js_runtimes {
            args.push("--js-runtimes".to_string());
            args.push(format!("{rt}:{}", path.to_string_lossy()));
        }
    }

    let out = Command::new(yt_dlp)
        .args(&args)
        .output()
        .await
        .map_err(|e| format!("yt-dlp çalıştırılamadı: {e}"))?;

    if !out.status.success() && !js_runtimes.is_empty() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        if stderr.contains("--js-runtimes") {
            return Command::new(yt_dlp)
                .args(base_args)
                .output()
                .await
                .map_err(|e| format!("yt-dlp çalıştırılamadı: {e}"));
        }
    }
    Ok(out)
}

fn find_raw_downloaded_audio(output_dir: &Path, vid: &str, info: &Value) -> Option<PathBuf> {
    let hinted = info
        .get("_filename")
        .or_else(|| info.get("filename"))
        .and_then(|v| v.as_str())
        .map(PathBuf::from)
        .or_else(|| {
            info.get("requested_downloads")
                .and_then(|v| v.as_array())
                .and_then(|arr| arr.first())
                .and_then(|d| d.get("filepath").or_else(|| d.get("_filename")))
                .and_then(|v| v.as_str())
                .map(PathBuf::from)
        });

    if let Some(p) = hinted {
        if p.is_file() {
            return Some(p);
        }
    }

    let prefix = format!("{vid}.raw.");
    let mut candidates = Vec::new();
    if let Ok(read_dir) = std::fs::read_dir(output_dir) {
        for entry in read_dir.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if !name.starts_with(&prefix) {
                continue;
            }
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if matches!(ext.as_str(), "vtt" | "json3" | "srt" | "part" | "ytdl") {
                continue;
            }
            candidates.push(path);
        }
    }
    candidates.sort();
    candidates.into_iter().next()
}

/// Download YouTube audio (and LRCLIB / Turkish captions if available) to 44.1 kHz stereo WAV.
pub async fn download_youtube_audio(
    url_or_query: &str,
    output_dir: &Path,
    start_sec: Option<f64>,
    end_sec: Option<f64>,
    progress_cb: Option<&(dyn Fn(f32, &str) + Send + Sync)>,
) -> Result<YouTubeDownloadResult, String> {
    tokio::fs::create_dir_all(output_dir)
        .await
        .map_err(|e| format!("Çıktı klasörü oluşturulamadı: {e}"))?;

    let scaled_cb = progress_cb.map(|cb| move |f: f32, msg: &str| cb(f * 0.04, msg));
    let yt_dlp = ensure_yt_dlp_binary(
        scaled_cb
            .as_ref()
            .map(|f| f as &(dyn Fn(f32, &str) + Send + Sync)),
    )
    .await?;

    let trimmed_input = url_or_query.trim();
    let target_input = if is_youtube_url(trimmed_input) {
        trimmed_input.to_string()
    } else {
        format!("ytsearch1:{trimmed_input}")
    };

    if let Some(cb) = progress_cb {
        cb(0.05, "YouTube video bilgileri alınıyor...");
    }

    let js_runtimes = detect_js_runtimes();
    let out_tmpl = output_dir
        .join("%(id)s.raw.%(ext)s")
        .to_string_lossy()
        .to_string();

    if let Some(cb) = progress_cb {
        cb(0.15, "YouTube'dan ses indiriliyor...");
    }

    // Step A: Audio-only primary download (never fail on subtitle HTTP 429 rate-limits)
    let download_args = vec![
        "-f".to_string(),
        "bestaudio/best".to_string(),
        "--no-playlist".to_string(),
        "--print-json".to_string(),
        "--no-simulate".to_string(),
        "--quiet".to_string(),
        "--no-warnings".to_string(),
        "--no-color".to_string(),
        "-o".to_string(),
        out_tmpl.clone(),
        target_input,
    ];

    let dl_out = run_yt_dlp_with_optional_js(&yt_dlp, &download_args, &js_runtimes).await?;
    if !dl_out.status.success() {
        let err = clean_error(&String::from_utf8_lossy(&dl_out.stderr));
        return Err(if err.is_empty() {
            format!(
                "YouTube ses indirme hatası (kod {:?})",
                dl_out.status.code()
            )
        } else {
            err
        });
    }

    let stdout_str = String::from_utf8_lossy(&dl_out.stdout);
    let json_line = stdout_str
        .lines()
        .rev()
        .find(|l| l.trim_start().starts_with('{'))
        .unwrap_or(stdout_str.trim());
    let mut info: Value = serde_json::from_str(json_line)
        .map_err(|e| format!("yt-dlp video bilgisi JSON ayrıştırılamadı: {e}"))?;

    if let Some(first_entry) = info
        .get("entries")
        .and_then(|v| v.as_array())
        .and_then(|arr| arr.first())
        .cloned()
    {
        info = first_entry;
    }

    let vid = info
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or("yt_audio")
        .to_string();
    let title = info
        .get("track")
        .and_then(|v| v.as_str())
        .or_else(|| info.get("title").and_then(|v| v.as_str()))
        .unwrap_or(&vid)
        .to_string();
    let artist = info
        .get("artist")
        .and_then(|v| v.as_str())
        .or_else(|| info.get("uploader").and_then(|v| v.as_str()))
        .or_else(|| info.get("channel").and_then(|v| v.as_str()))
        .unwrap_or("")
        .to_string();
    let album = info
        .get("album")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let channel = info
        .get("channel")
        .and_then(|v| v.as_str())
        .or_else(|| info.get("uploader").and_then(|v| v.as_str()))
        .unwrap_or("")
        .to_string();
    let webpage_url = info
        .get("webpage_url")
        .and_then(|v| v.as_str())
        .unwrap_or(trimmed_input)
        .to_string();
    let raw_dur = info.get("duration").and_then(|v| v.as_f64()).unwrap_or(0.0);

    let raw_downloaded = find_raw_downloaded_audio(output_dir, &vid, &info)
        .ok_or_else(|| "İndirilen YouTube ses dosyası bulunamadı.".to_string())?;

    if let Some(cb) = progress_cb {
        cb(0.80, "FFmpeg ile 44.1 kHz stüdyo WAV oluşturuluyor...");
    }

    let is_trimmed = start_sec.is_some() || end_sec.is_some();
    let clip_tag = if is_trimmed {
        let s_tag = start_sec.unwrap_or(0.0).round() as i64;
        let e_tag = end_sec.unwrap_or(0.0).round() as i64;
        format!("_{s_tag}_{e_tag}")
    } else {
        String::new()
    };
    let final_wav = output_dir.join(format!("{vid}{clip_tag}.wav"));

    let mut ff_args = vec![
        "-y".to_string(),
        "-hide_banner".to_string(),
        "-loglevel".to_string(),
        "error".to_string(),
    ];
    if let Some(s) = start_sec {
        if s > 0.0 {
            ff_args.push("-ss".to_string());
            ff_args.push(format!("{s:.3}"));
        }
    }
    ff_args.push("-i".to_string());
    ff_args.push(raw_downloaded.to_string_lossy().to_string());
    if let Some(e) = end_sec {
        let s0 = start_sec.unwrap_or(0.0);
        if e > s0 {
            ff_args.push("-t".to_string());
            ff_args.push(format!("{:.3}", e - s0));
        }
    }
    ff_args.extend([
        "-vn".to_string(),
        "-ac".to_string(),
        "2".to_string(),
        "-ar".to_string(),
        "44100".to_string(),
        "-c:a".to_string(),
        "pcm_s16le".to_string(),
        final_wav.to_string_lossy().to_string(),
    ]);

    let ff_out = Command::new("ffmpeg")
        .args(&ff_args)
        .output()
        .await
        .map_err(|e| format!("FFmpeg çalıştırılamadı: {e}"))?;

    if !ff_out.status.success() || !final_wav.is_file() {
        let err = clean_error(&String::from_utf8_lossy(&ff_out.stderr));
        return Err(format!(
            "FFmpeg WAV dönüştürme hatası: {}",
            if err.is_empty() {
                format!("{:?}", ff_out.status.code())
            } else {
                err
            }
        ));
    }

    let mut dur = raw_dur;
    if is_trimmed {
        let s0 = start_sec.unwrap_or(0.0);
        if let Some(e) = end_sec {
            if e > s0 {
                dur = e - s0;
            }
        } else if let Some(s) = start_sec {
            if dur > s {
                dur -= s;
            }
        }
    }

    let mut words: Vec<WordEvent> = Vec::new();
    let mut has_synced_lyrics = false;
    let mut lyrics_source = String::new();
    let mut caption_path: Option<String> = None;
    let mut lrc_plain_words: Vec<WordEvent> = Vec::new();

    // Step B (Primary — LRCLIB First): Prefer synced LRC from LRCLIB before fetching YouTube captions
    if let Some(cb) = progress_cb {
        cb(0.88, "Şarkı sözleri aranıyor (LRCLIB)...");
    }
    let lrc_artist = if artist.is_empty() {
        channel.as_str()
    } else {
        artist.as_str()
    };
    if let Ok(Some(lrc)) = fetch_lyrics_lrclib(
        &title,
        lrc_artist,
        &album,
        if raw_dur > 1.0 { Some(raw_dur) } else { None },
        start_sec.unwrap_or(0.0),
        if is_trimmed { Some(dur) } else { None },
        "spk_1",
    )
    .await
    {
        if !lrc.words.is_empty() {
            if lrc.has_synced_timings {
                words = lrc.words;
                has_synced_lyrics = true;
                lyrics_source = "lrclib_synced".to_string();
            } else {
                lrc_plain_words = lrc.words;
            }
        }
    }

    // Step C (Secondary — YouTube Captions): Only check yt-dlp captions if LRCLIB had no synced LRC
    if !has_synced_lyrics {
        if let Some(cb) = progress_cb {
            cb(0.94, "Türkçe altyazı kontrol ediliyor (opsiyonel)...");
        }
        let sub_args = vec![
            "--skip-download".to_string(),
            "--write-subs".to_string(),
            "--write-auto-subs".to_string(),
            "--sub-langs".to_string(),
            "tr".to_string(),
            "--sub-format".to_string(),
            "json3/vtt".to_string(),
            "--ignore-errors".to_string(),
            "--quiet".to_string(),
            "--no-warnings".to_string(),
            "--no-color".to_string(),
            "-o".to_string(),
            out_tmpl,
            webpage_url.clone(),
        ];
        // Deliberately ignore caption download failures (e.g. HTTP 429 rate-limits).
        let _ = run_yt_dlp_with_optional_js(&yt_dlp, &sub_args, &js_runtimes).await;

        for ext in ["tr.json3", "tr.vtt"] {
            let cand = output_dir.join(format!("{vid}.raw.{ext}"));
            if cand.is_file() {
                caption_path = Some(cand.to_string_lossy().to_string());
                let caption_words = parse_youtube_captions(
                    &cand,
                    start_sec.unwrap_or(0.0),
                    if is_trimmed { Some(dur) } else { None },
                    "spk_1",
                );
                if !caption_words.is_empty() {
                    words = caption_words;
                    has_synced_lyrics = true;
                    lyrics_source = "youtube_caption".to_string();
                }
                break;
            }
        }

        if words.is_empty() && !lrc_plain_words.is_empty() {
            words = lrc_plain_words;
            has_synced_lyrics = false;
            lyrics_source = "lrclib_plain".to_string();
        }
    }

    if let Some(cb) = progress_cb {
        cb(1.0, "Hazır!");
    }

    Ok(YouTubeDownloadResult {
        video_id: vid,
        title,
        artist,
        channel,
        duration_sec: dur,
        audio_path: final_wav.to_string_lossy().to_string(),
        caption_path,
        webpage_url,
        words,
        raw_duration_sec: raw_dur,
        has_synced_lyrics,
        lyrics_source,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tempfile::tempdir;

    #[test]
    fn youtube_url_and_timestamp_parsing() {
        assert!(is_youtube_url(
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
        ));
        assert!(is_youtube_url("https://youtu.be/abc123"));
        assert!(is_youtube_url("music.youtube.com/watch?v=xyz"));
        assert!(!is_youtube_url("Allame Delü şarkı sözleri"));

        assert_eq!(parse_timestamp_str("1:25"), Some(85.0));
        assert_eq!(parse_timestamp_str("01:02:03.5"), Some(3723.5));
        assert_eq!(parse_timestamp_str("42.5"), Some(42.5));
        assert_eq!(parse_timestamp_str(""), None);
        assert_eq!(parse_timestamp_str("-5"), None);
        assert_eq!(parse_timestamp_str("1:2:3:4"), None);
    }

    #[test]
    fn clean_error_strips_ansi() {
        assert_eq!(
            clean_error("\x1b[0;31mERROR:\x1b[0m Unable to download video subtitles"),
            "ERROR: Unable to download video subtitles"
        );
    }

    #[test]
    fn parse_json3_and_vtt_captions() {
        let dir = tempdir().unwrap();

        let json3_path = dir.path().join("sample.tr.json3");
        let payload = json!({
            "events": [
                {
                    "tStartMs": 10000,
                    "dDurationMs": 2000,
                    "segs": [
                        {"utf8": "Tara", "tOffsetMs": 0},
                        {"utf8": " beni", "tOffsetMs": 450},
                        {"utf8": " bakalım", "tOffsetMs": 950}
                    ]
                }
            ]
        });
        std::fs::write(&json3_path, serde_json::to_string(&payload).unwrap()).unwrap();

        let words = parse_youtube_captions(&json3_path, 9.0, Some(5.0), "spk_1");
        let texts: Vec<&str> = words.iter().map(|w| w.text.as_str()).collect();
        assert_eq!(texts, vec!["Tara", "beni", "bakalım"]);
        assert!((words[0].start - 1.0).abs() < 1e-4);
        assert!((words[1].start - 1.45).abs() < 1e-4);

        let vtt_path = dir.path().join("sample.tr.vtt");
        std::fs::write(
            &vtt_path,
            "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nDeli<00:00:01.600><c> gibi</c>\n",
        )
        .unwrap();
        let vtt_words = parse_youtube_captions(&vtt_path, 0.0, None, "spk_1");
        let vtt_texts: Vec<&str> = vtt_words.iter().map(|w| w.text.as_str()).collect();
        assert_eq!(vtt_texts, vec!["Deli", "gibi"]);
        assert!((vtt_words[0].start - 1.0).abs() < 1e-3);
        assert!((vtt_words[1].start - 1.6).abs() < 1e-3);
    }

    #[test]
    fn parse_captions_rebuckets_lines_to_seven_words() {
        let dir = tempdir().unwrap();
        let vtt_path = dir.path().join("long.tr.vtt");
        std::fs::write(
            &vtt_path,
            "WEBVTT\n\n00:00:00.000 --> 00:00:04.000\nbir iki üç dört beş altı yedi sekiz dokuz\n",
        )
        .unwrap();
        let words = parse_youtube_captions(&vtt_path, 0.0, None, "spk_1");
        assert_eq!(words.len(), 9);
        assert!(words[..7].iter().all(|w| w.line_index == 0));
        assert!(words[7..].iter().all(|w| w.line_index == 1));
    }
}
