//! Audio file decoding (`hound` WAV fast path + FFmpeg), stereo/mono helpers, and PipeWire/ALSA live mic capture.

use std::collections::VecDeque;
use std::ffi::OsString;
use std::fs::{self, File};
use std::io::{BufWriter, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use hound::{SampleFormat, WavReader, WavSpec, WavWriter};

use crate::audio_dsp::{
    LiveSyllableMeter, dsp_to_articulation, estimate_formants_lpc, estimate_pitch_yin,
    spectral_features,
};
use crate::models::{ArticulatoryFrame, MicFramePayload};

const RING_CAPACITY: usize = 4096;
const MIC_CHUNK_SAMPLES: usize = 1024;
const DSP_WINDOW_SAMPLES: usize = 2048;

pub type FrameCallback = Arc<dyn Fn(MicFramePayload) + Send + Sync>;
pub type AudioTapCallback = Arc<dyn Fn(&[f32], u32) + Send + Sync>;

struct WavRecordState {
    writer: WavWriter<BufWriter<File>>,
    path: PathBuf,
}

fn f32_to_i16_sample(sample: f32) -> i16 {
    if !sample.is_finite() {
        return 0;
    }
    (sample.clamp(-1.0, 1.0) * 32767.0).round() as i16
}

fn push_ring_samples(ring: &mut VecDeque<f32>, samples: &[f32], capacity: usize) {
    if capacity == 0 {
        ring.clear();
        return;
    }
    for &s in samples {
        if ring.len() >= capacity {
            ring.pop_front();
        }
        ring.push_back(s);
    }
}

fn f32le_bytes_to_stereo(bytes: &[u8]) -> Vec<f32> {
    let n_samples = bytes.len() / 4;
    let n_stereo = (n_samples / 2) * 2;
    let mut out = Vec::with_capacity(n_stereo);
    for chunk in bytes[..(n_stereo * 4)].chunks_exact(4) {
        let v = f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
        out.push(if v.is_finite() { v } else { 0.0 });
    }
    out
}

fn f32le_bytes_to_mono_chunk(bytes: &[u8]) -> Vec<f32> {
    let mut out = Vec::with_capacity(bytes.len() / 4);
    for chunk in bytes.chunks_exact(4) {
        let v = f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
        out.push(if v.is_finite() { v } else { 0.0 });
    }
    out
}

fn mono_to_interleaved_stereo(mono: &[f32]) -> Vec<f32> {
    let mut stereo = Vec::with_capacity(mono.len() * 2);
    for &s in mono {
        stereo.push(s);
        stereo.push(s);
    }
    stereo
}

fn build_ffmpeg_decode_args(
    path: &Path,
    start_sec: Option<f64>,
    end_sec: Option<f64>,
    target_sr: u32,
) -> Vec<OsString> {
    let mut args: Vec<OsString> = vec![
        "-hide_banner".into(),
        "-loglevel".into(),
        "error".into(),
    ];
    if let Some(start) = start_sec {
        if start > 0.0 {
            args.push("-ss".into());
            args.push(format!("{start:.3}").into());
        }
    }
    args.push("-i".into());
    args.push(path.as_os_str().to_os_string());
    if let Some(end) = end_sec {
        let start = start_sec.unwrap_or(0.0).max(0.0);
        if end > start {
            let dur = end - start;
            args.push("-t".into());
            args.push(format!("{dur:.3}").into());
        }
    }
    args.extend([
        "-vn".into(),
        "-ac".into(),
        "2".into(),
        "-ar".into(),
        target_sr.to_string().into(),
        "-f".into(),
        "f32le".into(),
        "-acodec".into(),
        "pcm_f32le".into(),
        "pipe:1".into(),
    ]);
    args
}

fn try_load_wav_fast(path: &Path, target_sr: u32) -> Option<Vec<f32>> {
    let is_wav = path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("wav"));
    if !is_wav {
        return None;
    }

    let mut reader = WavReader::open(path).ok()?;
    let spec = reader.spec();
    if spec.sample_rate != target_sr || spec.channels == 0 {
        return None;
    }

    let raw_samples: Vec<f32> = match spec.sample_format {
        SampleFormat::Float => {
            if spec.bits_per_sample != 32 {
                return None;
            }
            reader
                .samples::<f32>()
                .collect::<Result<Vec<f32>, _>>()
                .ok()?
        }
        SampleFormat::Int => {
            if spec.bits_per_sample == 0 || spec.bits_per_sample > 32 {
                return None;
            }
            let scale = 1.0f64 / ((1u64 << (spec.bits_per_sample - 1)) as f64);
            reader
                .samples::<i32>()
                .map(|res| res.map(|s| ((s as f64) * scale) as f32))
                .collect::<Result<Vec<f32>, _>>()
                .ok()?
        }
    };

    let ch = spec.channels as usize;
    let stereo = match ch {
        1 => mono_to_interleaved_stereo(&raw_samples),
        2 => {
            let usable = (raw_samples.len() / 2) * 2;
            raw_samples[..usable].to_vec()
        }
        _ => {
            let mut out = Vec::with_capacity((raw_samples.len() / ch) * 2);
            for frame in raw_samples.chunks_exact(ch) {
                out.push(frame[0]);
                out.push(frame[1]);
            }
            out
        }
    };

    if stereo.len() >= 2 {
        Some(stereo)
    } else {
        None
    }
}

/// Load an audio or video file into interleaved stereo `f32` samples at `target_sr`.
pub fn load_audio_file(
    path: &Path,
    start_sec: Option<f64>,
    end_sec: Option<f64>,
    target_sr: u32,
) -> Result<(Vec<f32>, u32), String> {
    if !path.exists() {
        return Err(format!("Ses dosyası bulunamadı: {}", path.display()));
    }
    if target_sr == 0 {
        return Err("Hedef örnekleme hızı 0 olamaz.".to_string());
    }

    if start_sec.is_none() && end_sec.is_none() {
        if let Some(stereo) = try_load_wav_fast(path, target_sr) {
            return Ok((stereo, target_sr));
        }
    }

    let args = build_ffmpeg_decode_args(path, start_sec, end_sec, target_sr);
    let output = Command::new("ffmpeg")
        .args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| format!("FFmpeg çalıştırılamadı: {e}"))?;

    if !output.status.success() {
        let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let detail = if err.is_empty() {
            format!("çıkış kodu {:?}", output.status.code())
        } else {
            err
        };
        return Err(format!("FFmpeg ses çözme hatası: {detail}"));
    }

    let stereo = f32le_bytes_to_stereo(&output.stdout);
    if stereo.len() < 2 {
        return Err("Ses dosyasından ses verisi çıkarılamadı.".to_string());
    }
    Ok((stereo, target_sr))
}

/// Average interleaved stereo `[L0, R0, L1, R1, ...]` into mono `f32`.
pub fn to_mono(stereo: &[f32]) -> Vec<f32> {
    stereo
        .chunks(2)
        .map(|pair| {
            if pair.len() == 2 {
                0.5 * (pair[0] + pair[1])
            } else {
                pair[0]
            }
        })
        .collect()
}

fn spawn_mic_process(sample_rate: u32) -> Result<Child, String> {
    let pw_res = Command::new("pw-record")
        .args([
            "--format=f32",
            &format!("--rate={sample_rate}"),
            "--channels=1",
            "-",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn();

    match pw_res {
        Ok(child) => Ok(child),
        Err(pw_err) => Command::new("arecord")
            .args([
                "-q",
                "-f",
                "FLOAT_LE",
                "-r",
                &sample_rate.to_string(),
                "-c",
                "1",
                "-t",
                "raw",
                "-",
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|ar_err| {
                format!("Mikrofon açılamadı (pw-record: {pw_err}; arecord: {ar_err})")
            }),
    }
}

/// Real-time microphone capture (`pw-record` / `arecord`), DSP vocal-tract analyzer, and WAV recorder.
pub struct LiveMicEngine {
    sample_rate: u32,
    active: Arc<AtomicBool>,
    recording_wav: Arc<AtomicBool>,
    vu_bits: Arc<AtomicU32>,
    ring: Arc<Mutex<VecDeque<f32>>>,
    wav_writer: Arc<Mutex<Option<WavRecordState>>>,
    audio_tap: Arc<Mutex<Option<AudioTapCallback>>>,
    child: Option<Child>,
    reader_thread: Option<JoinHandle<()>>,
}

impl Default for LiveMicEngine {
    fn default() -> Self {
        Self::new()
    }
}

impl LiveMicEngine {
    pub fn new() -> Self {
        Self::with_sample_rate(44100)
    }

    pub fn with_sample_rate(sample_rate: u32) -> Self {
        Self {
            sample_rate: sample_rate.max(8000),
            active: Arc::new(AtomicBool::new(false)),
            recording_wav: Arc::new(AtomicBool::new(false)),
            vu_bits: Arc::new(AtomicU32::new(0.0f32.to_bits())),
            ring: Arc::new(Mutex::new(VecDeque::with_capacity(RING_CAPACITY))),
            wav_writer: Arc::new(Mutex::new(None)),
            audio_tap: Arc::new(Mutex::new(None)),
            child: None,
            reader_thread: None,
        }
    }

    pub fn is_active(&self) -> bool {
        self.active.load(Ordering::SeqCst)
    }

    pub fn is_recording_wav(&self) -> bool {
        self.recording_wav.load(Ordering::SeqCst)
    }

    pub fn vu_level(&self) -> f32 {
        f32::from_bits(self.vu_bits.load(Ordering::Relaxed))
    }

    pub fn set_audio_tap(&self, tap: Option<AudioTapCallback>) {
        let mut guard = self.audio_tap.lock().unwrap_or_else(|e| e.into_inner());
        *guard = tap;
    }

    pub fn start(&mut self, frame_cb: FrameCallback) -> Result<(), String> {
        if self.is_active() {
            return Ok(());
        }
        // Clean up any leftover finished thread from an unexpected EOF without closing an armed WAV writer
        self.stop_capture();

        {
            let mut ring_guard = self.ring.lock().unwrap_or_else(|e| e.into_inner());
            ring_guard.clear();
            ring_guard.resize(DSP_WINDOW_SAMPLES, 0.0);
        }
        self.vu_bits.store(0.0f32.to_bits(), Ordering::Relaxed);

        let mut child = spawn_mic_process(self.sample_rate)?;
        let mut stdout = child
            .stdout
            .take()
            .ok_or_else(|| "Mikrofon ses akışı açılamadı.".to_string())?;

        self.active.store(true, Ordering::SeqCst);

        let active = Arc::clone(&self.active);
        let vu_bits = Arc::clone(&self.vu_bits);
        let ring = Arc::clone(&self.ring);
        let wav_writer = Arc::clone(&self.wav_writer);
        let audio_tap = Arc::clone(&self.audio_tap);
        let sample_rate = self.sample_rate;

        let handle = thread::spawn(move || {
            let mut raw_buf = [0u8; MIC_CHUNK_SAMPLES * 4];
            let mut sps_meter = LiveSyllableMeter::default();
            let mut smoothed_frame = ArticulatoryFrame::default();
            let mut prev_spec_flux_rms = 0.0f32;
            let start_wall = Instant::now();
            let mut last_dsp: Option<Instant> = None;

            while active.load(Ordering::SeqCst) {
                if stdout.read_exact(&mut raw_buf).is_err() {
                    break;
                }

                let mono = f32le_bytes_to_mono_chunk(&raw_buf);
                let chunk_sum_sq: f64 = mono.iter().map(|&v| (v as f64) * (v as f64)).sum();
                let chunk_rms = (chunk_sum_sq / (mono.len().max(1) as f64)).sqrt() as f32;
                let vu = (chunk_rms * 5.0).min(1.0);
                vu_bits.store(vu.to_bits(), Ordering::Relaxed);

                {
                    let mut ring_guard = ring.lock().unwrap_or_else(|e| e.into_inner());
                    push_ring_samples(&mut ring_guard, &mono, RING_CAPACITY);
                }

                {
                    let mut wav_guard = wav_writer.lock().unwrap_or_else(|e| e.into_inner());
                    if let Some(ref mut state) = *wav_guard {
                        for &s in &mono {
                            if state.writer.write_sample(f32_to_i16_sample(s)).is_err() {
                                break;
                            }
                        }
                    }
                }

                let tap_cb = {
                    let tap_guard = audio_tap.lock().unwrap_or_else(|e| e.into_inner());
                    tap_guard.clone()
                };
                if let Some(tap) = tap_cb {
                    let stereo = mono_to_interleaved_stereo(&mono);
                    tap(&stereo, sample_rate);
                }

                let should_run_dsp = match last_dsp {
                    None => true,
                    Some(prev) => prev.elapsed() >= Duration::from_millis(16),
                };

                if should_run_dsp {
                    last_dsp = Some(Instant::now());
                    let dsp_buf: Vec<f32> = {
                        let ring_guard = ring.lock().unwrap_or_else(|e| e.into_inner());
                        let skip = ring_guard.len().saturating_sub(DSP_WINDOW_SAMPLES);
                        ring_guard.iter().skip(skip).copied().collect()
                    };

                    if dsp_buf.len() >= 1024 {
                        let sum_sq: f64 =
                            dsp_buf.iter().map(|&v| (v as f64) * (v as f64)).sum();
                        let rms = (sum_sq / (dsp_buf.len() as f64)).sqrt() as f32;
                        let flux = ((rms - prev_spec_flux_rms) * 10.0).max(0.0);
                        prev_spec_flux_rms = rms;

                        let t_now = start_wall.elapsed().as_secs_f64();
                        let sps = sps_meter.update(t_now, rms);

                        let (target, f0) = if rms < 0.008 {
                            (
                                ArticulatoryFrame {
                                    energy: 0.0,
                                    ..ArticulatoryFrame::default()
                                },
                                0.0,
                            )
                        } else {
                            let (f0, voicing) =
                                estimate_pitch_yin(&dsp_buf, sample_rate, 70.0, 650.0, 0.20);
                            let (f1, f2) = if voicing > 0.35 {
                                estimate_formants_lpc(&dsp_buf, sample_rate, 12)
                            } else {
                                (450.0, 1400.0)
                            };
                            let (zcr, centroid) = spectral_features(&dsp_buf, sample_rate);
                            let target = dsp_to_articulation(
                                rms, f0, voicing, f1, f2, zcr, centroid, flux,
                            );
                            (target, f0)
                        };

                        smoothed_frame = smoothed_frame.lerp(&target, 0.38);
                        frame_cb(MicFramePayload {
                            frame: smoothed_frame.clone(),
                            f0_hz: f0,
                            sps,
                            vu_level: vu,
                        });
                    }
                }
            }

            active.store(false, Ordering::SeqCst);
            vu_bits.store(0.0f32.to_bits(), Ordering::Relaxed);
        });

        self.child = Some(child);
        self.reader_thread = Some(handle);
        Ok(())
    }

    fn stop_capture(&mut self) {
        self.active.store(false, Ordering::SeqCst);
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        if let Some(handle) = self.reader_thread.take() {
            let _ = handle.join();
        }
        self.vu_bits.store(0.0f32.to_bits(), Ordering::Relaxed);
    }

    pub fn stop(&mut self) {
        self.stop_capture();
        self.stop_wav_record();
    }

    pub fn start_wav_record(&self, path: &Path) -> Result<PathBuf, String> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("WAV klasörü oluşturulamadı: {e}"))?;
        }
        let spec = WavSpec {
            channels: 1,
            sample_rate: self.sample_rate,
            bits_per_sample: 16,
            sample_format: SampleFormat::Int,
        };
        let new_writer = WavWriter::create(path, spec)
            .map_err(|e| format!("WAV dosyası açılamadı: {e}"))?;

        let prev = {
            let mut guard = self.wav_writer.lock().unwrap_or_else(|e| e.into_inner());
            let old = guard.take();
            *guard = Some(WavRecordState {
                writer: new_writer,
                path: path.to_path_buf(),
            });
            self.recording_wav.store(true, Ordering::SeqCst);
            old
        };
        if let Some(mut old_state) = prev {
            let _ = old_state.writer.flush();
            let _ = old_state.writer.finalize();
        }
        Ok(path.to_path_buf())
    }

    pub fn stop_wav_record(&self) -> Option<PathBuf> {
        let taken = {
            let mut guard = self.wav_writer.lock().unwrap_or_else(|e| e.into_inner());
            let old = guard.take();
            self.recording_wav.store(false, Ordering::SeqCst);
            old
        };
        if let Some(WavRecordState { mut writer, path }) = taken {
            let _ = writer.flush();
            let _ = writer.finalize();
            Some(path)
        } else {
            None
        }
    }
}

impl Drop for LiveMicEngine {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::PI;
    use tempfile::tempdir;

    #[test]
    fn to_mono_averages_interleaved_stereo() {
        let stereo = vec![0.8f32, -0.2, 0.4, 0.4, -0.5, -0.5];
        let mono = to_mono(&stereo);
        assert_eq!(mono.len(), 3);
        assert!((mono[0] - 0.3).abs() < 1e-6);
        assert!((mono[1] - 0.4).abs() < 1e-6);
        assert!((mono[2] + 0.5).abs() < 1e-6);

        assert!(to_mono(&[]).is_empty());
        assert_eq!(to_mono(&[0.25]), vec![0.25]);
    }

    #[test]
    fn pure_byte_and_ring_helpers() {
        let samples = [0.25f32, -0.5, 1.0, -1.0];
        let mut raw = Vec::new();
        for s in samples {
            raw.extend_from_slice(&s.to_le_bytes());
        }
        raw.extend_from_slice(&[0xAA, 0xBB]); // trailing incomplete bytes ignored
        assert_eq!(f32le_bytes_to_stereo(&raw), vec![0.25, -0.5, 1.0, -1.0]);
        assert_eq!(f32le_bytes_to_mono_chunk(&raw), vec![0.25, -0.5, 1.0, -1.0]);
        assert_eq!(mono_to_interleaved_stereo(&[0.1, -0.2]), vec![0.1, 0.1, -0.2, -0.2]);

        let mut ring = VecDeque::new();
        push_ring_samples(&mut ring, &[1.0, 2.0, 3.0], 4);
        push_ring_samples(&mut ring, &[4.0, 5.0], 4);
        assert_eq!(ring.iter().copied().collect::<Vec<_>>(), vec![2.0, 3.0, 4.0, 5.0]);

        assert_eq!(f32_to_i16_sample(1.5), 32767);
        assert_eq!(f32_to_i16_sample(-1.5), -32767);
        assert_eq!(f32_to_i16_sample(f32::NAN), 0);

        let args = build_ffmpeg_decode_args(Path::new("song.mp3"), Some(1.5), Some(4.0), 44100);
        let strs: Vec<String> = args
            .iter()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();
        assert!(strs.contains(&"-ss".to_string()));
        assert!(strs.contains(&"1.500".to_string()));
        assert!(strs.contains(&"-t".to_string()));
        assert!(strs.contains(&"2.500".to_string()));
        assert!(strs.contains(&"44100".to_string()));
    }

    #[test]
    fn load_audio_file_wav_fast_path_and_ffmpeg_trim() {
        let dir = tempdir().unwrap();

        // 1. Mono 16-bit WAV at 44100 Hz -> hound fast path duplicates to stereo
        let mono_wav = dir.path().join("mono_44k.wav");
        let spec_mono = WavSpec {
            channels: 1,
            sample_rate: 44100,
            bits_per_sample: 16,
            sample_format: SampleFormat::Int,
        };
        let mut w = WavWriter::create(&mono_wav, spec_mono).unwrap();
        for i in 0..4410 {
            let v = (0.5 * (2.0 * PI * 440.0 * (i as f64) / 44100.0).sin()) * 32767.0;
            w.write_sample(v.round() as i16).unwrap();
        }
        w.finalize().unwrap();

        let (stereo, sr) = load_audio_file(&mono_wav, None, None, 44100).unwrap();
        assert_eq!(sr, 44100);
        assert_eq!(stereo.len(), 4410 * 2);
        assert!((stereo[0] - stereo[1]).abs() < 1e-6);

        // 2. FFmpeg resample + trim path (22050 Hz -> 44100 Hz, 0.1s..0.35s)
        let wav_22k = dir.path().join("src_22k.wav");
        let spec_22k = WavSpec {
            channels: 2,
            sample_rate: 22050,
            bits_per_sample: 32,
            sample_format: SampleFormat::Float,
        };
        let mut w2 = WavWriter::create(&wav_22k, spec_22k).unwrap();
        for i in 0..11025 {
            let s = (0.3 * (2.0 * PI * 220.0 * (i as f64) / 22050.0).sin()) as f32;
            w2.write_sample(s).unwrap();
            w2.write_sample(s).unwrap();
        }
        w2.finalize().unwrap();

        let (trimmed, sr_out) = load_audio_file(&wav_22k, Some(0.1), Some(0.35), 44100).unwrap();
        assert_eq!(sr_out, 44100);
        let frames = trimmed.len() / 2;
        assert!((9000..=13000).contains(&frames), "frames={frames}");

        // 3. Missing file errors cleanly
        assert!(load_audio_file(&dir.path().join("missing.wav"), None, None, 44100).is_err());
    }

    #[test]
    fn live_mic_engine_wav_recording_and_state() {
        let dir = tempdir().unwrap();
        let wav_out = dir.path().join("sub").join("mic_test.wav");

        let engine = LiveMicEngine::new();
        assert!(!engine.is_active());
        assert!(!engine.is_recording_wav());
        assert_eq!(engine.vu_level(), 0.0);

        let recorded_path = engine.start_wav_record(&wav_out).unwrap();
        assert_eq!(recorded_path, wav_out);
        assert!(engine.is_recording_wav());

        let stopped = engine.stop_wav_record();
        assert_eq!(stopped, Some(wav_out.clone()));
        assert!(!engine.is_recording_wav());
        assert!(wav_out.exists());

        engine.set_audio_tap(Some(Arc::new(|_samples, _sr| {})));
        engine.set_audio_tap(None);
    }
}
