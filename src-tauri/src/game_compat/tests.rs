use super::*;
use std::{cell::RefCell, rc::Rc};

fn profile() -> Profile {
    Profile {
        exe: "zomboid64.exe".into(),
        name: "Example".into(),
        apps: vec!["zomboid32.exe".into(), "zomboid64.exe".into()],
        effective: Mode::Auto,
        original: None,
    }
}

#[derive(Clone)]
struct Fake {
    profile: Rc<RefCell<Profile>>,
    writes: Rc<RefCell<Vec<Option<Mode>>>>,
    ignore: bool,
    file: PathBuf,
}

impl Fake {
    fn new() -> Self {
        let file = std::env::temp_dir()
            .join(format!("crypto-top-games-{:032x}", rand::random::<u128>()))
            .join("games.json");
        Self {
            profile: Rc::new(RefCell::new(profile())),
            writes: Default::default(),
            ignore: false,
            file,
        }
    }
    fn list(&self, active: bool) -> Vec<Game> {
        let running = if active { vec![profile().exe] } else { vec![] };
        scan(self, &running, &read_records(&self.file).unwrap())
    }
    fn change(&self, game: &Game, action: Action) -> Result<String, String> {
        apply(&self.file, game, action, &[profile().exe], || {
            Ok(self.clone())
        })
    }
}
impl Drop for Fake {
    fn drop(&mut self) {
        if Rc::strong_count(&self.profile) == 1 {
            let _ = fs::remove_file(&self.file);
            let _ = fs::remove_file(self.file.with_extension("lock"));
            let _ = fs::remove_dir(self.file.parent().unwrap());
        }
    }
}

impl Driver for Fake {
    fn read(&self, exe: &str) -> Result<Option<Profile>, String> {
        let mut p = self.profile.borrow().clone();
        p.exe = exe.to_owned();
        Ok(p.apps.contains(&p.exe).then_some(p))
    }
    fn write(&self, expected: &Profile, value: Option<Mode>) -> Result<(), String> {
        assert_eq!(*expected, *self.profile.borrow());
        assert_eq!(
            read_records(&self.file)?.len(),
            1,
            "backup must precede write"
        );
        self.writes.borrow_mut().push(value);
        if !self.ignore {
            let mut p = self.profile.borrow_mut();
            p.effective = value.unwrap_or(Mode::Auto);
            p.original = value;
        }
        Ok(())
    }
}

#[test]
fn explicit_and_inherited_preferences_round_trip_even_when_game_stops() {
    for before in [None, Some(Mode::Auto), Some(Mode::Native)] {
        let d = Fake::new();
        d.profile.borrow_mut().effective = before.unwrap_or(Mode::Auto);
        d.profile.borrow_mut().original = before;
        let game = d.list(true).remove(0);
        assert_eq!(game.action, Some(Action::Enable));
        assert!(!d.file.exists());
        d.change(&game, Action::Enable).unwrap();
        assert!(d.change(&game, Action::Enable).is_err());
        let offline = d.list(false).remove(0);
        assert!(!offline.running);
        assert_eq!(offline.action, Some(Action::Restore));
        assert_eq!(offline.original, Some(before.unwrap_or(Mode::Auto)));
        d.change(&offline, Action::Restore).unwrap();
        assert!(d.list(false).is_empty());
        assert_eq!(*d.writes.borrow(), vec![Some(Mode::Layered), before]);
    }
}

#[test]
fn scan_has_no_side_effect_and_deduplicates_shared_profile() {
    let d = Fake::new();
    let entries = scan(&d, &profile().apps, &[]);
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].apps.len(), 2);
    assert!(d.writes.borrow().is_empty());
    assert!(!d.file.exists());
    let missing = scan(&d, &["other.exe".into()], &[]);
    assert!(missing[0].action.is_none());
    d.profile.borrow_mut().effective = Mode::Layered;
    assert!(d.list(true)[0].action.is_none());
}

#[test]
fn stale_or_forged_actions_cannot_reach_driver() {
    let d = Fake::new();
    let mut games = d.list(true);
    let id = games[0].id.clone();
    assert!(consume(&mut games, "zomboid64.exe", Action::Enable).is_err());
    assert!(consume(&mut games, &id, Action::Enable).is_err());
    let mut games = d.list(true);
    let id = games[0].id.clone();
    assert!(consume(&mut games, &id, Action::Restore).is_err());
    let g = d.list(true).remove(0);
    assert!(apply(&d.file, &g, Action::Enable, &[], || Ok(d.clone())).is_err());
    d.profile.borrow_mut().apps.push("new.exe".into());
    assert!(d.change(&g, Action::Enable).is_err());
    assert!(d.writes.borrow().is_empty());
}

#[test]
fn manual_change_must_not_be_overwritten_or_automatically_reapplied() {
    let d = Fake::new();
    d.change(&d.list(true)[0], Action::Enable).unwrap();
    let g = d.list(false).remove(0);
    d.profile.replace(profile());
    assert!(d.change(&g, Action::Restore).is_err());
    let stale = d.list(true).remove(0);
    assert_eq!(stale.action, Some(Action::Forget));
    d.change(&stale, Action::Forget).unwrap();
    assert_eq!(d.list(true)[0].action, Some(Action::Enable));
    assert_eq!(d.writes.borrow().len(), 1);
}

#[test]
fn readback_mismatch_keeps_record_and_corrupt_backup_blocks_writes() {
    let mut d = Fake::new();
    let g = d.list(true).remove(0);
    d.ignore = true;
    assert_eq!(d.change(&g, Action::Enable).unwrap_err(), VERIFY_ERROR);
    assert_eq!(read_records(&d.file).unwrap(), vec![profile()]);
    fs::write(&d.file, "not json").unwrap();
    assert!(d.change(&g, Action::Enable).is_err());
    assert_eq!(d.writes.borrow().len(), 1);
}

#[test]
fn backup_cannot_supply_paths_or_arbitrary_modes() {
    for value in [
        r"C:\Windows\program.exe",
        "folder/game.exe",
        "..\0bad.exe",
        "*.exe",
        "bad.dll",
    ] {
        assert!(!valid_exe(value));
    }
    assert!(serde_json::from_str::<Mode>("\"custom\"").is_err());
    let d = Fake::new();
    let mut p = profile();
    p.apps.push(r"other\game.exe".into());
    write_records(&d.file, &[p]).unwrap();
    assert!(read_records(&d.file).is_err());
}
