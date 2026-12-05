//! 画像の EXIF（撮影日・カメラ・位置）と、元ファイルの作成日・更新日を読む（docs/EXIF.md）。
//!
//! 撮影日だけ DB に入れて並べ替えに使う。カメラ・撮影設定・位置は詳細パネルを開いたときに
//! 保管庫のファイルから読む（`details`）。位置を DB や一覧に流さないため。

use std::fs::{self, File};
use std::io::{BufRead, BufReader, Cursor, Seek};
use std::path::Path;
use std::time::UNIX_EPOCH;

use ::exif::{DateTime, Exif, In, Reader, Tag, Value};
use serde::Serialize;

/// 写真に書かれた撮影の時刻。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Taken {
    /// その場の時計の時刻を UTC とみなした秒。
    pub wall_secs: i64,
    /// 1 秒未満（SubSecTimeOriginal）。無ければ 0。
    pub millis: i64,
    /// 時差（UTC から東へ何分）。None = 書かれていない（この PC の時間帯とみなす）。
    pub offset_min: Option<i32>,
}

fn read<R: BufRead + Seek>(r: &mut R) -> Option<Exif> {
    Reader::new().read_from_container(r).ok()
}

/// 保管庫のファイルから EXIF を読む。EXIF の無い形式・壊れたファイルは None。
fn read_path(path: &Path) -> Option<Exif> {
    read(&mut BufReader::new(File::open(path).ok()?))
}

/// 取り込み中の画像（メモリ上のデータ）の撮影日。
pub fn taken_from_bytes(data: &[u8]) -> Option<Taken> {
    taken(&read(&mut Cursor::new(data))?)
}

/// 保管庫のファイルの撮影日（今ある画像の後追い）。
pub fn taken_from_path(path: &Path) -> Option<Taken> {
    taken(&read_path(path)?)
}

fn ascii(ex: &Exif, tag: Tag) -> Option<&[u8]> {
    match &ex.get_field(tag, In::PRIMARY)?.value {
        Value::Ascii(v) => v.first().map(|s| s.as_slice()),
        _ => None,
    }
}

/// 撮影日。`DateTimeOriginal`、無ければ `DateTimeDigitized`。IFD0 の `DateTime` は
/// 編集ソフトが書き換える更新日時なので使わない。
fn taken(ex: &Exif) -> Option<Taken> {
    [
        (Tag::DateTimeOriginal, Tag::SubSecTimeOriginal, Tag::OffsetTimeOriginal),
        (Tag::DateTimeDigitized, Tag::SubSecTimeDigitized, Tag::OffsetTimeDigitized),
    ]
    .into_iter()
    .find_map(|(at, sub, off)| {
        let mut dt = DateTime::from_ascii(ascii(ex, at)?).ok()?;
        if let Some(s) = ascii(ex, sub) {
            let _ = dt.parse_subsec(s);
        }
        if let Some(o) = ascii(ex, off) {
            let _ = dt.parse_offset(o);
        }
        to_taken(&dt)
    })
}

/// 範囲の外の値（`0000:00:00 00:00:00` など）は無いものとする。
fn to_taken(dt: &DateTime) -> Option<Taken> {
    let ok = (1800..=9999).contains(&dt.year)
        && (1..=12).contains(&dt.month)
        && (1..=31).contains(&dt.day)
        && dt.hour < 24
        && dt.minute < 60
        && dt.second <= 60;
    ok.then(|| Taken {
        wall_secs: days_from_civil(dt.year as i64, dt.month as i64, dt.day as i64) * 86_400
            + dt.hour as i64 * 3600
            + dt.minute as i64 * 60
            + dt.second as i64,
        millis: dt.nanosecond.map_or(0, |n| (n / 1_000_000) as i64),
        offset_min: dt.offset.map(i32::from).filter(|o| o.abs() <= 18 * 60),
    })
}

/// 1970-01-01 からの日数（グレゴリオ暦。H. Hinnant の days_from_civil）。
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// 元ファイルの作成日と更新日（UTC のミリ秒）。取れない OS・ファイルシステムでは None。
pub fn file_dates(path: &Path) -> (Option<i64>, Option<i64>) {
    let Ok(meta) = fs::metadata(path) else {
        return (None, None);
    };
    let ms = |t: std::io::Result<std::time::SystemTime>| {
        t.ok()?.duration_since(UNIX_EPOCH).ok().map(|d| d.as_millis() as i64).filter(|&m| m > 0)
    };
    (ms(meta.created()), ms(meta.modified()))
}

/// 詳細パネルに出すカメラ・撮影設定・位置。無いものは None。
#[derive(Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Details {
    /// メーカーと機種（機種名がメーカー名で始まるときは機種名だけ）。
    pub camera: Option<String>,
    pub lens: Option<String>,
    pub f_number: Option<f64>,
    /// 「1/120」「2.5」のような秒数の表記。
    pub exposure: Option<String>,
    pub iso: Option<u32>,
    /// 焦点距離（mm）。
    pub focal_length: Option<f64>,
    /// 35mm 判に換算した焦点距離（mm）。
    pub focal_length_35: Option<u32>,
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
}

/// 保管庫のファイルからカメラ・撮影設定・位置を読む。
pub fn details(path: &Path) -> Details {
    read_path(path).map(|ex| details_of(&ex)).unwrap_or_default()
}

fn text(ex: &Exif, tag: Tag) -> Option<String> {
    let s = String::from_utf8_lossy(ascii(ex, tag)?).trim().trim_matches('\0').trim().to_string();
    (!s.is_empty()).then_some(s)
}

fn rational(ex: &Exif, tag: Tag) -> Option<(u32, u32)> {
    match &ex.get_field(tag, In::PRIMARY)?.value {
        Value::Rational(v) => v.first().filter(|r| r.denom != 0).map(|r| (r.num, r.denom)),
        _ => None,
    }
}

fn uint(ex: &Exif, tag: Tag) -> Option<u32> {
    ex.get_field(tag, In::PRIMARY)?.value.get_uint(0).filter(|&n| n > 0)
}

/// 度・分・秒の 3 つの有理数と N/S・E/W から、符号付きの度。
fn coord(ex: &Exif, tag: Tag, reference: Tag, negative: u8) -> Option<f64> {
    let Value::Rational(v) = &ex.get_field(tag, In::PRIMARY)?.value else {
        return None;
    };
    if v.len() < 3 || v.iter().any(|r| r.denom == 0) {
        return None;
    }
    let deg = v[0].to_f64() + v[1].to_f64() / 60.0 + v[2].to_f64() / 3600.0;
    let sign = if ascii(ex, reference).and_then(|r| r.first()) == Some(&negative) { -1.0 } else { 1.0 };
    Some(deg * sign)
}

fn details_of(ex: &Exif) -> Details {
    let make = text(ex, Tag::Make);
    let model = text(ex, Tag::Model);
    let camera = match (make, model) {
        (Some(make), Some(model)) if model.to_lowercase().starts_with(&make.to_lowercase()) => Some(model),
        (Some(make), Some(model)) => Some(format!("{make} {model}")),
        (make, model) => model.or(make),
    };
    let (latitude, longitude) =
        match (coord(ex, Tag::GPSLatitude, Tag::GPSLatitudeRef, b'S'), coord(ex, Tag::GPSLongitude, Tag::GPSLongitudeRef, b'W')) {
            // 0,0 は位置が取れなかったときに書かれることがある。
            (Some(a), Some(o)) if (a, o) != (0.0, 0.0) && a.abs() <= 90.0 && o.abs() <= 180.0 => (Some(a), Some(o)),
            _ => (None, None),
        };
    Details {
        camera,
        lens: text(ex, Tag::LensModel),
        f_number: rational(ex, Tag::FNumber).map(|(n, d)| n as f64 / d as f64).filter(|&f| f > 0.0),
        exposure: rational(ex, Tag::ExposureTime).and_then(|(n, d)| exposure_label(n, d)),
        iso: uint(ex, Tag::PhotographicSensitivity),
        focal_length: rational(ex, Tag::FocalLength).map(|(n, d)| n as f64 / d as f64).filter(|&f| f > 0.0),
        focal_length_35: uint(ex, Tag::FocalLengthIn35mmFilm),
        latitude,
        longitude,
    }
}

/// シャッター速度の表記。1 秒未満は「1/120」、1 秒以上は「2」「2.5」。
fn exposure_label(num: u32, denom: u32) -> Option<String> {
    if num == 0 {
        return None;
    }
    let secs = num as f64 / denom as f64;
    Some(if secs >= 1.0 {
        let s = format!("{:.1}", secs);
        s.strip_suffix(".0").map(str::to_string).unwrap_or(s)
    } else {
        format!("1/{}", (1.0 / secs).round() as u64)
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    fn dt(s: &str) -> DateTime {
        DateTime::from_ascii(s.as_bytes()).unwrap()
    }

    #[test]
    fn wall_clock_seconds() {
        let t = to_taken(&dt("1970:01:01 00:00:00")).unwrap();
        assert_eq!(t.wall_secs, 0);
        // 2023-05-12 10:30:15 UTC
        let t = to_taken(&dt("2023:05:12 10:30:15")).unwrap();
        assert_eq!(t.wall_secs, 1_683_887_415);
        assert_eq!((t.millis, t.offset_min), (0, None));
        // 閏日
        assert_eq!(to_taken(&dt("2024:02:29 00:00:00")).unwrap().wall_secs, 1_709_164_800);
    }

    #[test]
    fn subseconds_and_offset() {
        let mut d = dt("2023:05:12 10:30:15");
        d.parse_subsec(b"25").unwrap();
        d.parse_offset(b"+09:00").unwrap();
        let t = to_taken(&d).unwrap();
        assert_eq!((t.millis, t.offset_min), (250, Some(540)));
        let mut d = dt("2023:05:12 10:30:15");
        d.parse_offset(b"-03:30").unwrap();
        assert_eq!(to_taken(&d).unwrap().offset_min, Some(-210));
    }

    #[test]
    fn broken_dates_are_none() {
        assert!(to_taken(&dt("0000:00:00 00:00:00")).is_none());
        assert!(to_taken(&dt("2023:13:01 00:00:00")).is_none());
        assert!(DateTime::from_ascii(b"    :  :     :  :  ").is_err());
    }

    #[test]
    fn exposure_labels() {
        assert_eq!(exposure_label(1, 120).as_deref(), Some("1/120"));
        assert_eq!(exposure_label(10, 1250).as_deref(), Some("1/125"));
        assert_eq!(exposure_label(2, 1).as_deref(), Some("2"));
        assert_eq!(exposure_label(5, 2).as_deref(), Some("2.5"));
        assert_eq!(exposure_label(0, 1), None);
    }

    #[test]
    fn files_without_exif() {
        // PNG の署名だけ・ただのテキスト：読めずに None（落ちない）。
        assert_eq!(taken_from_bytes(b"\x89PNG\r\n\x1a\n"), None);
        assert_eq!(taken_from_bytes(b"hello"), None);
        assert_eq!(details(Path::new("/no/such/file.jpg")), Details::default());
    }

    #[test]
    fn reads_a_jpeg() {
        let jpeg = sample_jpeg();
        let t = taken_from_bytes(&jpeg).unwrap();
        assert_eq!(t.wall_secs, 1_683_887_415);
        assert_eq!((t.millis, t.offset_min), (500, Some(540)));
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("a.jpg");
        fs::write(&path, &jpeg).unwrap();
        assert_eq!(taken_from_path(&path), Some(t));
        let d = details(&path);
        assert_eq!(d.camera.as_deref(), Some("Canon EOS R5"));
        assert_eq!(d.lens.as_deref(), Some("RF24-70mm F2.8"));
        assert_eq!(d.f_number, Some(2.8));
        assert_eq!(d.exposure.as_deref(), Some("1/250"));
        assert_eq!(d.iso, Some(400));
        assert_eq!(d.focal_length, Some(50.0));
        let (lat, lon) = (d.latitude.unwrap(), d.longitude.unwrap());
        assert!((lat - 35.0116).abs() < 1e-4, "{lat}");
        assert!((lon + 135.7681).abs() < 1e-4, "{lon}");
        let (created, modified) = file_dates(&path);
        assert!(modified.is_some());
        let _ = created; // ファイルシステムによっては取れない
    }

    /// EXIF（APP1）だけを持つ JPEG を組み立てる（kamadak-exif の書き出しを使う）。
    pub(crate) fn sample_jpeg() -> Vec<u8> {
        use ::exif::experimental::Writer;
        use ::exif::{Field, Rational};
        let ascii = |tag, s: &str| Field { tag, ifd_num: In::PRIMARY, value: Value::Ascii(vec![s.as_bytes().to_vec()]) };
        let rat = |tag, v: Vec<(u32, u32)>| Field {
            tag,
            ifd_num: In::PRIMARY,
            value: Value::Rational(v.into_iter().map(|(num, denom)| Rational { num, denom }).collect()),
        };
        let fields = [
            ascii(Tag::Make, "Canon"),
            ascii(Tag::Model, "Canon EOS R5"),
            ascii(Tag::DateTimeOriginal, "2023:05:12 10:30:15"),
            ascii(Tag::SubSecTimeOriginal, "5"),
            ascii(Tag::OffsetTimeOriginal, "+09:00"),
            ascii(Tag::LensModel, "RF24-70mm F2.8"),
            rat(Tag::FNumber, vec![(28, 10)]),
            rat(Tag::ExposureTime, vec![(1, 250)]),
            rat(Tag::FocalLength, vec![(50, 1)]),
            Field { tag: Tag::PhotographicSensitivity, ifd_num: In::PRIMARY, value: Value::Short(vec![400]) },
            ascii(Tag::GPSLatitudeRef, "N"),
            rat(Tag::GPSLatitude, vec![(35, 1), (0, 1), (4176, 100)]),
            ascii(Tag::GPSLongitudeRef, "W"),
            rat(Tag::GPSLongitude, vec![(135, 1), (46, 1), (516, 100)]),
        ];
        let mut w = Writer::new();
        for f in &fields {
            w.push_field(f);
        }
        let mut tiff = Cursor::new(Vec::new());
        w.write(&mut tiff, false).unwrap();
        let tiff = tiff.into_inner();
        let mut out = vec![0xFF, 0xD8, 0xFF, 0xE1];
        out.extend_from_slice(&((tiff.len() + 8) as u16).to_be_bytes());
        out.extend_from_slice(b"Exif\0\0");
        out.extend_from_slice(&tiff);
        out.extend_from_slice(&[0xFF, 0xD9]);
        out
    }
}
