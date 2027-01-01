import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Image as ImageIcon,
  PanelLeftClose,
  Video,
  Folder as FolderIcon,
  FolderPlus,
  FolderSearch,
  Heart,
  Images,
  Inbox,
  Keyboard,
  Monitor,
  Moon,
  MoreHorizontal,
  Pin,
  Share2,
  Sun,
  Tag as TagIcon,
  Tags,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import {
  confirmDeleteFolder,
  confirmDeleteSmartFolder,
  confirmDeleteTag,
  createFolder,
  createSmartFolder,
  emptyTrash,
  exportList,
  pickKind,
  renameSmartFolder,
  shiftFolder,
  sortFoldersByName,
  sheetList,
  transferList,
  trayList,
  undoable,
} from "../lib/actions";
import { api, kindLabel, type Folder, type ItemKind, type KindCounts, type View } from "../lib/api";
import { inScope, rangeKinds } from "../lib/kinds";
import { APPEARANCES, parseAppearance } from "../lib/appearance";
import {
  activeConditions,
  isHidden,
  listNoun,
  placeByKind,
  sidebarEntryLabel,
  sidebarHidden,
  sidebarScope,
  usedKinds,
  useStore,
  type ListSource,
} from "../store";
import { useMenu, type MenuItem } from "./ContextMenu";
import { LibrarySwitcher } from "./LibrarySwitcher";
import { startPointerDrag } from "./DragLayer";
import { SHORTCUT_HELP_KEY, useShortcutHelp } from "./ShortcutHelp";
import { colorHex } from "../lib/colors";
import { keyText } from "../lib/commands";
import { comboText } from "../lib/shortcuts";
import { arrowTarget, onKeyboardControl, rememberFocus } from "../lib/focus";
import { composing } from "../lib/ime";
import { dragRegion } from "../lib/titleBar";

const collapsedKey = (root: string) => `collapsed:${root}`;
function loadCollapsed(root: string): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(collapsedKey(root)) ?? "[]"));
  } catch {
    return new Set();
  }
}
function saveCollapsed(root: string, c: Set<string>) {
  try {
    localStorage.setItem(collapsedKey(root), JSON.stringify([...c]));
  } catch {
    /* ignore */
  }
}

/**
 * "サイドバーから隠す" for an entry, in the settings in effect (the app's, or
 * the library's own); the toast says which.
 */
function hideItem(id: string): MenuItem {
  return {
    label: "サイドバーから隠す",
    onClick: () => {
      const s = useStore.getState();
      const scope = sidebarScope(s);
      const before = sidebarHidden(s, scope);
      s.setSidebarHidden([...before, id], scope);
      undoable("サイドバーから隠す", () => useStore.getState().setSidebarHidden(before, scope), {
        title: `「${sidebarEntryLabel(id)}」をサイドバーから隠しました`,
        detail: scope === "app" ? "すべてのライブラリ（アプリ全体の設定）" : "このライブラリだけ",
      });
    },
  };
}

/** The same "contents of this list" actions for every list in the sidebar (docs/MENUS.md §3). */
function contentsMenu(source: ListSource, what = "中身"): MenuItem[] {
  return [
    { label: `${what}を書き出し…`, onClick: () => exportList(source) },
    { label: "まとめて出力…", onClick: () => sheetList(source) },
    ...(source.kind === "tray" ? [] : [{ label: "シェルフにすべて追加", onClick: () => trayList(source) }]),
    { label: "別のライブラリへ…", onClick: () => transferList(source) },
  ];
}

const sameView = (a: View, b: View) =>
  a.kind === b.kind && (!("id" in a) || ("id" in b && a.id === b.id));

/** Drop highlight + post-drop pulse for a sidebar row with `data-drop={dropId}`. */
function useDropState(dropId: string | undefined) {
  const over = useStore(
    (s) => dropId !== undefined && (s.drag !== null || s.fileDrag) && s.dropTarget === dropId,
  );
  const flash = useStore((s) => (dropId !== undefined && s.flash?.target === dropId ? s.flash.n : null));
  return { over, flash };
}

/**
 * キーボードでいる行（`rowId`）。木（すべて〜ゴミ箱・フォルダ・スマートフォルダ・タグ）ごとに、Tab で止まるのは
 * 1 行だけ：いまいる行、無ければ開いている場所、それも無ければ先頭。
 */
const useRowFocus = create<{ id: string | null }>(() => ({ id: null }));
function useStop(ids: string[], current: string | undefined): string | undefined {
  const at = useRowFocus((s) => s.id);
  return ids.find((id) => id === at) ?? ids.find((id) => id === current) ?? ids[0];
}
const rowId = (v: View) => ("id" in v ? `${v.kind}:${v.id}` : v.kind);

/** 木 1 つ分。↑↓ は木をまたいで動く（`onTreeKey`）。 */
function Tree({ label, multi, children }: { label: string; multi?: boolean; children: React.ReactNode }) {
  return (
    <div role="tree" aria-label={label} aria-multiselectable={multi}>
      {children}
    </div>
  );
}

/** ↑↓・Home・End：見えている行のあいだを動く。マウスで行を押した直後は、今までどおり一覧のキー。 */
function onTreeKey(e: React.KeyboardEvent<HTMLElement>) {
  const now = e.target as HTMLElement;
  if (now.getAttribute("role") !== "treeitem" || !onKeyboardControl(now)) return;
  const to = arrowTarget([...e.currentTarget.querySelectorAll<HTMLElement>('[role="treeitem"]')], now, e.key);
  if (!to) return;
  e.preventDefault();
  e.stopPropagation();
  to.focus();
}

/**
 * サイドバーの 1 行。ポインタ（クリック・ドラッグ・右クリック）は行が受け、キーボードでは木の項目になる：
 * Enter / Space で開く、→ / ← で開く・閉じる（子へ・親へ）、F2 で名前の変更、Tab で「…」。
 */
function Row({
  id,
  name,
  stop,
  current,
  active,
  expanded,
  dropId,
  depth = 0,
  icon,
  label,
  count,
  children,
  onOpen,
  onToggle,
  onRename,
  onContextMenu,
  ...rest
}: {
  id: string;
  /** 読み上げの名前。 */
  name: string;
  /** Tab で止まる行。 */
  stop: boolean;
  /** 開いている場所。 */
  current: boolean;
  /** 選んだ見た目（まとめて動かすフォルダを選んでいるあいだは、`current` と違う）。 */
  active: boolean;
  /** 子のあるフォルダだけ：開いているか。 */
  expanded?: boolean;
  dropId?: string;
  depth?: number;
  icon: React.ReactNode;
  label: React.ReactNode;
  count?: number;
  onOpen: () => void;
  onToggle?: () => void;
  onRename?: () => void;
} & React.HTMLAttributes<HTMLDivElement>) {
  const { over, flash } = useDropState(dropId);
  // Folder reordering: a line above / below the row.
  const insert = useStore((s) =>
    dropId && s.drag && s.dropTarget?.startsWith(`pos:${dropId}:`) ? s.dropTarget.slice(-6) : null,
  );
  const onKey = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget || !onKeyboardControl(e.target) || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    const rows = () => [...document.querySelectorAll<HTMLElement>('[role="treeitem"]')];
    const at = e.currentTarget;
    if (e.key === "Enter" || e.key === " ") onOpen();
    else if (e.key === "F2" && onRename) onRename();
    else if (e.key === "ArrowRight" && expanded === false) onToggle?.();
    else if (e.key === "ArrowRight" && expanded) rows()[rows().indexOf(at) + 1]?.focus();
    else if (e.key === "ArrowLeft" && expanded) onToggle?.();
    else if (e.key === "ArrowLeft" && depth > 0)
      rows()
        .slice(0, rows().indexOf(at))
        .reverse()
        .find((r) => Number(r.ariaLevel) === depth)
        ?.focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <div
      {...rest}
      role="treeitem"
      aria-label={count === undefined ? name : `${name}、${count} 件`}
      aria-level={depth + 1}
      aria-selected={active}
      aria-current={current ? "page" : undefined}
      aria-expanded={expanded}
      tabIndex={stop ? 0 : -1}
      onFocus={() => useRowFocus.setState({ id })}
      onKeyDown={onKey}
      // ドラッグできる行（フォルダ）は離したときに開く（startPointerDrag）。読み上げソフトの「押す」は click だけが来る。
      onClick={(e) => (!rest.onPointerDown || e.detail === 0) && onOpen()}
      onDoubleClick={onRename}
      onContextMenu={onContextMenu}
      data-drop={dropId}
      className={`group relative flex h-7 cursor-default outline-none in-data-[focus=key]:focus:ring-2 in-data-[focus=key]:focus:ring-accent in-data-[focus=key]:focus:ring-inset items-center gap-1.5 rounded-md pr-2 transition-[background-color,transform,box-shadow] duration-150 ${
        over
          ? "scale-[1.03] bg-accent-fill text-white shadow-lg shadow-accent/30"
          : active
            ? "bg-accent/25 text-fg"
            : "hover:bg-ink/5"
      }`}
      style={{ paddingLeft: 8 + depth * 14 }}
    >
      {flash !== null && (
        <span
          key={`pulse-${flash}`}
          className="pointer-events-none absolute inset-0 animate-drop-pulse rounded-md"
        />
      )}
      {insert && (
        <span
          className={`pointer-events-none absolute right-1 h-0.5 rounded-full bg-accent shadow-[0_0_6px] shadow-accent ${
            insert === "before" ? "-top-px" : "-bottom-px"
          }`}
          style={{ left: 4 + depth * 14 }}
        />
      )}
      {children}
      <span className={`shrink-0 ${over ? "text-white" : "text-dim"}`}>{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count !== undefined && (
        <span
          key={`count-${flash ?? ""}`}
          className={`text-xs tabular-nums ${over ? "text-white" : active ? "text-fg" : "text-dim"} ${flash !== null ? "animate-pop" : ""} ${
            onContextMenu ? "group-hover:hidden in-data-[focus=key]:group-focus-within:hidden" : ""
          }`}
        >
          {count}
        </span>
      )}
      {/* The right-click menu, for those who don't right-click. */}
      {onContextMenu && (
        <button
          title="メニュー"
          aria-label={`「${name}」のメニュー`}
          aria-haspopup="menu"
          className="-mr-1 hidden h-5 w-5 shrink-0 items-center justify-center rounded text-dim group-hover:flex in-data-[focus=key]:group-focus-within:flex hover:bg-ink/10 hover:text-fg"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onContextMenu(e as unknown as React.MouseEvent<HTMLDivElement>);
          }}
        >
          <MoreHorizontal size={14} />
        </button>
      )}
    </div>
  );
}

function InlineEdit({ value, onDone }: { value: string; onDone: (v: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const back = useRef<(() => void) | null>(null);
  useEffect(() => {
    back.current ??= rememberFocus();
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (v: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(v);
  };
  return (
    <input
      ref={ref}
      defaultValue={value}
      aria-label="名前"
      className="w-full rounded border border-accent bg-bg px-1 outline-none"
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (composing(e)) return;
        if (e.key !== "Enter" && e.key !== "Escape") return;
        const v = e.key === "Enter" ? e.currentTarget.value : null;
        // 先に済ませる：フォーカスを戻すと onBlur も来る。
        finish(v);
        back.current?.();
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  );
}

function FolderTree() {
  const folders = useStore((s) => s.folders);
  const scoped = useInScope();
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const run = useStore((s) => s.run);
  const dropTarget = useStore((s) => s.dropTarget);
  const drag = useStore((s) => s.drag);
  const root = useStore((s) => s.library?.root ?? "");
  const showMenu = useMenu((s) => s.show);
  const [collapsed, setCollapsedRaw] = useState<Set<string>>(() => loadCollapsed(root));
  const editing = useStore((s) => s.renamingFolder);
  const setEditing = useStore((s) => s.setRenamingFolder);
  const showSubfolders = useStore((s) => s.showSubfolders);
  const setShowSubfolders = useStore((s) => s.setShowSubfolders);
  const setCollapsed = (fn: (c: Set<string>) => Set<string>) =>
    setCollapsedRaw((c) => {
      const n = fn(c);
      saveCollapsed(root, n);
      return n;
    });

  useEffect(() => setCollapsedRaw(loadCollapsed(root)), [root]);

  // ⇧ / ⌘ + click picks several folders to drag together. The open folder
  // counts as picked; opening another one (a plain click) starts over.
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const anchor = useRef<string | null>(null);
  const openFolder = view.kind === "folder" ? view.id : null;
  useEffect(() => {
    setPicked(new Set());
    anchor.current = openFolder;
  }, [openFolder, view.kind]);

  const children = useMemo(() => {
    const m = new Map<string | null, Folder[]>();
    for (const f of folders) {
      const k = f.parentId;
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(f);
    }
    return m;
  }, [folders]);

  const create = (parentId: string | null) => createFolder(parentId);

  /** The folders as the sidebar shows them (inside closed ones left out). */
  const shown = (): string[] => {
    const out: string[] = [];
    const walk = (parent: string | null) =>
      (children.get(parent) ?? []).forEach((f) => {
        out.push(f.id);
        if (!collapsed.has(f.id)) walk(f.id);
      });
    walk(null);
    return out;
  };
  const pick = (id: string, range: boolean) => {
    const order = shown();
    const base = new Set([...picked, ...(openFolder ? [openFolder] : [])]);
    const a = anchor.current ? order.indexOf(anchor.current) : -1;
    const b = order.indexOf(id);
    if (range && a >= 0 && b >= 0) {
      setPicked(new Set(order.slice(Math.min(a, b), Math.max(a, b) + 1)));
      return;
    }
    if (base.has(id)) base.delete(id);
    else base.add(id);
    anchor.current = id;
    setPicked(base);
  };
  /** What a drag from `id` carries: all picked ones if it is among them. */
  const dragIds = (id: string): string[] => {
    if (!picked.has(id)) return [id];
    return shown().filter((f) => picked.has(f));
  };

  // A folder being renamed (e.g. just created via ⌘⇧N) must be visible.
  useEffect(() => {
    if (!editing) return;
    const byId = new Map(folders.map((f) => [f.id, f]));
    const ancestors: string[] = [];
    for (let p = byId.get(editing)?.parentId; p; p = byId.get(p)?.parentId) ancestors.push(p);
    if (ancestors.some((a) => collapsed.has(a))) {
      setCollapsed((c) => new Set([...c].filter((x) => !ancestors.includes(x))));
    }
    requestAnimationFrame(() =>
      document
        .querySelector(`[data-drop="folder:${CSS.escape(editing)}"]`)
        ?.scrollIntoView({ block: "nearest" }),
    );
  }, [editing, folders]);

  // Hovering a collapsed folder while dragging opens it after a moment.
  useEffect(() => {
    if (!dropTarget?.startsWith("folder:")) return;
    const id = dropTarget.slice(7);
    if (!collapsed.has(id)) return;
    const t = setTimeout(() => setCollapsed((c) => new Set([...c].filter((x) => x !== id))), 600);
    return () => clearTimeout(t);
  }, [dropTarget, collapsed]);

  const toggle = (id: string) =>
    setCollapsed((c) => {
      const n = new Set(c);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const stop = useStop(
    shown().map((id) => `folder:${id}`),
    openFolder ? `folder:${openFolder}` : undefined,
  );

  const render = (parent: string | null, depth: number): React.ReactNode =>
    (children.get(parent) ?? []).map((f) => {
      const kids = children.has(f.id);
      const open = !collapsed.has(f.id);
      return (
        <div key={f.id} role="presentation">
          <Row
            id={`folder:${f.id}`}
            name={f.shared ? `${f.name}（共有中）` : f.name}
            stop={stop === `folder:${f.id}`}
            current={openFolder === f.id}
            expanded={kids ? open : undefined}
            onOpen={() => setView({ kind: "folder", id: f.id })}
            onToggle={() => toggle(f.id)}
            onRename={() => setEditing(f.id)}
            depth={depth}
            dropId={`folder:${f.id}`}
            active={picked.size ? picked.has(f.id) : sameView(view, { kind: "folder", id: f.id })}
            icon={<FolderIcon size={15} style={{ color: colorHex(f.color) }} fill={colorHex(f.color) ?? "none"} fillOpacity={0.3} />}
            label={
              editing === f.id ? (
                <InlineEdit
                  value={f.name}
                  onDone={(v) => {
                    setEditing(null);
                    if (v && v.trim() && v !== f.name) run(() => api.renameFolder(f.id, v));
                  }}
                />
              ) : f.shared ? (
                <span className="flex items-center gap-1">
                  <span className="truncate">{f.name}</span>
                  <Share2 size={11} className="shrink-0 text-accent" aria-label="共有中" />
                </span>
              ) : (
                f.name
              )
            }
            count={scoped(f.count, f.byKind)}
            onPointerDown={(e) => {
              if (e.button === 0 && (e.shiftKey || e.metaKey || e.ctrlKey)) {
                e.preventDefault(); // no text selection
                pick(f.id, e.shiftKey);
                return;
              }
              startPointerDrag(
                e,
                () => ({ kind: "folder", ids: dragIds(f.id) }),
                () => {
                  setPicked(new Set());
                  anchor.current = f.id;
                  setView({ kind: "folder", id: f.id });
                },
              );
            }}
            onContextMenu={(e) =>
              showMenu(e, [
                { label: "新しいサブフォルダ", onClick: () => create(f.id) },
                { label: "名前を変更", hint: "F2", onClick: () => setEditing(f.id) },
                { separator: true },
                ...contentsMenu({ kind: "folder", id: f.id }),
                { label: f.shared ? "共有の設定…" : "共有…", onClick: () => useStore.getState().setSharing(f.id) },
                { separator: true },
                { colors: { current: f.color, onPick: (c) => run(() => api.setFolderColor(f.id, c)) } },
                { separator: true },
                {
                  label: "並べ替え",
                  submenu: [
                    { label: "上へ", hint: comboText("Mod+["), onClick: () => shiftFolder(f.id, -1) },
                    { label: "下へ", hint: comboText("Mod+]"), onClick: () => shiftFolder(f.id, 1) },
                    ...(f.parentId
                      ? [{ label: "最上位へ移動", onClick: () => run(() => api.moveFolder(f.id, null)) }]
                      : []),
                    ...(kids
                      ? [{ label: "サブフォルダを名前順に", onClick: () => sortFoldersByName(f.id) }]
                      : []),
                  ],
                },
                {
                  label: "サブフォルダの内容を表示",
                  checked: showSubfolders,
                  onClick: () => {
                    setView({ kind: "folder", id: f.id });
                    setShowSubfolders(!showSubfolders);
                  },
                },
                { separator: true },
                { label: "削除", danger: true, onClick: () => confirmDeleteFolder(f.id, f.name) },
              ])
            }
          >
            <span
              aria-hidden
              className={`-ml-1 w-3.5 shrink-0 text-dim ${kids ? "" : "invisible"}`}
              onPointerDown={(e) => {
                e.stopPropagation();
                toggle(f.id);
              }}
            >
              {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </span>
          </Row>
          {kids && open && render(f.id, depth + 1)}
        </div>
      );
    });

  const draggingNested =
    drag?.kind === "folder" && drag.ids.some((id) => folders.find((f) => f.id === id)?.parentId != null);

  return (
    <Section
      title="フォルダ"
      hideId="section:folders"
      menu={[
        { label: "フォルダを作成", hint: keyText("folder.new"), onClick: () => create(null) },
        { label: "最上位のフォルダを名前順に並べ替え", onClick: () => sortFoldersByName(null) },
      ]}
      action={
        <button title={`フォルダを作成（${keyText("folder.new")}）`} aria-label="フォルダを作成" className="text-dim hover:text-fg" onClick={() => create(null)}>
          <FolderPlus size={15} />
        </button>
      }
    >
      {draggingNested && (
        <div
          data-drop="root"
          className={`mb-1 animate-slide-down rounded-md border border-dashed px-2 py-1.5 text-center text-xs transition-colors ${
            dropTarget === "root" ? "border-accent bg-accent-fill text-white" : "border-line text-dim"
          }`}
        >
          ここにドロップで最上位へ
        </div>
      )}
      {folders.length === 0 ? (
        <p className="px-2 py-1 text-xs text-dim">＋ でフォルダを作成</p>
      ) : (
        <Tree label="フォルダ" multi>
          {render(null, 0)}
        </Tree>
      )}
    </Section>
  );
}

/**
 * A titled block of the sidebar. With `hideId` it can be hidden from its
 * heading's menu (after `menu`), and renders nothing while hidden.
 */
function Section({
  title,
  action,
  hideId,
  menu = [],
  children,
}: {
  title: string;
  action?: React.ReactNode;
  hideId?: string;
  menu?: MenuItem[];
  children: React.ReactNode;
}) {
  const hidden = useStore((s) => hideId !== undefined && isHidden(s, hideId));
  const showMenu = useMenu((s) => s.show);
  if (hidden) return null;
  const items: MenuItem[] = hideId ? [...menu, ...(menu.length ? [{ separator: true } as const] : []), hideItem(hideId)] : menu;
  return (
    <div className="mt-4">
      <div
        onContextMenu={items.length ? (e) => showMenu(e, items) : undefined}
        className="mb-1 flex items-center justify-between px-2 text-xs font-semibold tracking-wide text-dim"
      >
        <span>{title}</span>
        {action}
      </div>
      {children}
    </div>
  );
}

function SmartFolderList() {
  const smartFolders = useStore((s) => s.smartFolders);
  const scoped = useInScope();
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const editing = useStore((s) => s.renamingFolder);
  const setEditing = useStore((s) => s.setRenamingFolder);
  const startEditSmart = useStore((s) => s.startEditSmart);
  const run = useStore((s) => s.run);
  const hasConditions = useStore((s) => activeConditions(s) > 0);
  const noun = useStore(listNoun);
  const showMenu = useMenu((s) => s.show);
  const stop = useStop(smartFolders.map((f) => `smart:${f.id}`), rowId(view));

  return (
    <Section
      title="スマートフォルダ"
      hideId="section:smart"
      action={
        <button
          title={`${hasConditions ? "今の条件をスマートフォルダとして保存" : "スマートフォルダを作成"}（${keyText("smart.new")}）`}
          aria-label="スマートフォルダを作成"
          className="text-dim hover:text-fg"
          onClick={() => createSmartFolder()}
        >
          <FolderPlus size={15} />
        </button>
      }
    >
      {smartFolders.length === 0 && (
        <p className="px-2 py-1 text-xs leading-relaxed text-dim">
          絞り込みの「条件を保存」で、当てはまる{noun}が自動で集まります
        </p>
      )}
      <Tree label="スマートフォルダ">
        {smartFolders.map((sf) => (
          <Row
            key={sf.id}
            id={`smart:${sf.id}`}
            name={sf.name}
            stop={stop === `smart:${sf.id}`}
            current={sameView(view, { kind: "smart", id: sf.id })}
            active={sameView(view, { kind: "smart", id: sf.id })}
            icon={<FolderSearch size={15} style={{ color: colorHex(sf.color) }} />}
            label={
              editing === sf.id ? (
                <InlineEdit
                  value={sf.name}
                  onDone={(v) => {
                    setEditing(null);
                    if (v && v.trim() && v !== sf.name) renameSmartFolder(sf.id, v);
                  }}
                />
              ) : (
                sf.name
              )
            }
            count={scoped(sf.count, sf.byKind)}
            onOpen={() => setView({ kind: "smart", id: sf.id })}
            onRename={() => setEditing(sf.id)}
            onContextMenu={(e) =>
              showMenu(e, [
                { label: "条件を編集", onClick: () => startEditSmart(sf) },
                { label: "名前を変更", hint: "F2", onClick: () => setEditing(sf.id) },
                { separator: true },
                ...contentsMenu({ kind: "smart", id: sf.id }),
                { separator: true },
                { colors: { current: sf.color, onPick: (c) => run(() => api.setSmartFolderColor(sf.id, c)) } },
                { separator: true },
                { label: "削除", danger: true, onClick: () => confirmDeleteSmartFolder(sf.id, sf.name) },
              ])
            }
          />
        ))}
      </Tree>
    </Section>
  );
}

const KIND_ICON: Partial<Record<ItemKind, React.ReactNode>> = {
  image: <ImageIcon size={14} />,
  video: <Video size={14} />,
};

/**
 * The sidebar's counts are of the kinds picked in the range (docs/KINDS.md):
 * this narrows one, given its total and its counts by kind.
 */
function useInScope(): (total: number, byKind: KindCounts) => number {
  const kinds = useStore(useShallow((s) => s.filter.kinds));
  return (total, byKind) => inScope({ filter: { kinds } }, total, byKind);
}

/**
 * 外観（システム／ライト／ダーク）。アプリ全体の設定なので、ショートカット一覧・ライブラリと並べて
 * サイドバーの下端に置く（docs/UI.md「色」）。3 つ並べて、いまどれかを見せる。
 */
function AppearanceRow() {
  const current = parseAppearance(useStore((s) => s.appSettings?.appearance));
  const icon = { system: <Monitor size={13} />, light: <Sun size={13} />, dark: <Moon size={13} /> };
  return (
    <div className="flex shrink-0 items-center gap-2 border-t border-line px-4 py-1.5 text-xs text-dim">
      外観
      <div role="group" aria-label="外観" className="ml-auto flex h-6 items-stretch rounded-md track">
        {APPEARANCES.map((a) => {
          const on = a.key === current;
          return (
            <button
              key={a.key}
              aria-pressed={on}
              title={`${a.label}（${keyText("view.appearance")} で次へ）`}
              aria-label={a.label}
              onClick={() => useStore.getState().saveAppSettings({ appearance: a.key })}
              className={`flex w-7 items-center justify-center rounded ${on ? "thumb" : "text-fg/85 hover:bg-hover hover:text-fg"}`}
            >
              {icon[a.key]}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** サイドバーを隠すボタン。開くボタンはツールバーの左端（閉じているときだけ出る）。 */
function SidebarHide({ className }: { className: string }) {
  const toggle = useStore((s) => s.toggleSidebar);
  return (
    <button
      title={`サイドバーを隠す（${keyText("view.sidebar")}）`}
      aria-label="サイドバーを隠す"
      onClick={toggle}
      className={`${className} h-7 w-7 shrink-0 items-center justify-center rounded-md text-dim hover:bg-ink/5 hover:text-fg`}
    >
      <PanelLeftClose size={16} />
    </button>
  );
}

/**
 * 種類で絞る（docs/KINDS.md）：見出し「種類で絞る」と、丸い枠のチップ［画像］［動画］。
 * 切り替え（セグメント）ではなく絞り込みに見せるため、選んだチップは ✓ と青い面にし、
 * 見出しの右に「解除」を出す（場所はいつも空けておく）。件数はチップに入れない
 * （数万件だと入らない）で、ツールチップに書く。重複の候補では無効表示で「画像」を選んだ見た目。
 */
function KindRange() {
  const kinds = useStore(useShallow(rangeKinds));
  const picked = useStore(useShallow((s) => s.filter.kinds));
  const similar = useStore((s) => s.view.kind === "similar");
  const counts = useStore(useShallow((s) => placeByKind(s)));
  if (!kinds.length) return null;
  const narrowed = picked.length > 0 && !similar;

  return (
    <div className="mx-2 mb-2 shrink-0">
      <div className="mb-1 flex h-5 items-center pl-1 text-[11px] font-semibold text-dim">
        種類で絞る
        <button
          title={`種類の条件を外す（${comboText("Alt+0")}）`}
          onClick={() => pickKind(null)}
          className={`ml-auto rounded px-1 font-normal text-accent hover:bg-hover ${narrowed ? "" : "invisible"}`}
        >
          解除
        </button>
      </div>
      <div role="group" aria-label="種類で絞る" className="flex gap-1.5 text-[13px]">
        {kinds.map((k, i) => {
          const on = similar ? k === "image" : picked.includes(k);
          const count = counts ? `${kindLabel(k)} ${counts[k] ?? 0} 件\n` : "";
          return (
            <button
              key={k}
              disabled={similar}
              aria-pressed={on}
              title={
                similar
                  ? "重複の候補は画像だけが対象です"
                  : count +
                    (on
                      ? `${kindLabel(k)}だけを表示中（もう一度押すか ${comboText("Alt+0")} で解除）`
                      : `${kindLabel(k)}だけを表示（${comboText(`Alt+${i + 1}`)}）`)
              }
              onClick={() => pickKind(k)}
              className={`flex h-7 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full border px-2 disabled:off disabled:bg-transparent ${
                on
                  ? "border-tonal-edge bg-tonal font-medium text-on-tonal"
                  : "border-frame text-fg/85 enabled:hover:bg-hover enabled:hover:text-fg"
              }`}
            >
              <span className={`shrink-0 ${on || similar ? "" : "text-dim"}`}>{on ? <Check size={14} /> : KIND_ICON[k]}</span>
              <span className="truncate">{kindLabel(k)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Tags are places like folders (docs/NAVIGATION.md): a click opens the tag's items. */
function TagList() {
  const tags = useStore((s) => s.tags);
  const scoped = useInScope();
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const run = useStore((s) => s.run);
  const showMenu = useMenu((s) => s.show);
  const [editing, setEditing] = useState<number | null>(null);
  const stop = useStop(tags.map((t) => `tag:${t.id}`), rowId(view));

  return (
    <Section title="タグ" hideId="section:tags">
      {tags.length === 0 && <p className="px-2 py-1 text-xs text-dim">タグはまだありません</p>}
      <Tree label="タグ">
        {tags.map((t) => (
          <Row
            key={t.id}
            id={`tag:${t.id}`}
            name={t.name}
            stop={stop === `tag:${t.id}`}
            current={view.kind === "tag" && view.id === t.id}
            active={view.kind === "tag" && view.id === t.id}
            icon={<TagIcon size={14} style={{ color: colorHex(t.color) }} fill={colorHex(t.color) ?? "none"} fillOpacity={0.3} />}
            label={
              editing === t.id ? (
                <InlineEdit
                  value={t.name}
                  onDone={(v) => {
                    setEditing(null);
                    if (v && v.trim() && v !== t.name) run(() => api.renameTag(t.id, v));
                  }}
                />
              ) : (
                t.name
              )
            }
            count={scoped(t.count, t.byKind)}
            onOpen={() => setView({ kind: "tag", id: t.id })}
            onRename={() => setEditing(t.id)}
            onContextMenu={(e) =>
              showMenu(e, [
                { label: "名前を変更", onClick: () => setEditing(t.id) },
                { separator: true },
                ...contentsMenu({ kind: "tag", id: t.id }, "このタグの項目"),
                { separator: true },
                { colors: { current: t.color, onPick: (c) => run(() => api.setTagColor(t.id, c)) } },
                { separator: true },
                { label: "削除", danger: true, onClick: () => confirmDeleteTag(t.id, t.name) },
              ])
            }
          />
        ))}
      </Tree>
    </Section>
  );
}

export function Sidebar() {
  const counts = useStore((s) => s.counts);
  const sidebarWidth = useStore((s) => s.sidebarWidth);
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const usesImages = useStore((s) => usedKinds(s).includes("image"));
  const hidden = useStore(useShallow(sidebarHidden));
  const showMenu = useMenu((s) => s.show);
  const scoped = useInScope();

  type Entry = { view: View; label: string; icon: React.ReactNode; count?: number; dropId?: string; title?: string };
  // Places, top down (docs/NAVIGATION.md): what to look at, what is marked,
  // the tidying up (framed), then what was gathered (folders, smart folders, tags).
  const looks: Entry[] = [
    {
      view: { kind: "all" },
      label: "すべて",
      icon: <Images size={15} />,
      count: scoped(counts.all, counts.byKind.all),
    },
    { view: { kind: "unfiled" }, label: "未分類", icon: <Inbox size={15} />, count: scoped(counts.unfiled, counts.byKind.unfiled) },
    { view: { kind: "untagged" }, label: "タグなし", icon: <Tags size={15} />, count: scoped(counts.untagged, counts.byKind.untagged) },
  ];
  const marks: Entry[] = [
    { view: { kind: "favorites" }, label: "お気に入り", icon: <Heart size={15} />, count: scoped(counts.favorites, counts.byKind.favorites) },
    { view: { kind: "pinned" }, label: "ピン留め", icon: <Pin size={15} />, count: scoped(counts.pinned, counts.byKind.pinned) },
    // The shelf is a tab of the details panel (Shelf.tsx), not a place to go.
  ];
  const tidying: Entry[] = [
    // Look-alikes are found by image hash: images only.
    ...(usesImages ? [{ view: { kind: "similar" } as View, label: "重複の候補", icon: <Copy size={15} /> }] : []),
    { view: { kind: "trash" }, label: "ゴミ箱", icon: <Trash2 size={15} />, count: scoped(counts.trash, counts.byKind.trash) },
  ];

  const shown = (list: Entry[]) => list.filter((e) => !hidden.includes(e.view.kind));
  const stop = useStop(
    [...looks, ...marks, ...tidying].filter((e) => !hidden.includes(e.view.kind)).map((e) => e.view.kind),
    rowId(view),
  );

  // "すべて" and "ゴミ箱" always stay (see SIDEBAR_ENTRIES).
  const hideable = (v: View) => v.kind !== "all" && v.kind !== "trash";
  const menuOf = (v: View): MenuItem[] =>
    v.kind === "trash"
      ? [{ label: "ゴミ箱を空にする", danger: true, onClick: emptyTrash }]
      : [];

  const row = (s: Entry) => (
    <Row
      key={s.view.kind}
      id={s.view.kind}
      name={s.label}
      stop={stop === s.view.kind}
      current={sameView(view, s.view)}
      active={sameView(view, s.view)}
      icon={s.icon}
      label={s.label}
      count={s.count}
      dropId={s.dropId}
      title={s.title}
      onOpen={() => setView(s.view)}
      onContextMenu={
        // "すべて" has nothing to offer (no "…" either).
        hideable(s.view) || menuOf(s.view).length
          ? (e) => {
              const items = menuOf(s.view);
              if (hideable(s.view))
                items.push(...(items.length ? [{ separator: true } as const] : []), hideItem(s.view.kind));
              showMenu(e, items);
            }
          : undefined
      }
    />
  );

  return (
    <aside className="vibrant flex shrink-0 flex-col border-r border-line bg-panel" style={{ width: sidebarWidth }}>
      {/* macOS: the window buttons' row, which also moves the window. サイドバーを隠すボタンはこの帯の右端。 */}
      <div
        {...dragRegion()}
        className="flex shrink-0 items-center justify-end px-2"
        style={{ height: "var(--titlebar)" }}
      >
        <SidebarHide className="sidebar-hide-top" />
      </div>
      {/* What to show is switched often, the library seldom: the kinds on
          top, the library at the bottom. */}
      <div className="h-2 shrink-0" />
      {/* 帯が無いとき（Windows・全画面）は、隠すボタンを種類の行の右に置く。 */}
      <div className="flex shrink-0 items-start">
        <div className="min-w-0 flex-1">
          <KindRange />
        </div>
        <SidebarHide className="sidebar-hide-row mr-2 mb-2" />
      </div>
      <nav aria-label="場所" className="min-h-0 flex-1 overflow-y-auto px-2 pb-4" onKeyDown={onTreeKey}>
        <Tree label="見るもの">
          {shown(looks).map(row)}
          {shown(marks).length > 0 && <div className="h-2" />}
          {shown(marks).map(row)}
          <div className="mt-2" role="presentation">
            {shown(tidying).map(row)}
          </div>
        </Tree>
        <FolderTree />
        <SmartFolderList />
        <TagList />
      </nav>
      <AppearanceRow />
      <button
        onClick={() => useShortcutHelp.getState().setOpen(true)}
        className="flex shrink-0 items-center gap-2 border-t border-line px-4 py-2 text-xs text-dim hover:bg-ink/5 hover:text-fg"
      >
        <Keyboard size={14} />
        ショートカット一覧
        <span className="ml-auto tabular-nums">{SHORTCUT_HELP_KEY}</span>
      </button>
      <LibrarySwitcher />
    </aside>
  );
}
