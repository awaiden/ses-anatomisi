pub mod aligner;
pub mod audio_dsp;
pub mod audio_io;
pub mod demo;
pub mod lyrics_fetcher;
pub mod models;
pub mod phonetics;
pub mod preferences;
pub mod recorder;
pub mod youtube_loader;

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use chrono::Local;
use serde::Serialize;
use tauri::{Emitter, Manager};

use crate::audio_io::{AudioTapCallback, FrameCallback, LiveMicEngine};
use crate::models::{
    AppPreferences, AudioMetadata, ImportedLyricsResult, LrcFetchResult, LrcSearchCandidate,
    MicFramePayload, ParsedLyricsResult, Project, Speaker, TrackAnalysis, WordEvent,
    YouTubeDownloadResult, YouTubeSearchResult,
};
use crate::recorder::{LiveVideoRecorder, OfflineExportSession};

pub struct StudioState {
    pub pcm_stereo: Mutex<(Vec<f32>, u32)>,
    pub live_mic: Arc<Mutex<LiveMicEngine>>,
    pub live_recorder: Arc<Mutex<LiveVideoRecorder>>,
    pub offline_export: Mutex<Option<OfflineExportSession>>,
    pub output_dir: PathBuf,
    pub cache_dir: PathBuf,
}

impl Default for StudioState {
    fn default() -> Self {
        Self::new()
    }
}

impl StudioState {
    pub fn new() -> Self {
        let output_dir = resolve_output_dir();
        let cache_dir = resolve_cache_dir();
        let _ = std::fs::create_dir_all(&output_dir);
        let _ = std::fs::create_dir_all(&cache_dir);
        Self {
            pcm_stereo: Mutex::new((Vec::new(), 0)),
            live_mic: Arc::new(Mutex::new(LiveMicEngine::new())),
            live_recorder: Arc::new(Mutex::new(LiveVideoRecorder::new())),
            offline_export: Mutex::new(None),
            output_dir,
            cache_dir,
        }
    }
}

#[derive(Clone, Serialize)]
struct AudioProgressPayload {
    progress: f32,
}

#[derive(Clone, Serialize)]
struct ProgressPayload {
    progress: f32,
    message: String,
}

fn resolve_output_dir() -> PathBuf {
    dirs::video_dir()
        .unwrap_or_else(|| {
            dirs::home_dir()
                .unwrap_or_else(|| PathBuf::from("."))
                .join("Videos")
        })
        .join("SesAnatomisi")
}

fn resolve_cache_dir() -> PathBuf {
    dirs::cache_dir()
        .unwrap_or_else(|| {
            dirs::home_dir()
                .unwrap_or_else(|| PathBuf::from("."))
                .join(".cache")
        })
        .join("ses-anatomisi")
}

fn extract_raw_bytes<'a>(request: &'a tauri::ipc::Request<'_>) -> Result<&'a [u8], String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Ham ikili (Uint8Array) veri bekleniyordu.".to_string());
    };
    Ok(bytes.as_slice())
}

fn pack_pcm_bytes(stereo: &[f32], sr: u32) -> Result<Vec<u8>, String> {
    if stereo.is_empty() || sr == 0 {
        return Err("Yüklü ses verisi bulunamadı.".to_string());
    }
    let mut bytes = Vec::with_capacity(8 + stereo.len() * 4);
    bytes.extend_from_slice(&sr.to_le_bytes());
    bytes.extend_from_slice(&2u32.to_le_bytes());
    for &sample in stereo {
        bytes.extend_from_slice(&sample.to_le_bytes());
    }
    Ok(bytes)
}

fn make_recorder_tap(recorder: &Arc<Mutex<LiveVideoRecorder>>) -> AudioTapCallback {
    let rec_arc = Arc::clone(recorder);
    Arc::new(move |stereo: &[f32], sr: u32| {
        let rec = rec_arc.lock().unwrap_or_else(|e| e.into_inner());
        rec.push_audio_samples(stereo, sr);
    })
}

fn resolve_mic_wav_path(output_dir: &Path, output_path: Option<&str>) -> PathBuf {
    if let Some(p) = output_path.map(str::trim).filter(|s| !s.is_empty()) {
        return PathBuf::from(p);
    }
    let stamp = Local::now().format("%Y%m%d_%H%M%S");
    let base = output_dir.join(format!("vokal_{stamp}.wav"));
    if !base.exists() {
        return base;
    }
    for idx in 1u32..1000 {
        let cand = output_dir.join(format!("vokal_{stamp}_{idx}.wav"));
        if !cand.exists() {
            return cand;
        }
    }
    output_dir.join(format!("vokal_{stamp}_{}.wav", std::process::id()))
}

fn flush_lrc_line(
    lines: &mut Vec<String>,
    tokens: &mut Vec<String>,
    line_spk: &str,
    last_emitted_spk: &mut Option<String>,
    has_other_speaker: bool,
    speakers: &[Speaker],
) {
    if tokens.is_empty() {
        return;
    }
    if has_other_speaker && last_emitted_spk.as_deref() != Some(line_spk) {
        if let Some(spk) = speakers.iter().find(|s| s.id == line_spk) {
            lines.push(format!("[{}]", spk.name));
        }
        *last_emitted_spk = Some(line_spk.to_string());
    }
    lines.push(tokens.join(" "));
    tokens.clear();
}

fn reconstruct_lyrics_raw(words: &[WordEvent], speakers: &[Speaker]) -> String {
    if words.is_empty() {
        return String::new();
    }
    let default_id = speakers.first().map(|s| s.id.as_str()).unwrap_or("");
    let has_other_speaker = words.iter().any(|w| w.speaker_id != default_id);

    let mut lines = Vec::new();
    let mut current_line_idx = words[0].line_index;
    let mut current_line_spk = words[0].speaker_id.clone();
    let mut current_tokens = Vec::new();
    let mut last_emitted_spk: Option<String> = None;

    for w in words {
        if w.line_index != current_line_idx || w.speaker_id != current_line_spk {
            flush_lrc_line(
                &mut lines,
                &mut current_tokens,
                &current_line_spk,
                &mut last_emitted_spk,
                has_other_speaker,
                speakers,
            );
            current_line_idx = w.line_index;
            current_line_spk = w.speaker_id.clone();
        }
        let tok = if !w.display_text.is_empty() && w.display_text != w.text {
            format!("{}|{}", w.text, w.display_text)
        } else {
            w.text.clone()
        };
        current_tokens.push(tok);
    }
    flush_lrc_line(
        &mut lines,
        &mut current_tokens,
        &current_line_spk,
        &mut last_emitted_spk,
        has_other_speaker,
        speakers,
    );
    lines.join("\n")
}

fn import_lyrics_inner(
    path: &Path,
    speakers: Vec<Speaker>,
    active_speaker_id: Option<String>,
) -> Result<ImportedLyricsResult, String> {
    let bytes =
        std::fs::read(path).map_err(|e| format!("Şarkı sözü dosyası okunamadı: {e}"))?;
    let raw = String::from_utf8_lossy(&bytes).into_owned();
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or_default()
        .trim();
    let suggested_title = phonetics::tr_upper(stem);

    let base_speakers = if speakers.is_empty() {
        vec![Speaker::default()]
    } else {
        speakers
    };
    let default_speaker_id = active_speaker_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| base_speakers[0].id.as_str())
        .to_string();

    let is_lrc_ext = path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("lrc"));

    if is_lrc_ext {
        let mut lrc_speakers = base_speakers.clone();
        let lrc_words = lyrics_fetcher::parse_lrc_to_words(
            &raw,
            0.0,
            None,
            &default_speaker_id,
            Some(&mut lrc_speakers),
        );
        if !lrc_words.is_empty() {
            let lyrics_raw = reconstruct_lyrics_raw(&lrc_words, &lrc_speakers);
            return Ok(ImportedLyricsResult {
                is_lrc: true,
                words: lrc_words,
                speakers: lrc_speakers,
                lyrics_raw,
                suggested_title,
            });
        }
    }

    let (words, out_speakers) = phonetics::parse_lyrics_script(&raw, &base_speakers);
    Ok(ImportedLyricsResult {
        is_lrc: false,
        words,
        speakers: out_speakers,
        lyrics_raw: raw,
        suggested_title,
    })
}

fn parse_lrc_inner(
    synced_lrc: &str,
    active_speaker_id: &str,
    speakers: Vec<Speaker>,
) -> ParsedLyricsResult {
    let mut updated_speakers = if speakers.is_empty() {
        vec![Speaker::default()]
    } else {
        speakers
    };
    let eff_speaker = if active_speaker_id.trim().is_empty() {
        updated_speakers[0].id.clone()
    } else {
        active_speaker_id.trim().to_string()
    };

    let words = if lyrics_fetcher::has_lrc_timestamps(synced_lrc) {
        let parsed = lyrics_fetcher::parse_lrc_to_words(
            synced_lrc,
            0.0,
            None,
            &eff_speaker,
            Some(&mut updated_speakers),
        );
        if !parsed.is_empty() {
            parsed
        } else {
            let (w, spks) = phonetics::parse_lyrics_script(synced_lrc, &updated_speakers);
            updated_speakers = spks;
            w
        }
    } else {
        let (w, spks) = phonetics::parse_lyrics_script(synced_lrc, &updated_speakers);
        updated_speakers = spks;
        w
    };

    ParsedLyricsResult {
        words,
        speakers: updated_speakers,
    }
}

#[tauri::command]
fn load_preferences() -> AppPreferences {
    preferences::load_preferences(None)
}

#[tauri::command]
fn save_preferences(prefs: AppPreferences) -> Result<String, String> {
    preferences::save_preferences(&prefs, None).map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn load_project_file(path: String) -> Result<Project, String> {
    Project::load(Path::new(&path))
}

#[tauri::command]
fn save_project_file(project: Project, path: String) -> Result<String, String> {
    project.save(Path::new(&path))
}

#[tauri::command]
async fn build_demo_project(state: tauri::State<'_, StudioState>) -> Result<Project, String> {
    let demo_dir = state.cache_dir.join("demo");
    tokio::task::spawn_blocking(move || demo::build_demo_project(Some(&demo_dir)))
        .await
        .map_err(|e| format!("Demo projesi görevi başarısız: {e}"))?
}

#[tauri::command]
fn get_output_dir(state: tauri::State<'_, StudioState>) -> String {
    state.output_dir.to_string_lossy().to_string()
}

#[tauri::command]
fn import_lyrics_file(
    path: String,
    speakers: Vec<Speaker>,
    active_speaker_id: Option<String>,
) -> Result<ImportedLyricsResult, String> {
    import_lyrics_inner(Path::new(&path), speakers, active_speaker_id)
}

#[tauri::command]
fn extract_audio_metadata(audio_path: String) -> AudioMetadata {
    lyrics_fetcher::extract_audio_metadata(Path::new(&audio_path))
}

#[tauri::command]
async fn load_and_analyze_audio(
    app: tauri::AppHandle,
    state: tauri::State<'_, StudioState>,
    audio_path: String,
    start_sec: Option<f64>,
    end_sec: Option<f64>,
) -> Result<TrackAnalysis, String> {
    let app_handle = app.clone();
    let (stereo, sr, analysis) = tokio::task::spawn_blocking(
        move || -> Result<(Vec<f32>, u32, TrackAnalysis), String> {
            let _ = app_handle.emit("audio-progress", AudioProgressPayload { progress: 0.05 });
            let (stereo, sr) =
                audio_io::load_audio_file(Path::new(&audio_path), start_sec, end_sec, 44_100)?;
            let _ = app_handle.emit("audio-progress", AudioProgressPayload { progress: 0.20 });
            let mono = audio_io::to_mono(&stereo);
            let cb = |p: f32| {
                let _ = app_handle.emit(
                    "audio-progress",
                    AudioProgressPayload {
                        progress: (0.20 + 0.80 * p).clamp(0.0, 1.0),
                    },
                );
            };
            let analysis = audio_dsp::analyze_audio_track(&mono, sr, 12, 42, true, Some(&cb));
            Ok((stereo, sr, analysis))
        },
    )
    .await
    .map_err(|e| format!("Ses analizi görevi başarısız: {e}"))??;

    let mut guard = state.pcm_stereo.lock().unwrap_or_else(|e| e.into_inner());
    *guard = (stereo, sr);
    Ok(analysis)
}

#[tauri::command]
fn clear_audio_buffer(state: tauri::State<'_, StudioState>) -> Result<(), String> {
    let mut guard = state.pcm_stereo.lock().unwrap_or_else(|e| e.into_inner());
    *guard = (Vec::new(), 0);
    Ok(())
}

#[tauri::command]
fn get_audio_pcm(state: tauri::State<'_, StudioState>) -> Result<tauri::ipc::Response, String> {
    let guard = state.pcm_stereo.lock().unwrap_or_else(|e| e.into_inner());
    let bytes = pack_pcm_bytes(&guard.0, guard.1)?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
fn start_live_mic(
    app: tauri::AppHandle,
    state: tauri::State<'_, StudioState>,
    sample_rate: Option<u32>,
) -> Result<(), String> {
    // Lock live_mic before live_recorder everywhere to prevent lock-order inversion.
    let mut mic = state.live_mic.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(sr) = sample_rate {
        if !mic.is_active() && !mic.is_recording_wav() {
            *mic = LiveMicEngine::with_sample_rate(sr);
        }
    }
    let is_rec = {
        let rec = state.live_recorder.lock().unwrap_or_else(|e| e.into_inner());
        rec.is_recording()
    };
    if is_rec {
        mic.set_audio_tap(Some(make_recorder_tap(&state.live_recorder)));
    } else {
        mic.set_audio_tap(None);
    }

    let app_handle = app.clone();
    let frame_cb: FrameCallback = Arc::new(move |payload: MicFramePayload| {
        let _ = app_handle.emit("mic-frame", &payload);
    });
    if let Err(err) = mic.start(frame_cb) {
        mic.set_audio_tap(None);
        return Err(err);
    }
    Ok(())
}

#[tauri::command]
fn stop_live_mic(state: tauri::State<'_, StudioState>) -> Result<(), String> {
    let mut mic = state.live_mic.lock().unwrap_or_else(|e| e.into_inner());
    mic.set_audio_tap(None);
    mic.stop();
    Ok(())
}

#[tauri::command]
fn start_mic_wav_record(
    state: tauri::State<'_, StudioState>,
    output_path: Option<String>,
) -> Result<String, String> {
    let target = resolve_mic_wav_path(&state.output_dir, output_path.as_deref());
    let mic = state.live_mic.lock().unwrap_or_else(|e| e.into_inner());
    let saved = mic.start_wav_record(&target)?;
    Ok(saved.to_string_lossy().to_string())
}

#[tauri::command]
fn stop_mic_wav_record(state: tauri::State<'_, StudioState>) -> Option<String> {
    let mic = state.live_mic.lock().unwrap_or_else(|e| e.into_inner());
    mic.stop_wav_record()
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
async fn search_youtube(query: String) -> Result<Vec<YouTubeSearchResult>, String> {
    youtube_loader::search_youtube(&query, 8).await
}

#[tauri::command]
async fn download_youtube(
    app: tauri::AppHandle,
    state: tauri::State<'_, StudioState>,
    query_or_url: String,
    start_sec: Option<f64>,
    end_sec: Option<f64>,
) -> Result<YouTubeDownloadResult, String> {
    let yt_dir = state.cache_dir.join("youtube");
    let app_handle = app.clone();
    let cb = move |progress: f32, message: &str| {
        let _ = app_handle.emit(
            "youtube-progress",
            ProgressPayload {
                progress,
                message: message.to_string(),
            },
        );
    };
    youtube_loader::download_youtube_audio(&query_or_url, &yt_dir, start_sec, end_sec, Some(&cb))
        .await
}

#[tauri::command]
async fn fetch_lyrics_lrclib(
    title: String,
    artist: String,
    album: String,
    target_duration: Option<f64>,
    speaker_id: String,
) -> Result<Option<LrcFetchResult>, String> {
    let spk = if speaker_id.trim().is_empty() {
        "spk_1"
    } else {
        speaker_id.as_str()
    };
    lyrics_fetcher::fetch_lyrics_lrclib(&title, &artist, &album, target_duration, 0.0, None, spk)
        .await
}

#[tauri::command]
async fn search_lrclib_tracks(
    query: String,
    artist: String,
    target_duration: Option<f64>,
) -> Result<Vec<LrcSearchCandidate>, String> {
    lyrics_fetcher::search_lrclib_tracks(&query, &artist, target_duration, 12).await
}

#[tauri::command]
async fn fetch_lrclib_by_id(
    track_id: i64,
    speaker_id: String,
) -> Result<Option<LrcFetchResult>, String> {
    let spk = if speaker_id.trim().is_empty() {
        "spk_1"
    } else {
        speaker_id.as_str()
    };
    Ok(lyrics_fetcher::fetch_lrclib_by_id(track_id, 0.0, None, spk).await)
}

#[tauri::command]
fn auto_align_lyrics(
    words: Vec<WordEvent>,
    analysis: Option<TrackAnalysis>,
    duration_sec: f64,
) -> Vec<WordEvent> {
    aligner::auto_align_lyrics(&words, analysis.as_ref(), duration_sec)
}

#[tauri::command]
fn parse_lrc(
    synced_lrc: String,
    active_speaker_id: String,
    speakers: Vec<Speaker>,
) -> ParsedLyricsResult {
    parse_lrc_inner(&synced_lrc, &active_speaker_id, speakers)
}

#[tauri::command]
fn live_rec_start(
    state: tauri::State<'_, StudioState>,
    output_path: String,
    width: u32,
    height: u32,
    fps: u32,
    sample_rate: u32,
) -> Result<(), String> {
    let trimmed = output_path.trim();
    if trimmed.is_empty() {
        return Err("Geçerli bir kayıt dosya yolu belirtilmedi.".to_string());
    }
    let mic = state.live_mic.lock().unwrap_or_else(|e| e.into_inner());
    let mut rec = state.live_recorder.lock().unwrap_or_else(|e| e.into_inner());
    rec.start(Path::new(trimmed), width, height, fps, sample_rate)?;
    if mic.is_active() {
        mic.set_audio_tap(Some(make_recorder_tap(&state.live_recorder)));
    }
    Ok(())
}

#[tauri::command]
fn live_rec_push_frame(
    state: tauri::State<'_, StudioState>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    let bytes = extract_raw_bytes(&request)?.to_vec();
    let rec = state.live_recorder.lock().unwrap_or_else(|e| e.into_inner());
    rec.push_frame_bytes(bytes);
    Ok(())
}

#[tauri::command]
fn live_rec_push_audio(
    state: tauri::State<'_, StudioState>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    let bytes = extract_raw_bytes(&request)?;
    let rec = state.live_recorder.lock().unwrap_or_else(|e| e.into_inner());
    rec.push_audio_bytes(bytes);
    Ok(())
}

#[tauri::command]
async fn live_rec_stop(state: tauri::State<'_, StudioState>) -> Result<Option<String>, String> {
    {
        let mic = state.live_mic.lock().unwrap_or_else(|e| e.into_inner());
        mic.set_audio_tap(None);
    }
    let recorder = Arc::clone(&state.live_recorder);
    tokio::task::spawn_blocking(move || {
        let mut rec = recorder.lock().unwrap_or_else(|e| e.into_inner());
        rec.stop()
            .map(|opt| opt.map(|p| p.to_string_lossy().to_string()))
    })
    .await
    .map_err(|e| format!("Kayıt durdurma görevi başarısız: {e}"))?
}

#[tauri::command]
fn export_start(
    state: tauri::State<'_, StudioState>,
    output_path: String,
    width: u32,
    height: u32,
    fps: u32,
    audio_path: Option<String>,
) -> Result<(), String> {
    let prev = {
        let mut guard = state.offline_export.lock().unwrap_or_else(|e| e.into_inner());
        guard.take()
    };
    if let Some(old) = prev {
        let _ = old.cancel();
    }

    let trimmed = output_path.trim();
    if trimmed.is_empty() {
        return Err("Geçerli bir dışa aktarma dosya yolu belirtilmedi.".to_string());
    }
    let audio_opt = audio_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(Path::new);
    let session = OfflineExportSession::start(Path::new(trimmed), width, height, fps, audio_opt)?;
    let mut guard = state.offline_export.lock().unwrap_or_else(|e| e.into_inner());
    *guard = Some(session);
    Ok(())
}

#[tauri::command]
fn export_push_frame(
    state: tauri::State<'_, StudioState>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    let bytes = extract_raw_bytes(&request)?;
    let mut guard = state.offline_export.lock().unwrap_or_else(|e| e.into_inner());
    let session = guard
        .as_mut()
        .ok_or_else(|| "Aktif bir video dışa aktarma oturumu yok.".to_string())?;
    session.push_frame(bytes)
}

#[tauri::command]
async fn export_finish(state: tauri::State<'_, StudioState>) -> Result<String, String> {
    let session = {
        let mut guard = state.offline_export.lock().unwrap_or_else(|e| e.into_inner());
        guard
            .take()
            .ok_or_else(|| "Aktif bir video dışa aktarma oturumu yok.".to_string())?
    };
    let path = tokio::task::spawn_blocking(move || session.finish())
        .await
        .map_err(|e| format!("Dışa aktarma tamamlama görevi başarısız: {e}"))??;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
fn export_cancel(state: tauri::State<'_, StudioState>) -> Result<(), String> {
    let session = {
        let mut guard = state.offline_export.lock().unwrap_or_else(|e| e.into_inner());
        guard.take()
    };
    if let Some(s) = session {
        s.cancel()?;
    }
    Ok(())
}

#[tauri::command]
fn save_screenshot_png(
    state: tauri::State<'_, StudioState>,
    request: tauri::ipc::Request<'_>,
) -> Result<String, String> {
    let bytes = extract_raw_bytes(&request)?;
    let path = recorder::save_screenshot_png(bytes, &state.output_dir)?;
    Ok(path.to_string_lossy().to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(StudioState::new())
        .invoke_handler(tauri::generate_handler![
            load_preferences,
            save_preferences,
            load_project_file,
            save_project_file,
            build_demo_project,
            get_output_dir,
            import_lyrics_file,
            extract_audio_metadata,
            load_and_analyze_audio,
            clear_audio_buffer,
            get_audio_pcm,
            start_live_mic,
            stop_live_mic,
            start_mic_wav_record,
            stop_mic_wav_record,
            search_youtube,
            download_youtube,
            fetch_lyrics_lrclib,
            search_lrclib_tracks,
            fetch_lrclib_by_id,
            auto_align_lyrics,
            parse_lrc,
            live_rec_start,
            live_rec_push_frame,
            live_rec_push_audio,
            live_rec_stop,
            export_start,
            export_push_frame,
            export_finish,
            export_cancel,
            save_screenshot_png,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            let state = app_handle.state::<StudioState>();
            {
                let mut mic = state.live_mic.lock().unwrap_or_else(|e| e.into_inner());
                mic.set_audio_tap(None);
                mic.stop();
            }
            {
                let mut rec = state.live_recorder.lock().unwrap_or_else(|e| e.into_inner());
                if rec.is_recording() {
                    let _ = rec.stop();
                }
            }
            {
                let mut exp = state.offline_export.lock().unwrap_or_else(|e| e.into_inner());
                if let Some(session) = exp.take() {
                    let _ = session.cancel();
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn pack_pcm_bytes_encodes_header_and_samples() {
        assert!(pack_pcm_bytes(&[], 44100).is_err());
        assert!(pack_pcm_bytes(&[0.0, 0.0], 0).is_err());

        let samples = [0.25_f32, -0.5_f32, 0.75_f32, -1.0_f32];
        let packed = pack_pcm_bytes(&samples, 44_100).unwrap();
        assert_eq!(packed.len(), 8 + 16);
        assert_eq!(u32::from_le_bytes(packed[0..4].try_into().unwrap()), 44_100);
        assert_eq!(u32::from_le_bytes(packed[4..8].try_into().unwrap()), 2);
        assert_eq!(
            f32::from_le_bytes(packed[8..12].try_into().unwrap()),
            0.25_f32
        );
        assert_eq!(
            f32::from_le_bytes(packed[12..16].try_into().unwrap()),
            -0.5_f32
        );
    }

    #[test]
    fn import_lyrics_inner_handles_lrc_and_plain_scripts() {
        let dir = tempdir().unwrap();

        let lrc_path = dir.path().join("allame_delu.lrc");
        std::fs::write(
            &lrc_path,
            "[ALLAME]\n[00:10.00] Doktor bey\n[LEŞKER]\n[00:12.00] Tara beni|BENİ\n",
        )
        .unwrap();
        let lrc_res = import_lyrics_inner(&lrc_path, Vec::new(), None).unwrap();
        assert!(lrc_res.is_lrc);
        assert_eq!(lrc_res.suggested_title, "ALLAME_DELU");
        assert!(lrc_res.lyrics_raw.contains("[ALLAME]"));
        assert!(lrc_res.lyrics_raw.contains("beni|BENİ"));
        assert_eq!(lrc_res.words.len(), 4);

        let txt_path = dir.path().join("yeni_şarkı.txt");
        std::fs::write(&txt_path, "[ALLAME]\nMerhaba dünya\n").unwrap();
        let txt_res = import_lyrics_inner(&txt_path, Vec::new(), None).unwrap();
        assert!(!txt_res.is_lrc);
        assert_eq!(txt_res.suggested_title, "YENİ_ŞARKI");
        assert_eq!(txt_res.lyrics_raw, "[ALLAME]\nMerhaba dünya\n");
        assert_eq!(txt_res.words.len(), 2);
    }

    #[test]
    fn parse_lrc_inner_supports_lrc_and_plain_fallback() {
        let res_lrc = parse_lrc_inner(
            "[00:01.00] Bir iki\n[00:02.00] Üç dört",
            "spk_1",
            Vec::new(),
        );
        assert_eq!(res_lrc.words.len(), 4);
        assert!((res_lrc.words[0].start - 1.0).abs() < 1e-4);

        let res_plain = parse_lrc_inner("[ALLAME]\nTara beni|BENİ", "spk_1", Vec::new());
        assert_eq!(res_plain.words.len(), 2);
        assert_eq!(res_plain.words[1].display_text, "BENİ");
        assert!(res_plain.speakers.iter().any(|s| s.name == "ALLAME"));
    }

    #[test]
    fn resolve_mic_wav_path_handles_explicit_and_generated_names() {
        let dir = tempdir().unwrap();
        let explicit = resolve_mic_wav_path(dir.path(), Some("/tmp/custom.wav"));
        assert_eq!(explicit, PathBuf::from("/tmp/custom.wav"));

        let generated = resolve_mic_wav_path(dir.path(), Some("   "));
        let name = generated.file_name().unwrap().to_string_lossy();
        assert!(name.starts_with("vokal_"));
        assert!(name.ends_with(".wav"));
    }
}
