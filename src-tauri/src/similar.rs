//! Near-duplicate detection in two stages:
//! 1. Coarse index: 64-bit difference hash (dHash on 9×8 grayscale) + average
//!    colour + aspect ratio, bucketed by pigeonhole chunks so large libraries
//!    only compare plausible pairs.
//! 2. Fine comparison: 32×32 grayscale luminance + 8×8 Cb/Cr chroma (1152 bytes)
//!    measuring both overall error and local worst-region error (top 6.25%).
//!    Resized or re-saved copies spread tiny noise evenly and score 100%,
//!    whereas pages that share a layout but differ in text or a local region
//!    spike the local error and are rejected.

use image::imageops::FilterType;
use image::DynamicImage;
use serde::Deserialize;
use std::collections::{HashMap, HashSet};

const LUMA_SIDE: u32 = 32;
const LUMA_LEN: usize = (LUMA_SIDE * LUMA_SIDE) as usize; // 1024
const CHROMA_SIDE: u32 = 8;
const CHROMA_LEN: usize = (CHROMA_SIDE * CHROMA_SIDE) as usize; // 64
/// Byte length of the fine comparison fingerprint (32×32 Y + 8×8 Cb + 8×8 Cr).
pub const DETAIL_LEN: usize = LUMA_LEN + CHROMA_LEN * 2;

/// Top 6.25% of pixels / chroma cells used to catch localized changes (such as
/// different text inside an otherwise identical magazine layout).
const TOP_LUMA: usize = LUMA_LEN / 16; // 64
const TOP_CHROMA: usize = CHROMA_LEN / 16; // 4

/// How alike two images must be to land in the same group.
#[derive(Debug, Clone, Copy, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Level {
    /// Visually identical (100%): resized, format-converted, or re-saved copies.
    #[default]
    Exact,
    /// Nearly identical (98%+): slight compression or tiny differences.
    Close,
    /// Similar (95%+): minor edits or small differences.
    Similar,
}

/// The thresholds a level stands for.
#[derive(Debug, Clone, Copy)]
pub struct Limits {
    /// Minimum fine similarity percentage (0..=100) to group two images.
    pub min_similarity: u8,
    /// Coarse dHash distance ceiling used for candidate bucketing.
    /// Wider than the final check so re-saved flat/white-background images
    /// whose dHash flips a few bits on ±1 noise are still verified finely.
    pub max_distance: u32,
    /// Aspect ratios must agree within this factor.
    pub max_aspect_ratio: f64,
    /// Largest per-channel difference of the average colours.
    pub max_color_diff: i32,
}

impl Level {
    pub fn limits(self) -> Limits {
        let (min_similarity, max_distance, max_aspect_ratio, max_color_diff) = match self {
            Level::Exact => (100, 4, 1.03, 8),
            Level::Close => (98, 6, 1.05, 16),
            Level::Similar => (95, 10, 1.10, 28),
        };
        Limits { min_similarity, max_distance, max_aspect_ratio, max_color_diff }
    }
}

/// All visual features stored for one image.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Fingerprint {
    pub hash: u64,
    pub color: u32,
    pub detail: Vec<u8>,
}

/// Computes the coarse and fine features from an image (typically its thumbnail).
pub fn fingerprint(img: &DynamicImage) -> Fingerprint {
    Fingerprint {
        hash: dhash(img),
        color: mean_color(img),
        detail: detail(img),
    }
}

/// Average colour packed as 0xRRGGBB.
pub fn mean_color(img: &DynamicImage) -> u32 {
    let px = img.resize_exact(1, 1, FilterType::Triangle).to_rgb8();
    let [r, g, b] = px.get_pixel(0, 0).0;
    (r as u32) << 16 | (g as u32) << 8 | b as u32
}

pub fn dhash(img: &DynamicImage) -> u64 {
    let small = img.resize_exact(9, 8, FilterType::Triangle).to_luma8();
    let mut h = 0u64;
    for y in 0..8 {
        for x in 0..8 {
            let bit = small.get_pixel(x, y)[0] > small.get_pixel(x + 1, y)[0];
            h = (h << 1) | bit as u64;
        }
    }
    h
}

/// Fine fingerprint: 32×32 luminance followed by 8×8 Cb and 8×8 Cr.
pub fn detail(img: &DynamicImage) -> Vec<u8> {
    let mut out = Vec::with_capacity(DETAIL_LEN);
    let luma = img.resize_exact(LUMA_SIDE, LUMA_SIDE, FilterType::Triangle).to_luma8();
    out.extend_from_slice(luma.as_raw());
    let rgb = img.resize_exact(CHROMA_SIDE, CHROMA_SIDE, FilterType::Triangle).to_rgb8();
    let mut cr = Vec::with_capacity(CHROMA_LEN);
    for px in rgb.pixels() {
        let (r, g, b) = (px[0] as f32, px[1] as f32, px[2] as f32);
        let cb_v = (128.0 - 0.168736 * r - 0.331264 * g + 0.5 * b).round().clamp(0.0, 255.0) as u8;
        let cr_v = (128.0 + 0.5 * r - 0.418688 * g - 0.081312 * b).round().clamp(0.0, 255.0) as u8;
        out.push(cb_v);
        cr.push(cr_v);
    }
    out.extend_from_slice(&cr);
    debug_assert_eq!(out.len(), DETAIL_LEN);
    out
}

pub struct Entry<'a> {
    pub hash: u64,
    pub color: u32,
    pub detail: Option<&'a [u8]>,
    pub width: u32,
    pub height: u32,
}

fn aspect(e: &Entry<'_>) -> f64 {
    e.width.max(1) as f64 / e.height.max(1) as f64
}

fn colors_close(a: u32, b: u32, max_diff: i32) -> bool {
    (0..3).all(|k| ((a >> (k * 8) & 0xff) as i32 - (b >> (k * 8) & 0xff) as i32).abs() <= max_diff)
}

pub fn distance(a: u64, b: u64) -> u32 {
    (a ^ b).count_ones()
}

/// Mean of the largest `k` values recorded in a 0..=255 histogram, normalized to 0.0..=1.0.
fn top_mean(hist: &[u16; 256], k: usize) -> f64 {
    let mut need = k;
    let mut sum: u32 = 0;
    for v in (0..256).rev() {
        let count = hist[v] as usize;
        if count == 0 {
            continue;
        }
        let take = count.min(need);
        sum += (take * v) as u32;
        need -= take;
        if need == 0 {
            break;
        }
    }
    sum as f64 / (k as f64 * 255.0)
}

/// Fine similarity percentage (0..=100) between two `DETAIL_LEN` fingerprints.
pub fn detail_similarity(a: &[u8], b: &[u8]) -> u8 {
    debug_assert_eq!(a.len(), DETAIL_LEN);
    debug_assert_eq!(b.len(), DETAIL_LEN);

    let mut hist_y = [0u16; 256];
    let mut sum_y: u32 = 0;
    for i in 0..LUMA_LEN {
        let d = a[i].abs_diff(b[i]);
        hist_y[d as usize] += 1;
        sum_y += d as u32;
    }
    let global_y = sum_y as f64 / (LUMA_LEN as f64 * 255.0);
    let top_y = top_mean(&hist_y, TOP_LUMA);

    let mut hist_c = [0u16; 256];
    let mut sum_c: u32 = 0;
    for i in 0..CHROMA_LEN {
        let cb = a[LUMA_LEN + i].abs_diff(b[LUMA_LEN + i]);
        let cr = a[LUMA_LEN + CHROMA_LEN + i].abs_diff(b[LUMA_LEN + CHROMA_LEN + i]);
        let d = cb.max(cr);
        hist_c[d as usize] += 1;
        sum_c += d as u32;
    }
    let global_c = sum_c as f64 / (CHROMA_LEN as f64 * 255.0);
    let top_c = top_mean(&hist_c, TOP_CHROMA);

    // Small noise floors absorb resizing / JPEG re-encoding interpolation error
    // without letting localized changes (such as different text) slip through.
    let global_err = global_y.max(global_c);
    let local_err = (top_y - 0.015).max(0.0).max((top_c - 0.015).max(0.0));
    let global_pen = (global_err - 0.005).max(0.0);
    let local_pen = local_err * 0.65;
    let penalty = global_pen.max(local_pen);
    ((1.0 - penalty).clamp(0.0, 1.0) * 100.0).round() as u8
}

/// Similarity percentage (0..=100) between two entries. Uses the fine
/// fingerprint when both entries have one, falling back to 64-bit dHash.
pub fn similarity(a: &Entry<'_>, b: &Entry<'_>) -> u8 {
    if let (Some(da), Some(db)) = (a.detail, b.detail) {
        if da.len() == DETAIL_LEN && db.len() == DETAIL_LEN {
            return detail_similarity(da, db);
        }
    }
    let d = distance(a.hash, b.hash);
    (((64 - d) * 100 + 32) / 64) as u8
}

fn find(parent: &mut [usize], mut i: usize) -> usize {
    while parent[i] != i {
        parent[i] = parent[parent[i]];
        i = parent[i];
    }
    i
}

/// Groups of indices into `entries` (two or more each) that look alike.
/// Groups and their members keep the order of `entries`.
pub fn groups(entries: &[Entry<'_>], level: Level) -> Vec<Vec<usize>> {
    groups_except(entries, level, &HashSet::new())
}

/// Like `groups`, but pairs in `excluded` (smaller index first) are never
/// joined directly. Grouping is transitive, so a third entry that looks like
/// both can still bring them together.
pub fn groups_except(entries: &[Entry<'_>], level: Level, excluded: &HashSet<(usize, usize)>) -> Vec<Vec<usize>> {
    let lim = level.limits();
    let n = entries.len();
    let mut parent: Vec<usize> = (0..n).collect();
    // Split the coarse hash into `max_distance + 1` chunks: two hashes within
    // `max_distance` bits must agree on at least one whole chunk (pigeonhole),
    // so only pairs sharing a chunk bucket need comparing.
    let chunks = lim.max_distance + 1;
    let span = |c: u32| (c * 64 / chunks, (c + 1) * 64 / chunks);
    let mut buckets: HashMap<(u32, u64), Vec<usize>> = HashMap::new();
    for (i, e) in entries.iter().enumerate() {
        for c in 0..chunks {
            let (lo, hi) = span(c);
            let mask = if hi - lo >= 64 { u64::MAX } else { (1u64 << (hi - lo)) - 1 };
            buckets.entry((c, (e.hash >> lo) & mask)).or_default().push(i);
        }
    }
    // Avoid re-running the fine check when the same pair meets in multiple buckets.
    let mut checked: HashSet<(usize, usize)> = HashSet::new();
    for members in buckets.values() {
        for (a, &i) in members.iter().enumerate() {
            for &j in &members[a + 1..] {
                let pair = (i.min(j), i.max(j));
                if !checked.insert(pair) {
                    continue;
                }
                let (x, y) = (&entries[i], &entries[j]);
                let ar = aspect(x) / aspect(y);
                if distance(x.hash, y.hash) <= lim.max_distance
                    && ar <= lim.max_aspect_ratio
                    && ar >= 1.0 / lim.max_aspect_ratio
                    && colors_close(x.color, y.color, lim.max_color_diff)
                    && !excluded.contains(&pair)
                    && similarity(x, y) >= lim.min_similarity
                {
                    let (ri, rj) = (find(&mut parent, i), find(&mut parent, j));
                    if ri != rj {
                        parent[ri.max(rj)] = ri.min(rj);
                    }
                }
            }
        }
    }
    let mut by_root: HashMap<usize, Vec<usize>> = HashMap::new();
    for i in 0..n {
        let r = find(&mut parent, i);
        by_root.entry(r).or_default().push(i);
    }
    let mut out: Vec<Vec<usize>> = by_root.into_values().filter(|g| g.len() > 1).collect();
    out.sort_by_key(|g| g[0]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageFormat, Rgb, RgbImage};
    use std::io::Cursor;

    fn picture(w: u32, h: u32, seed: u32) -> DynamicImage {
        DynamicImage::ImageRgb8(RgbImage::from_fn(w, h, |x, y| {
            let fx = x as f32 / w as f32;
            let fy = y as f32 / h as f32;
            let v = ((fx * 7.0 + seed as f32).sin() * (fy * 5.0 + seed as f32 * 2.0).cos() * 127.0 + 128.0) as u8;
            Rgb([v, v / 2, 255 - v])
        }))
    }

    fn jpeg_roundtrip(img: &DynamicImage, quality: u8) -> DynamicImage {
        let mut buf = Cursor::new(Vec::new());
        let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buf, quality);
        enc.encode_image(&img.to_rgb8()).unwrap();
        image::load_from_memory_with_format(buf.get_ref(), ImageFormat::Jpeg).unwrap()
    }

    /// Synthesizes a magazine-like page: shared white background, header bar,
    /// decorative border, and photo frame, with text lines driven by `text_seed`.
    fn magazine_page(w: u32, h: u32, text_seed: u64) -> DynamicImage {
        let mut img = RgbImage::from_pixel(w, h, Rgb([250, 250, 248]));
        // Shared top header bar.
        for y in 20..52 {
            for x in 24..(w - 24) {
                img.put_pixel(x, y, Rgb([40, 60, 110]));
            }
        }
        // Shared photo block in the upper-left.
        for y in 72..240 {
            for x in 24..210 {
                let r = ((x * 255 / w) as u8).saturating_add(40);
                let g = ((y * 255 / h) as u8).saturating_add(30);
                img.put_pixel(x, y, Rgb([r, g, 120]));
            }
        }
        // Deterministic pseudo-random headline and body text strokes.
        let mut s = text_seed ^ 0x9e37_79b9_7f4a_7c15;
        let mut next = || {
            s ^= s << 13;
            s ^= s >> 7;
            s ^= s << 17;
            s
        };
        // Headline block to the right of the photo.
        for line in 0..4 {
            let y0 = 84 + line * 36;
            let len = 60 + (next() as u32 % 85);
            for cx in (226..(226 + len).min(w - 28)).step_by(12) {
                let pat = next();
                for dy in 0..18 {
                    for dx in 0..9 {
                        if (pat >> ((dx + dy) % 60)) & 1 == 1 {
                            img.put_pixel(cx + dx, y0 + dy, Rgb([30, 30, 30]));
                        }
                    }
                }
            }
        }
        // Two-column body text in the lower half.
        for col in 0..2 {
            let x_start = if col == 0 { 28 } else { w / 2 + 12 };
            let col_w = w / 2 - 44;
            for line in 0..12 {
                let y0 = 264 + line * 18;
                if y0 + 10 >= h - 24 {
                    break;
                }
                // Paragraph breaks and varying line lengths like real articles.
                if (next() % 6) == 0 {
                    continue;
                }
                let line_len = (col_w / 2) + (next() as u32 % (col_w / 2).max(1));
                for cx in (x_start..(x_start + line_len).min(w - 24)).step_by(7) {
                    let pat = next();
                    if pat & 3 == 0 {
                        continue; // space / punctuation
                    }
                    for dy in 0..9 {
                        for dx in 0..5 {
                            if (pat >> ((dx * 3 + dy) % 60)) & 1 == 1 {
                                img.put_pixel(cx + dx, y0 + dy, Rgb([45, 45, 45]));
                            }
                        }
                    }
                }
            }
        }
        DynamicImage::ImageRgb8(img)
    }

    fn from_img(img: &DynamicImage) -> (Fingerprint, u32, u32) {
        (fingerprint(img), img.width(), img.height())
    }

    fn entry_of(item: &(Fingerprint, u32, u32)) -> Entry<'_> {
        Entry {
            hash: item.0.hash,
            color: item.0.color,
            detail: Some(&item.0.detail),
            width: item.1,
            height: item.2,
        }
    }

    fn coarse(hash: u64, width: u32, height: u32) -> Entry<'static> {
        Entry { hash, color: 0x808080, detail: None, width, height }
    }

    #[test]
    fn resized_and_reencoded_copy_is_exact() {
        let a = picture(800, 600, 1);
        let b = jpeg_roundtrip(&a.resize(400, 300, FilterType::Lanczos3), 75);
        let c = picture(800, 600, 9);
        let fa = from_img(&a);
        let fb = from_img(&b);
        let fc = from_img(&c);
        let entries = [entry_of(&fa), entry_of(&fb), entry_of(&fc)];
        assert_eq!(similarity(&entries[0], &entries[1]), 100);
        assert!(similarity(&entries[0], &entries[2]) < 80);
        assert_eq!(groups(&entries, Level::Exact), vec![vec![0, 1]]);
    }

    #[test]
    fn magazine_pages_with_same_layout_and_different_text_do_not_match() {
        let page1 = magazine_page(380, 512, 1);
        let page1_reencoded = jpeg_roundtrip(&page1.resize(260, 350, FilterType::Lanczos3), 80);
        let page2 = magazine_page(380, 512, 2);

        // Notice that 64-bit dHash alone is very close between page1 and page2,
        // which is why 64-bit dHash falsely grouped different magazine pages.
        let f1 = from_img(&page1);
        let f1_copy = from_img(&page1_reencoded);
        let f2 = from_img(&page2);
        let entries = [entry_of(&f1), entry_of(&f1_copy), entry_of(&f2)];

        // Same page resized + JPEG re-saved is 100% (Exact).
        assert_eq!(similarity(&entries[0], &entries[1]), 100);
        // Different text on the same layout must not match at Exact or Close (and even Similar).
        let diff_text_sim = similarity(&entries[0], &entries[2]);
        assert!(diff_text_sim < 95, "expected different-text magazine pages < 95%, got {diff_text_sim}%");
        assert_eq!(groups(&entries, Level::Exact), vec![vec![0, 1]]);
        assert_eq!(groups(&entries, Level::Close), vec![vec![0, 1]]);
        assert_eq!(groups(&entries, Level::Similar), vec![vec![0, 1]]);
    }

    #[test]
    fn magazine_pages_with_only_caption_text_changed_are_not_exact_or_close() {
        // 85%+ of the page is identical (shared photo + header + white margins);
        // only a compact caption strip (~10% of the area) has different text.
        let make = |caption_seed: u64| {
            let mut img = magazine_page(380, 512, 42).to_rgb8();
            // Wipe the lower caption band and draw different text there.
            for y in 420..480 {
                for x in 28..(380 - 28) {
                    img.put_pixel(x, y, Rgb([250, 250, 248]));
                }
            }
            let mut s = caption_seed ^ 0xa076_1d64_78bd_642f;
            let mut next = || {
                s ^= s << 13;
                s ^= s >> 7;
                s ^= s << 17;
                s
            };
            for line in 0..3 {
                let y0 = 426 + line * 16;
                let len = 140 + (next() as u32 % 160);
                for cx in (32..(32 + len).min(348)).step_by(8) {
                    let pat = next();
                    if pat & 3 == 0 {
                        continue;
                    }
                    for dy in 0..10 {
                        for dx in 0..6 {
                            if (pat >> ((dx * 2 + dy) % 60)) & 1 == 1 {
                                img.put_pixel(cx + dx, y0 + dy, Rgb([35, 35, 35]));
                            }
                        }
                    }
                }
            }
            DynamicImage::ImageRgb8(img)
        };
        let a = make(1);
        let b = make(2);
        let fa = from_img(&a);
        let fb = from_img(&b);
        let entries = [entry_of(&fa), entry_of(&fb)];
        // 64-bit dHash alone is almost identical (distance <= 2 -> old 97% false positive).
        assert!(distance(fa.0.hash, fb.0.hash) <= 2, "test premise: coarse dHash should be close");
        let sim = similarity(&entries[0], &entries[1]);
        assert!(sim < 98, "expected caption-different pages < 98%, got {sim}%");
        assert!(groups(&entries, Level::Exact).is_empty());
        assert!(groups(&entries, Level::Close).is_empty());
    }

    #[test]
    fn small_tint_or_edit_lands_in_close_or_similar() {
        let a = picture(512, 384, 3);
        // Uniform slight brightness shift (+10/255 ≈ 4%).
        let brighter = DynamicImage::ImageRgb8(RgbImage::from_fn(512, 384, |x, y| {
            let p = a.to_rgb8().get_pixel(x, y).0;
            Rgb([p[0].saturating_add(10), p[1].saturating_add(10), p[2].saturating_add(10)])
        }));
        let fa = from_img(&a);
        let fb = from_img(&brighter);
        let entries = [entry_of(&fa), entry_of(&fb)];
        let sim = similarity(&entries[0], &entries[1]);
        assert!((96..=99).contains(&sim), "expected slight brightness edit in 96..=99%, got {sim}%");
        assert!(groups(&entries, Level::Exact).is_empty());
        assert_eq!(groups(&entries, Level::Similar), vec![vec![0, 1]]);
    }

    #[test]
    fn flat_images_differ_by_color() {
        let red = DynamicImage::ImageRgb8(RgbImage::from_pixel(64, 64, Rgb([200, 0, 0])));
        let blue = DynamicImage::ImageRgb8(RgbImage::from_pixel(64, 64, Rgb([0, 0, 200])));
        let fr = from_img(&red);
        let fb = from_img(&blue);
        assert_eq!(dhash(&red), dhash(&blue));
        assert!(groups(&[entry_of(&fr), entry_of(&fb)], Level::Similar).is_empty());
        assert_eq!(groups(&[entry_of(&fr), entry_of(&fr)], Level::Exact), vec![vec![0, 1]]);
    }

    #[test]
    fn local_color_swap_is_rejected() {
        // Two images with identical grayscale luminance and same overall average
        // colour, but swapped red/blue regions.
        let make = |flip: bool| {
            DynamicImage::ImageRgb8(RgbImage::from_fn(256, 256, |x, _y| {
                let left = (x < 128) ^ flip;
                // Roughly equal luminance (~120), opposite chroma.
                if left { Rgb([200, 90, 90]) } else { Rgb([70, 120, 220]) }
            }))
        };
        let fa = from_img(&make(false));
        let fb = from_img(&make(true));
        let entries = [entry_of(&fa), entry_of(&fb)];
        assert!(similarity(&entries[0], &entries[1]) < 90);
        assert!(groups(&entries, Level::Similar).is_empty());
    }

    #[test]
    fn groups_by_distance_and_aspect_fallback() {
        let base = 0x0123_4567_89ab_cdefu64;
        let entries = [
            coarse(base, 800, 600),
            coarse(0xffff_0000_ffff_0000, 800, 600),
            coarse(base ^ 0b1, 400, 300),                    // 1 bit off (98%), same shape
            coarse(base, 600, 800),                          // exact hash but portrait
            coarse(base ^ (0xff << 56) ^ (0xff << 8), 800, 600), // 16 bits off
            coarse(0xffff_0000_ffff_0000, 1600, 1200),       // 0 bits off (100%)
        ];
        assert_eq!(groups(&entries, Level::Exact), vec![vec![1, 5]]);
        assert_eq!(groups(&entries, Level::Close), vec![vec![0, 2], vec![1, 5]]);
    }

    #[test]
    fn groups_are_transitive() {
        // a~b (1 bit, 98%) and b~c (1 bit, 98%) join even though a and c are 2 bits (97%).
        let entries = [coarse(0, 10, 10), coarse(0b1, 10, 10), coarse(0b11, 10, 10)];
        assert_eq!(groups(&entries, Level::Close), vec![vec![0, 1, 2]]);
    }

    #[test]
    fn excluded_pair_is_not_joined() {
        let ex = |pairs: &[(usize, usize)]| pairs.iter().copied().collect::<HashSet<_>>();
        // Chain: 0~1 and 1~2 are 1 bit apart (98%), 0 and 2 are 2 bits apart (97% < 98%).
        let chain = [coarse(0, 10, 10), coarse(0b1, 10, 10), coarse(0b11, 10, 10)];
        assert_eq!(groups_except(&chain, Level::Close, &ex(&[])), vec![vec![0, 1, 2]]);
        assert_eq!(groups_except(&chain, Level::Close, &ex(&[(0, 1)])), vec![vec![1, 2]]);
        assert!(groups_except(&chain, Level::Close, &ex(&[(0, 1), (1, 2)])).is_empty());
        // All three are mutually exact (0 bits): excluding one pair doesn't split them.
        let tight = [coarse(0, 10, 10), coarse(0, 10, 10), coarse(0, 10, 10)];
        assert_eq!(groups_except(&tight, Level::Exact, &ex(&[(0, 1)])), vec![vec![0, 1, 2]]);
        assert!(groups_except(&tight, Level::Exact, &ex(&[(0, 1), (0, 2), (1, 2)])).is_empty());
    }

    #[test]
    fn levels_widen_the_net() {
        let base = 0x0123_4567_89ab_cdefu64;
        let entries = [
            coarse(base, 800, 600),
            coarse(base, 800, 600),           // 0 bits (100%)
            coarse(base ^ 0b1, 800, 600),     // 1 bit (98%)
            coarse(base ^ 0b111, 800, 600),   // 3 bits from 0 (95%), 2 bits from 2 (97%)
            coarse(base ^ 0xffff, 800, 600),  // 16 bits away
        ];
        assert_eq!(groups(&entries, Level::Exact), vec![vec![0, 1]]);
        assert_eq!(groups(&entries, Level::Close), vec![vec![0, 1, 2]]);
        assert_eq!(groups(&entries, Level::Similar), vec![vec![0, 1, 2, 3]]);
    }

    #[test]
    fn chunk_buckets_find_every_pair_within_limit() {
        let mut seed = 0x9e37_79b9_7f4a_7c15u64;
        let mut next = || {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            seed
        };
        // Same fine detail so only the coarse bucketing is exercised up to `max_distance`.
        let same_detail = vec![128u8; DETAIL_LEN];
        for level in [Level::Exact, Level::Close, Level::Similar] {
            let max = level.limits().max_distance;
            let a = next();
            let mut b = a;
            for _ in 0..max {
                b ^= 1 << (next() % 64);
            }
            assert!(distance(a, b) <= max);
            let ea = Entry { hash: a, color: 0x808080, detail: Some(&same_detail), width: 10, height: 10 };
            let eb = Entry { hash: b, color: 0x808080, detail: Some(&same_detail), width: 10, height: 10 };
            assert_eq!(groups(&[ea, eb], level), vec![vec![0, 1]]);
        }
    }
}
