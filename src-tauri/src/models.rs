use serde::{Deserialize, Deserializer, Serialize};
use std::fs;
use std::path::Path;

pub fn null_as_empty_string<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: Deserializer<'de>,
{
    Ok(Option::<String>::deserialize(deserializer)?.unwrap_or_default())
}

pub fn null_as_zero_f64<'de, D>(deserializer: D) -> Result<f64, D::Error>
where
    D: Deserializer<'de>,
{
    Ok(Option::<f64>::deserialize(deserializer)?.unwrap_or(0.0))
}

pub fn null_as_false<'de, D>(deserializer: D) -> Result<bool, D::Error>
where
    D: Deserializer<'de>,
{
    Ok(Option::<bool>::deserialize(deserializer)?.unwrap_or(false))
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct ArticulatoryFrame {
    pub jaw_open: f32,
    pub lip_close: f32,
    pub lip_round: f32,
    pub lip_dental: f32,
    pub tongue_tip_x: f32,
    pub tongue_tip_y: f32,
    pub tongue_blade_y: f32,
    pub tongue_body_x: f32,
    pub tongue_body_y: f32,
    pub velum_open: f32,
    pub voicing: f32,
    pub constriction: f32,
    pub constriction_place: f32,
    pub energy: f32,

    pub ipa: String,
    pub turkish_char: String,
    pub manner_label: String,
    pub place_label: String,
    pub f1_hz: f32,
    pub f2_hz: f32,
}

impl Default for ArticulatoryFrame {
    fn default() -> Self {
        Self {
            jaw_open: 0.08,
            lip_close: 0.15,
            lip_round: 0.05,
            lip_dental: 0.0,
            tongue_tip_x: 0.45,
            tongue_tip_y: 0.20,
            tongue_blade_y: 0.25,
            tongue_body_x: 0.48,
            tongue_body_y: 0.30,
            velum_open: 0.0,
            voicing: 0.0,
            constriction: 0.05,
            constriction_place: 0.35,
            energy: 0.0,
            ipa: "∅".to_string(),
            turkish_char: String::new(),
            manner_label: "Dinlenme".to_string(),
            place_label: "Nötr".to_string(),
            f1_hz: 450.0,
            f2_hz: 1400.0,
        }
    }
}

impl ArticulatoryFrame {
    pub fn lerp(&self, target: &Self, alpha: f32) -> Self {
        let t = alpha.clamp(0.0, 1.0);
        let inv = 1.0 - t;
        let chosen = if t >= 0.5 { target } else { self };
        Self {
            jaw_open: self.jaw_open * inv + target.jaw_open * t,
            lip_close: self.lip_close * inv + target.lip_close * t,
            lip_round: self.lip_round * inv + target.lip_round * t,
            lip_dental: self.lip_dental * inv + target.lip_dental * t,
            tongue_tip_x: self.tongue_tip_x * inv + target.tongue_tip_x * t,
            tongue_tip_y: self.tongue_tip_y * inv + target.tongue_tip_y * t,
            tongue_blade_y: self.tongue_blade_y * inv + target.tongue_blade_y * t,
            tongue_body_x: self.tongue_body_x * inv + target.tongue_body_x * t,
            tongue_body_y: self.tongue_body_y * inv + target.tongue_body_y * t,
            velum_open: self.velum_open * inv + target.velum_open * t,
            voicing: self.voicing * inv + target.voicing * t,
            constriction: self.constriction * inv + target.constriction * t,
            constriction_place: self.constriction_place * inv + target.constriction_place * t,
            energy: self.energy * inv + target.energy * t,
            ipa: chosen.ipa.clone(),
            turkish_char: chosen.turkish_char.clone(),
            manner_label: chosen.manner_label.clone(),
            place_label: chosen.place_label.clone(),
            f1_hz: self.f1_hz * inv + target.f1_hz * t,
            f2_hz: self.f2_hz * inv + target.f2_hz * t,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Speaker {
    pub id: String,
    pub name: String,
    pub color: String,
}

impl Default for Speaker {
    fn default() -> Self {
        Self {
            id: "spk_1".to_string(),
            name: "KONUŞMACI 1".to_string(),
            color: "#E86B43".to_string(),
        }
    }
}

impl Speaker {
    pub fn new(id: impl Into<String>, name: impl Into<String>, color: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            name: name.into(),
            color: color.into(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct WordEvent {
    pub text: String,
    pub display_text: String,
    pub start: f64,
    pub end: f64,
    pub speaker_id: String,
    pub line_index: usize,
}

impl Default for WordEvent {
    fn default() -> Self {
        Self {
            text: String::new(),
            display_text: String::new(),
            start: 0.0,
            end: 0.25,
            speaker_id: "spk_1".to_string(),
            line_index: 0,
        }
    }
}

impl WordEvent {
    pub fn new(
        text: impl Into<String>,
        display_text: impl Into<String>,
        start: f64,
        end: f64,
        speaker_id: impl Into<String>,
        line_index: usize,
    ) -> Self {
        Self {
            text: text.into(),
            display_text: display_text.into(),
            start,
            end,
            speaker_id: speaker_id.into(),
            line_index,
        }
    }

    pub fn effective_display(&self) -> &str {
        if self.display_text.is_empty() {
            &self.text
        } else {
            &self.display_text
        }
    }

    pub fn duration(&self) -> f64 {
        (self.end - self.start).max(0.01)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct ThemeConfig {
    pub name: String,
    pub bg_color: String,
    pub stage_border: String,
    pub skull_stroke: String,
    pub inactive_stroke: String,
    pub glottis_color: String,
    pub melody_color: String,
    pub melody_glow: String,
    pub velum_glow: String,
    pub watermark_color: String,
    pub title_color: String,
    pub lyrics_spoken: String,
    pub lyrics_upcoming: String,
    pub sps_low: String,
    pub sps_mid: String,
    pub sps_high: String,
    pub speaker_palette: Vec<String>,
}

impl Default for ThemeConfig {
    fn default() -> Self {
        Self {
            name: "Ses Anatomisi Classic".to_string(),
            bg_color: "#050507".to_string(),
            stage_border: "#262833".to_string(),
            skull_stroke: "#C78E78".to_string(),
            inactive_stroke: "#384252".to_string(),
            glottis_color: "#58E888".to_string(),
            melody_color: "#78C2FF".to_string(),
            melody_glow: "#3B82F6".to_string(),
            velum_glow: "#F59E0B".to_string(),
            watermark_color: "#A0A3B1".to_string(),
            title_color: "#FFFFFF".to_string(),
            lyrics_spoken: "#F4F4F7".to_string(),
            lyrics_upcoming: "#4D505C".to_string(),
            sps_low: "#EAB308".to_string(),
            sps_mid: "#F97316".to_string(),
            sps_high: "#EF4444".to_string(),
            speaker_palette: vec![
                "#E86B43".to_string(),
                "#5BB4FF".to_string(),
                "#58E888".to_string(),
                "#E879F9".to_string(),
            ],
        }
    }
}

pub fn theme_preset_by_name(name: &str) -> Option<ThemeConfig> {
    theme_presets().into_iter().find(|t| t.name == name)
}

pub fn theme_presets() -> Vec<ThemeConfig> {
    vec![
        ThemeConfig::default(),
        ThemeConfig {
            name: "Neon Cyber".to_string(),
            bg_color: "#05060D".to_string(),
            stage_border: "#1F2B48".to_string(),
            skull_stroke: "#7EE7FF".to_string(),
            inactive_stroke: "#2D3A58".to_string(),
            glottis_color: "#38F8B8".to_string(),
            melody_color: "#FF4DFF".to_string(),
            melody_glow: "#C026D3".to_string(),
            velum_glow: "#22D3EE".to_string(),
            watermark_color: "#8CA4D4".to_string(),
            title_color: "#F8FAFC".to_string(),
            lyrics_spoken: "#F8FAFC".to_string(),
            lyrics_upcoming: "#465272".to_string(),
            sps_low: "#22D3EE".to_string(),
            sps_mid: "#A855F7".to_string(),
            sps_high: "#F43F5E".to_string(),
            speaker_palette: vec![
                "#00F5D4".to_string(),
                "#FF4DFF".to_string(),
                "#FEE440".to_string(),
                "#4EA8DE".to_string(),
            ],
        },
        ThemeConfig {
            name: "Medical Blueprint".to_string(),
            bg_color: "#071322".to_string(),
            stage_border: "#1E3A5F".to_string(),
            skull_stroke: "#8CC8FF".to_string(),
            inactive_stroke: "#284A70".to_string(),
            glottis_color: "#4ADE80".to_string(),
            melody_color: "#38BDF8".to_string(),
            melody_glow: "#0284C7".to_string(),
            velum_glow: "#FBBF24".to_string(),
            watermark_color: "#7DA2C8".to_string(),
            title_color: "#E2F1FF".to_string(),
            lyrics_spoken: "#FFFFFF".to_string(),
            lyrics_upcoming: "#4C6F94".to_string(),
            sps_low: "#38BDF8".to_string(),
            sps_mid: "#FBBF24".to_string(),
            sps_high: "#FB7185".to_string(),
            speaker_palette: vec![
                "#60A5FA".to_string(),
                "#FBBF24".to_string(),
                "#34D399".to_string(),
                "#F472B6".to_string(),
            ],
        },
        ThemeConfig {
            name: "Crimson Studio".to_string(),
            bg_color: "#090406".to_string(),
            stage_border: "#361B24".to_string(),
            skull_stroke: "#E08A8A".to_string(),
            inactive_stroke: "#4D2B34".to_string(),
            glottis_color: "#FB923C".to_string(),
            melody_color: "#FDE047".to_string(),
            melody_glow: "#EAB308".to_string(),
            velum_glow: "#F87171".to_string(),
            watermark_color: "#B38A92".to_string(),
            title_color: "#FFF5F5".to_string(),
            lyrics_spoken: "#FFF1F2".to_string(),
            lyrics_upcoming: "#61424A".to_string(),
            sps_low: "#FCD34D".to_string(),
            sps_mid: "#FB923C".to_string(),
            sps_high: "#EF4444".to_string(),
            speaker_palette: vec![
                "#FB7185".to_string(),
                "#FBBF24".to_string(),
                "#38BDF8".to_string(),
                "#C084FC".to_string(),
            ],
        },
    ]
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct RenderOptions {
    pub aspect_ratio: String,
    pub watermark: String,
    pub fps: u32,
    pub show_airflow_particles: bool,
    pub show_ipa_badge: bool,
    pub show_formant_chart: bool,
    pub show_waveform_bar: bool,
    pub show_sps_graph: bool,
    pub show_watermark: bool,
    pub show_instagram_icon: bool,
    pub theme_name: String,
}

impl Default for RenderOptions {
    fn default() -> Self {
        Self {
            aspect_ratio: "9:16".to_string(),
            watermark: "@sesanatomisi".to_string(),
            fps: 30,
            show_airflow_particles: false,
            show_ipa_badge: false,
            show_formant_chart: false,
            show_waveform_bar: false,
            show_sps_graph: true,
            show_watermark: true,
            show_instagram_icon: true,
            theme_name: "Ses Anatomisi Classic".to_string(),
        }
    }
}

impl RenderOptions {
    pub fn resolution_for_ratio(&self) -> (u32, u32) {
        match self.aspect_ratio.as_str() {
            "4:5" => (1080, 1350),
            "16:9" => (1920, 1080),
            "1:1" => (1080, 1080),
            _ => (1080, 1920),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Project {
    pub version: u32,
    pub title: String,
    pub subtitle: String,
    pub audio_path: String,
    pub youtube_url: String,
    pub lyrics_raw: String,
    pub speakers: Vec<Speaker>,
    pub words: Vec<WordEvent>,
    pub theme: ThemeConfig,
    pub render_options: RenderOptions,
    pub duration_sec: f64,
    pub sync_offset_ms: f64,
    pub whisper_model: String,
    pub diction_model: String,
    pub language: String,
}

impl Default for Project {
    fn default() -> Self {
        Self {
            version: 1,
            title: "SES ANATOMİSİ".to_string(),
            subtitle: "Vokal Trakt Analizi".to_string(),
            audio_path: String::new(),
            youtube_url: String::new(),
            lyrics_raw: String::new(),
            speakers: vec![Speaker::default()],
            words: Vec::new(),
            theme: ThemeConfig::default(),
            render_options: RenderOptions::default(),
            duration_sec: 0.0,
            sync_offset_ms: 0.0,
            whisper_model: "small".to_string(),
            diction_model: "qwen3.5-2b".to_string(),
            language: "tr".to_string(),
        }
    }
}

impl Project {
    pub fn speaker_by_id(&self, speaker_id: &str) -> Speaker {
        self.speakers
            .iter()
            .find(|s| s.id == speaker_id)
            .cloned()
            .or_else(|| self.speakers.first().cloned())
            .unwrap_or_else(|| Speaker::new("spk_1", "KONUŞMACI", "#E86B43"))
    }

    pub fn normalized(&self) -> Self {
        let mut out = self.clone();
        out.version = 1;
        if out.speakers.is_empty() {
            out.speakers = vec![Speaker::default()];
        }
        for w in &mut out.words {
            w.start = (w.start * 10000.0).round() / 10000.0;
            w.end = (w.end * 10000.0).round() / 10000.0;
        }
        out.duration_sec = (out.duration_sec * 10000.0).round() / 10000.0;
        out.sync_offset_ms = (out.sync_offset_ms * 100.0).round() / 100.0;
        out
    }

    pub fn save(&self, path: &Path) -> Result<String, String> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("Klasör oluşturulamadı: {e}"))?;
        }
        let json = serde_json::to_string_pretty(&self.normalized())
            .map_err(|e| format!("Proje JSON serileştirme hatası: {e}"))?;
        fs::write(path, json).map_err(|e| format!("Proje dosyası yazılamadı: {e}"))?;
        Ok(path.to_string_lossy().to_string())
    }

    pub fn load(path: &Path) -> Result<Self, String> {
        let raw = fs::read_to_string(path).map_err(|e| format!("Proje okunamadı: {e}"))?;
        let mut proj: Project =
            serde_json::from_str(&raw).map_err(|e| format!("Proje JSON ayrıştırma hatası: {e}"))?;
        if proj.speakers.is_empty() {
            proj.speakers = vec![Speaker::default()];
        }
        if let Some(preset) = theme_preset_by_name(&proj.theme.name) {
            if proj.theme.bg_color.is_empty() {
                proj.theme = preset;
            }
        }
        Ok(proj)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct AppPreferences {
    pub version: u32,
    pub render_options: RenderOptions,
    pub auto_lrclib: bool,
    pub auto_whisper: bool,
    pub whisper_model: String,
    pub diction_model: String,
    pub language: String,
    pub sync_offset_ms: f64,
    pub speakers: Vec<Speaker>,
    pub window_width: u32,
    pub window_height: u32,
}

impl Default for AppPreferences {
    fn default() -> Self {
        Self {
            version: 2,
            render_options: RenderOptions::default(),
            auto_lrclib: true,
            auto_whisper: false,
            whisper_model: "small".to_string(),
            diction_model: "qwen3.5-2b".to_string(),
            language: "tr".to_string(),
            sync_offset_ms: 0.0,
            speakers: vec![Speaker::default()],
            window_width: 1380,
            window_height: 880,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TrackAnalysis {
    pub sr: u32,
    pub duration_sec: f64,
    pub hop_sec: f64,
    pub times: Vec<f32>,
    pub rms: Vec<f32>,
    pub rms_norm: Vec<f32>,
    pub f0_hz: Vec<f32>,
    pub voicing: Vec<f32>,
    pub f1_hz: Vec<f32>,
    pub f2_hz: Vec<f32>,
    pub zcr: Vec<f32>,
    pub centroid: Vec<f32>,
    pub onset_env: Vec<f32>,
    pub waveform_min: Vec<f32>,
    pub waveform_max: Vec<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct AudioMetadata {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_sec: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct LrcFetchResult {
    pub track_name: String,
    pub artist_name: String,
    pub duration_sec: f64,
    pub synced_lrc: String,
    pub plain_lyrics: String,
    pub words: Vec<WordEvent>,
    pub has_synced_timings: bool,
    pub album_name: String,
    pub instrumental: bool,
    pub track_id: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct LrcSearchCandidate {
    pub id: i64,
    #[serde(deserialize_with = "null_as_empty_string")]
    pub track_name: String,
    #[serde(deserialize_with = "null_as_empty_string")]
    pub artist_name: String,
    #[serde(deserialize_with = "null_as_empty_string")]
    pub album_name: String,
    #[serde(deserialize_with = "null_as_zero_f64")]
    pub duration: f64,
    #[serde(deserialize_with = "null_as_false")]
    pub instrumental: bool,
    #[serde(deserialize_with = "null_as_empty_string")]
    pub synced_lyrics: String,
    #[serde(deserialize_with = "null_as_empty_string")]
    pub plain_lyrics: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct YouTubeSearchResult {
    pub video_id: String,
    pub title: String,
    pub channel: String,
    pub duration_sec: f64,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct YouTubeDownloadResult {
    pub video_id: String,
    pub title: String,
    pub artist: String,
    pub channel: String,
    pub duration_sec: f64,
    pub audio_path: String,
    pub caption_path: Option<String>,
    pub webpage_url: String,
    pub words: Vec<WordEvent>,
    pub raw_duration_sec: f64,
    pub has_synced_lyrics: bool,
    pub lyrics_source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct MicFramePayload {
    pub frame: ArticulatoryFrame,
    pub f0_hz: f32,
    pub sps: f32,
    pub vu_level: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct ImportedLyricsResult {
    pub is_lrc: bool,
    pub words: Vec<WordEvent>,
    pub speakers: Vec<Speaker>,
    pub lyrics_raw: String,
    pub suggested_title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct ParsedLyricsResult {
    pub words: Vec<WordEvent>,
    pub speakers: Vec<Speaker>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn project_serialization_roundtrip() {
        let dir = tempdir().unwrap();
        let out_file = dir.path().join("demo.sesproj");
        let proj = Project {
            title: "DELÜ TEST".to_string(),
            audio_path: "/tmp/test.wav".to_string(),
            lyrics_raw: "[ALLAME]\nTara beni".to_string(),
            speakers: vec![
                Speaker::new("spk_1", "ALLAME", "#E86B43"),
                Speaker::new("spk_2", "LEŞKER", "#5BB4FF"),
            ],
            words: vec![WordEvent::new("pezevenk", "P******K", 0.2, 0.7, "spk_1", 0)],
            duration_sec: 2.0,
            sync_offset_ms: -30.0,
            whisper_model: "medium".to_string(),
            ..Project::default()
        };
        proj.save(&out_file).unwrap();
        let loaded = Project::load(&out_file).unwrap();
        assert_eq!(loaded.title, "DELÜ TEST");
        assert_eq!(loaded.speakers.len(), 2);
        assert_eq!(loaded.words[0].effective_display(), "P******K");
        assert_eq!(loaded.sync_offset_ms, -30.0);
        assert_eq!(loaded.whisper_model, "medium");
    }
}
