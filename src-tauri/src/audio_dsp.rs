//! Pure Rust audio DSP: YIN F0 pitch, LPC formants, spectral features, track analysis, and live mic meter.

use std::collections::VecDeque;
use std::f64::consts::PI;

use nalgebra::DMatrix;
use rustfft::{FftPlanner, num_complex::Complex};

use crate::models::{ArticulatoryFrame, TrackAnalysis};

const VOWEL_PROTOTYPES: &[(&str, &str, f32, f32)] = &[
    ("a", "ɑ", 760.0, 1180.0),
    ("e", "e", 500.0, 1950.0),
    ("ı", "ɯ", 360.0, 1280.0),
    ("i", "i", 290.0, 2320.0),
    ("o", "o", 480.0, 920.0),
    ("ö", "ø", 460.0, 1620.0),
    ("u", "u", 320.0, 820.0),
    ("ü", "y", 295.0, 1880.0),
];

fn hann_window(len: usize) -> Vec<f64> {
    if len <= 1 {
        return vec![1.0; len];
    }
    let denom = (len - 1) as f64;
    (0..len)
        .map(|i| 0.5 * (1.0 - (2.0 * PI * (i as f64) / denom).cos()))
        .collect()
}

/// Estimate F0 pitch (Hz) and voicing confidence (0..1) via the YIN algorithm.
pub fn estimate_pitch_yin(
    frame: &[f32],
    sr: u32,
    fmin: f32,
    fmax: f32,
    threshold: f32,
) -> (f32, f32) {
    let mut planner = FftPlanner::<f64>::new();
    estimate_pitch_yin_with_planner(frame, sr, fmin, fmax, threshold, &mut planner)
}

fn estimate_pitch_yin_with_planner(
    frame: &[f32],
    sr: u32,
    fmin: f32,
    fmax: f32,
    threshold: f32,
    planner: &mut FftPlanner<f64>,
) -> (f32, f32) {
    let n = frame.len();
    if n < 128 || sr == 0 || fmin <= 0.0 || fmax <= fmin {
        return (0.0, 0.0);
    }

    let mut sum_sq = 0.0f64;
    let mut sum = 0.0f64;
    let mut x = Vec::with_capacity(n);
    for &v in frame {
        let vf = if v.is_finite() { v as f64 } else { 0.0 };
        sum += vf;
        sum_sq += vf * vf;
        x.push(vf);
    }

    let rms = (sum_sq / (n as f64)).sqrt();
    if rms < 1e-4 {
        return (0.0, 0.0);
    }

    let mean = sum / (n as f64);
    for v in &mut x {
        *v -= mean;
    }

    let w = n / 2;
    if w < 64 {
        return (0.0, 0.0);
    }

    let sr_f = sr as f64;
    let tau_min = ((sr_f / fmax as f64) as usize).max(2);
    let tau_max = ((sr_f / fmin as f64) as usize).min(w - 2);
    if tau_max <= tau_min + 2 {
        return (0.0, 0.0);
    }

    let x0 = &x[..w];
    let e0: f64 = x0.iter().map(|&v| v * v).sum();

    let mut cs = Vec::with_capacity(n + 1);
    cs.push(0.0);
    let mut acc = 0.0f64;
    for &v in &x {
        acc += v * v;
        cs.push(acc);
    }

    // FFT linear cross-correlation: corr[tau] = sum_{j=0}^{w-1} x[j + tau] * x0[j]
    let n_fft = (n + w).next_power_of_two();
    let mut a_buf = vec![Complex::new(0.0f64, 0.0); n_fft];
    let mut b_buf = vec![Complex::new(0.0f64, 0.0); n_fft];
    for (i, &v) in x.iter().enumerate() {
        a_buf[i].re = v;
    }
    for (j, &v) in x0.iter().enumerate() {
        b_buf[j].re = v;
    }

    let fft_fwd = planner.plan_fft_forward(n_fft);
    let fft_inv = planner.plan_fft_inverse(n_fft);
    fft_fwd.process(&mut a_buf);
    fft_fwd.process(&mut b_buf);
    for k in 0..n_fft {
        a_buf[k] *= b_buf[k].conj();
    }
    fft_inv.process(&mut a_buf);
    let inv_scale = 1.0 / (n_fft as f64);

    let max_lag = (tau_max + 1).min(n - w + 1);
    if max_lag <= tau_min + 1 || max_lag - tau_min < 3 {
        return (0.0, 0.0);
    }

    let mut diff = Vec::with_capacity(max_lag);
    for tau in 0..max_lag {
        let corr = a_buf[tau].re * inv_scale;
        let e_tau = cs[tau + w] - cs[tau];
        diff.push((e0 + e_tau - 2.0 * corr).max(0.0));
    }

    let mut cmndf = vec![1.0f64; max_lag];
    let mut running_sum = 0.0f64;
    for tau in 1..max_lag {
        running_sum += diff[tau];
        let denom = running_sum.max(1e-12);
        cmndf[tau] = diff[tau] * (tau as f64) / denom;
    }

    let thr = threshold as f64;
    let mut tau_best = None;
    for tau in tau_min..max_lag {
        if cmndf[tau] < thr {
            let mut idx = tau;
            while idx + 1 < max_lag && cmndf[idx + 1] < cmndf[idx] {
                idx += 1;
            }
            tau_best = Some(idx);
            break;
        }
    }

    let tau_best = match tau_best {
        Some(idx) => idx,
        None => {
            let mut best_idx = tau_min;
            let mut best_val = cmndf[tau_min];
            for tau in (tau_min + 1)..max_lag {
                if cmndf[tau] < best_val {
                    best_val = cmndf[tau];
                    best_idx = tau;
                }
            }
            best_idx
        }
    };

    let val = cmndf[tau_best];
    let voicing = (1.0 - val).clamp(0.0, 1.0);
    if val > 0.45 {
        return (0.0, (voicing * 0.4) as f32);
    }

    // Parabolic interpolation around tau_best
    let mut refined_tau = tau_best as f64;
    if tau_best >= 1 && tau_best + 1 < max_lag {
        let s0 = cmndf[tau_best - 1];
        let s1 = cmndf[tau_best];
        let s2 = cmndf[tau_best + 1];
        let denom_p = 2.0 * (s0 - 2.0 * s1 + s2);
        if denom_p.abs() > 1e-12 {
            let shift = (s0 - s2) / denom_p;
            if shift.abs() < 1.0 {
                refined_tau += shift;
            }
        }
    }

    let f0 = sr_f / refined_tau.max(1.0);
    if f0 < fmin as f64 || f0 > fmax as f64 {
        return (0.0, 0.0);
    }
    (f0 as f32, voicing as f32)
}

/// Solve Yule-Walker equations via Levinson-Durbin recursion.
fn levinson_durbin(r: &[f64], order: usize) -> Vec<f64> {
    let mut a = vec![0.0f64; order + 1];
    a[0] = 1.0;
    if r.is_empty() || r[0] <= 1e-12 {
        return a;
    }
    let mut e = r[0];
    for i in 1..=order {
        let mut acc = r[i];
        for j in 1..i {
            acc += a[j] * r[i - j];
        }
        let k = -acc / e.max(1e-12);
        let mut new_a = a.clone();
        for j in 1..i {
            new_a[j] = a[j] + k * a[i - j];
        }
        new_a[i] = k;
        a = new_a;
        e *= (1.0 - k * k).max(1e-12);
    }
    a
}

/// Estimate `(F1, F2)` formant frequencies in Hz using LPC companion-matrix root extraction.
pub fn estimate_formants_lpc(frame: &[f32], sr: u32, order: usize) -> (f32, f32) {
    let mut planner = FftPlanner::<f64>::new();
    estimate_formants_lpc_with_planner(frame, sr, order, &mut planner)
}

fn estimate_formants_lpc_with_planner(
    frame: &[f32],
    sr: u32,
    order: usize,
    planner: &mut FftPlanner<f64>,
) -> (f32, f32) {
    let n = frame.len();
    if n < 128 || sr == 0 || order == 0 {
        return (450.0, 1400.0);
    }
    let max_abs = frame
        .iter()
        .fold(0.0f32, |m, &v| if v.is_finite() { m.max(v.abs()) } else { m });
    if max_abs < 1e-4 {
        return (450.0, 1400.0);
    }

    let win = hann_window(n);

    // Resample to ~11025 Hz via spectral truncation so LPC models 0..5.5 kHz cleanly
    let (x_ds, eff_sr) = if sr > 13000 {
        let target_sr = 11025.0f64;
        let mut n_target = ((n as f64) * target_sr / (sr as f64)).round() as usize;
        n_target = n_target.max(128);
        if n_target % 2 == 1 {
            n_target += 1;
        }

        let mut spec: Vec<Complex<f64>> = frame
            .iter()
            .zip(win.iter())
            .map(|(&s, &w)| {
                let sf = if s.is_finite() { s as f64 } else { 0.0 };
                Complex::new(sf * w, 0.0)
            })
            .collect();
        planner.plan_fft_forward(n).process(&mut spec);

        let spec_rfft_len = n / 2 + 1;
        let half = n_target / 2;
        let mut h_buf = vec![Complex::new(0.0f64, 0.0); n_target];
        h_buf[0] = Complex::new(spec[0].re, 0.0);
        for k in 1..half {
            if k < spec_rfft_len {
                let c = spec[k];
                h_buf[k] = c;
                h_buf[n_target - k] = c.conj();
            }
        }
        if half < spec_rfft_len {
            h_buf[half] = Complex::new(spec[half].re, 0.0);
        }

        planner.plan_fft_inverse(n_target).process(&mut h_buf);
        let inv_n = 1.0 / (n_target as f64);
        let ds: Vec<f64> = h_buf.into_iter().map(|c| c.re * inv_n).collect();
        let eff = (sr as f64) * ((n_target as f64) / (n as f64));
        (ds, eff)
    } else {
        let ds: Vec<f64> = frame
            .iter()
            .zip(win.iter())
            .map(|(&s, &w)| (if s.is_finite() { s as f64 } else { 0.0 }) * w)
            .collect();
        (ds, sr as f64)
    };

    if x_ds.len() <= order {
        return (450.0, 1400.0);
    }

    // 0.97 pre-emphasis
    let mut y = Vec::with_capacity(x_ds.len());
    y.push(x_ds[0]);
    for i in 1..x_ds.len() {
        y.push(x_ds[i] - 0.97 * x_ds[i - 1]);
    }

    // Autocorrelation up to order
    let mut r = Vec::with_capacity(order + 1);
    for lag in 0..=order {
        let mut sum = 0.0f64;
        for i in 0..(y.len() - lag) {
            sum += y[i + lag] * y[i];
        }
        r.push(sum);
    }
    if r[0] <= 1e-12 {
        return (450.0, 1400.0);
    }
    r[0] *= 1.0 + 1e-5;

    let a = levinson_durbin(&r, order);
    if !a.iter().all(|v| v.is_finite() && v.abs() < 1e4) {
        return (450.0, 1400.0);
    }
    let a0 = if a[0].abs() > 1e-12 { a[0] } else { 1.0 };

    // Companion matrix roots via bounded Schur decomposition
    let comp = DMatrix::<f64>::from_fn(order, order, |row, col| {
        if row == 0 {
            -a[col + 1] / a0
        } else if row == col + 1 {
            1.0
        } else {
            0.0
        }
    });
    let Some(schur) = nalgebra::Schur::try_new(comp, 1e-9, 150) else {
        return (450.0, 1400.0);
    };
    let roots = schur.complex_eigenvalues();

    let mut valid = Vec::new();
    for z in roots.iter() {
        if z.im < 0.001 {
            continue;
        }
        let mag = (z.re * z.re + z.im * z.im).sqrt();
        let angle = z.im.atan2(z.re);
        let freq = angle * (eff_sr / (2.0 * PI));
        let bw = -(eff_sr / PI) * mag.clamp(1e-5, 0.9999).ln();
        if (200.0..=3400.0).contains(&freq) && bw < 520.0 && mag > 0.65 {
            valid.push(freq);
        }
    }

    valid.sort_by(f64::total_cmp);
    if valid.len() >= 2 {
        (
            (valid[0] as f32).clamp(220.0, 950.0),
            (valid[1] as f32).clamp(650.0, 2700.0),
        )
    } else if valid.len() == 1 {
        ((valid[0] as f32).clamp(220.0, 950.0), 1450.0)
    } else {
        (450.0, 1400.0)
    }
}

/// Compute `(zcr, spectral_centroid_hz)` for a frame.
pub fn spectral_features(frame: &[f32], sr: u32) -> (f32, f32) {
    let mut planner = FftPlanner::<f64>::new();
    spectral_features_with_planner(frame, sr, &mut planner)
}

fn spectral_features_with_planner(
    frame: &[f32],
    sr: u32,
    planner: &mut FftPlanner<f64>,
) -> (f32, f32) {
    let n = frame.len();
    if n < 4 || sr == 0 {
        return (0.0, 0.0);
    }

    let mut crossings = 0usize;
    let mut prev_sign = frame[0] >= 0.0;
    for &v in &frame[1..] {
        let sign = v >= 0.0;
        if sign != prev_sign {
            crossings += 1;
        }
        prev_sign = sign;
    }
    let zcr = crossings as f64 / ((n - 1) as f64);

    let win = hann_window(n);
    let mut spec: Vec<Complex<f64>> = frame
        .iter()
        .zip(win.iter())
        .map(|(&s, &w)| {
            let sf = if s.is_finite() { s as f64 } else { 0.0 };
            Complex::new(sf * w, 0.0)
        })
        .collect();
    planner.plan_fft_forward(n).process(&mut spec);

    let n_bins = n / 2 + 1;
    let df = (sr as f64) / (n as f64);
    let mut mag_sum = 0.0f64;
    let mut weighted_sum = 0.0f64;
    for (k, c) in spec.iter().take(n_bins).enumerate() {
        let mag = c.norm();
        mag_sum += mag;
        weighted_sum += (k as f64) * df * mag;
    }
    if mag_sum <= 1e-9 {
        return (zcr as f32, 0.0);
    }
    let centroid = weighted_sum / mag_sum;
    (zcr as f32, centroid as f32)
}

/// Map live microphone DSP features into a 14-parameter `ArticulatoryFrame`.
#[allow(clippy::too_many_arguments)]
pub fn dsp_to_articulation(
    rms: f32,
    f0_hz: f32,
    voicing: f32,
    f1: f32,
    f2: f32,
    zcr: f32,
    centroid: f32,
    flux: f32,
) -> ArticulatoryFrame {
    let energy = ((rms - 0.008) / 0.14).clamp(0.0, 1.0);
    if energy < 0.04 {
        return ArticulatoryFrame {
            energy,
            f1_hz: f1,
            f2_hz: f2,
            ..ArticulatoryFrame::default()
        };
    }

    if voicing >= 0.42 && f0_hz > 0.0 {
        let jaw = ((f1 - 260.0) / 520.0).clamp(0.10, 0.90);
        let body_y = (1.0 - (f1 - 260.0) / 520.0).clamp(0.14, 0.88);
        let body_x = ((f2 - 800.0) / 1550.0).clamp(0.12, 0.92);
        let lip_round = ((1350.0 - f2) / 580.0).clamp(0.0, 0.92) * (1.0 - jaw * 0.45);
        let tip_x = 0.35 + body_x * 0.42;
        let tip_y = (0.12 + body_y * 0.45).clamp(0.08, 0.72);

        let mut best_char = "a";
        let mut best_ipa = "ɑ";
        let mut best_dist = f32::INFINITY;
        for &(ch, ipa, vf1, vf2) in VOWEL_PROTOTYPES {
            let d1 = (f1 - vf1) / 140.0;
            let d2 = (f2 - vf2) / 340.0;
            let dist = d1 * d1 + d2 * d2;
            if dist < best_dist {
                best_dist = dist;
                best_char = ch;
                best_ipa = ipa;
            }
        }

        let velum = if f1 < 350.0 && centroid < 580.0 && energy > 0.15 {
            0.75
        } else {
            0.03
        };
        return ArticulatoryFrame {
            jaw_open: jaw,
            lip_close: if lip_round > 0.6 { 0.22 } else { 0.02 },
            lip_round,
            lip_dental: 0.0,
            tongue_tip_x: tip_x,
            tongue_tip_y: tip_y,
            tongue_blade_y: 0.2 + body_y * 0.55,
            tongue_body_x: body_x,
            tongue_body_y: body_y,
            velum_open: velum,
            voicing: voicing.clamp(0.5, 1.0),
            constriction: 0.14,
            constriction_place: 0.72 - body_x * 0.32,
            energy,
            ipa: best_ipa.to_string(),
            turkish_char: best_char.to_string(),
            manner_label: (if velum > 0.5 {
                "Genizsil"
            } else {
                "Canlı Ünlü"
            })
            .to_string(),
            place_label: (if body_x > 0.55 { "Ön" } else { "Arka" }).to_string(),
            f1_hz: f1,
            f2_hz: f2,
        };
    }

    if zcr > 0.22 || centroid > 3000.0 {
        let is_sh = centroid < 4300.0;
        return ArticulatoryFrame {
            jaw_open: 0.14,
            lip_close: 0.04,
            lip_round: if is_sh { 0.40 } else { 0.0 },
            lip_dental: 0.0,
            tongue_tip_x: if is_sh { 0.80 } else { 0.92 },
            tongue_tip_y: if is_sh { 0.76 } else { 0.88 },
            tongue_blade_y: if is_sh { 0.88 } else { 0.70 },
            tongue_body_x: 0.68,
            tongue_body_y: 0.62,
            velum_open: 0.0,
            voicing: 0.0,
            constriction: 0.82,
            constriction_place: if is_sh { 0.38 } else { 0.24 },
            energy,
            ipa: (if is_sh { "ʃ" } else { "s" }).to_string(),
            turkish_char: (if is_sh { "ş" } else { "s" }).to_string(),
            manner_label: "Ötümsüz Sürtünmeli".to_string(),
            place_label: "Diş Eti".to_string(),
            f1_hz: f1,
            f2_hz: f2,
        };
    }

    if flux > 0.35 {
        let bilabial = centroid < 1600.0;
        return ArticulatoryFrame {
            jaw_open: 0.08,
            lip_close: if bilabial { 0.85 } else { 0.05 },
            lip_round: 0.0,
            lip_dental: 0.0,
            tongue_tip_x: if bilabial { 0.45 } else { 0.90 },
            tongue_tip_y: if bilabial { 0.24 } else { 0.90 },
            tongue_blade_y: 0.65,
            tongue_body_x: 0.50,
            tongue_body_y: 0.45,
            velum_open: 0.0,
            voicing: 0.0,
            constriction: 0.95,
            constriction_place: if bilabial { 0.04 } else { 0.24 },
            energy,
            ipa: (if bilabial { "p" } else { "t" }).to_string(),
            turkish_char: (if bilabial { "p" } else { "t" }).to_string(),
            manner_label: "Patlamalı".to_string(),
            place_label: (if bilabial {
                "Çift Dudak"
            } else {
                "Diş Eti"
            })
            .to_string(),
            f1_hz: f1,
            f2_hz: f2,
        };
    }

    ArticulatoryFrame {
        jaw_open: 0.32 * energy,
        voicing: 0.0,
        constriction: 0.35,
        constriction_place: 0.90,
        energy,
        ipa: "h".to_string(),
        turkish_char: "h".to_string(),
        manner_label: "Nefes / Sürtünme".to_string(),
        place_label: "Gırtlak".to_string(),
        f1_hz: f1,
        f2_hz: f2,
        ..ArticulatoryFrame::default()
    }
}

/// Real-time onset-based syllable rate (`HECE / SANİYE`) estimator for mic mode.
#[derive(Debug, Clone)]
pub struct LiveSyllableMeter {
    window_sec: f64,
    min_gap_sec: f64,
    peaks: VecDeque<f64>,
    prev_rms: f32,
    ema_rms: f32,
    last_peak_t: f64,
    smoothed_sps: f64,
}

impl Default for LiveSyllableMeter {
    fn default() -> Self {
        Self::new(1.35, 0.085)
    }
}

impl LiveSyllableMeter {
    pub fn new(window_sec: f64, min_gap_sec: f64) -> Self {
        Self {
            window_sec: window_sec.max(1e-3),
            min_gap_sec: min_gap_sec.max(0.0),
            peaks: VecDeque::new(),
            prev_rms: 0.0,
            ema_rms: 0.01,
            last_peak_t: -10.0,
            smoothed_sps: 0.0,
        }
    }

    pub fn reset(&mut self) {
        self.peaks.clear();
        self.prev_rms = 0.0;
        self.ema_rms = 0.01;
        self.last_peak_t = -10.0;
        self.smoothed_sps = 0.0;
    }

    pub fn update(&mut self, time_sec: f64, rms: f32) -> f32 {
        self.ema_rms = self.ema_rms * 0.90 + rms * 0.10;
        let delta = rms - self.prev_rms;
        self.prev_rms = rms;

        let threshold = 0.018f32.max(self.ema_rms * 1.15);
        if rms > threshold && delta > 0.006 && (time_sec - self.last_peak_t) >= self.min_gap_sec {
            self.peaks.push_back(time_sec);
            self.last_peak_t = time_sec;
        }

        let cutoff = time_sec - self.window_sec;
        while let Some(&front) = self.peaks.front() {
            if front < cutoff {
                self.peaks.pop_front();
            } else {
                break;
            }
        }

        let raw_sps = (self.peaks.len() as f64) / self.window_sec;
        self.smoothed_sps = self.smoothed_sps * 0.72 + raw_sps * 0.28;
        ((self.smoothed_sps * 10.0).round() / 10.0) as f32
    }
}

impl TrackAnalysis {
    pub fn index_at(&self, time_sec: f64) -> usize {
        if self.times.is_empty() || self.hop_sec <= 0.0 {
            return 0;
        }
        let max_idx = self.times.len() - 1;
        let idx = (time_sec / self.hop_sec).round();
        if !idx.is_finite() || idx <= 0.0 {
            0
        } else {
            (idx as usize).min(max_idx)
        }
    }

    /// Return `(rms_norm, f0_hz, voicing, f1_hz, f2_hz)` at `time_sec`.
    pub fn sample_at(&self, time_sec: f64) -> (f32, f32, f32, f32, f32) {
        if self.times.is_empty() {
            return (0.0, 0.0, 0.0, 450.0, 1400.0);
        }
        let i = self.index_at(time_sec);
        (
            self.rms_norm[i],
            self.f0_hz[i],
            self.voicing[i],
            self.f1_hz[i],
            self.f2_hz[i],
        )
    }

    /// Return recent `(rel_time_0_to_1, f0_hz)` samples for the MELODİ plot.
    pub fn pitch_trail(
        &self,
        time_sec: f64,
        window_sec: f64,
        max_points: usize,
    ) -> Vec<(f32, f32)> {
        if self.times.is_empty() || self.hop_sec <= 0.0 || window_sec <= 0.0 || max_points == 0 {
            return Vec::new();
        }
        let end_idx = self.index_at(time_sec);
        let start_time = time_sec - window_sec;
        let start_idx = if start_time <= 0.0 {
            0
        } else {
            ((start_time / self.hop_sec).floor() as usize).min(end_idx)
        };
        let step = ((end_idx - start_idx + 1) / max_points).max(1);
        let mut pts = Vec::new();
        for idx in (start_idx..=end_idx).step_by(step) {
            let rel = ((self.times[idx] as f64) - start_time) / window_sec;
            if (0.0..=1.0).contains(&rel) {
                pts.push((rel as f32, self.f0_hz[idx]));
            }
        }
        pts
    }
}

fn median3(a: f32, b: f32, c: f32) -> f32 {
    if a <= b {
        if b <= c {
            b
        } else if a <= c {
            c
        } else {
            a
        }
    } else if a <= c {
        a
    } else if b <= c {
        c
    } else {
        b
    }
}

fn percentile_sorted(sorted: &[f32], q: f64) -> f32 {
    if sorted.is_empty() {
        return 0.1;
    }
    if sorted.len() == 1 {
        return sorted[0];
    }
    let pos = (q / 100.0).clamp(0.0, 1.0) * ((sorted.len() - 1) as f64);
    let lo = pos.floor() as usize;
    let hi = pos.ceil() as usize;
    let frac = (pos - (lo as f64)) as f32;
    sorted[lo] * (1.0 - frac) + sorted[hi] * frac
}

/// Analyze a mono audio buffer into aligned DSP feature tracks.
pub fn analyze_audio_track(
    mono: &[f32],
    sr: u32,
    hop_ms: u32,
    frame_ms: u32,
    compute_formants: bool,
    progress_cb: Option<&dyn Fn(f32)>,
) -> TrackAnalysis {
    let sr_safe = sr.max(1);
    let duration_sec = (mono.len() as f64) / (sr_safe as f64);

    let hop_samples = (((sr_safe as f64) * (hop_ms as f64) / 1000.0) as usize).max(64);
    let frame_samples = (((sr_safe as f64) * (frame_ms as f64) / 1000.0) as usize).max(256);
    let hop_sec = (hop_samples as f64) / (sr_safe as f64);

    let mut y = mono.to_vec();
    if y.len() < frame_samples {
        y.resize(frame_samples, 0.0);
    }

    let starts: Vec<usize> = (0..=(y.len() - frame_samples))
        .step_by(hop_samples)
        .collect();
    let n_frames = starts.len();

    let mut times = Vec::with_capacity(n_frames);
    let mut rms_arr = Vec::with_capacity(n_frames);
    let mut f0_arr = Vec::with_capacity(n_frames);
    let mut voicing_arr = Vec::with_capacity(n_frames);
    let mut f1_arr = vec![450.0f32; n_frames];
    let mut f2_arr = vec![1400.0f32; n_frames];
    let mut zcr_arr = Vec::with_capacity(n_frames);
    let mut centroid_arr = Vec::with_capacity(n_frames);

    let mut planner = FftPlanner::<f64>::new();
    let mut prev_f0 = 0.0f32;

    for (idx, &s) in starts.iter().enumerate() {
        let seg = &y[s..s + frame_samples];
        let t_center = (((s as f64) + (frame_samples as f64) * 0.5) / (sr_safe as f64)) as f32;
        times.push(t_center);

        let sum_sq: f64 = seg.iter().map(|&v| (v as f64) * (v as f64)).sum();
        let rms_val = (sum_sq / (seg.len() as f64)).sqrt() as f32;
        rms_arr.push(rms_val);

        let (zcr_val, cent_val) = spectral_features_with_planner(seg, sr_safe, &mut planner);
        zcr_arr.push(zcr_val);
        centroid_arr.push(cent_val);

        if rms_val > 0.008 {
            let (mut f0, v_prob) =
                estimate_pitch_yin_with_planner(seg, sr_safe, 70.0, 650.0, 0.20, &mut planner);
            if f0 > 0.0 && prev_f0 > 0.0 {
                let ratio = f0 / prev_f0;
                if (ratio - 2.0).abs() < 0.12 {
                    f0 *= 0.5;
                } else if (ratio - 0.5).abs() < 0.08 {
                    f0 *= 2.0;
                }
            }
            if f0 > 0.0 {
                prev_f0 = f0;
            }
            f0_arr.push(f0);
            voicing_arr.push(v_prob);

            if compute_formants && idx % 2 == 0 {
                let (f1, f2) =
                    estimate_formants_lpc_with_planner(seg, sr_safe, 12, &mut planner);
                f1_arr[idx] = f1;
                f2_arr[idx] = f2;
            } else if idx > 0 {
                f1_arr[idx] = f1_arr[idx - 1];
                f2_arr[idx] = f2_arr[idx - 1];
            }
        } else {
            f0_arr.push(0.0);
            voicing_arr.push(0.0);
        }

        if let Some(cb) = progress_cb {
            if idx % 40 == 0 {
                cb(((idx as f32) / (n_frames.max(1) as f32)).min(1.0));
            }
        }
    }

    // Smooth F0 gently across voiced neighbors
    if n_frames >= 3 {
        for idx in 1..(n_frames - 1) {
            if f0_arr[idx] > 0.0 && f0_arr[idx - 1] > 0.0 && f0_arr[idx + 1] > 0.0 {
                f0_arr[idx] = median3(f0_arr[idx - 1], f0_arr[idx], f0_arr[idx + 1]);
            }
        }
    }

    let mut rms_sorted = rms_arr.clone();
    rms_sorted.sort_by(f32::total_cmp);
    let p95 = percentile_sorted(&rms_sorted, 95.0);
    let scale = p95.max(1e-4);
    let rms_norm: Vec<f32> = rms_arr
        .iter()
        .map(|&v| (v / scale).clamp(0.0, 1.0))
        .collect();

    // Half-wave rectified energy flux as onset envelope
    let mut onset_env = vec![0.0f32; n_frames];
    for idx in 1..n_frames {
        onset_env[idx] = (rms_norm[idx] - rms_norm[idx - 1]).max(0.0);
    }

    // Waveform overview buckets (up to 2400 bins)
    let desired_bins = (y.len() / 512).max(200).min(2400);
    let bin_size = (y.len() / desired_bins).max(1);
    let n_bins = desired_bins.min(y.len() / bin_size).max(1);
    let mut waveform_min = Vec::with_capacity(n_bins);
    let mut waveform_max = Vec::with_capacity(n_bins);
    for b in 0..n_bins {
        let slice = &y[(b * bin_size)..((b + 1) * bin_size)];
        let mut lo = f32::INFINITY;
        let mut hi = f32::NEG_INFINITY;
        for &v in slice {
            if v < lo {
                lo = v;
            }
            if v > hi {
                hi = v;
            }
        }
        waveform_min.push(lo);
        waveform_max.push(hi);
    }

    if let Some(cb) = progress_cb {
        cb(1.0);
    }

    TrackAnalysis {
        sr: sr_safe,
        duration_sec,
        hop_sec,
        times,
        rms: rms_arr,
        rms_norm,
        f0_hz: f0_arr,
        voicing: voicing_arr,
        f1_hz: f1_arr,
        f2_hz: f2_arr,
        zcr: zcr_arr,
        centroid: centroid_arr,
        onset_env,
        waveform_min,
        waveform_max,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn synth_harmonic(f0: f64, sr: u32, n: usize) -> Vec<f32> {
        (0..n)
            .map(|i| {
                let t = (i as f64) / (sr as f64);
                let s = 0.6 * (2.0 * PI * f0 * t).sin()
                    + 0.3 * (2.0 * PI * 2.0 * f0 * t).sin()
                    + 0.15 * (2.0 * PI * 3.0 * f0 * t).sin();
                s as f32
            })
            .collect()
    }

    fn pole_coeffs(freq: f64, bw: f64, sr: f64) -> [f64; 3] {
        let r = (-PI * bw / sr).exp();
        let theta = 2.0 * PI * freq / sr;
        [1.0, -2.0 * r * theta.cos(), r * r]
    }

    fn convolve(a: &[f64], b: &[f64]) -> Vec<f64> {
        let mut out = vec![0.0; a.len() + b.len() - 1];
        for (i, &av) in a.iter().enumerate() {
            for (j, &bv) in b.iter().enumerate() {
                out[i + j] += av * bv;
            }
        }
        out
    }

    fn iir_all_pole(a: &[f64], x: &[f64]) -> Vec<f32> {
        let mut y = vec![0.0f64; x.len()];
        for n in 0..x.len() {
            let mut acc = x[n];
            for k in 1..a.len() {
                if n >= k {
                    acc -= a[k] * y[n - k];
                }
            }
            y[n] = acc;
        }
        let max_abs = y.iter().fold(0.0f64, |m, &v| m.max(v.abs())) + 1e-6;
        y.into_iter().map(|v| (v / max_abs) as f32).collect()
    }

    #[test]
    fn yin_pitch_estimation_accuracy() {
        for &target_hz in &[120.0f32, 195.0, 253.0, 340.0] {
            let sig = synth_harmonic(target_hz as f64, 44100, 2048);
            let (f0, voicing) = estimate_pitch_yin(&sig, 44100, 70.0, 650.0, 0.20);
            assert!(
                (f0 - target_hz).abs() < 3.5,
                "target={target_hz}, got={f0}"
            );
            assert!(voicing > 0.75, "target={target_hz}, voicing={voicing}");
        }

        let silence = vec![0.0f32; 2048];
        let (f0_sil, v_sil) = estimate_pitch_yin(&silence, 44100, 70.0, 650.0, 0.20);
        assert_eq!(f0_sil, 0.0);
        assert_eq!(v_sil, 0.0);

        let short = vec![0.5f32; 64];
        assert_eq!(estimate_pitch_yin(&short, 44100, 70.0, 650.0, 0.20), (0.0, 0.0));
    }

    #[test]
    fn lpc_formant_estimation() {
        let sr = 11025u32;
        let mut glottal = vec![0.0f64; 1024];
        let period = (sr / 140) as usize;
        for i in (0..glottal.len()).step_by(period) {
            glottal[i] = 1.0;
        }

        let a_tot = convolve(
            &pole_coeffs(730.0, 80.0, sr as f64),
            &pole_coeffs(1220.0, 110.0, sr as f64),
        );
        let vowel_a = iir_all_pole(&a_tot, &glottal);
        let (f1, f2) = estimate_formants_lpc(&vowel_a, sr, 12);
        assert!((650.0..=820.0).contains(&f1), "f1={f1}");
        assert!((1100.0..=1350.0).contains(&f2), "f2={f2}");

        let i_tot = convolve(
            &pole_coeffs(310.0, 70.0, sr as f64),
            &pole_coeffs(2250.0, 120.0, sr as f64),
        );
        let vowel_i = iir_all_pole(&i_tot, &glottal);
        let (f1_i, f2_i) = estimate_formants_lpc(&vowel_i, sr, 12);
        assert!((240.0..=400.0).contains(&f1_i), "f1_i={f1_i}");
        assert!((2050.0..=2450.0).contains(&f2_i), "f2_i={f2_i}");

        // Also exercise the sr > 13000 spectral-truncation downsampling path
        let sr_44k = 44100u32;
        let mut glottal_44k = vec![0.0f64; 2048];
        for i in (0..glottal_44k.len()).step_by((sr_44k / 140) as usize) {
            glottal_44k[i] = 1.0;
        }
        let a_44k = convolve(
            &pole_coeffs(730.0, 80.0, sr_44k as f64),
            &pole_coeffs(1220.0, 110.0, sr_44k as f64),
        );
        let vowel_a_44k = iir_all_pole(&a_44k, &glottal_44k);
        let (f1_44k, f2_44k) = estimate_formants_lpc(&vowel_a_44k, sr_44k, 12);
        assert!((600.0..=860.0).contains(&f1_44k), "f1_44k={f1_44k}");
        assert!((1050.0..=1400.0).contains(&f2_44k), "f2_44k={f2_44k}");

        // Silence fallback
        assert_eq!(
            estimate_formants_lpc(&vec![0.0f32; 512], sr, 12),
            (450.0, 1400.0)
        );
    }

    #[test]
    fn spectral_features_accuracy() {
        let sr = 44100u32;
        let n = 1024usize;
        let tone: Vec<f32> = (0..n)
            .map(|i| (2.0 * PI * 1000.0 * (i as f64) / (sr as f64)).sin() as f32)
            .collect();
        let (zcr, centroid) = spectral_features(&tone, sr);
        assert!((0.03..=0.06).contains(&zcr), "zcr={zcr}");
        assert!((920.0..=1100.0).contains(&centroid), "centroid={centroid}");

        assert_eq!(spectral_features(&[0.0; 2], sr), (0.0, 0.0));
        let (zcr_zero, cent_zero) = spectral_features(&vec![0.0f32; 256], sr);
        assert_eq!(zcr_zero, 0.0);
        assert_eq!(cent_zero, 0.0);
    }

    #[test]
    fn dsp_to_articulation_modes() {
        let a_frame = dsp_to_articulation(0.15, 190.0, 0.9, 750.0, 1200.0, 0.04, 900.0, 0.0);
        assert!(a_frame.jaw_open > 0.65);
        assert!(a_frame.voicing > 0.5);
        assert_eq!(a_frame.turkish_char, "a");

        let s_frame = dsp_to_articulation(0.09, 0.0, 0.1, 400.0, 1800.0, 0.35, 4800.0, 0.0);
        assert!(s_frame.constriction > 0.6);
        assert_eq!(s_frame.voicing, 0.0);
        assert_eq!(s_frame.ipa, "s");

        let sh_frame = dsp_to_articulation(0.09, 0.0, 0.1, 400.0, 1800.0, 0.30, 3500.0, 0.0);
        assert_eq!(sh_frame.ipa, "ʃ");

        let p_frame = dsp_to_articulation(0.10, 0.0, 0.1, 450.0, 1400.0, 0.10, 1000.0, 0.5);
        assert_eq!(p_frame.ipa, "p");

        let h_frame = dsp_to_articulation(0.10, 0.0, 0.1, 450.0, 1400.0, 0.05, 1200.0, 0.1);
        assert_eq!(h_frame.ipa, "h");

        let rest_frame = dsp_to_articulation(0.005, 0.0, 0.0, 450.0, 1400.0, 0.0, 0.0, 0.0);
        assert_eq!(rest_frame.ipa, "∅");
    }

    #[test]
    fn live_syllable_meter_and_track_analysis() {
        let mut meter = LiveSyllableMeter::new(1.35, 0.085);
        let mut sps = 0.0;
        for i in 0..60 {
            let t = (i as f64) * 0.03;
            let rms = if i % 4 == 0 { 0.25 } else { 0.02 };
            sps = meter.update(t, rms);
        }
        assert!(sps > 3.0, "sps={sps}");
        meter.reset();
        assert_eq!(meter.update(0.0, 0.0), 0.0);

        let sr = 44100u32;
        let dur = 1.5f64;
        let n = ((sr as f64) * dur) as usize;
        let tone: Vec<f32> = (0..n)
            .map(|i| (0.3 * (2.0 * PI * 210.0 * (i as f64) / (sr as f64)).sin()) as f32)
            .collect();

        let progress_vals = std::cell::RefCell::new(Vec::new());
        let analysis = analyze_audio_track(
            &tone,
            sr,
            12,
            42,
            false,
            Some(&|p| progress_vals.borrow_mut().push(p)),
        );
        assert!((analysis.duration_sec - dur).abs() < 0.05);
        let (rms_n, f0, v, _, _) = analysis.sample_at(0.75);
        assert!(rms_n > 0.5, "rms_n={rms_n}");
        assert!((f0 - 210.0).abs() < 5.0, "f0={f0}");
        assert!(v > 0.7, "v={v}");
        assert!(analysis.pitch_trail(1.0, 0.8, 90).len() > 5);
        assert_eq!(progress_vals.borrow().last().copied(), Some(1.0));

        // Empty TrackAnalysis edge cases + pure helpers
        let empty = analyze_audio_track(&[], sr, 12, 42, false, None);
        assert_eq!(empty.duration_sec, 0.0);
        assert_eq!(median3(3.0, 1.0, 2.0), 2.0);
        assert_eq!(percentile_sorted(&[1.0, 2.0, 3.0], 50.0), 2.0);
        assert_eq!(levinson_durbin(&[], 4), vec![1.0, 0.0, 0.0, 0.0, 0.0]);
    }
}
