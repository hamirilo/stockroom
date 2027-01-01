/**
 * Every operation of the app, defined once (docs/MENUS.md §1). The menu bar,
 * the right-click menus, the list's keyboard handling and the shortcut list
 * (?) are all made from this table, so a name and its key read the same
 * everywhere.
 *
 * Keys are written like "Mod+Shift+R": Mod is ⌘ on macOS and Ctrl elsewhere.
 * The first key is the one menus show.
 */
import { appearanceLabel, nextAppearance, parseAppearance } from "./appearance";
import { OFF_COMMANDS } from "./limits";
import { viewKey } from "./viewPrefs";
import {
  Copy,
  FlipHorizontal2,
  FlipVertical2,
  FolderInput,
  ImagePlus,
  Heart,
  Layers,
  Pin,
  Trash2,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { RotateLeft, RotateRight } from "./icons";
import {
  copySelection,
  copyTags,
  createFolder,
  createFolderHere,
  createLibraryDialog,
  createSmartFolder,
  deleteSelection,
  exportLibrary,
  exportList,
  importFilesDialog,
  importFolderDialog,
  moveToLastFolder,
  linkedIn,
  makeParent,
  pickVideoThumb,
  resetVideoThumb,
  setVideoThumb,
  toggleAdopted,
  unlinkItems,
  onShelf,
  openLibraryDialog,
  openSelection,
  openSelectionForEdit,
  openSelectionWith,
  orient,
  pasteTags,
  selectionOrShown,
  setRating,
  sheetList,
  shiftFolder,
  toggleFavorite,
  togglePinned,
  toggleTray,
  transferAllOfKind,
  transferableKind,
  transferList,
  trayList,
  pickKind,
  undoLast,
} from "./actions";
import { api, kindLabel, type Item, type ItemKind } from "./api";
import { checkForUpdate, openReleaseNotes } from "./update";
import { COMPARE_ZOOM, currentFolderId, filterRowShown, listKinds, shelfShown, shownKinds, useStore, zoomLook } from "../store";
import { ALL_KINDS, kindsNoun, rangeKinds } from "./kinds";
import { useShortcutHelp } from "../components/ShortcutHelp";
import { comboText, isMac } from "./shortcuts";

type S = ReturnType<typeof useStore.getState>;

export interface Command {
  id: string;
  /** Name in the shortcut list and the default label. */
  title: string;
  /** The label for the current state ("お気に入りに追加" / "お気に入りから外す"). */
  label?: (s: S) => string;
  icon?: LucideIcon;
  /** The name under its icon in the right-click menu, when `title` is too long for it. */
  short?: string;
  keys?: string[];
  /** Kinds it applies to (all when absent): rotating is for images only. */
  kinds?: ItemKind[];
  enabled?: (s: S) => boolean;
  checked?: (s: S) => boolean;
  run: (s: S) => void;
  /**
   * Who handles the key: "grid" (the list's key handler, the default),
   * "global" (its own handler, e.g. ⌘, and ?) or
   * "menu" (only the menu bar's accelerator).
   */
  keyBy?: "grid" | "global" | "menu";
}

const sel = (s: S) => [...s.selected];
/** 開いている表示に並び順・グループ・レイアウトを覚えている。 */
const hasViewPrefs = (s: S) => {
  const key = viewKey(s.view);
  return !!key && !!s.librarySettings.views[key];
};
/** 開いている表示の見せ方が既定値と同じ（手動の並びは既定にできないので同じとみなす）。 */
const sameAsDefault = (s: S) => {
  const d = s.defaultPrefs;
  return (s.sort === "manual" || (s.sort === d.sort && s.desc === d.desc)) && s.groupBy === d.groupBy && s.layout === d.layout;
};
/** A text field has the focus (keys there are for typing). */
const typing = () => !!(document.activeElement as HTMLElement | null)?.closest?.("input, textarea, [contenteditable]");
const any = (s: S) => s.selected.size > 0;
const notTrash = (s: S) => s.view.kind !== "trash";
const live = (s: S) => any(s) && notTrash(s);
const selItems = (s: S): Item[] => {
  const byId = new Map(s.rawItems.map((i) => [i.id, i]));
  return sel(s).flatMap((id) => byId.get(id) ?? []);
};
const allHave = (s: S, f: (i: Item) => boolean) => {
  const xs = selItems(s);
  return xs.length > 0 && xs.every(f);
};
/** Links are on for this library. */
export const linksOn = (s: S) => s.librarySettings.links;
/**
 * Every selected item is a child whose parent isn't selected: it can't change folder on its own,
 * it goes where its parent goes (docs/LINKS.md; db.rs `with_linked`).
 */
const onlyChildren = (s: S) => {
  const xs = selItems(s);
  const picked = new Set(sel(s));
  return xs.length > 0 && xs.every((i) => i.parentId && !picked.has(i.parentId));
};
/** The one video selected, to give a thumbnail (docs/VIDEO.md). */
const oneVideo = (s: S): Item | undefined => {
  const xs = selItems(s);
  return live(s) && xs.length === 1 && xs[0].kind === "video" ? xs[0] : undefined;
};
/** A video and an image selected: the image can be the video's thumbnail. */
const videoAndImage = (s: S): [Item, Item] | undefined => {
  const xs = selItems(s);
  if (!live(s) || xs.length !== 2) return undefined;
  const v = xs.find((i) => i.kind === "video");
  const img = xs.find((i) => i.kind === "image");
  return v && img ? [v, img] : undefined;
};
const lastFolder = (s: S) => s.folders.find((f) => f.id === s.recentFolders[0]);

/** ⌘+ / ⌘-: the size the slider sets. */
function zoom(s: S, dir: 1 | -1) {
  // The images compared from the shelf zoom together (docs/COMPARE.md).
  if (s.comparing) {
    s.setCompareLook((l) => zoomLook(l, dir > 0 ? COMPARE_ZOOM.step : 1 / COMPARE_ZOOM.step));
  } else s.setThumbSize(Math.min(360, Math.max(80, s.thumbSize + 20 * dir)));
}

const ALL_COMMANDS: Command[] = [
  // ---------------------------------------------------------------- app
  {
    id: "app.settings",
    title: "設定…",
    keys: ["Mod+,"],
    keyBy: "global",
    run: (s) => s.openSettings("last"),
  },
  { id: "app.checkUpdate", title: "アップデートを確認…", run: () => checkForUpdate(true) },
  // Windows' ヘルプ menu (macOS has the system's about panel in the app menu):
  // the settings' アップデート section shows the app, its version and updates.
  { id: "help.about", title: "Stockroom について", run: (s) => s.openSettings("general") },
  { id: "help.releaseNotes", title: "このバージョンの更新内容", run: () => openReleaseNotes() },
  {
    id: "help.shortcuts",
    title: "キーボードショートカット",
    keys: ["?"],
    keyBy: "global",
    run: () => useShortcutHelp.getState().setOpen(true),
  },
  { id: "help.webImport", title: "ブラウザ拡張と連携…", run: (s) => s.openSettings("extension") },
  { id: "help.claude", title: "Claude と連携…", run: (s) => s.openSettings("claude") },
  { id: "help.log", title: "ログを表示", run: (s) => s.run(() => api.revealLog()) },

  // ------------------------------------------------------------ library
  // Adding is mostly done by dropping onto the window; these are the menu's way in.
  {
    id: "list.import",
    title: "追加…",
    icon: ImagePlus,
    label: (s) => `${kindsNoun(shownKinds(s))}を追加…`,
    run: () => void importFilesDialog(),
  },
  {
    id: "list.importFolder",
    title: "フォルダから追加…",
    icon: FolderInput,
    run: () => void importFolderDialog(),
  },
  { id: "library.new", title: "新しいライブラリ…", run: () => void createLibraryDialog() },
  { id: "library.open", title: "ライブラリを開く…", run: () => void openLibraryDialog() },
  {
    id: "library.transferAll",
    title: "すべてを別のライブラリへ…",
    label: (s) => {
      const kind = transferableKind(s);
      return kind ? `${kindLabel(kind)}をすべて別のライブラリへ…` : "すべてを別のライブラリへ…";
    },
    // A kind at a time (narrow to the kind first).
    enabled: (s) => {
      const kind = transferableKind(s);
      return !!kind && (s.counts.kinds[kind] ?? 0) > 0;
    },
    run: () => transferAllOfKind(),
  },

  // ------------------------------------- the range of kinds (docs/KINDS.md)
  // The sidebar's range: ⌥1… a kind, ⌥0 every kind. Keys are fixed per kind;
  // the similar view is of images whatever is picked.
  {
    id: "kinds.none",
    title: "種類で絞らない",
    keys: ["Alt+0"],
    enabled: (s) => rangeKinds(s).length > 0 && s.view.kind !== "similar",
    checked: (s) => s.filter.kinds.length === 0,
    run: () => pickKind(null),
  },
  ...ALL_KINDS.map(
    (k, i): Command => ({
      id: `kinds.${k}`,
      title: kindLabel(k),
      keys: [`Alt+${i + 1}`],
      enabled: (s) => rangeKinds(s).includes(k) && s.view.kind !== "similar",
      checked: (s) => s.filter.kinds.includes(k),
      run: () => pickKind(k),
    }),
  ),

  // --------------------------------------------------------------- view
  {
    id: "view.appearance",
    // 次へ切り替える：システム → ライト → ダーク → システム（サイドバーの下端の行では直接選ぶ）。
    title: "外観を切り替え",
    label: (s) => `外観を${appearanceLabel(nextAppearance(parseAppearance(s.appSettings?.appearance)))}にする`,
    keys: ["Mod+Shift+D"],
    run: (s) => s.saveAppSettings({ appearance: nextAppearance(parseAppearance(s.appSettings?.appearance)) }),
  },
  {
    id: "view.sidebar",
    title: "サイドバー",
    keys: ["Tab", "Mod+Alt+1"],
    checked: (s) => s.sidebarOpen,
    run: (s) => s.toggleSidebar(),
  },
  {
    id: "view.inspector",
    // The details panel's information tab: from the shelf it switches, shown it closes (docs/UI.md).
    title: "情報",
    keys: ["Mod+I", "Mod+Alt+2"],
    checked: (s) => s.inspectorOpen && s.panelTab === "info",
    run: (s) => s.togglePanelTab("info"),
  },
  {
    id: "view.shelf",
    title: "シェルフ",
    // The details panel's other tab, the same way as "情報".
    keys: ["Mod+Alt+3"],
    checked: (s) => shelfShown(s),
    run: (s) => s.togglePanelTab("shelf"),
  },
  {
    id: "view.filterRow",
    // Open or close the row of conditions under the toolbar (docs/NAVIGATION.md「ツールバー」).
    title: "絞り込みの行",
    checked: (s) => filterRowShown(s),
    // A smart folder shows it whatever the choice.
    enabled: (s) => s.view.kind !== "smart" && !s.editingSmart,
    run: (s) => s.toggleFilterRow(),
  },
  {
    id: "view.toc",
    title: "ほかのグループへ移動",
    keys: ["Mod+Alt+J"],
    // Only where the list is in sections (docs/UI.md: greyed out, not removed).
    enabled: (s) => s.sections.length > 0,
    checked: (s) => s.tocOpen,
    run: (s) => s.setTocOpen(!s.tocOpen),
  },
  {
    id: "view.zoomIn",
    title: "拡大",
    keys: ["Mod+="],
    run: (s) => zoom(s, 1),
  },
  {
    id: "view.zoomOut",
    title: "縮小",
    keys: ["Mod+-"],
    run: (s) => zoom(s, -1),
  },
  // 表示ごとの並び順・グループ・レイアウト（docs/VIEW_PREFS.md）。
  {
    id: "view.resetPrefs",
    title: "この表示を既定の見せ方に戻す",
    // 覚えたものがあるときだけ（シェルフは覚えない）。
    enabled: (s) => hasViewPrefs(s),
    run: (s) => s.resetViewPrefs(),
  },
  {
    id: "view.makeDefault",
    title: "今の見せ方を既定にする",
    enabled: (s) => !sameAsDefault(s),
    run: (s) => s.makeViewPrefsDefault(),
  },
  {
    id: "view.subfolders",
    title: "サブフォルダの内容を表示",
    checked: (s) => s.showSubfolders,
    run: (s) => s.setShowSubfolders(!s.showSubfolders),
  },
  // Parents' rows (docs/LINKS.md): their children open under them.
  {
    id: "view.openParents",
    title: "紐づけた項目をすべて開く",
    enabled: (s) => linksOn(s) && s.rawItems.some((i) => i.parentId) && s.items.some((i) => i.childIds && !s.openParents.has(i.id)),
    run: (s) => s.setAllParents(true),
  },
  {
    id: "view.closeParents",
    title: "紐づけた項目をすべて閉じる",
    enabled: (s) => linksOn(s) && s.openParents.size > 0,
    run: (s) => s.setAllParents(false),
  },
  { id: "go.folder", title: "フォルダへ…", keys: ["Mod+J"], run: (s) => s.setPicker("goto") },

  // --------------------------------------------------------------- edit
  {
    id: "edit.search",
    title: "検索",
    keys: ["Mod+F"],
    run: () => document.getElementById("search")?.focus(),
  },
  {
    id: "edit.filter",
    title: "絞り込みへ",
    keys: ["Mod+Shift+F"],
    // Opens the filter row when closed, then takes the focus to its first condition.
    run: (s) => {
      if (!filterRowShown(s)) s.toggleFilterRow();
      requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-filter-row] button:not(:disabled)")?.focus());
    },
  },
  {
    id: "edit.undo",
    title: "取り消す",
    label: (s) => {
      const last = s.undoStack.at(-1);
      return last ? `取り消す：${last.label}` : "取り消す";
    },
    icon: Undo2,
    keys: ["Mod+Z"],
    // On macOS the menu bar's item takes ⌘Z in text fields too (it stands in
    // for the system's Undo), so it is never greyed out there.
    enabled: (s) => isMac || s.undoStack.length > 0,
    run: () => (typing() ? void document.execCommand("undo") : undoLast()),
  },
  {
    id: "edit.selectAll",
    title: "すべてを選択",
    keys: ["Mod+A"],
    run: (s) => s.setSelection(s.items.map((i) => i.id)),
  },
  { id: "edit.deselect", title: "選択を解除", keys: ["Esc"], enabled: any, run: (s) => s.setSelection([]) },
  {
    id: "item.copy",
    title: "コピー",
    icon: Copy,
    keys: ["Mod+C"],
    enabled: any,
    run: (s) => void copySelection(sel(s)),
  },
  {
    id: "item.copyTags",
    title: "タグをコピー",
    keys: ["Mod+Shift+C"],
    enabled: any,
    run: (s) => void copyTags(sel(s)),
  },
  {
    id: "item.pasteTags",
    title: "タグを貼り付け",
    keys: ["Mod+Shift+V"],
    enabled: live,
    run: (s) => void pasteTags(sel(s)),
  },
  {
    id: "item.rename",
    title: "名前を変更",
    keys: ["F2", "Mod+R"],
    // Nothing selected in a folder: the folder's own name.
    enabled: (s) => s.selected.size === 1 || (s.selected.size === 0 && s.view.kind === "folder"),
    run: (s) => {
      if (s.selected.size === 1) s.requestItemRename();
      else if (s.view.kind === "folder") s.setRenamingFolder(s.view.id);
    },
  },
  {
    id: "item.trash",
    title: "ゴミ箱へ移動",
    label: (s) => (s.view.kind === "trash" ? "完全に削除" : "ゴミ箱へ移動"),
    icon: Trash2,
    keys: ["Mod+Backspace", "Delete"],
    // ⌘⌫ / Ctrl+Backspace reach the menu while typing too: in a text field
    // (the text editor, the search box) they are for deleting words.
    enabled: (s) => any(s) && !typing(),
    run: (s) => void deleteSelection(sel(s)),
  },

  // --------------------------------------------------------------- item
  {
    id: "item.show",
    title: "表示",
    keys: ["Space", "Enter"],
    // The list opens the focused item itself (Grid.tsx); this is for menus.
    keyBy: "menu",
    enabled: any,
    run: (s) => {
      const i = s.items.findIndex((x) => x.id === (s.focus && s.selected.has(s.focus) ? s.focus : sel(s)[0]));
      if (i >= 0) s.openViewer(i);
    },
  },
  // Opening in other apps (docs/OPEN_EXTERNAL.md): to look at, the stored file
  // read-only; to edit, a copy in the edit folder.
  { id: "item.open", title: "既定のアプリで開く", enabled: any, run: (s) => void openSelection(sel(s)) },
  { id: "item.openWith", title: "アプリを選んで開く…", enabled: any, run: (s) => void openSelectionWith(sel(s)) },
  {
    id: "item.openForEdit",
    title: "編集用に書き出して開く",
    enabled: any,
    run: (s) => void openSelectionForEdit(sel(s)),
  },
  {
    id: "item.reveal",
    title: "Finder / エクスプローラで表示",
    enabled: (s) => s.selected.size === 1,
    run: (s) => void s.run(() => api.revealItem(sel(s)[0])),
  },
  {
    id: "item.favorite",
    title: "お気に入り",
    label: (s) => (allHave(s, (i) => i.favorite) ? "お気に入りから外す" : "お気に入りに追加"),
    icon: Heart,
    keys: ["F"],
    enabled: live,
    checked: (s) => allHave(s, (i) => i.favorite),
    run: (s) => void toggleFavorite(sel(s)),
  },
  {
    id: "item.pin",
    title: "ピン留め",
    label: (s) => (allHave(s, (i) => i.pinnedAt !== null) ? "ピン留めを解除" : "ピン留め"),
    icon: Pin,
    keys: ["P"],
    enabled: live,
    checked: (s) => allHave(s, (i) => i.pinnedAt !== null),
    run: (s) => void togglePinned(sel(s)),
  },
  {
    id: "item.tray",
    title: "シェルフ",
    label: (s) => (sel(s).length && onShelf(sel(s)) ? "シェルフから外す" : "シェルフに追加"),
    icon: Layers,
    keys: ["B"],
    enabled: (s) => any(s) && notTrash(s),
    checked: (s) => sel(s).length > 0 && onShelf(sel(s)),
    run: (s) => void toggleTray(sel(s)),
  },
  ...[0, 1, 2, 3, 4, 5].map(
    (n): Command => ({
      id: `item.rate${n}`,
      title: n ? "★".repeat(n) : "評価なし",
      // The list handles the digits itself (Shift+digit also moves on).
      keys: [String(n)],
      keyBy: "menu",
      enabled: live,
      checked: (s) => allHave(s, (i) => i.rating === n),
      run: (s) => void setRating(sel(s), n),
    }),
  ),
  {
    id: "item.rotateCcw",
    title: "左に回転",
    short: "左回転",
    icon: RotateLeft,
    keys: ["Mod+Shift+L"],
    kinds: ["image"],
    enabled: live,
    run: (s) => void orient(sel(s), "rotateCcw"),
  },
  {
    id: "item.rotateCw",
    title: "右に回転",
    short: "右回転",
    icon: RotateRight,
    keys: ["Mod+Shift+R"],
    kinds: ["image"],
    enabled: live,
    run: (s) => void orient(sel(s), "rotateCw"),
  },
  {
    id: "item.flipH",
    title: "左右反転",
    icon: FlipHorizontal2,
    kinds: ["image"],
    enabled: live,
    run: (s) => void orient(sel(s), "flipH"),
  },
  {
    id: "item.flipV",
    title: "上下反転",
    icon: FlipVertical2,
    kinds: ["image"],
    enabled: live,
    run: (s) => void orient(sel(s), "flipV"),
  },
  {
    id: "item.resetOrientation",
    title: "元の向きに戻す",
    short: "元の向き",
    icon: Undo2,
    kinds: ["image"],
    enabled: (s) => live(s) && !allHave(s, (i) => i.rotation === 0 && !i.flipped),
    run: (s) => void orient(sel(s), "reset"),
  },

  // ---------------------------------------------------- taking things out
  {
    id: "list.export",
    title: "書き出し…",
    keys: ["Mod+E"],
    run: () => exportList(selectionOrShown()),
  },
  {
    id: "library.export",
    title: "ライブラリ全体を書き出し…",
    // Every item not in the trash, whatever the list shows (docs/EXPORT.md).
    enabled: (s) => !!s.library && Object.values(s.counts.kinds).some((n) => (n ?? 0) > 0),
    run: () => exportLibrary(),
  },
  { id: "list.sheet", title: "まとめて出力…", run: () => void sheetList(selectionOrShown()) },
  {
    id: "list.transfer",
    title: "別のライブラリへ…",
    icon: FolderInput,
    run: () => void transferList(selectionOrShown()),
  },
  {
    id: "list.tray",
    title: "シェルフにすべて追加",
    run: () => void trayList({ kind: "shown" }),
  },

  // -------------------------------------------------------------- organize
  {
    id: "item.moveTo",
    title: "フォルダへ移動…",
    keys: ["Mod+Shift+J"],
    enabled: (s) => live(s) && !onlyChildren(s),
    run: (s) => s.setPicker("move"),
  },
  {
    id: "item.moveToLast",
    title: "最後に使ったフォルダへ移動",
    label: (s) => (lastFolder(s) ? `「${lastFolder(s)!.name}」へ移動` : "最後に使ったフォルダへ移動"),
    keys: ["Shift+D"],
    enabled: (s) => live(s) && !onlyChildren(s),
    run: (s) => void moveToLastFolder(sel(s)),
  },
  {
    id: "item.newFolder",
    title: "選択から新しいフォルダ",
    enabled: (s) => live(s) && !onlyChildren(s),
    run: (s) => void createFolder(null, sel(s)),
  },
  {
    id: "item.unfile",
    title: "未分類に戻す",
    enabled: (s) => any(s) && s.view.kind === "folder" && !onlyChildren(s),
    run: (s) => {
      const folder = currentFolderId();
      if (folder) void s.run(() => api.removeFromFolder(sel(s), folder));
    },
  },
  // Parent–child links (docs/LINKS.md): the library turns them on in the settings.
  {
    id: "item.link",
    title: "親に紐づける…",
    enabled: (s) => live(s) && linksOn(s),
    run: (s) => s.setPicker("parent"),
  },
  {
    id: "item.unlink",
    title: "紐づけを外す",
    enabled: (s) => live(s) && linksOn(s) && linkedIn(sel(s)).length > 0,
    run: (s) => void unlinkItems(sel(s)),
  },
  {
    id: "item.makeParent",
    title: "親にする",
    // A child: it and its parent change places (the other children go under it too).
    enabled: (s) => live(s) && linksOn(s) && sel(s).length === 1 && !!selItems(s)[0]?.parentId,
    run: (s) => void makeParent(sel(s)[0]),
  },
  {
    id: "item.adopt",
    title: "採用にする",
    label: (s) => (selItems(s)[0]?.adopted ? "採用を外す" : "採用にする"),
    // One child at a time: the one picked among its parent's children.
    enabled: (s) => live(s) && linksOn(s) && sel(s).length === 1 && !!selItems(s)[0]?.parentId,
    checked: (s) => !!selItems(s)[0]?.adopted,
    run: (s) => void toggleAdopted(sel(s)[0]),
  },
  // A video's own thumbnail (docs/VIDEO.md).
  {
    id: "item.thumbFile",
    title: "画像ファイルをサムネイルに…",
    enabled: (s) => !!oneVideo(s),
    run: (s) => void pickVideoThumb(oneVideo(s)!.id),
  },
  {
    id: "item.thumbClipboard",
    title: "クリップボードの画像をサムネイルに",
    enabled: (s) => !!oneVideo(s),
    run: (s) => void setVideoThumb(oneVideo(s)!.id, { from: "clipboard" }),
  },
  {
    id: "item.thumbSelected",
    title: "選んだ画像を動画のサムネイルに",
    enabled: (s) => !!videoAndImage(s),
    run: (s) => {
      const [v, img] = videoAndImage(s)!;
      void setVideoThumb(v.id, { from: "item", id: img.id });
    },
  },
  {
    id: "item.thumbAdopted",
    title: "採用した子をサムネイルに",
    enabled: (s) => {
      const v = oneVideo(s);
      return !!v && linksOn(s) && s.rawItems.some((i) => i.parentId === v.id && i.adopted);
    },
    run: (s) => void setVideoThumb(oneVideo(s)!.id, { from: "adopted" }),
  },
  {
    id: "item.thumbReset",
    title: "サムネイルを動画のコマに戻す",
    enabled: (s) => !!oneVideo(s)?.ownThumb,
    run: (s) => void resetVideoThumb(oneVideo(s)!.id),
  },
  { id: "folder.new", title: "新しいフォルダ", keys: ["Mod+Shift+N"], run: () => void createFolderHere() },
  {
    id: "smart.new",
    title: "新しいスマートフォルダ",
    keys: ["Mod+Shift+Alt+N"],
    run: () => void createSmartFolder(),
  },
  ...(
    [
      ["folder.up", "フォルダを上へ", "Mod+[", -1, false],
      ["folder.down", "フォルダを下へ", "Mod+]", 1, false],
      ["folder.top", "フォルダを先頭へ", "Mod+Shift+[", -1, true],
      ["folder.bottom", "フォルダを末尾へ", "Mod+Shift+]", 1, true],
    ] as const
  ).map(
    ([id, title, key, by, toEnd]): Command => ({
      id,
      title,
      keys: [key],
      enabled: (s) => s.view.kind === "folder",
      run: (s) => s.view.kind === "folder" && void shiftFolder(s.view.id, by, toEnd),
    }),
  ),
];

/** The commands of this build: one with fewer features leaves some out (src/lib/limits.ts). */
export const COMMANDS: Command[] = ALL_COMMANDS.filter((c) => !OFF_COMMANDS.has(c.id));

const byId = new Map(COMMANDS.map((c) => [c.id, c]));

export function command(id: string): Command {
  const c = byId.get(id);
  if (!c) throw new Error(`unknown command ${id}`);
  return c;
}

/** ツールチップなどに書く、コマンドのキー（"⌘⇧N" / "Ctrl+Shift+N"）。キーはここでしか決めない。 */
export const keyText = (id: string) => comboText(command(id).keys![0]);

/**
 * Whether a command applies to the list at all (rotate: images only): when
 * the list holds only kinds it is for, or none of them never; else it
 * depends on the selection (rotating when only images are selected).
 */
export const appliesTo = (c: Command, s: S) => {
  if (!c.kinds) return true;
  const kinds = listKinds(s);
  if (kinds.every((k) => c.kinds!.includes(k))) return true;
  if (!kinds.some((k) => c.kinds!.includes(k))) return false;
  const xs = selItems(s);
  return xs.length > 0 && xs.every((i) => c.kinds!.includes(i.kind));
};

export const isEnabled = (c: Command, s: S) => appliesTo(c, s) && (c.enabled?.(s) ?? true);

export const labelOf = (c: Command, s: S) => c.label?.(s) ?? c.title;

/**
 * The last command run and from where. A key can reach both the menu bar's
 * accelerator and the list's handler (which one depends on the platform),
 * so the second of the two within a moment is dropped.
 */
let lastRun = { id: "", by: "", at: 0 };

function runFrom(c: Command, s: S, by: "key" | "menu") {
  const now = performance.now();
  if (lastRun.id === c.id && lastRun.by !== by && now - lastRun.at < 250) return;
  lastRun = { id: c.id, by, at: now };
  c.run(s);
}

/** Runs a command by id if it is enabled now (menu bar items). */
export function runCommand(id: string) {
  const c = command(id);
  const s = useStore.getState();
  if (isEnabled(c, s)) runFrom(c, s, "menu");
}

// ---------------------------------------------------------------- keys

/** The key part of a combo matched against an event (layout-independent where it can be). */
function keyMatches(key: string, e: KeyboardEvent): boolean {
  if (/^[A-Z]$/.test(key)) return e.code === `Key${key}`;
  if (/^[0-9]$/.test(key)) return e.code === `Digit${key}` || e.code === `Numpad${key}`;
  switch (key) {
    case "[":
      return e.code === "BracketLeft";
    case "]":
      return e.code === "BracketRight";
    // ⌘+: "=" on US keyboards (with or without Shift), ";" on JIS.
    case "=":
      return e.key === "=" || e.key === "+" || e.key === ";";
    case "-":
      return e.key === "-";
    case "/":
      return e.code === "Slash";
    case "Esc":
      return e.key === "Escape";
    case "Space":
      return e.key === " ";
    default:
      return e.key === key;
  }
}

/** Whether `e` is exactly `combo` (no extra modifiers; Shift is free for "="). */
export function comboMatches(combo: string, e: KeyboardEvent): boolean {
  const parts = combo.split("+");
  // "Mod+=" splits into ["Mod", "="]; a bare "+" never appears.
  const key = parts.pop()!;
  const mods = new Set(parts);
  if ((e.metaKey || e.ctrlKey) !== mods.has("Mod")) return false;
  if (e.altKey !== mods.has("Alt")) return false;
  if (key !== "=" && e.shiftKey !== mods.has("Shift")) return false;
  return keyMatches(key, e);
}

/**
 * The list's key handler: runs the command bound to `e`, if any is enabled.
 * Returns whether it took the key.
 */
export function runKey(e: KeyboardEvent): boolean {
  const s = useStore.getState();
  for (const c of COMMANDS) {
    if ((c.keyBy ?? "grid") !== "grid" || !c.keys?.some((k) => comboMatches(k, e))) continue;
    if (!appliesTo(c, s)) continue;
    e.preventDefault();
    if (c.enabled?.(s) ?? true) runFrom(c, s, "key");
    return true;
  }
  return false;
}
