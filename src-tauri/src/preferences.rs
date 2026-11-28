use std::fs;
use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::models::{theme_preset_by_name, AppPreferences, Project, Speaker};
use crate::phonetics::is_non_speaker_label;

fn sanitize_speakers(speakers: Vec<Speaker>) -> Vec<Speaker> {
    let mut out: Vec<Speaker> = speakers
        .into_iter()
        .filter(|s| !is_non_speaker_label(&s.name))
        .take(4)
        .collect();
    if out.is_empty() {
        out.push(Speaker::default());
    }
    out
}

/// Default persistent studio preferences path under `~/.config/ses-anatomisi/settings.json`.
pub fn default_prefs_path() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".config")
        .join("ses-anatomisi")
        .join("settings.json")
}

/// Load studio preferences from disk, migrating v1 payloads to v2 and falling back to defaults on errors.
pub fn load_preferences(path: Option<&Path>) -> AppPreferences {
    let target = path.map(PathBuf::from).unwrap_or_else(default_prefs_path);
    let raw_text = match fs::read_to_string(&target) {
        Ok(text) => text,
        Err(_) => return AppPreferences::default(),
    };
    let raw_val: Value = match serde_json::from_str(&raw_text) {
        Ok(val) => val,
        Err(_) => return AppPreferences::default(),
    };
    let Value::Object(mut obj) = raw_val else {
        return AppPreferences::default();
    };

    let ver = obj.get("version").and_then(Value::as_i64).unwrap_or(1);

    // Guard against negative dimensions or null collection/object fields before typed deserialization.
    if let Some(w) = obj.get("window_width").and_then(Value::as_i64) {
        obj.insert("window_width".to_string(), Value::from(w.max(900)));
    }
    if let Some(h) = obj.get("window_height").and_then(Value::as_i64) {
        obj.insert("window_height".to_string(), Value::from(h.max(620)));
    }
    if matches!(obj.get("render_options"), Some(Value::Null)) {
        obj.remove("render_options");
    }
    if matches!(obj.get("speakers"), Some(Value::Null)) {
        obj.remove("speakers");
    }

    let mut prefs: AppPreferences = match serde_json::from_value(Value::Object(obj)) {
        Ok(parsed) => parsed,
        Err(_) => return AppPreferences::default(),
    };

    if ver < 2 {
        // v1 -> v2 migration: LRCLIB runs automatically by default, Whisper stays manual until opted in
        prefs.auto_lrclib = true;
        prefs.auto_whisper = false;
    }
    prefs.version = 2;
    prefs.window_width = prefs.window_width.max(900);
    prefs.window_height = prefs.window_height.max(620);
    prefs.speakers = sanitize_speakers(prefs.speakers);
    prefs
}

/// Atomically persist studio preferences as pretty UTF-8 JSON via a `.tmp` sibling file.
pub fn save_preferences(prefs: &AppPreferences, path: Option<&Path>) -> Result<PathBuf, String> {
    let target = path.map(PathBuf::from).unwrap_or_else(default_prefs_path);
    if let Some(parent) = target.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Tercih klasörü oluşturulamadı: {e}"))?;
        }
    }

    let mut normalized = prefs.clone();
    normalized.version = 2;
    normalized.sync_offset_ms = (normalized.sync_offset_ms * 100.0).round() / 100.0;
    normalized.window_width = normalized.window_width.max(900);
    normalized.window_height = normalized.window_height.max(620);
    normalized.speakers = sanitize_speakers(normalized.speakers);

    let tmp = target.with_extension("tmp");
    let json = serde_json::to_string_pretty(&normalized)
        .map_err(|e| format!("Tercihler JSON serileştirilemedi: {e}"))?;
    fs::write(&tmp, json).map_err(|e| format!("Geçici tercih dosyası yazılamadı: {e}"))?;
    fs::rename(&tmp, &target).map_err(|e| format!("Tercih dosyası güncellenemedi: {e}"))?;
    Ok(target)
}

/// Apply persisted preferences onto a `Project` instance.
pub fn apply_preferences_to_project(
    prefs: &AppPreferences,
    project: &mut Project,
    include_speakers: bool,
) {
    project.render_options = prefs.render_options.clone();
    if let Some(preset) = theme_preset_by_name(&project.render_options.theme_name) {
        project.theme = preset;
    }
    project.whisper_model = prefs.whisper_model.clone();
    project.sync_offset_ms = prefs.sync_offset_ms;
    if include_speakers && !prefs.speakers.is_empty() {
        project.speakers = prefs.speakers.clone();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::RenderOptions;
    use tempfile::tempdir;

    #[test]
    fn default_prefs_path_ends_with_settings_json() {
        let p = default_prefs_path();
        assert!(p.ends_with(Path::new(".config/ses-anatomisi/settings.json")));
    }

    #[test]
    fn v1_to_v2_migration_and_clamping() {
        let dir = tempdir().unwrap();
        let prefs_path = dir.path().join("settings.json");

        // Missing file falls back to defaults
        assert_eq!(load_preferences(Some(&prefs_path)), AppPreferences::default());

        // v1 JSON with partial render_options, inverted flags, small window, empty speakers
        let v1_json = r#"{
            "version": 1,
            "render_options": {
                "aspect_ratio": "16:9",
                "fps": 60
            },
            "auto_lrclib": false,
            "auto_whisper": true,
            "whisper_model": "medium",
            "sync_offset_ms": -25.5,
            "speakers": [],
            "window_width": 640,
            "window_height": 400
        }"#;
        fs::write(&prefs_path, v1_json).unwrap();

        let migrated = load_preferences(Some(&prefs_path));
        assert_eq!(migrated.version, 2);
        assert!(migrated.auto_lrclib);
        assert!(!migrated.auto_whisper);
        assert_eq!(migrated.whisper_model, "medium");
        assert_eq!(migrated.sync_offset_ms, -25.5);
        assert_eq!(migrated.window_width, 900);
        assert_eq!(migrated.window_height, 620);
        assert_eq!(migrated.speakers, vec![Speaker::default()]);
        assert_eq!(migrated.render_options.aspect_ratio, "16:9");
        assert_eq!(migrated.render_options.fps, 60);
        assert_eq!(
            migrated.render_options.watermark,
            RenderOptions::default().watermark
        );
        assert!(migrated.render_options.show_sps_graph);

        // Corrupt JSON falls back gracefully to defaults
        fs::write(&prefs_path, "{not valid json").unwrap();
        assert_eq!(load_preferences(Some(&prefs_path)), AppPreferences::default());
    }

    #[test]
    fn save_and_load_atomic_roundtrip() {
        let dir = tempdir().unwrap();
        let prefs_path = dir.path().join("nested").join("settings.json");

        let prefs = AppPreferences {
            version: 2,
            render_options: RenderOptions {
                aspect_ratio: "1:1".to_string(),
                theme_name: "Neon Cyber".to_string(),
                fps: 60,
                show_ipa_badge: true,
                ..RenderOptions::default()
            },
            auto_lrclib: false,
            auto_whisper: true,
            whisper_model: "large-v3".to_string(),
            diction_model: "qwen3.5-2b".to_string(),
            language: "tr".to_string(),
            sync_offset_ms: 42.345,
            speakers: vec![
                Speaker::new("spk_1", "ALLAME", "#E86B43"),
                Speaker::new("spk_2", "LEŞKER", "#5BB4FF"),
            ],
            window_width: 1440,
            window_height: 920,
        };

        let saved_path = save_preferences(&prefs, Some(&prefs_path)).unwrap();
        assert_eq!(saved_path, prefs_path);
        assert!(prefs_path.exists());
        assert!(!prefs_path.with_extension("tmp").exists());

        let loaded = load_preferences(Some(&prefs_path));
        assert_eq!(loaded.version, 2);
        assert!(!loaded.auto_lrclib);
        assert!(loaded.auto_whisper);
        assert_eq!(loaded.whisper_model, "large-v3");
        assert_eq!(loaded.sync_offset_ms, 42.35);
        assert_eq!(loaded.speakers.len(), 2);
        assert_eq!(loaded.render_options.aspect_ratio, "1:1");
        assert_eq!(loaded.render_options.theme_name, "Neon Cyber");
        assert!(loaded.render_options.show_ipa_badge);
    }

    #[test]
    fn apply_preferences_to_project_updates_theme_and_speakers() {
        let prefs = AppPreferences {
            render_options: RenderOptions {
                theme_name: "Neon Cyber".to_string(),
                aspect_ratio: "16:9".to_string(),
                ..RenderOptions::default()
            },
            whisper_model: "medium".to_string(),
            sync_offset_ms: -12.5,
            speakers: vec![Speaker::new("spk_1", "CUSTOM", "#00F5D4")],
            ..AppPreferences::default()
        };

        let mut proj = Project::default();
        apply_preferences_to_project(&prefs, &mut proj, false);
        assert_eq!(proj.render_options.aspect_ratio, "16:9");
        assert_eq!(proj.theme.name, "Neon Cyber");
        assert_eq!(proj.theme.bg_color, "#05060D");
        assert_eq!(proj.whisper_model, "medium");
        assert_eq!(proj.sync_offset_ms, -12.5);
        assert_eq!(proj.speakers[0].name, "KONUŞMACI 1");

        apply_preferences_to_project(&prefs, &mut proj, true);
        assert_eq!(proj.speakers[0].name, "CUSTOM");
    }

    #[test]
    fn sanitize_speakers_strips_timestamps_and_caps_at_four() {
        let dir = tempdir().unwrap();
        let prefs_path = dir.path().join("settings.json");
        let polluted = r##"{
            "version": 2,
            "speakers": [
                { "id": "spk_1", "name": "00:04.43", "color": "#E86B43" },
                { "id": "spk_2", "name": "Nakarat", "color": "#5BB4FF" },
                { "id": "spk_3", "name": "ALLAME", "color": "#58E888" },
                { "id": "spk_4", "name": "HİDRA", "color": "#E879F9" },
                { "id": "spk_5", "name": "ŞEHİNŞAH", "color": "#E86B43" },
                { "id": "spk_6", "name": "CEZA", "color": "#5BB4FF" },
                { "id": "spk_7", "name": "SAGOPA", "color": "#58E888" }
            ]
        }"##;
        fs::write(&prefs_path, polluted).unwrap();
        let loaded = load_preferences(Some(&prefs_path));
        assert_eq!(loaded.speakers.len(), 4);
        assert_eq!(loaded.speakers[0].name, "ALLAME");
        assert_eq!(loaded.speakers[3].name, "CEZA");
    }
}
