//! Pure-DSP acoustic lyrics-to-audio aligner.

use crate::models::{TrackAnalysis, WordEvent};
use crate::phonetics::count_syllables;

fn word_weight(word: &WordEvent) -> f64 {
    let sylls = count_syllables(&word.text).max(1) as f64;
    sylls + 0.08 * (word.text.chars().count().min(12) as f64)
}

/// Distribute words over voice-active audio spans weighted by syllables.
pub fn auto_align_lyrics(
    words: &[WordEvent],
    analysis: Option<&TrackAnalysis>,
    duration_sec: f64,
) -> Vec<WordEvent> {
    if words.is_empty() {
        return Vec::new();
    }

    let total_dur = if duration_sec > 0.0 {
        duration_sec
    } else {
        analysis.map(|a| a.duration_sec).unwrap_or(10.0)
    }
    .max(1.0);

    let mut span_start = 0.12_f64;
    let mut span_end = (total_dur - 0.12).max(span_start + 0.5);

    if let Some(an) = analysis {
        if an.rms_norm.len() > 10 && an.times.len() == an.rms_norm.len() {
            let active: Vec<usize> = an
                .rms_norm
                .iter()
                .enumerate()
                .filter_map(|(idx, &val)| if val > 0.12 { Some(idx) } else { None })
                .collect();
            if let (Some(&first_i), Some(&last_i)) = (active.first(), active.last()) {
                let s_t = (an.times[first_i] as f64 - 0.08).max(0.0);
                let e_t = (an.times[last_i] as f64 + 0.12).min(total_dur);
                if e_t - s_t >= (words.len() as f64 * 0.10).max(0.8) {
                    span_start = s_t;
                    span_end = e_t;
                }
            }
        }
    }

    let avail = (span_end - span_start).max(0.5);
    let mut weights = Vec::with_capacity(words.len());
    for (idx, w) in words.iter().enumerate() {
        let mut wt = word_weight(w);
        if idx > 0 && w.line_index != words[idx - 1].line_index {
            wt += 0.35;
        }
        weights.push(wt);
    }

    let total_wt_sum: f64 = weights.iter().sum();
    let total_wt = if total_wt_sum > 0.0 {
        total_wt_sum
    } else {
        1.0
    };

    let mut out: Vec<WordEvent> = Vec::with_capacity(words.len());
    let mut cursor = span_start;

    for (idx, (w, &wt)) in words.iter().zip(weights.iter()).enumerate() {
        let pause_before = if idx > 0 && w.line_index != words[idx - 1].line_index {
            0.10_f64.min(avail * (0.25 / total_wt))
        } else {
            0.0
        };
        let seg_total = avail * (wt / total_wt);
        let mut w_start = cursor + pause_before;
        let mut w_end = cursor + seg_total - 0.015;

        if let Some(an) = analysis {
            if an.onset_env.len() > 4 && an.hop_sec > 0.0 && an.times.len() == an.onset_env.len() {
                let hop = an.hop_sec;
                let lo = ((w_start - 0.055) / hop).max(0.0) as usize;
                let hi = (((w_start + 0.055) / hop).max(0.0) as usize).min(an.onset_env.len() - 1);
                if hi > lo {
                    let mut peak_idx = lo;
                    let mut peak_val = an.onset_env[lo];
                    for k in (lo + 1)..=hi {
                        if an.onset_env[k] > peak_val {
                            peak_val = an.onset_env[k];
                            peak_idx = k;
                        }
                    }
                    if peak_val > 0.08 {
                        let snapped = an.times[peak_idx] as f64;
                        if idx == 0 || snapped > out.last().map(|pw| pw.end).unwrap_or(0.0) + 0.01
                        {
                            w_start = snapped;
                        }
                    }
                }
            }
        }

        if w_end <= w_start + 0.06 {
            w_end = w_start + 0.06;
        }
        out.push(WordEvent::new(
            w.text.clone(),
            w.display_text.clone(),
            w_start,
            w_end,
            w.speaker_id.clone(),
            w.line_index,
        ));
        cursor += seg_total;
    }

    if let Some(last_end) = out.last().map(|w| w.end) {
        if last_end > total_dur {
            let scale = (total_dur - span_start) / (last_end - span_start).max(0.1);
            for item in &mut out {
                item.start = span_start + (item.start - span_start) * scale;
                item.end = span_start + (item.end - span_start) * scale;
            }
        }
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auto_align_lyrics_tracks_active_rms_and_onsets() {
        let hop_sec = 0.01_f64;
        let n_frames = 300usize;
        let times: Vec<f32> = (0..n_frames).map(|i| (i as f32) * 0.01).collect();
        let mut rms_norm = vec![0.01_f32; n_frames];
        for v in &mut rms_norm[40..260] {
            *v = 0.7;
        }
        let mut onset_env = vec![0.0_f32; n_frames];
        onset_env[42] = 0.6;
        onset_env[115] = 0.5;
        let analysis = TrackAnalysis {
            sr: 22050,
            duration_sec: 3.0,
            hop_sec,
            times,
            rms: rms_norm.clone(),
            rms_norm,
            f0_hz: vec![200.0; n_frames],
            voicing: vec![0.9; n_frames],
            f1_hz: vec![450.0; n_frames],
            f2_hz: vec![1400.0; n_frames],
            zcr: vec![0.05; n_frames],
            centroid: vec![800.0; n_frames],
            onset_env,
            waveform_min: vec![-0.3; 100],
            waveform_max: vec![0.3; 100],
        };

        let raw_words = vec![
            WordEvent::new("Tara", "", 0.0, 0.2, "spk_1", 0),
            WordEvent::new("beni", "", 0.2, 0.4, "spk_1", 0),
            WordEvent::new("bakalım", "", 0.4, 0.7, "spk_1", 1),
        ];
        let aligned = auto_align_lyrics(&raw_words, Some(&analysis), 3.0);
        assert_eq!(aligned.len(), 3);
        assert!(aligned[0].start >= 0.30);
        assert!(aligned[2].end <= 2.75);
    }
}
