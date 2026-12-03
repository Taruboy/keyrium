//! Turns 100ms input counts into energy, Flow state and daily stats, and owns save timing.

use std::path::PathBuf;
use std::time::{Duration, Instant};

use chrono::{DateTime, NaiveDate, Utc};
use serde::Serialize;

use crate::input_hook::Counts;
use crate::storage::{self, Biome, SaveData, ShelfJar};

const TICKS_PER_SECOND: usize = 10;
const FLOW_WINDOW_TICKS: usize = 10 * TICKS_PER_SECOND;
const FLOW_ENTER_KEYSTROKES: u32 = 25;
const FLOW_EXIT_IDLE_TICKS: u32 = 5 * TICKS_PER_SECOND as u32;
const FLOW_BONUS: f64 = 1.5;
const SAVE_DEBOUNCE: Duration = Duration::from_secs(60);
const DORMANT_AFTER_HOURS: i64 = 48;
const WAKE_KEYSTROKES: u32 = 20;
const MAX_DUST: u32 = 15;

pub const JAR_ENERGY: f64 = 30_000.0;
/// Unlock order: the n-th completed jar unlocks the (n+1)-th biome.
const BIOME_ORDER: [Biome; 3] = [Biome::ForestMoss, Biome::DesertTerrarium, Biome::TwilightBiolume];

fn unlock_for(unlocked: &mut Vec<Biome>, completed: u32) {
    let n = (completed as usize + 1).min(BIOME_ORDER.len());
    for b in &BIOME_ORDER[..n] {
        if !unlocked.contains(b) {
            unlocked.push(*b);
        }
    }
}

pub fn energy_gain(c: &Counts, flow: bool) -> f64 {
    let base = c.normal as f64 + c.enter as f64 * 2.0 + c.clicks as f64 * 0.5;
    if flow { base * FLOW_BONUS } else { base }
}

/// Flow: 25+ keystrokes within the last 10s enters; 5s without a keystroke leaves.
#[derive(Debug)]
pub struct Flow {
    ring: [u32; FLOW_WINDOW_TICKS],
    idx: usize,
    idle_ticks: u32,
    pub active: bool,
}

impl Flow {
    pub fn new() -> Self {
        Self { ring: [0; FLOW_WINDOW_TICKS], idx: 0, idle_ticks: 0, active: false }
    }

    pub fn tick(&mut self, keystrokes: u32) -> bool {
        self.ring[self.idx] = keystrokes;
        self.idx = (self.idx + 1) % FLOW_WINDOW_TICKS;
        self.idle_ticks = if keystrokes > 0 { 0 } else { self.idle_ticks.saturating_add(1) };
        self.active = if self.active {
            self.idle_ticks < FLOW_EXIT_IDLE_TICKS
        } else {
            keystrokes > 0 && self.ring.iter().sum::<u32>() >= FLOW_ENTER_KEYSTROKES
        };
        self.active
    }
}

/// Payload of the `input-batch` event.
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Batch {
    pub normal: u32,
    pub enter: u32,
    pub backspace: u32,
    pub clicks: u32,
    pub wheel_delta: i32,
    pub is_flow: bool,
    pub total_energy: f64,
    pub today_keystrokes: u64,
    pub dust: u32,
}

pub struct Engine {
    pub save: SaveData,
    path: PathBuf,
    flow: Flow,
    /// Keystrokes still needed to shake off dormancy dust (0 = awake).
    wake_left: u32,
    dirty: bool,
    last_saved: Instant,
}

impl Engine {
    /// Dormancy is decided once at startup: 48h+ since the last input means a dusty jar.
    pub fn new(save: SaveData, path: PathBuf, now: DateTime<Utc>) -> Self {
        let idle = now - save.active_jar.last_active_at;
        let wake_left = if idle.num_hours() >= DORMANT_AFTER_HOURS { WAKE_KEYSTROKES } else { 0 };
        Self { save, path, flow: Flow::new(), wake_left, dirty: false, last_saved: Instant::now() }
    }

    /// Dust pixels on the glass: 15 when dormant, shaken off evenly over 20 keystrokes.
    pub fn dust(&self) -> u32 {
        (MAX_DUST * self.wake_left).div_ceil(WAKE_KEYSTROKES)
    }

    /// Applies one tick of input. Returns a batch when there was input or Flow changed.
    pub fn apply(&mut self, c: &Counts, now: DateTime<Utc>, today: NaiveDate) -> Option<Batch> {
        let stats = &mut self.save.stats;
        if stats.today_date != today {
            stats.today_date = today;
            stats.today_keystrokes = 0;
            self.dirty = true;
        }

        let was_flow = self.flow.active;
        let flow = self.flow.tick(c.keystrokes());
        if c.is_empty() && flow == was_flow {
            return None;
        }
        if !c.is_empty() {
            let jar = &mut self.save.active_jar;
            let before = jar.energy;
            jar.energy += energy_gain(c, flow);
            jar.last_active_at = now;
            if before < JAR_ENERGY && jar.energy >= JAR_ENERGY {
                stats.completed_count += 1;
                unlock_for(&mut self.save.unlocked_biomes, stats.completed_count);
            }
            stats.today_keystrokes += c.keystrokes() as u64;
            stats.total_keystrokes += c.keystrokes() as u64;
            self.wake_left = self.wake_left.saturating_sub(c.keystrokes());
            self.dirty = true;
        }
        Some(Batch {
            normal: c.normal,
            enter: c.enter,
            backspace: c.erase,
            clicks: c.clicks,
            wheel_delta: c.wheel_up as i32 - c.wheel_down as i32,
            is_flow: flow,
            total_energy: self.save.active_jar.energy,
            today_keystrokes: stats.today_keystrokes,
            dust: self.dust(),
        })
    }

    pub fn mark_dirty(&mut self) {
        self.dirty = true;
    }

    pub fn can_archive(&self) -> bool {
        self.save.active_jar.energy >= JAR_ENERGY
    }

    /// Moves a completed jar to the shelf and starts a fresh one with the same biome.
    pub fn archive(&mut self, now: DateTime<Utc>) -> bool {
        if !self.can_archive() {
            return false;
        }
        let jar = self.save.active_jar.clone();
        self.save.shelf.push(ShelfJar {
            id: jar.id,
            seed: jar.seed,
            biome: jar.biome,
            total_energy: jar.energy,
            completed_at: now,
        });
        self.save.active_jar = storage::new_jar(jar.biome, &self.save.shelf, now);
        self.wake_left = 0;
        self.dirty = true;
        self.save_now();
        true
    }

    /// Switches the growing jar's biome; seed and energy stay, so switching back restores its look.
    pub fn set_biome(&mut self, biome: Biome) -> bool {
        if !self.save.unlocked_biomes.contains(&biome) {
            return false;
        }
        self.save.active_jar.biome = biome;
        self.dirty = true;
        true
    }

    /// Wipes jars, shelf and stats; window and display settings are kept.
    pub fn reset(&mut self, now: DateTime<Utc>) {
        let settings = self.save.settings.clone();
        self.save = SaveData::new(now);
        self.save.settings = settings;
        self.flow = Flow::new();
        self.wake_left = 0;
        self.dirty = true;
        self.save_now();
    }

    pub fn save_if_due(&mut self) {
        if self.dirty && self.last_saved.elapsed() >= SAVE_DEBOUNCE {
            self.save_now();
        }
    }

    pub fn save_now(&mut self) {
        if !self.dirty {
            return;
        }
        match storage::save(&self.path, &self.save) {
            Ok(()) => self.dirty = false,
            Err(e) => eprintln!("[keyrium] save failed: {e}"),
        }
        self.last_saved = Instant::now();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn keys(n: u32) -> Counts {
        Counts { normal: n, ..Default::default() }
    }

    #[test]
    fn energy_weights_and_flow_bonus() {
        let c = Counts { normal: 4, enter: 1, erase: 3, clicks: 2, ..Default::default() };
        assert_eq!(energy_gain(&c, false), 7.0);
        assert_eq!(energy_gain(&c, true), 10.5);
    }

    #[test]
    fn flow_enters_at_25_in_10s_and_leaves_after_5s_idle() {
        let mut f = Flow::new();
        for _ in 0..24 {
            assert!(!f.tick(1));
        }
        assert!(f.tick(1));
        for _ in 0..49 {
            assert!(f.tick(0));
        }
        assert!(!f.tick(0));

        // 24 keystrokes spread so the oldest leaves the 10s window: never enters.
        let mut slow = Flow::new();
        for _ in 0..30 {
            slow.tick(1);
            for _ in 0..4 {
                slow.tick(0);
            }
        }
        assert!(!slow.active);
    }

    #[test]
    fn daily_reset_and_batch_contents() {
        let now = Utc::now();
        let mut e = Engine::new(SaveData::new(now), std::env::temp_dir().join("unused.json"), now);
        let day1 = e.save.stats.today_date;
        let day2 = day1.succ_opt().unwrap();

        let b = e.apply(&Counts { enter: 1, wheel_down: 2, ..keys(3) }, now, day1).unwrap();
        assert_eq!((b.today_keystrokes, b.wheel_delta, b.total_energy), (4, -2, 5.0));
        assert_eq!(e.apply(&Counts::default(), now, day1), None);

        let b = e.apply(&keys(1), now, day2).unwrap();
        assert_eq!(b.today_keystrokes, 1);
        assert_eq!(e.save.stats.total_keystrokes, 5);
    }

    #[test]
    fn completion_unlocks_next_biome_and_archive_starts_new_jar() {
        let now = Utc::now();
        let path = std::env::temp_dir().join(format!("keyrium-archive-{}.json", std::process::id()));
        let mut e = Engine::new(SaveData::new(now), path.clone(), now);
        let day = e.save.stats.today_date;
        assert!(!e.set_biome(Biome::DesertTerrarium));
        assert!(!e.archive(now));

        e.save.active_jar.energy = JAR_ENERGY - 1.0;
        e.apply(&keys(1), now, day);
        assert_eq!(e.save.stats.completed_count, 1);
        assert_eq!(e.save.unlocked_biomes, vec![Biome::ForestMoss, Biome::DesertTerrarium]);
        e.apply(&keys(1), now, day); // already complete: no double count
        assert_eq!(e.save.stats.completed_count, 1);

        let old = e.save.active_jar.clone();
        assert!(e.archive(now));
        assert_eq!(e.save.shelf.len(), 1);
        assert_eq!((e.save.shelf[0].seed, e.save.shelf[0].biome), (old.seed, old.biome));
        assert_eq!(e.save.active_jar.energy, 0.0);
        assert_ne!(e.save.active_jar.id, old.id);

        assert!(e.set_biome(Biome::DesertTerrarium));
        e.reset(now);
        assert_eq!((e.save.shelf.len(), e.save.unlocked_biomes.len()), (0, 1));
        std::fs::remove_file(path).ok();
    }

    #[test]
    fn dormancy_dust_shakes_off_over_20_keystrokes() {
        let now = Utc::now();
        let path = std::env::temp_dir().join("unused.json");
        let mut save = SaveData::new(now);
        save.active_jar.last_active_at = now - chrono::Duration::hours(47);
        assert_eq!(Engine::new(save.clone(), path.clone(), now).dust(), 0);

        save.active_jar.last_active_at = now - chrono::Duration::hours(48);
        let mut e = Engine::new(save, path, now);
        assert_eq!(e.dust(), 15);
        let day = e.save.stats.today_date;
        assert_eq!(e.apply(&keys(10), now, day).unwrap().dust, 8);
        assert_eq!(e.apply(&keys(10), now, day).unwrap().dust, 0);
    }
}
