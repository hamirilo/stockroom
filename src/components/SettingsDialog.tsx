// The settings screen (⌘,), see docs/SETTINGS.md: the app's pages (一般,
// サイドバー, ブラウザ拡張, Claude; settings.json and this PC), then the open
// library's (概要, 種類, 親子の紐づけ, サイドバー, フォルダの共有; stored in its library.db; 受け取りフォルダ is kept
// for the library in settings.json, as its paths are this PC's: docs/WATCH.md). Changes are saved as
// they are made. The frame and rows are SettingsFrame's, the same in every
// tool (desktop-platform UI §9).
import {
  Bot,
  Video,
  FolderInput,
  FolderOpen,
  Image as ImageIcon,
  Info,
  Library,
  Link2,
  PanelLeft,
  Puzzle,
  Settings,
  Shapes,
  Share2,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { useShallow } from "zustand/react/shallow";
import { setLinks, transferAllOfKind } from "../lib/actions";
import { api, formatBytes, KINDS, kindLabel, type ItemKind, type SortKey } from "../lib/api";
import type { GroupBy } from "../lib/grouping";
import { SIDEBAR_ENTRIES } from "../lib/librarySettings";
import { BUILD_NAME, buildHas, NO_UPDATE, OFF_SETTINGS } from "../lib/limits";
import { isMac } from "../lib/shortcuts";
import { appVersion } from "../lib/update";
import appIcon from "../../src-tauri/icons/128x128@2x.png";
import { sidebarHidden, usedKinds, useStore, type Layout, type SettingsTab } from "../store";
import { GROUPS, LAYOUTS, SORTS } from "./ViewMenu";
import { WebImportSettings } from "./WebImportDialog";
import { ClaudeSettings } from "./ClaudeSettings";
import { ShareSettings } from "./ShareDialog";
import { WatchSettings } from "./WatchSettings";
import { RadioRows, Row, RowButton, Section, SettingsFrame, type SettingsGroup } from "./SettingsFrame";
import { UpdateSection } from "./UpdateSection";
import { LinksAbout } from "./LinksAbout";

export const SETTINGS_KEY = isMac ? "⌘," : "Ctrl+,";

const KIND_ICON: Record<ItemKind, React.ReactNode> = {
  image: <ImageIcon size={14} />,
  video: <Video size={14} />,
};

type Page = { id: SettingsTab; label: string; icon: React.ReactNode };

/** Saved for the app (settings.json and this PC). */
const APP_PAGES: Page[] = [
  { id: "general", label: "一般", icon: <Settings size={15} /> },
  { id: "sidebar", label: "サイドバー", icon: <PanelLeft size={15} /> },
  { id: "extension", label: "ブラウザ拡張", icon: <Puzzle size={15} /> },
  { id: "claude", label: "Claude", icon: <Bot size={15} /> },
];

/** Saved in the open library (library.db). */
const LIBRARY_PAGES: Page[] = [
  { id: "library", label: "概要", icon: <Info size={15} /> },
  { id: "libraryKinds", label: "種類", icon: <Shapes size={15} /> },
  { id: "libraryLinks", label: "親子の紐づけ", icon: <Link2 size={15} /> },
  { id: "librarySidebar", label: "サイドバー", icon: <PanelLeft size={15} /> },
  { id: "libraryShare", label: "フォルダの共有", icon: <Share2 size={15} /> },
  { id: "libraryWatch", label: "受け取りフォルダ", icon: <FolderInput size={15} /> },
];

/** Pages of this build: one with fewer features leaves some out (src/lib/limits.ts). */
const inBuild = (p: Page) => !OFF_SETTINGS.has(p.id);

/** ⌘, opens the screen on the page shown last (or closes it). Esc is the frame's. */
function useSettingsKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useStore.getState();
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key === ",") {
        e.preventDefault();
        s.openSettings(s.settingsTab ? null : "last");
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
}

export function SettingsDialog() {
  useSettingsKeys();
  const tab = useStore((s) => s.settingsTab);
  return tab ? <Dialog tab={tab} /> : null;
}

function Dialog({ tab }: { tab: SettingsTab }) {
  const openSettings = useStore((s) => s.openSettings);
  const library = useStore((s) => s.library);
  const close = useCallback(() => openSettings(null), [openSettings]);

  const groups: SettingsGroup<SettingsTab>[] = [
    { title: "アプリ全体", pages: APP_PAGES.filter(inBuild) },
    // Only with a library open: its settings are stored in it.
    ...(library
      ? [{ title: `ライブラリ「${library.name}」`, sub: "このライブラリに保存", pages: LIBRARY_PAGES.filter(inBuild) }]
      : []),
  ];

  return (
    <SettingsFrame groups={groups} page={tab} onPage={openSettings} onClose={close}>
      {tab === "general" && <GeneralPage />}
      {tab === "sidebar" && <AppSidebarPage />}
      {tab === "extension" && <WebImportSettings />}
      {tab === "claude" && <ClaudeSettings />}
      {tab === "library" && <LibraryPage />}
      {tab === "libraryKinds" && <LibraryKindsPage />}
      {tab === "libraryLinks" && <LibraryLinksPage />}
      {tab === "librarySidebar" && <LibrarySidebarPage />}
      {tab === "libraryShare" && <ShareSettings />}
      {tab === "libraryWatch" && <WatchSettings />}
    </SettingsFrame>
  );
}

/** One of a list of things to pick, in a section. */
function Check({
  checked,
  disabled,
  onChange,
  children,
  hint,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
  children: React.ReactNode;
  hint?: React.ReactNode;
}) {
  return (
    <label className={`flex items-start gap-2.5 px-3 py-2 ${disabled ? "opacity-50" : "cursor-pointer"}`}>
      <input
        type="checkbox"
        className="mt-0.5 size-4 shrink-0 accent-[var(--color-accent)]"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">{children}</span>
        {hint && <span className="mt-0.5 block text-xs text-dim">{hint}</span>}
      </span>
    </label>
  );
}

// ------------------------------------------------------------- 一般

function GeneralPage() {
  const app = useStore((s) => s.appSettings);
  const save = useStore((s) => s.saveAppSettings);
  return (
    <div>
      <Section title="外観">
        <RadioRows
          name="appearance"
          value={app?.appearance}
          disabled={!app}
          onChange={(appearance) => save({ appearance })}
          options={[
            { value: "system", label: "システムに合わせる", hint: "macOS・Windows の外観の設定に従います" },
            { value: "light", label: "ライト" },
            { value: "dark", label: "ダーク" },
          ]}
        />
      </Section>
      <Section title="起動したとき">
        <RadioRows
          name="startup"
          value={app?.startup}
          disabled={!app}
          onChange={(startup) => save({ startup })}
          options={[
            {
              value: "last",
              label: "前回のライブラリを開く",
              hint: "見つからないとき（外付けドライブが未接続など）は、ライブラリの一覧を出します",
            },
            { value: "choose", label: "ライブラリを選ぶ", hint: "最近使ったライブラリとお気に入りの一覧から選びます" },
          ]}
        />
      </Section>
      <ViewDefaultsSection />
      <EditFolderSection />
      {NO_UPDATE ? (
        <VersionSection />
      ) : (
        <UpdateSection autoUpdate={app?.autoUpdate} onAutoUpdate={(autoUpdate) => save({ autoUpdate })} />
      )}
    </div>
  );
}

const selectClass = "min-w-0 rounded border border-edge bg-bg px-1.5 py-1 text-fg";

/**
 * 一覧の見せ方の既定（docs/VIEW_PREFS.md）。並び順・グループ・レイアウトを覚えていない
 * 表示はこれで開く。この PC に保存する。
 */
function ViewDefaultsSection() {
  const d = useStore((s) => s.defaultPrefs);
  const set = useStore((s) => s.setDefaultPrefs);
  return (
    <Section
      title="一覧の見せ方の既定"
      sub="並び順・グループ・レイアウトは表示（フォルダ・タグ・「すべて」など）ごとに覚えます。まだ変えていない表示はここで決めた見せ方で開きます"
    >
      <Row label="並び順">
        <select
          aria-label="既定の並び順"
          value={d.sort}
          onChange={(e) => set({ sort: e.target.value as SortKey })}
          className={selectClass}
        >
          {/* 手動はフォルダだけなので既定にしない。 */}
          {SORTS.filter((o) => o.key !== "manual").map((o) => (
            <option key={o.key} value={o.key}>
              {o.label}
            </option>
          ))}
        </select>
        <select
          aria-label="既定の向き"
          value={d.desc ? "desc" : "asc"}
          onChange={(e) => set({ desc: e.target.value === "desc" })}
          className={selectClass}
        >
          <option value="desc">降順</option>
          <option value="asc">昇順</option>
        </select>
      </Row>
      <Row label="グループ">
        <select
          aria-label="既定のグループ分け"
          value={d.groupBy}
          onChange={(e) => set({ groupBy: e.target.value as GroupBy })}
          className={selectClass}
        >
          {GROUPS.map((g) => (
            <option key={g.key} value={g.key}>
              {g.label}
            </option>
          ))}
        </select>
      </Row>
      <Row label="レイアウト">
        <select
          aria-label="既定のレイアウト"
          value={d.layout}
          onChange={(e) => set({ layout: e.target.value as Layout })}
          className={selectClass}
        >
          {LAYOUTS.map((l) => (
            <option key={l.key} value={l.key}>
              {l.label}
            </option>
          ))}
        </select>
      </Row>
    </Section>
  );
}

/** Where "編集用に書き出して開く" puts its copies (docs/OPEN_EXTERNAL.md). */
function EditFolderSection() {
  const app = useStore((s) => s.appSettings);
  const save = useStore((s) => s.saveAppSettings);
  const [fallback, setFallback] = useState<string | null>(null);
  useEffect(() => {
    api.defaultEditFolder().then(setFallback, () => setFallback(null));
  }, []);
  const custom = app?.editFolder ?? null;
  const folder = custom ?? fallback;
  const pick = async () => {
    const dir = await open({ directory: true, title: "書き出し先を選択", defaultPath: folder ?? undefined });
    if (typeof dir === "string") save({ editFolder: dir });
  };
  return (
    <Section
      title="外部アプリで編集"
      sub="「編集用に書き出して開く」は、ここにコピーを書き出してから開きます。ライブラリの中のファイルは変わりません"
    >
      <Row
        label="書き出し先"
        hint={
          <span className="block truncate" title={folder ?? undefined}>
            {folder ?? "—"}
            {!custom && "（既定）"}
          </span>
        }
      >
        <RowButton onClick={() => void pick()} disabled={!app}>
          変更…
        </RowButton>
        <RowButton onClick={() => save({ editFolder: null })} disabled={!custom}>
          既定に戻す
        </RowButton>
      </Row>
    </Section>
  );
}

/**
 * The アップデート section's stand-in in a build without in-app updates
 * (src/lib/limits.ts): which app and version this is.
 */
function VersionSection() {
  const version = appVersion();
  return (
    <Section title="バージョン">
      <Row
        icon={<img src={appIcon} alt="" className="size-10" draggable={false} />}
        label={
          <span className="font-medium">
            {BUILD_NAME} <span className="font-normal text-dim tabular-nums">{version || "（開発版）"}</span>
          </span>
        }
        hint="このビルドはアプリの中では更新しません"
      />
    </Section>
  );
}

// ----------------------------------------------------- このライブラリ

/** The library's name and place, and how much is in it. */
function LibraryPage() {
  const library = useStore((s) => s.library);
  const kinds = useStore((s) => s.counts.kinds);
  const [size, setSize] = useState<number | null>(null);
  useEffect(() => {
    if (library) api.librarySize().then(setSize, () => setSize(null));
  }, [library]);

  if (!library) return <p className="mt-8 text-center text-dim">ライブラリを開いていません</p>;
  const total = Object.values(kinds).reduce((a, n) => a + (n ?? 0), 0);

  return (
    <div>
      <Section title="ライブラリ">
        <Row
          icon={<Library size={18} className="text-accent" />}
          label={<span className="font-medium">{library.name}</span>}
          hint={
            <>
              <span className="block truncate" title={library.root}>
                {library.root}
              </span>
              <span className="tabular-nums">
                {total} 件{size !== null && ` · ${formatBytes(size)}`}
              </span>
            </>
          }
        >
          <RowButton onClick={() => useStore.getState().run(() => api.revealPath(library.root))}>
            <FolderOpen size={13} />
            {isMac ? "Finder で表示" : "エクスプローラで表示"}
          </RowButton>
        </Row>
      </Section>
    </div>
  );
}

/** Which kinds the library uses, and moving a whole kind to another library. */
function LibraryKindsPage() {
  const library = useStore((s) => s.library);
  const kinds = useStore((s) => s.counts.kinds);
  const used = useStore(useShallow(usedKinds));
  const setUsedKinds = useStore((s) => s.setUsedKinds);
  if (!library) return <p className="mt-8 text-center text-dim">ライブラリを開いていません</p>;
  // Only the kinds this build handles (src/lib/limits.ts).
  const offered = KINDS.filter((k) => buildHas(k.kind));
  const dropped = offered.filter((k) => !used.includes(k.kind) && (kinds[k.kind] ?? 0) > 0);

  return (
    <div>
      <Section
        title="使う種類"
        sub="使う種類が一覧と種類の絞り込みに出ます"
      >
        {offered.map(({ kind, label }) => {
          const on = used.includes(kind);
          const n = kinds[kind] ?? 0;
          return (
            <Check
              key={kind}
              checked={on}
              // At least one kind stays.
              disabled={on && used.length === 1}
              onChange={(v) => setUsedKinds(v ? [...used, kind] : used.filter((k) => k !== kind))}
            >
              {KIND_ICON[kind]}
              {label}
              {n > 0 && <span className="text-xs text-dim tabular-nums">（{n} 件）</span>}
            </Check>
          );
        })}
      </Section>
      {dropped.length > 0 && (
        <p className="mt-2 rounded-md bg-raised px-2.5 py-1.5 text-xs text-dim">
          {dropped.map((k) => `${k.label} ${kinds[k.kind]} 件`).join("、")}
          は一覧に出なくなります。アイテムは消えません（チェックを戻すとまた出ます）
        </p>
      )}
      {/* A kind at a time (one library per kind is what moving all is for). */}
      {KINDS.some((k) => (kinds[k.kind] ?? 0) > 0) && (
        <Section title="別のライブラリへ移す" sub="種類ごとに、すべてのアイテムを別のライブラリへ移します">
          {KINDS.filter((k) => (kinds[k.kind] ?? 0) > 0).map(({ kind }) => (
            <Row
              key={kind}
              icon={<span className="text-dim">{KIND_ICON[kind]}</span>}
              label={
                <>
                  {kindLabel(kind)}
                  <span className="ml-1.5 text-xs text-dim tabular-nums">{kinds[kind]} 件</span>
                </>
              }
            >
              <RowButton
                onClick={() => {
                  useStore.getState().openSettings(null);
                  transferAllOfKind(kind);
                }}
              >
                <FolderInput size={13} />
                すべて別のライブラリへ移す…
              </RowButton>
            </Row>
          ))}
        </Section>
      )}
    </div>
  );
}

/**
 * Parent-child links (docs/LINKS.md「説明ページ」). Off: this page explains them
 * first and turns them on from its button. On: the settings, the explanation
 * folded below them.
 */
function LibraryLinksPage() {
  const library = useStore((s) => s.library);
  const links = useStore((s) => s.librarySettings.links);
  const linksTrash = useStore((s) => s.librarySettings.linksTrash);
  const setLinksTrash = useStore((s) => s.setLinksTrash);
  if (!library) return <p className="mt-8 text-center text-dim">ライブラリを開いていません</p>;

  if (!links) {
    return (
      <div>
        <h2 className="text-[13px] font-semibold">親子の紐づけ</h2>
        <p className="mt-0.5 mb-4 text-xs text-dim">このライブラリでは使っていません。使い始める前に、どう動くかを確かめてください</p>
        <LinksAbout />
        <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-line pt-4">
          <button
            className="h-8 rounded-md bg-accent-fill px-3 text-xs font-medium text-white hover:brightness-110"
            onClick={() => void setLinks(true)}
          >
            親子の紐づけを使う
          </button>
          <span className="text-xs text-dim">このライブラリだけで使えるようになります。あとから、このページでやめられます</span>
        </div>
      </div>
    );
  }

  return (
    <div>
      <Section title="親子の紐づけ" sub="1 つのファイルに別のファイルを紐づけます（例：動画に、サムネイル案の画像）">
        <Check
          checked={links}
          onChange={(v) => void setLinks(v)}
          hint="外すと、すべての紐づけを外します（項目は残り、いまのフォルダにあるままふつうの項目に戻ります）"
        >
          親子の紐づけを使う
        </Check>
      </Section>
      <Section title="親をゴミ箱に入れたとき">
        <RadioRows
          name="linksTrash"
          value={linksTrash}
          options={[
            { value: "with", label: "子も一緒にゴミ箱へ", hint: "復元も一緒です" },
            { value: "keep", label: "子は残す", hint: "子はふつうの項目に戻り、親のフォルダに残ります（元に戻すと紐づけも戻ります）" },
          ]}
          onChange={setLinksTrash}
        />
      </Section>
      <details className="mt-6">
        <summary className="cursor-default text-[13px] font-semibold select-none marker:text-dim">親子の紐づけとは</summary>
        <div className="mt-3">
          <LinksAbout />
        </div>
      </details>
    </div>
  );
}

// ------------------------------------------------------------ サイドバー

/** A check per sidebar entry; `onChange` gets the new hidden entries. */
function SidebarChecks({
  hidden,
  onChange,
}: {
  hidden: string[];
  /** Without it the checks are shown, not changed (the app's, from a library). */
  onChange?: (ids: string[]) => void;
}) {
  return (
    <div className="py-1">
      {SIDEBAR_ENTRIES.map((e) => (
        <Check
          key={e.id}
          checked={!hidden.includes(e.id)}
          disabled={!onChange}
          onChange={(show) => onChange?.(show ? hidden.filter((x) => x !== e.id) : [...hidden, e.id])}
        >
          {e.label}
        </Check>
      ))}
    </div>
  );
}

const SIDEBAR_SUB =
  "チェックを外した項目はサイドバーに出しません。表示を隠すだけで、シェルフへ追加（B キー）などの操作はそのまま使えます。「すべて」と「ゴミ箱」はいつも出ます";

function AppSidebarPage() {
  const hidden = useStore((s) => sidebarHidden(s, "app"));
  const loaded = useStore((s) => s.appSettings !== null);
  const setSidebarHidden = useStore((s) => s.setSidebarHidden);
  return (
    <div>
      <Section title="サイドバーの項目" sub={`すべてのライブラリの既定です。${SIDEBAR_SUB}`}>
        {loaded && <SidebarChecks hidden={hidden} onChange={(ids) => setSidebarHidden(ids, "app")} />}
      </Section>
      <p className="mt-3 text-xs text-dim">
        ライブラリごとに変えるときは、そのライブラリを開いて、設定のライブラリの「サイドバー」で「このライブラリだけの設定」を選びます。
      </p>
    </div>
  );
}

function LibrarySidebarPage() {
  const library = useStore((s) => s.library);
  const own = useStore((s) => s.librarySettings.sidebarOwn);
  const hidden = useStore((s) => sidebarHidden(s));
  const setSidebarOwn = useStore((s) => s.setSidebarOwn);
  const setSidebarHidden = useStore((s) => s.setSidebarHidden);
  const openSettings = useStore((s) => s.openSettings);
  if (!library) return <p className="mt-8 text-center text-dim">ライブラリを開いていません</p>;

  return (
    <div>
      <Section title="サイドバーの項目" sub={SIDEBAR_SUB}>
        <RadioRows
          name="sidebarOwn"
          value={own ? "own" : "app"}
          onChange={(v) => setSidebarOwn(v === "own")}
          options={[
            { value: "app", label: "アプリ全体の設定を使う", hint: "どのライブラリでも同じ項目を出します。この PC の設定です" },
            { value: "own", label: "このライブラリだけの設定", hint: "ライブラリに保存され、ほかの PC で開いても同じ項目を出します" },
          ]}
        />
      </Section>
      <div className={`mt-3 rounded-lg border border-line py-1 ${own ? "bg-bg/40" : ""}`}>
        <SidebarChecks hidden={hidden} onChange={own ? (ids) => setSidebarHidden(ids) : undefined} />
        {!own && (
          <button
            onClick={() => openSettings("sidebar")}
            className="mx-3 mt-1 mb-1.5 text-xs text-accent underline-offset-2 hover:underline"
          >
            アプリ全体の設定を開く
          </button>
        )}
      </div>
    </div>
  );
}
