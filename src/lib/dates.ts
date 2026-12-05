import type { Item } from "./api";

/**
 * 「撮影日」の並びに使う日付：撮影日、無ければ元ファイルの作成日と更新日の早いほう、
 * それも無ければ追加日（docs/EXIF.md）。`src-tauri/src/db.rs` の `PHOTO_DATE` と同じ。
 */
export function photoDate(i: Pick<Item, "takenAt" | "fileCreatedAt" | "fileModifiedAt" | "importedAt">): number {
  if (i.takenAt != null) return i.takenAt;
  const files = [i.fileCreatedAt, i.fileModifiedAt].filter((t): t is number => t != null);
  return files.length ? Math.min(...files) : i.importedAt;
}
