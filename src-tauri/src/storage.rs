//! `%APPDATA%/Keyrium/save.json`: schema, load, and atomic save (tmp file + rename).

use std::fs;
use std::hash::{BuildHasher, RandomState};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use chrono::{DateTime, Local, NaiveDate, Utc};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Biome {
    ForestMoss,
    DesertTerrarium,
    TwilightBiolume,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum WindowMode {
    Desktop,
    Topmost,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Pos {
    pub x: i32,
    pub y: i32,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Jar {
    pub id: String,
    pub seed: u32,
    pub biome: Biome,
    pub energy: f64,
    pub started_at: DateTime<Utc>,
    pub last_active_at: DateTime<Utc>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    pub today_date: NaiveDate,
    pub today_keystrokes: u64,
    pub total_keystrokes: u64,
    pub completed_count: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ShelfJar {
    pub id: String,
    pub seed: u32,
    pub biome: Biome,
    pub total_energy: f64,
    pub completed_at: DateTime<Utc>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub scale: u32,
    pub opacity: f64,
    pub window_mode: WindowMode,
    pub position_locked: bool,
    pub window_pos: Option<Pos>,
    pub time_tint_enabled: bool,
    pub auto_start: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            scale: 3,
            opacity: 1.0,
            window_mode: WindowMode::Desktop,
            position_locked: true,
            window_pos: None,
            time_tint_enabled: true,
            auto_start: false,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SaveData {
    pub version: String,
    pub active_jar: Jar,
    pub stats: Stats,
    pub unlocked_biomes: Vec<Biome>,
    pub shelf: Vec<ShelfJar>,
    pub settings: Settings,
}

impl SaveData {
    pub fn new(now: DateTime<Utc>) -> Self {
        Self {
            version: "1.0.0".into(),
            active_jar: new_jar(Biome::ForestMoss, &[], now),
            stats: Stats {
                today_date: now.with_timezone(&Local).date_naive(),
                today_keystrokes: 0,
                total_keystrokes: 0,
                completed_count: 0,
            },
            unlocked_biomes: vec![Biome::ForestMoss],
            shelf: Vec::new(),
            settings: Settings::default(),
        }
    }
}

/// Fresh jar with a random seed; id is `jar-YYYYMMDD-NN`, numbered after same-day shelf jars.
pub fn new_jar(biome: Biome, shelf: &[ShelfJar], now: DateTime<Utc>) -> Jar {
    let prefix = format!("jar-{}-", now.with_timezone(&Local).format("%Y%m%d"));
    let n = shelf.iter().filter(|j| j.id.starts_with(&prefix)).count() + 1;
    Jar {
        id: format!("{prefix}{n:02}"),
        seed: RandomState::new().hash_one(now.timestamp_nanos_opt()) as u32,
        biome,
        energy: 0.0,
        started_at: now,
        last_active_at: now,
    }
}

pub fn default_path() -> io::Result<PathBuf> {
    let appdata = std::env::var_os("APPDATA")
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "APPDATA is not set"))?;
    Ok(PathBuf::from(appdata).join("Keyrium").join("save.json"))
}

/// Missing file → new save. Unparseable file → moved aside to `save.json.corrupt`, new save.
/// Any other read error is returned so we never overwrite a save we could not read.
pub fn load(path: &Path, now: DateTime<Utc>) -> io::Result<SaveData> {
    match fs::read_to_string(path) {
        Ok(text) => match serde_json::from_str(&text) {
            Ok(data) => Ok(data),
            Err(e) => {
                eprintln!("[keyrium] save.json is unreadable ({e}); keeping it as save.json.corrupt");
                fs::rename(path, path.with_extension("json.corrupt"))?;
                Ok(SaveData::new(now))
            }
        },
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(SaveData::new(now)),
        Err(e) => Err(e),
    }
}

pub fn save(path: &Path, data: &SaveData) -> io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("json.tmp");
    let mut file = fs::File::create(&tmp)?;
    file.write_all(serde_json::to_string_pretty(data)?.as_bytes())?;
    file.sync_all()?;
    drop(file);
    fs::rename(&tmp, path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_and_corrupt_recovery() {
        let dir = std::env::temp_dir().join(format!("keyrium-test-{}", std::process::id()));
        let path = dir.join("save.json");
        let now = Utc::now();

        assert_eq!(load(&path, now).unwrap().stats.total_keystrokes, 0);

        let mut data = SaveData::new(now);
        data.active_jar.energy = 8350.5;
        data.settings.window_pos = Some(Pos { x: 1608, y: 680 });
        save(&path, &data).unwrap();
        assert_eq!(load(&path, now).unwrap(), data);
        assert!(!path.with_extension("json.tmp").exists());

        fs::write(&path, "{ not json").unwrap();
        assert_eq!(load(&path, now).unwrap().active_jar.energy, 0.0);
        assert!(path.with_extension("json.corrupt").exists());

        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn reads_documented_schema() {
        let json = r#"{"version":"1.0.0","activeJar":{"id":"jar-20261203-01","seed":384920174,
            "biome":"forest_moss","energy":8350.5,"startedAt":"2026-12-01T09:15:00Z",
            "lastActiveAt":"2026-12-03T14:55:00Z"},"stats":{"todayDate":"2026-12-03",
            "todayKeystrokes":1420,"totalKeystrokes":42150,"completedCount":1},
            "unlockedBiomes":["forest_moss","desert_terrarium"],"shelf":[],
            "settings":{"scale":3,"windowMode":"desktop","windowPos":{"x":1608,"y":680}}}"#;
        let data: SaveData = serde_json::from_str(json).unwrap();
        assert_eq!(data.active_jar.biome, Biome::ForestMoss);
        assert!(data.settings.position_locked);
    }
}
