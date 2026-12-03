//! 受け取りフォルダ（docs/WATCH.md）：開いているライブラリに決めたフォルダを
//! 見張り、直下に置かれたファイルを取り込んで、元を `取り込み済み/` へ移す。
//!
//! OS の変更通知は使わず、1 秒ごとに直下を読み直す（`TICK`）。読むのは直下だけなので軽く、
//! 通知の取りこぼし（ネットワークのドライブ、スリープ明け）も考えなくて済む。
//! 書きかけのファイルを拾わないよう、大きさと更新時刻が `STABLE` の間変わらなかったものだけを取り込む。

use crate::db;
use crate::import::{self, Source};
use crate::library::Library;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};

/// 取り込んだ元ファイルを移すサブフォルダ。
pub const DONE_DIR: &str = "取り込み済み";
/// 読み直す間隔。
const TICK: Duration = Duration::from_secs(1);
/// 大きさと更新時刻がこの間変わらなければ、書き終わったとみなす。
const STABLE: Duration = Duration::from_secs(2);

/// 受け取りフォルダ 1 つの設定。この PC の settings.json の、ライブラリ一覧の項目に持つ
/// （パスは PC ごとに違うので library.db には入れない）。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct WatchFolder {
    pub path: PathBuf,
    pub enabled: bool,
    /// 入れる先のライブラリのフォルダの id。無い・消えていれば未分類へ。
    pub folder: Option<String>,
    /// 付けるタグの名前（無ければ作る）。
    pub tags: Vec<String>,
}

impl Default for WatchFolder {
    fn default() -> Self {
        Self { path: PathBuf::new(), enabled: true, folder: None, tags: vec![] }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum State {
    Watching,
    /// 設定でオフにしている。
    Off,
    /// 見つからない（消えた・外付けのドライブを外した）。
    Missing,
    /// 読めない（macOS で許可していないなど）。
    Unreadable,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub state: State,
    pub error: Option<String>,
}

/// 1 つの受け取りフォルダから一度に取り込んだ結果（画面へ送る）。
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub folder: String,
    pub imported: usize,
    pub duplicates: usize,
    pub failed: Vec<String>,
    pub kinds: BTreeMap<db::Kind, usize>,
}

/// 開いているライブラリと、その受け取りフォルダ。コマンドが書き、見張りのスレッドが読む。
#[derive(Clone, Debug, Default)]
pub struct Config {
    pub root: Option<PathBuf>,
    pub folders: Vec<WatchFolder>,
}

/// コマンドと見張りのスレッドが共有するもの（`AppState` に置く）。
#[derive(Default)]
pub struct Shared {
    pub config: Mutex<Config>,
    pub status: Mutex<BTreeMap<PathBuf, Status>>,
}

/// 見張りがアプリに求めるもの（テストで Tauri 無しに動かせるようトレイトにする）。
pub trait Host: Send + Sync + 'static {
    fn library(&self) -> &Mutex<Option<Library>>;
    fn shared(&self) -> &Shared;
    /// 取り込んだあと（一覧の読み直しとトースト）。
    fn imported(&self, report: &Report);
    /// どれかのフォルダの状態が変わった（設定画面の表示）。
    fn status_changed(&self);
}

/// アプリを閉じるまで見張り続けるスレッドを始める。
pub fn start(host: Arc<dyn Host>) {
    std::thread::spawn(move || {
        let mut scanner = Scanner::default();
        loop {
            std::thread::sleep(TICK);
            let config = host.shared().config.lock().unwrap().clone();
            let open = config.root.as_ref().is_some_and(|root| {
                host.library().lock().unwrap().as_ref().is_some_and(|l| &l.root == root)
            });
            let reports = match (&config.root, open) {
                (Some(root), true) => scanner.tick(host.library(), root, &config.folders, Instant::now()),
                _ => {
                    scanner.reset(None);
                    vec![]
                }
            };
            let mut status = host.shared().status.lock().unwrap();
            if *status != scanner.status {
                *status = scanner.status.clone();
                drop(status);
                host.status_changed();
            }
            for r in &reports {
                host.imported(r);
            }
        }
    });
}

/// 大きさと更新時刻（書き終わったか、前に失敗したものと同じかを見る）。
type Signature = (u64, Option<SystemTime>);

struct Seen {
    sig: Signature,
    since: Instant,
}

/// 読み直しのあいだに覚えておくもの。
#[derive(Default)]
pub struct Scanner {
    root: Option<PathBuf>,
    /// まだ書き終わったか分からないファイル。
    pending: HashMap<PathBuf, Seen>,
    /// 取り込めなかったファイル。同じ中身のままなら試し直さない。
    failed: HashMap<PathBuf, Signature>,
    pub status: BTreeMap<PathBuf, Status>,
}

impl Scanner {
    fn reset(&mut self, root: Option<&Path>) {
        if self.root.as_deref() != root || root.is_none() {
            self.root = root.map(Path::to_path_buf);
            self.pending.clear();
            self.failed.clear();
            self.status.clear();
        }
    }

    /// 受け取りフォルダを 1 回ずつ読み、書き終わったものを取り込む。
    pub fn tick(
        &mut self,
        lib: &Mutex<Option<Library>>,
        root: &Path,
        folders: &[WatchFolder],
        now: Instant,
    ) -> Vec<Report> {
        self.reset(Some(root));
        let listed: HashSet<&Path> = folders.iter().map(|f| f.path.as_path()).collect();
        self.status.retain(|p, _| listed.contains(p.as_path()));
        let mut reports = vec![];
        for f in folders {
            if !f.enabled {
                self.status.insert(f.path.clone(), Status { state: State::Off, error: None });
                self.forget_in(&f.path);
                continue;
            }
            let files = match candidates(&f.path) {
                Ok(files) => {
                    self.status.insert(f.path.clone(), Status { state: State::Watching, error: None });
                    files
                }
                Err(status) => {
                    self.status.insert(f.path.clone(), status);
                    self.forget_in(&f.path);
                    continue;
                }
            };
            let ready = self.ready(&f.path, files, now);
            if !ready.is_empty() {
                if let Some(r) = self.import(lib, f, ready) {
                    reports.push(r);
                }
            }
        }
        reports
    }

    /// このフォルダについて覚えていたことを忘れる（見なくなったとき）。
    fn forget_in(&mut self, dir: &Path) {
        self.pending.retain(|p, _| p.parent() != Some(dir));
        self.failed.retain(|p, _| p.parent() != Some(dir));
    }

    /// 今読んだファイルのうち、書き終わったもの。
    fn ready(&mut self, dir: &Path, files: Vec<(PathBuf, Signature)>, now: Instant) -> Vec<(PathBuf, Signature)> {
        let here: HashSet<PathBuf> = files.iter().map(|(p, _)| p.clone()).collect();
        // 無くなったもの（ほかで動かした・消した）は忘れる。
        self.pending.retain(|p, _| p.parent() != Some(dir) || here.contains(p));
        self.failed.retain(|p, _| p.parent() != Some(dir) || here.contains(p));
        let mut out = vec![];
        for (path, sig) in files {
            if self.failed.get(&path) == Some(&sig) {
                continue;
            }
            match self.pending.get_mut(&path) {
                Some(seen) if seen.sig == sig => {
                    if now.duration_since(seen.since) >= STABLE {
                        out.push((path, sig));
                    }
                }
                Some(seen) => *seen = Seen { sig, since: now },
                None => {
                    self.pending.insert(path, Seen { sig, since: now });
                }
            }
        }
        out.sort();
        out
    }

    fn import(&mut self, lib: &Mutex<Option<Library>>, f: &WatchFolder, ready: Vec<(PathBuf, Signature)>) -> Option<Report> {
        // 入れる先のフォルダが消えていたら未分類へ。
        let folder = f.folder.clone().filter(|id| {
            let guard = lib.lock().unwrap();
            guard
                .as_ref()
                .and_then(|l| db::list_folders(&l.conn).ok())
                .is_some_and(|all| all.iter().any(|x| &x.id == id))
        });
        let sources = ready.iter().map(|(p, _)| Source::file(p.clone())).collect();
        let summary = match import::run(lib, sources, folder, |_, _| {}) {
            Ok(s) => s,
            Err(e) => {
                // ライブラリを閉じた・切り替えたなど。ファイルはそのままにして次に試す。
                log::warn!("{}: 取り込めませんでした: {e}", f.path.display());
                return None;
            }
        };
        if !f.tags.is_empty() && !summary.ids.is_empty() {
            if let Some(l) = lib.lock().unwrap().as_mut() {
                if let Err(e) = db::add_tags(&mut l.conn, &summary.ids, &f.tags) {
                    log::warn!("{}: タグを付けられませんでした: {e}", f.path.display());
                }
            }
        }
        for ((path, sig), settled) in ready.into_iter().zip(summary.settled.iter().copied()) {
            self.pending.remove(&path);
            if !settled {
                self.failed.insert(path, sig);
            } else if let Err(e) = move_done(&path) {
                // ほかのアプリが開いているなど。次に読んだとき重複として移す。
                log::warn!("{}: 取り込み済みへ移せませんでした: {e}", path.display());
            }
        }
        Some(Report {
            folder: f.path.display().to_string(),
            imported: summary.imported,
            duplicates: summary.duplicates,
            failed: summary.failed,
            kinds: summary.kinds,
        })
    }
}

/// 直下の、取り込む候補のファイルと、その大きさ・更新時刻。読めなければその状態。
fn candidates(dir: &Path) -> Result<Vec<(PathBuf, Signature)>, Status> {
    let entries = fs::read_dir(dir).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => Status { state: State::Missing, error: None },
        _ => Status { state: State::Unreadable, error: Some(e.to_string()) },
    })?;
    if !dir.is_dir() {
        return Err(Status { state: State::Missing, error: None });
    }
    let mut out = vec![];
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Ok(meta) = entry.metadata() else { continue };
        // フォルダ（`取り込み済み/` や iWork のパッケージ）は見ない。空のファイルは書き始めのことがある。
        if !meta.is_file() || meta.len() == 0 || !wanted(&name) || is_hidden(&meta) {
            continue;
        }
        out.push((entry.path(), (meta.len(), meta.modified().ok())));
    }
    Ok(out)
}

/// 取り込む名前か：隠しファイルでなく、取り込める形式。
/// 書きかけのダウンロード（`.crdownload` `.part` など）は拡張子が取り込めない形式なので、ここで外れる。
pub(crate) fn wanted(name: &str) -> bool {
    !name.starts_with('.') && import::accepts_name(name)
}

#[cfg(windows)]
fn is_hidden(meta: &fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
    meta.file_attributes() & FILE_ATTRIBUTE_HIDDEN != 0
}

#[cfg(not(windows))]
fn is_hidden(_: &fs::Metadata) -> bool {
    false
}

/// 元ファイルを `取り込み済み/` へ移す。同じ名前があれば `名前 (2).png` のように連番を付ける。
pub(crate) fn move_done(path: &Path) -> std::io::Result<PathBuf> {
    let dir = path.parent().unwrap_or(Path::new(".")).join(DONE_DIR);
    fs::create_dir_all(&dir)?;
    let name = path.file_name().unwrap_or_default();
    let mut to = dir.join(name);
    if to.exists() {
        let p = Path::new(name);
        let stem = p.file_stem().unwrap_or_default().to_string_lossy();
        let ext = p.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
        let mut n = 2;
        loop {
            to = dir.join(format!("{stem} ({n}){ext}"));
            if !to.exists() {
                break;
            }
            n += 1;
        }
    }
    fs::rename(path, &to)?;
    Ok(to)
}

/// 受け取りフォルダとライブラリのフォルダが入れ子になっているか（足すときに断る）。
pub fn overlaps(watch: &Path, library: &Path) -> bool {
    let canon = |p: &Path| fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    let (w, l) = (canon(watch), canon(library));
    w.starts_with(&l) || l.starts_with(&w)
}

/// 同じフォルダか（表記が違っても）。
pub fn same_folder(a: &Path, b: &Path) -> bool {
    let canon = |p: &Path| fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    canon(a) == canon(b)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgb, RgbImage};

    fn setup() -> (tempfile::TempDir, Mutex<Option<Library>>, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::create(&dir.path().join("Test.library")).unwrap();
        let inbox = dir.path().join("inbox");
        fs::create_dir_all(&inbox).unwrap();
        (dir, Mutex::new(Some(lib)), inbox)
    }

    fn root(lib: &Mutex<Option<Library>>) -> PathBuf {
        lib.lock().unwrap().as_ref().unwrap().root.clone()
    }

    fn jpg(path: &Path, color: u8) {
        RgbImage::from_pixel(20, 10, Rgb([color, 10, 10])).save(path).unwrap();
    }

    fn watching(path: &Path) -> Vec<WatchFolder> {
        vec![WatchFolder { path: path.to_path_buf(), ..Default::default() }]
    }

    fn item_count(lib: &Mutex<Option<Library>>) -> usize {
        db::hash_index(&lib.lock().unwrap().as_ref().unwrap().conn).unwrap().len()
    }

    /// 2 回読んで（あいだに `STABLE`）取り込む。
    fn settle(s: &mut Scanner, lib: &Mutex<Option<Library>>, folders: &[WatchFolder]) -> Vec<Report> {
        let t = Instant::now();
        let r = root(lib);
        assert!(s.tick(lib, &r, folders, t).is_empty(), "1 回目はまだ取り込まない");
        s.tick(lib, &r, folders, t + STABLE)
    }

    #[test]
    fn names_it_picks_up() {
        assert!(wanted("Screenshot 2026-12-03.png"));
        assert!(wanted("写真.JPG"));
        assert!(!wanted(".Screenshot.png"), "隠しファイル");
        assert!(!wanted("photo.jpg.crdownload"), "書きかけのダウンロード");
        assert!(!wanted("photo.jpg.part"));
        assert!(!wanted("notes.txt"), "取り込めない形式");
    }

    #[test]
    fn imports_settled_files_and_moves_them_aside() {
        let (_tmp, lib, inbox) = setup();
        jpg(&inbox.join("a.jpg"), 200);
        fs::write(inbox.join("notes.txt"), "x").unwrap();
        fs::create_dir_all(inbox.join("sub")).unwrap();
        jpg(&inbox.join("sub/b.jpg"), 100);
        let folders = watching(&inbox);
        let mut s = Scanner::default();

        let reports = settle(&mut s, &lib, &folders);
        assert_eq!(reports.len(), 1);
        assert_eq!((reports[0].imported, reports[0].duplicates), (1, 0));
        assert_eq!(item_count(&lib), 1, "サブフォルダの中は見ない");
        assert!(!inbox.join("a.jpg").exists());
        assert!(inbox.join(DONE_DIR).join("a.jpg").exists());
        assert!(inbox.join("notes.txt").exists(), "取り込めない形式には触らない");
        assert_eq!(s.status[&inbox].state, State::Watching);

        // 同じ名前でもう一度：重複として数え、連番で移す。
        jpg(&inbox.join("a.jpg"), 200);
        let reports = settle(&mut s, &lib, &folders);
        assert_eq!((reports[0].imported, reports[0].duplicates), (0, 1));
        assert!(inbox.join(DONE_DIR).join("a (2).jpg").exists());
        assert_eq!(item_count(&lib), 1);
    }

    #[test]
    fn waits_while_a_file_is_still_changing() {
        let (_tmp, lib, inbox) = setup();
        let r = root(&lib);
        let folders = watching(&inbox);
        let mut s = Scanner::default();
        let t = Instant::now();
        jpg(&inbox.join("a.jpg"), 1);
        assert!(s.tick(&lib, &r, &folders, t).is_empty());
        // 大きさが変わった：そこから数え直す。
        RgbImage::from_pixel(80, 40, Rgb([1, 2, 3])).save(inbox.join("a.jpg")).unwrap();
        assert!(s.tick(&lib, &r, &folders, t + STABLE).is_empty());
        assert_eq!(s.tick(&lib, &r, &folders, t + STABLE * 2).len(), 1);
    }

    #[test]
    fn leaves_failures_and_does_not_retry_them() {
        let (_tmp, lib, inbox) = setup();
        let r = root(&lib);
        fs::write(inbox.join("broken.png"), "not an image").unwrap();
        let folders = watching(&inbox);
        let mut s = Scanner::default();
        let reports = settle(&mut s, &lib, &folders);
        assert_eq!(reports[0].failed.len(), 1);
        assert!(inbox.join("broken.png").exists(), "失敗したものは動かさない");
        let later = Instant::now() + STABLE * 5;
        assert!(s.tick(&lib, &r, &folders, later).is_empty(), "同じままなら試し直さない");
        // 中身が変わったら試し直す。
        jpg(&inbox.join("broken.png"), 9);
        assert!(s.tick(&lib, &r, &folders, later).is_empty());
        let reports = s.tick(&lib, &r, &folders, later + STABLE);
        assert_eq!(reports[0].imported, 1);
    }

    #[test]
    fn files_into_the_folder_with_tags() {
        let (_tmp, lib, inbox) = setup();
        let folder = {
            let g = lib.lock().unwrap();
            db::find_or_create_folder(&g.as_ref().unwrap().conn, None, "スクショ").unwrap()
        };
        jpg(&inbox.join("a.jpg"), 50);
        let folders = vec![WatchFolder {
            path: inbox.clone(),
            folder: Some(folder.clone()),
            tags: vec!["受け取り".into()],
            ..Default::default()
        }];
        let mut s = Scanner::default();
        settle(&mut s, &lib, &folders);
        let g = lib.lock().unwrap();
        let conn = &g.as_ref().unwrap().conn;
        let id = db::hash_index(conn).unwrap().into_values().next().unwrap();
        let item = &db::get_items(conn, &[id]).unwrap()[0];
        assert_eq!(item.folder_id.as_deref(), Some(folder.as_str()));
        assert_eq!(item.tag_ids.len(), 1);
        assert_eq!(db::list_tags(conn).unwrap()[0].name, "受け取り");
    }

    #[test]
    fn reports_missing_and_off_folders() {
        let (tmp, lib, inbox) = setup();
        let r = root(&lib);
        jpg(&inbox.join("a.jpg"), 1);
        let gone = tmp.path().join("gone");
        let folders = vec![
            WatchFolder { path: inbox.clone(), enabled: false, ..Default::default() },
            WatchFolder { path: gone.clone(), ..Default::default() },
        ];
        let mut s = Scanner::default();
        let t = Instant::now();
        s.tick(&lib, &r, &folders, t);
        assert!(s.tick(&lib, &r, &folders, t + STABLE).is_empty());
        assert_eq!(s.status[&inbox].state, State::Off);
        assert_eq!(s.status[&gone].state, State::Missing);
        assert!(inbox.join("a.jpg").exists(), "オフのフォルダには触らない");

        // 外したフォルダの状態は消える。
        s.tick(&lib, &r, &folders[..1], t + STABLE);
        assert!(!s.status.contains_key(&gone));
    }

    #[test]
    fn nested_folders_overlap() {
        let (tmp, lib, inbox) = setup();
        let r = root(&lib);
        assert!(!overlaps(&inbox, &r));
        assert!(overlaps(&r.join("images"), &r));
        assert!(overlaps(tmp.path(), &r), "ライブラリを中に含むフォルダ");
        assert!(same_folder(&inbox, &inbox.join("..").join("inbox")));
    }
}
