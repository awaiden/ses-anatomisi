use std::f64::consts::PI;
use std::fs;
use std::path::{Path, PathBuf};

use hound::{SampleFormat, WavSpec, WavWriter};

use crate::models::{Project, RenderOptions, Speaker, ThemeConfig, WordEvent};
use crate::phonetics::{count_syllables, parse_lyrics_script};

const DEMO_LYRICS: &str = "\
[ALLAME]
Ye! Tara beni bakalım o deli gibi
Beni bile bilemedi beni bile kaybeder aptal
[LEŞKER AŞAKIR]
Kornerin taramalı gel lideri bana vara
Deli gibi baktı bu tarafa
[ALLAME]
Dedikodu yapacak adamı sıfır dinle
Beni vikipedi'l|VİKİPEDİ'L kuru bili depolara pezevenk|P******K
Derinim eminim pek veririm eline tek
Gelin beni bulun benim adımı tek tek";

struct DeterministicRng(u64);

impl DeterministicRng {
    fn new(seed: u64) -> Self {
        Self(seed.wrapping_add(0x9E37_79B9_7F4A_7C15))
    }

    fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    fn next_f64_open01(&mut self) -> f64 {
        let v = ((self.next_u64() >> 11) as f64) / ((1u64 << 53) as f64);
        if v <= f64::MIN_POSITIVE {
            1e-12
        } else {
            v
        }
    }

    fn next_normal(&mut self) -> f64 {
        let u1 = self.next_f64_open01();
        let u2 = self.next_f64_open01();
        (-2.0 * u1.ln()).sqrt() * (2.0 * PI * u2).cos()
    }
}

/// Create a formant-modulated vocal + 96 BPM beat demo WAV for instant first-launch playback.
fn synthesize_demo_wav(
    out_path: &Path,
    words: &[WordEvent],
    duration_sec: f64,
    sr: u32,
) -> Result<(), String> {
    if let Some(parent) = out_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Demo önbellek klasörü oluşturulamadı: {e}"))?;
        }
    }

    let sr_f = f64::from(sr);
    let n_samples = (duration_sec * sr_f) as usize;
    let mut signal = vec![0.0_f64; n_samples];

    // Subtle rhythmic hip-hop kick/snare bed (~96 BPM -> 0.625s/beat)
    let beat_period = 0.625_f64;
    let n_beats = (duration_sec / beat_period) as usize;
    for b in 0..n_beats {
        let bt = b as f64 * beat_period;
        let i0 = (bt * sr_f) as usize;
        if b % 2 == 0 {
            let dur_s = (0.16 * sr_f) as usize;
            if i0 + dur_s < n_samples {
                let mut cum_f = 0.0_f64;
                for j in 0..dur_s {
                    let lt = j as f64 / sr_f;
                    let f_sweep = 135.0 * (-lt * 22.0).exp() + 46.0;
                    cum_f += f_sweep;
                    let phase = 2.0 * PI * cum_f / sr_f;
                    let kick = phase.sin() * (-lt * 16.0).exp() * 0.24;
                    signal[i0 + j] += kick;
                }
            }
        } else {
            let dur_s = (0.11 * sr_f) as usize;
            if i0 + dur_s < n_samples {
                let mut rng = DeterministicRng::new(100 + b as u64);
                for j in 0..dur_s {
                    let lt = j as f64 / sr_f;
                    let noise = rng.next_normal() * 0.10;
                    let tone = (2.0 * PI * 190.0 * lt).sin() * 0.08;
                    let snare = (noise + tone) * (-lt * 28.0).exp();
                    signal[i0 + j] += snare;
                }
            }
        }
    }

    // Formant-like vocal synthesis per word so YIN pitch & RMS glow react organically
    for (idx, w) in words.iter().enumerate() {
        let i0 = (w.start * sr_f).max(0.0) as usize;
        let i1 = ((w.end * sr_f).max(0.0) as usize).min(n_samples);
        if i1 <= i0 + 32 {
            continue;
        }
        let seg_n = i1 - i0;
        let base_f0 = if w.speaker_id == "spk_1" {
            192.0
        } else {
            242.0
        };
        let sylls = count_syllables(&w.text).max(1) as f64;
        let w_dur = w.duration();
        let w_dur_env = w_dur.max(0.05);
        let mut cum_f0 = 0.0_f64;

        for j in 0..seg_n {
            let lt = j as f64 / sr_f;
            let f0_contour = base_f0 + 18.0 * (2.0 * PI * (idx as f64 * 0.37 + lt * 3.0)).sin();
            cum_f0 += f0_contour;
            let phase = 2.0 * PI * cum_f0 / sr_f;

            let syll_env = (PI * sylls * lt / w_dur_env).sin().abs().powf(0.55);
            let fade = (lt * 45.0).min((w_dur - lt) * 45.0).clamp(0.0, 1.0);
            let voice = 0.55 * phase.sin()
                + 0.32 * (2.0 * phase).sin()
                + 0.20 * (3.0 * phase).sin()
                + 0.12 * (4.0 * phase).sin();
            signal[i0 + j] += voice * syll_env * fade * 0.30;
        }
    }

    let peak = signal.iter().fold(0.0_f64, |acc, &v| acc.max(v.abs()));
    if peak > 0.92 {
        let scale = 0.90 / peak;
        for sample in &mut signal {
            *sample *= scale;
        }
    }

    let spec = WavSpec {
        channels: 2,
        sample_rate: sr,
        bits_per_sample: 16,
        sample_format: SampleFormat::Int,
    };
    let mut writer =
        WavWriter::create(out_path, spec).map_err(|e| format!("Demo WAV oluşturulamadı: {e}"))?;
    for &sample in &signal {
        let pcm = (sample.clamp(-1.0, 1.0) * f64::from(i16::MAX)).round() as i16;
        writer
            .write_sample(pcm)
            .map_err(|e| format!("Demo WAV yazılamadı: {e}"))?;
        writer
            .write_sample(pcm)
            .map_err(|e| format!("Demo WAV yazılamadı: {e}"))?;
    }
    writer
        .finalize()
        .map_err(|e| format!("Demo WAV kapatılamadı: {e}"))?;
    Ok(())
}

/// Create the ready-to-play multi-speaker Ses Anatomisi Studio demo project.
pub fn build_demo_project(cache_dir: Option<&Path>) -> Result<Project, String> {
    let base_dir = match cache_dir {
        Some(dir) => dir.to_path_buf(),
        None => dirs::home_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join(".cache")
            .join("ses-anatomisi")
            .join("demo"),
    };

    let initial_speakers = vec![
        Speaker::new("spk_1", "ALLAME", "#E86B43"),
        Speaker::new("spk_2", "LEŞKER AŞAKIR", "#5BB4FF"),
    ];
    let (parsed_words, speakers) = parse_lyrics_script(DEMO_LYRICS, &initial_speakers);

    // Fine-tuned rapid timing showcasing 0.5 -> 6.0 -> 11.5 -> 12.0 HECE/SANİYE and speaker swaps
    let mut cursor = 0.30_f64;
    let mut timed_words = Vec::with_capacity(parsed_words.len());
    for (idx, w) in parsed_words.iter().enumerate() {
        let sylls = count_syllables(&w.text).max(1) as f64;
        let (dur, gap) = if idx == 0 {
            (0.42, 0.28)
        } else if w.line_index <= 1 {
            ((sylls * 0.092).max(0.11), 0.025)
        } else if w.line_index <= 3 {
            ((sylls * 0.095).max(0.11), 0.025)
        } else {
            ((sylls * 0.088).max(0.10), 0.020)
        };

        timed_words.push(WordEvent::new(
            w.text.clone(),
            w.display_text.clone(),
            cursor,
            cursor + dur,
            w.speaker_id.clone(),
            w.line_index,
        ));
        cursor += dur + gap;
        if let Some(next_word) = parsed_words.get(idx + 1) {
            if next_word.speaker_id != w.speaker_id {
                cursor += 0.16;
            }
        }
    }

    let duration_sec = (cursor + 0.8).max(11.5);
    let wav_path = base_dir.join("ses_anatomisi_demo.wav");
    if !wav_path.exists() {
        synthesize_demo_wav(&wav_path, &timed_words, duration_sec, 44_100)?;
    }

    Ok(Project {
        version: 1,
        title: "DELÜ (DEMO)".to_string(),
        subtitle: "Allame · Leşker Aşakır".to_string(),
        audio_path: wav_path.to_string_lossy().to_string(),
        youtube_url: String::new(),
        lyrics_raw: DEMO_LYRICS.to_string(),
        speakers,
        words: timed_words,
        theme: ThemeConfig::default(),
        render_options: RenderOptions::default(),
        duration_sec,
        ..Project::default()
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use hound::WavReader;
    use tempfile::tempdir;

    #[test]
    fn build_demo_project_creates_valid_project_and_wav() {
        let dir = tempdir().unwrap();
        let project = build_demo_project(Some(dir.path())).unwrap();

        assert_eq!(project.title, "DELÜ (DEMO)");
        assert_eq!(project.subtitle, "Allame · Leşker Aşakır");
        assert_eq!(project.speakers.len(), 2);
        assert_eq!(project.speakers[0].name, "ALLAME");
        assert_eq!(project.speakers[0].color, "#E86B43");
        assert_eq!(project.speakers[1].name, "LEŞKER AŞAKIR");
        assert_eq!(project.speakers[1].color, "#5BB4FF");
        assert!(project.words.len() > 10);
        assert!(project.duration_sec >= 11.5);

        let masked = project
            .words
            .iter()
            .find(|w| w.text == "pezevenk")
            .expect("pezevenk word present");
        assert_eq!(masked.display_text, "P******K");
        assert_eq!(masked.effective_display(), "P******K");

        for pair in project.words.windows(2) {
            assert!(pair[0].end > pair[0].start);
            assert!(pair[1].start >= pair[0].end);
        }

        let wav_path = Path::new(&project.audio_path);
        assert!(wav_path.exists());
        assert_eq!(
            wav_path.file_name().and_then(|s| s.to_str()),
            Some("ses_anatomisi_demo.wav")
        );

        let mut reader = WavReader::open(wav_path).unwrap();
        let spec = reader.spec();
        assert_eq!(spec.channels, 2);
        assert_eq!(spec.sample_rate, 44_100);
        assert_eq!(spec.bits_per_sample, 16);
        assert_eq!(spec.sample_format, SampleFormat::Int);
        assert!(reader.duration() >= 44_100 * 11);

        let samples: Vec<i16> = reader.samples::<i16>().map(|s| s.unwrap()).collect();
        assert_eq!(samples.len(), reader.duration() as usize * 2);
        let max_abs = samples.iter().map(|&s| s.unsigned_abs()).max().unwrap_or(0);
        assert!(max_abs > 1000);
        assert_eq!(samples[0], samples[1]);

        // Reusing cached WAV when file already exists succeeds
        let project_cached = build_demo_project(Some(dir.path())).unwrap();
        assert_eq!(project_cached.audio_path, project.audio_path);
        assert_eq!(project_cached.words.len(), project.words.len());
    }
}
