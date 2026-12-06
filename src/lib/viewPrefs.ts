// 表示ごとの並び順・グループ分け・レイアウト（docs/VIEW_PREFS.md）。
// サイドバーの表示（すべて・フォルダ・タグ…）ごとに library.db の `settings` の
// `view:<表示>` に、その表示で選んだ項目だけを持つ。持っていない項目は既定値
// （アプリ全体。この PC の localStorage）に従う。
import type { SortKey, View } from "./api";
import type { GroupBy } from "./grouping";

export type Layout = "justified" | "grid" | "waterfall" | "list";

/** レイアウト。先頭が初めの既定（ツールバーの並びは ViewMenu.tsx）。 */
export const LAYOUT_KEYS: Layout[] = ["justified", "waterfall", "grid", "list"];
/** グループ分け。種類のグループは無い（サイドバーの範囲で 1 種類に絞る。docs/UI.md）。 */
export const GROUP_KEYS: GroupBy[] = ["none", "month", "rating", "tag", "folder"];
/** 並び順。手動はフォルダだけ。 */
export const SORT_KEYS: SortKey[] = ["importedAt", "takenAt", "name", "size", "dimensions", "rating", "manual"];

/** 一覧の見せ方のうち、表示ごとに覚えるもの。 */
export interface ViewPrefs {
  sort: SortKey;
  desc: boolean;
  groupBy: GroupBy;
  layout: Layout;
}

/** ある表示で選んだ項目だけ（無い項目は既定値に従う）。 */
export type SavedPrefs = Partial<ViewPrefs>;

/** 初めの既定値：追加日の新しい順、グループなし、標準のレイアウト。 */
export const INITIAL_PREFS: ViewPrefs = { sort: "importedAt", desc: true, groupBy: "none", layout: "justified" };

/** library.db の `settings` のキーの頭。 */
export const VIEW_PREFIX = "view:";

/** 表示の記憶のキー（`view:` を除く）。シェルフは自分の並び（手動）なので覚えない。 */
export function viewKey(v: View): string | null {
  switch (v.kind) {
    case "tray":
      return null;
    case "folder":
    case "smart":
    case "tag":
      return `${v.kind}:${v.id}`;
    default:
      return v.kind;
  }
}

const oneOf = <T>(list: readonly T[], v: unknown): T | undefined => list.find((x) => x === v);

/** 保存された値を読む。知らない値は読み飛ばす（古い版・新しい版で開いても壊れない）。 */
export function parseSavedPrefs(raw: unknown): SavedPrefs {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out: SavedPrefs = {};
  const sort = oneOf(SORT_KEYS, o.sort);
  if (sort) out.sort = sort;
  if (typeof o.desc === "boolean") out.desc = o.desc;
  const groupBy = oneOf(GROUP_KEYS, o.groupBy);
  if (groupBy) out.groupBy = groupBy;
  const layout = oneOf(LAYOUT_KEYS, o.layout);
  if (layout) out.layout = layout;
  return out;
}

/** 既定値として使えるもの（手動はフォルダだけなので既定にしない）。 */
export function asDefaults(p: SavedPrefs, base: ViewPrefs = INITIAL_PREFS): ViewPrefs {
  const merged = { ...base, ...p };
  return merged.sort === "manual" ? { ...merged, sort: base.sort === "manual" ? INITIAL_PREFS.sort : base.sort } : merged;
}

/** その表示で使う見せ方：覚えた項目、無ければ既定値。手動はフォルダだけ。 */
export function resolvePrefs(view: View, saved: SavedPrefs | undefined, defaults: ViewPrefs): ViewPrefs {
  const p = { ...defaults, ...saved };
  if (p.sort === "manual" && view.kind !== "folder") return { ...p, sort: defaults.sort, desc: defaults.desc };
  // 手動の並びは昇順だけ。
  if (p.sort === "manual") return { ...p, desc: false };
  return p;
}
