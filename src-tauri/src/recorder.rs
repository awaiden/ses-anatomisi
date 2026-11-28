//! Live MP4 video+audio recording, deterministic offline HQ MP4 export via FFmpeg, and PNG screenshots.

use std::ffi::OsString;
use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{self, SyncSender};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};

use chrono::Local;
use hound::{SampleFormat, WavSpec, WavWriter};
use tempfile::{Builder as TempBuilder, TempDir, TempPath};

const LIVE_QUEUE_CAPACITY: usize = 45;

fn f32_to_i16_sample(sample: f32) -> i16 {
    if !sample.is_finite() {
        return 0;
    }
    (sample.clamp(-1.0, 1.0) * 32767.0).round() as i16
}

fn rgba_frame_byte_len(width: u32, height: u32) -> Result<usize, String> {
    (width as usize)
        .checked_mul(height as usize)
        .and_then(|px| px.checked_mul(4))
        .ok_or_else(|| "Kare boyutu bellek sınırını aşıyor.".to_string())
}

fn tail_chars(s: &str, max_chars: usize) -> String {
    let mut chars: Vec<char> = s.chars().rev().take(max_chars).collect();
    chars.reverse();
    chars.into_iter().collect()
}

fn build_live_video_ffmpeg_args(
    width: u32,
    height: u32,
    fps: u32,
    tmp_video: &Path,
) -> Vec<OsString> {
    vec![
        "-y".into(),
        "-hide_banner".into(),
        "-f".into(),
        "rawvideo".into(),
        "-pix_fmt".into(),
        "rgba".into(),
        "-s".into(),
        format!("{width}x{height}").into(),
        "-r".into(),
        fps.to_string().into(),
        "-i".into(),
        "pipe:0".into(),
        "-c:v".into(),
        "libx264".into(),
        "-preset".into(),
        "veryfast".into(),
        "-crf".into(),
        "19".into(),
        "-pix_fmt".into(),
        "yuv420p".into(),
        tmp_video.as_os_str().to_os_string(),
    ]
}

fn build_live_mux_args(
    tmp_video: &Path,
    tmp_audio: Option<&Path>,
    output_path: &Path,
) -> Vec<OsString> {
    let mut args: Vec<OsString> = vec![
        "-y".into(),
        "-hide_banner".into(),
        "-loglevel".into(),
        "error".into(),
        "-i".into(),
        tmp_video.as_os_str().to_os_string(),
    ];
    if let Some(aud) = tmp_audio {
        args.extend([
            "-i".into(),
            aud.as_os_str().to_os_string(),
            "-c:v".into(),
            "copy".into(),
            "-c:a".into(),
            "aac".into(),
            "-b:a".into(),
            "192k".into(),
            "-shortest".into(),
            "-movflags".into(),
            "+faststart".into(),
        ]);
    } else {
        args.extend([
            "-c:v".into(),
            "copy".into(),
            "-movflags".into(),
            "+faststart".into(),
        ]);
    }
    args.push(output_path.as_os_str().to_os_string());
    args
}

fn build_offline_export_args(
    output_path: &Path,
    width: u32,
    height: u32,
    fps: u32,
    audio_path: Option<&Path>,
) -> Vec<OsString> {
    let mut args: Vec<OsString> = vec![
        "-y".into(),
        "-hide_banner".into(),
        "-f".into(),
        "rawvideo".into(),
        "-pix_fmt".into(),
        "rgba".into(),
        "-s".into(),
        format!("{width}x{height}").into(),
        "-r".into(),
        fps.to_string().into(),
        "-i".into(),
        "pipe:0".into(),
    ];
    if let Some(aud) = audio_path {
        args.push("-i".into());
        args.push(aud.as_os_str().to_os_string());
    }
    args.extend(["-map".into(), "0:v:0".into()]);
    if audio_path.is_some() {
        args.extend([
            "-map".into(),
            "1:a:0".into(),
            "-c:a".into(),
            "aac".into(),
            "-b:a".into(),
            "192k".into(),
            "-shortest".into(),
        ]);
    }
    args.extend([
        "-c:v".into(),
        "libx264".into(),
        "-preset".into(),
        "medium".into(),
        "-crf".into(),
        "17".into(),
        "-pix_fmt".into(),
        "yuv420p".into(),
        "-movflags".into(),
        "+faststart".into(),
        output_path.as_os_str().to_os_string(),
    ]);
    args
}

/// Non-blocking live MP4 recorder capturing RGBA video frames and stereo audio stream.
pub struct LiveVideoRecorder {
    recording: Arc<AtomicBool>,
    expected_frame_bytes: AtomicUsize,
    audio_frames_written: Arc<AtomicUsize>,
    frame_tx: Mutex<Option<SyncSender<Vec<u8>>>>,
    wav_writer: Arc<Mutex<Option<WavWriter<BufWriter<File>>>>>,
    writer_thread: Option<JoinHandle<()>>,
    proc: Option<Child>,
    tmp_dir: Option<TempDir>,
    tmp_video: Option<PathBuf>,
    tmp_audio: Option<PathBuf>,
    output_path: Option<PathBuf>,
}

impl Default for LiveVideoRecorder {
    fn default() -> Self {
        Self::new()
    }
}

impl LiveVideoRecorder {
    pub fn new() -> Self {
        Self {
            recording: Arc::new(AtomicBool::new(false)),
            expected_frame_bytes: AtomicUsize::new(0),
            audio_frames_written: Arc::new(AtomicUsize::new(0)),
            frame_tx: Mutex::new(None),
            wav_writer: Arc::new(Mutex::new(None)),
            writer_thread: None,
            proc: None,
            tmp_dir: None,
            tmp_video: None,
            tmp_audio: None,
            output_path: None,
        }
    }

    pub fn is_recording(&self) -> bool {
        self.recording.load(Ordering::SeqCst)
    }

    pub fn output_path(&self) -> Option<&Path> {
        self.output_path.as_deref()
    }

    pub fn start(
        &mut self,
        output_path: &Path,
        width: u32,
        height: u32,
        fps: u32,
        sample_rate: u32,
    ) -> Result<(), String> {
        if self.is_recording() {
            return Ok(());
        }
        if width == 0 || height == 0 || fps == 0 || sample_rate == 0 {
            return Err(
                "Geçersiz kayıt parametreleri: boyut, fps ve örnekleme hızı sıfırdan büyük olmalıdır."
                    .to_string(),
            );
        }

        let frame_bytes = rgba_frame_byte_len(width, height)?;
        if let Some(parent) = output_path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Çıktı klasörü oluşturulamadı: {e}"))?;
        }

        let tmp_dir = TempBuilder::new()
            .prefix("ses_anatomisi_rec_")
            .tempdir()
            .map_err(|e| format!("Geçici kayıt klasörü oluşturulamadı: {e}"))?;
        let tmp_video = tmp_dir.path().join("video.mp4");
        let tmp_audio = tmp_dir.path().join("audio.wav");
        let log_path = tmp_dir.path().join("ffmpeg.log");
        let log_file = File::create(&log_path)
            .map_err(|e| format!("FFmpeg günlük dosyası oluşturulamadı: {e}"))?;

        let ffmpeg_args = build_live_video_ffmpeg_args(width, height, fps, &tmp_video);
        let mut proc = Command::new("ffmpeg")
            .args(&ffmpeg_args)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::from(log_file))
            .spawn()
            .map_err(|e| format!("FFmpeg başlatılamadı: {e}"))?;

        let mut stdin = proc
            .stdin
            .take()
            .ok_or_else(|| "FFmpeg stdin borusu açılamadı.".to_string())?;

        let wav_spec = WavSpec {
            channels: 2,
            sample_rate,
            bits_per_sample: 16,
            sample_format: SampleFormat::Int,
        };
        let wav = WavWriter::create(&tmp_audio, wav_spec)
            .map_err(|e| format!("Geçici WAV oluşturulamadı: {e}"))?;

        let (tx, rx) = mpsc::sync_channel::<Vec<u8>>(LIVE_QUEUE_CAPACITY);
        let writer_thread = thread::spawn(move || {
            for frame in rx {
                if stdin.write_all(&frame).is_err() {
                    break;
                }
            }
            let _ = stdin.flush();
        });

        self.expected_frame_bytes.store(frame_bytes, Ordering::Relaxed);
        self.audio_frames_written.store(0, Ordering::Relaxed);
        {
            let mut tx_guard = self.frame_tx.lock().unwrap_or_else(|e| e.into_inner());
            *tx_guard = Some(tx);
        }
        {
            let mut wav_guard = self.wav_writer.lock().unwrap_or_else(|e| e.into_inner());
            *wav_guard = Some(wav);
        }
        self.writer_thread = Some(writer_thread);
        self.proc = Some(proc);
        self.tmp_dir = Some(tmp_dir);
        self.tmp_video = Some(tmp_video);
        self.tmp_audio = Some(tmp_audio);
        self.output_path = Some(output_path.to_path_buf());
        self.recording.store(true, Ordering::SeqCst);
        Ok(())
    }

    /// Enqueue a single RGBA frame without blocking live audio or UI rendering.
    pub fn push_frame_bytes(&self, rgba: Vec<u8>) {
        if !self.is_recording() {
            return;
        }
        let expected = self.expected_frame_bytes.load(Ordering::Relaxed);
        if expected > 0 && rgba.len() != expected {
            return;
        }
        let tx_guard = self.frame_tx.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(ref tx) = *tx_guard {
            let _ = tx.try_send(rgba);
        }
    }

    /// Write interleaved stereo `f32` samples to the temporary WAV recording.
    pub fn push_audio_samples(&self, stereo_f32: &[f32], _sr: u32) {
        if !self.is_recording() || stereo_f32.len() < 2 {
            return;
        }
        let mut wav_guard = self.wav_writer.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(ref mut writer) = *wav_guard {
            let mut written = 0usize;
            for pair in stereo_f32.chunks_exact(2) {
                if writer.write_sample(f32_to_i16_sample(pair[0])).is_err()
                    || writer.write_sample(f32_to_i16_sample(pair[1])).is_err()
                {
                    break;
                }
                written += 1;
            }
            if written > 0 {
                self.audio_frames_written
                    .fetch_add(written, Ordering::Relaxed);
            }
        }
    }

    /// Write raw little-endian interleaved stereo `f32` bytes to the temporary WAV recording.
    pub fn push_audio_bytes(&self, raw_f32le: &[u8]) {
        if !self.is_recording() || raw_f32le.len() < 8 {
            return;
        }
        let mut wav_guard = self.wav_writer.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(ref mut writer) = *wav_guard {
            let mut written = 0usize;
            for pair in raw_f32le.chunks_exact(8) {
                let l = f32::from_le_bytes([pair[0], pair[1], pair[2], pair[3]]);
                let r = f32::from_le_bytes([pair[4], pair[5], pair[6], pair[7]]);
                if writer.write_sample(f32_to_i16_sample(l)).is_err()
                    || writer.write_sample(f32_to_i16_sample(r)).is_err()
                {
                    break;
                }
                written += 1;
            }
            if written > 0 {
                self.audio_frames_written
                    .fetch_add(written, Ordering::Relaxed);
            }
        }
    }

    pub fn stop(&mut self) -> Result<Option<PathBuf>, String> {
        if !self.recording.swap(false, Ordering::SeqCst) {
            return Ok(None);
        }

        // Closing the sender signals the writer thread to finish and drop ffmpeg's stdin.
        {
            let mut tx_guard = self.frame_tx.lock().unwrap_or_else(|e| e.into_inner());
            tx_guard.take();
        }
        if let Some(handle) = self.writer_thread.take() {
            let _ = handle.join();
        }
        if let Some(mut proc) = self.proc.take() {
            let _ = proc.wait();
        }
        {
            let mut wav_guard = self.wav_writer.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(mut writer) = wav_guard.take() {
                let _ = writer.flush();
                let _ = writer.finalize();
            }
        }

        let out_path = self.output_path.take();
        let tmp_vid = self.tmp_video.take();
        let tmp_aud = self.tmp_audio.take();
        let _tmp_dir = self.tmp_dir.take(); // Dropped at end of stop(), deleting temp dir.

        let (Some(out_path), Some(tmp_vid)) = (out_path, tmp_vid) else {
            return Ok(None);
        };
        if !tmp_vid.exists() {
            return Ok(None);
        }

        let has_audio = self.audio_frames_written.load(Ordering::Relaxed) > 0
            && tmp_aud.as_ref().is_some_and(|p| p.exists());
        let mux_args = build_live_mux_args(
            &tmp_vid,
            if has_audio { tmp_aud.as_deref() } else { None },
            &out_path,
        );

        let mux_res = Command::new("ffmpeg")
            .args(&mux_args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .output();

        let mux_ok = mux_res.as_ref().is_ok_and(|o| o.status.success());
        if !mux_ok {
            fs::copy(&tmp_vid, &out_path).map_err(|e| {
                let detail = mux_res
                    .map(|o| String::from_utf8_lossy(&o.stderr).trim().to_string())
                    .unwrap_or_else(|err| err.to_string());
                format!("Video birleştirme başarısız ({detail}); kopyalama hatası: {e}")
            })?;
        }

        Ok(if out_path.exists() {
            Some(out_path)
        } else {
            None
        })
    }
}

impl Drop for LiveVideoRecorder {
    fn drop(&mut self) {
        if self.is_recording() {
            let _ = self.stop();
        }
    }
}

/// Deterministic offline HQ MP4 export session piping raw RGBA frames into FFmpeg.
pub struct OfflineExportSession {
    proc: Option<Child>,
    stdin: Option<ChildStdin>,
    output_path: PathBuf,
    log_path: Option<TempPath>,
    expected_frame_bytes: usize,
}

impl OfflineExportSession {
    pub fn start(
        output_path: &Path,
        width: u32,
        height: u32,
        fps: u32,
        audio_path: Option<&Path>,
    ) -> Result<Self, String> {
        if width == 0 || height == 0 || fps == 0 {
            return Err("Geçersiz dışa aktarma parametreleri: boyut ve fps > 0 olmalıdır.".to_string());
        }
        let expected_frame_bytes = rgba_frame_byte_len(width, height)?;

        if let Some(parent) = output_path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Çıktı klasörü oluşturulamadı: {e}"))?;
        }

        let valid_audio = audio_path.filter(|p| p.exists());
        let (log_file, log_path) = TempBuilder::new()
            .prefix("ses_export_")
            .suffix(".log")
            .tempfile()
            .map_err(|e| format!("FFmpeg günlük dosyası oluşturulamadı: {e}"))?
            .into_parts();

        let args = build_offline_export_args(output_path, width, height, fps, valid_audio);
        let mut proc = Command::new("ffmpeg")
            .args(&args)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::from(log_file))
            .spawn()
            .map_err(|e| format!("FFmpeg başlatılamadı: {e}"))?;

        let stdin = proc
            .stdin
            .take()
            .ok_or_else(|| "FFmpeg stdin borusu açılamadı.".to_string())?;

        Ok(Self {
            proc: Some(proc),
            stdin: Some(stdin),
            output_path: output_path.to_path_buf(),
            log_path: Some(log_path),
            expected_frame_bytes,
        })
    }

    pub fn push_frame(&mut self, rgba: &[u8]) -> Result<(), String> {
        if rgba.len() != self.expected_frame_bytes {
            return Err(format!(
                "Beklenen RGBA kare boyutu {} bayt, gelen {} bayt",
                self.expected_frame_bytes,
                rgba.len()
            ));
        }
        let stdin = self
            .stdin
            .as_mut()
            .ok_or_else(|| "FFmpeg giriş borusu zaten kapalı.".to_string())?;
        stdin
            .write_all(rgba)
            .map_err(|e| format!("FFmpeg kare yazma hatası: {e}"))
    }

    pub fn finish(mut self) -> Result<PathBuf, String> {
        drop(self.stdin.take());
        let mut proc = self
            .proc
            .take()
            .ok_or_else(|| "FFmpeg süreci bulunamadı.".to_string())?;
        let status = proc
            .wait()
            .map_err(|e| format!("FFmpeg bekleme hatası: {e}"))?;

        let log_txt = self
            .log_path
            .take()
            .and_then(|p| fs::read_to_string(&*p).ok())
            .unwrap_or_default();

        if !status.success() {
            return Err(format!(
                "FFmpeg video dışa aktarma hatası (kod {:?}): {}",
                status.code(),
                tail_chars(&log_txt, 400)
            ));
        }
        Ok(self.output_path.clone())
    }

    pub fn cancel(mut self) -> Result<(), String> {
        drop(self.stdin.take());
        if let Some(mut proc) = self.proc.take() {
            let _ = proc.kill();
            let _ = proc.wait();
        }
        drop(self.log_path.take());
        if self.output_path.exists() {
            let _ = fs::remove_file(&self.output_path);
        }
        Ok(())
    }
}

impl Drop for OfflineExportSession {
    fn drop(&mut self) {
        drop(self.stdin.take());
        if let Some(mut proc) = self.proc.take() {
            let _ = proc.kill();
            let _ = proc.wait();
        }
    }
}

fn unique_screenshot_path(output_dir: &Path, stamp: &str) -> PathBuf {
    let base = output_dir.join(format!("kare_{stamp}.png"));
    if !base.exists() {
        return base;
    }
    for idx in 1u32..1000 {
        let candidate = output_dir.join(format!("kare_{stamp}_{idx}.png"));
        if !candidate.exists() {
            return candidate;
        }
    }
    output_dir.join(format!("kare_{stamp}_{}.png", std::process::id()))
}

/// Save PNG screenshot bytes into `output_dir` with a timestamped `kare_YYYYMMDD_HHMMSS.png` name.
pub fn save_screenshot_png(png_bytes: &[u8], output_dir: &Path) -> Result<PathBuf, String> {
    if png_bytes.is_empty() {
        return Err("PNG verisi boş.".to_string());
    }
    fs::create_dir_all(output_dir)
        .map_err(|e| format!("Ekran görüntüsü klasörü oluşturulamadı: {e}"))?;
    let stamp = Local::now().format("%Y%m%d_%H%M%S").to_string();
    let out_png = unique_screenshot_path(output_dir, &stamp);
    fs::write(&out_png, png_bytes)
        .map_err(|e| format!("PNG dosyası yazılamadı: {e}"))?;
    Ok(out_png)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::PI;
    use tempfile::tempdir;

    fn solid_rgba_frame(width: u32, height: u32, r: u8, g: u8, b: u8) -> Vec<u8> {
        let px_count = (width as usize) * (height as usize);
        let mut buf = Vec::with_capacity(px_count * 4);
        for _ in 0..px_count {
            buf.extend_from_slice(&[r, g, b, 255]);
        }
        buf
    }

    fn run_ffprobe_streams(mp4_path: &Path) -> String {
        let out = Command::new("ffprobe")
            .args([
                "-v",
                "error",
                "-show_entries",
                "stream=codec_type,codec_name,width,height",
                "-of",
                "default=noprint_wrappers=1",
            ])
            .arg(mp4_path)
            .output()
            .expect("ffprobe failed to execute");
        assert!(
            out.status.success(),
            "ffprobe exited with {:?}: {}",
            out.status.code(),
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8_lossy(&out.stdout).into_owned()
    }

    #[test]
    fn pure_recorder_helpers() {
        assert_eq!(f32_to_i16_sample(0.0), 0);
        assert_eq!(f32_to_i16_sample(1.5), 32767);
        assert_eq!(f32_to_i16_sample(-1.5), -32767);
        assert_eq!(f32_to_i16_sample(f32::NAN), 0);

        assert_eq!(rgba_frame_byte_len(360, 640).unwrap(), 360 * 640 * 4);
        assert_eq!(tail_chars("şğüöçı", 3), "öçı");
        assert_eq!(tail_chars("abc", 10), "abc");

        let v_args = build_live_video_ffmpeg_args(360, 640, 30, Path::new("v.mp4"));
        assert!(v_args.iter().any(|a| a == "libx264"));
        assert!(v_args.iter().any(|a| a == "veryfast"));

        let m_args = build_live_mux_args(Path::new("v.mp4"), Some(Path::new("a.wav")), Path::new("out.mp4"));
        assert!(m_args.iter().any(|a| a == "aac"));
        let m_no_aud = build_live_mux_args(Path::new("v.mp4"), None, Path::new("out.mp4"));
        assert!(!m_no_aud.iter().any(|a| a == "aac"));

        let o_args = build_offline_export_args(Path::new("out.mp4"), 1080, 1920, 30, Some(Path::new("a.wav")));
        assert!(o_args.iter().any(|a| a == "medium"));
        assert!(o_args.iter().any(|a| a == "17"));
    }

    #[test]
    fn save_screenshot_png_writes_and_avoids_collisions() {
        let dir = tempdir().unwrap();
        assert!(save_screenshot_png(&[], dir.path()).is_err());

        let fake_png = b"\x89PNG\r\n\x1a\nfake";
        let p1 = save_screenshot_png(fake_png, dir.path()).unwrap();
        let p2 = save_screenshot_png(fake_png, dir.path()).unwrap();
        assert!(p1.exists() && p2.exists());
        assert_ne!(p1, p2);
        assert!(p1.file_name().unwrap().to_string_lossy().starts_with("kare_"));
    }

    #[test]
    fn live_video_recorder_produces_valid_h264_aac_mp4() {
        let dir = tempdir().unwrap();
        let live_mp4 = dir.path().join("live_rec.mp4");

        let mut rec = LiveVideoRecorder::new();
        assert!(!rec.is_recording());
        rec.start(&live_mp4, 360, 640, 20, 44100).unwrap();
        assert!(rec.is_recording());
        assert_eq!(rec.output_path(), Some(live_mp4.as_path()));

        // Push stereo f32 samples + raw f32le bytes
        let audio_chunk = vec![0.0f32; 22050 * 2];
        rec.push_audio_samples(&audio_chunk, 44100);
        let mut raw_bytes = Vec::with_capacity(64 * 8);
        for i in 0..64 {
            let s = (0.1 * (i as f32 * 0.05).sin()).to_le_bytes();
            raw_bytes.extend_from_slice(&s);
            raw_bytes.extend_from_slice(&s);
        }
        rec.push_audio_bytes(&raw_bytes);

        let frame = solid_rgba_frame(360, 640, 232, 107, 67);
        for _ in 0..10 {
            rec.push_frame_bytes(frame.clone());
        }

        let out = rec.stop().unwrap().expect("expected output mp4 path");
        assert!(!rec.is_recording());
        assert!(out.exists());
        assert!(fs::metadata(&out).unwrap().len() > 2000);

        let probe = run_ffprobe_streams(&out);
        assert!(probe.contains("codec_name=h264"), "probe={probe}");
        assert!(probe.contains("codec_name=aac"), "probe={probe}");
        assert!(probe.contains("width=360"), "probe={probe}");
        assert!(probe.contains("height=640"), "probe={probe}");
    }

    #[test]
    fn offline_export_session_produces_valid_h264_aac_mp4() {
        let dir = tempdir().unwrap();
        let wav_path = dir.path().join("clip.wav");
        let spec = WavSpec {
            channels: 2,
            sample_rate: 44100,
            bits_per_sample: 16,
            sample_format: SampleFormat::Int,
        };
        let mut w = WavWriter::create(&wav_path, spec).unwrap();
        for i in 0..22050 {
            let s = (0.25 * (2.0 * PI * 210.0 * (i as f64) / 44100.0).sin() * 32767.0).round() as i16;
            w.write_sample(s).unwrap();
            w.write_sample(s).unwrap();
        }
        w.finalize().unwrap();

        let out_mp4 = dir.path().join("offline_out.mp4");
        let mut session =
            OfflineExportSession::start(&out_mp4, 320, 240, 15, Some(&wav_path)).unwrap();
        let frame = solid_rgba_frame(320, 240, 88, 232, 136);
        for _ in 0..8 {
            session.push_frame(&frame).unwrap();
        }
        let finished_path = session.finish().unwrap();
        assert_eq!(finished_path, out_mp4);
        assert!(finished_path.exists());
        assert!(fs::metadata(&finished_path).unwrap().len() > 2000);

        let probe = run_ffprobe_streams(&finished_path);
        assert!(probe.contains("codec_name=h264"), "probe={probe}");
        assert!(probe.contains("codec_name=aac"), "probe={probe}");
        assert!(probe.contains("width=320"), "probe={probe}");
        assert!(probe.contains("height=240"), "probe={probe}");
    }

    #[test]
    fn offline_export_session_cancel_cleans_partial_output() {
        let dir = tempdir().unwrap();
        let out_mp4 = dir.path().join("cancelled.mp4");
        let mut session = OfflineExportSession::start(&out_mp4, 160, 120, 15, None).unwrap();
        let frame = solid_rgba_frame(160, 120, 20, 30, 40);
        session.push_frame(&frame).unwrap();
        session.push_frame(&frame).unwrap();
        session.cancel().unwrap();
        assert!(!out_mp4.exists());
    }
}
