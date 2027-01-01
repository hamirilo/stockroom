import { ChevronRight } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { create } from "zustand";
import { COLORS } from "../lib/colors";
import { arrowTarget, rememberFocus, usingKeyboard } from "../lib/focus";

/** A button in an icon row: on = drawn filled (e.g. already a favourite). */
export interface IconButton {
  icon: React.ReactNode;
  /** The fixed name under the icon ("お気に入り"), readable without hovering. */
  label: string;
  /** Name for the current state and key, shown on hover ("お気に入りから外す（F）"). */
  title: string;
  active?: boolean;
  onClick: () => void;
}

type Never<K extends string> = { [P in K]?: never };

export type MenuItem =
  | ({
      label: string;
      onClick: () => void;
      danger?: boolean;
      hint?: string;
      disabled?: boolean;
      checked?: boolean;
    } & Never<"separator" | "colors" | "header" | "icons" | "submenu">)
  /** Opens to the side on hover (or click). */
  | ({ label: string; submenu: MenuItem[]; disabled?: boolean } & Never<"separator" | "colors" | "header" | "icons" | "onClick">)
  | ({ separator: true } & Never<"label" | "colors" | "header" | "icons" | "submenu">)
  /** A quiet line on top ("3 件を選択中"). */
  | ({ header: string } & Never<"label" | "separator" | "colors" | "icons" | "submenu">)
  /** A row of icon buttons, each named under its icon. */
  | ({ icons: IconButton[] } & Never<"label" | "separator" | "colors" | "header" | "submenu">)
  /** A row of colour swatches; picking `null` clears the colour. */
  | ({ colors: { current: string | null; onPick: (key: string | null) => void } } & Never<
      "label" | "separator" | "header" | "icons" | "submenu"
    >);

interface MenuState {
  /** `first`: opened from the keyboard, so the first row has the focus. */
  menu: { x: number; y: number; items: MenuItem[]; first: boolean } | null;
  /** Gives the focus back to what had it before the menu. */
  back: (() => void) | null;
  show: (e: React.MouseEvent | { clientX: number; clientY: number }, items: MenuItem[]) => void;
  close: () => void;
}

export const useMenu = create<MenuState>((set, get) => ({
  menu: null,
  back: null,
  show: (e, items) => {
    if ("preventDefault" in e) {
      e.preventDefault();
      e.stopPropagation();
    }
    // A button pressed with Enter / Space has no pointer position: open under it.
    const r =
      "currentTarget" in e && e.type === "click" && e.detail === 0 ? e.currentTarget.getBoundingClientRect() : null;
    set({
      menu: { x: r ? r.left : e.clientX, y: r ? r.bottom + 4 : e.clientY, items, first: usingKeyboard() },
      back: get().back ?? rememberFocus(),
    });
  },
  close: () => {
    // Before what was picked runs: a dialog it opens returns the focus to the same place.
    get().back?.();
    set({ menu: null, back: null });
  },
}));

/** What the keys can land on. */
const ROW = '[role^="menuitem"]:not([disabled])';

export function ContextMenu() {
  const { menu, close } = useMenu();

  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", close);
    };
  }, [menu, close]);

  if (!menu) return null;
  return (
    <div data-modal
      className="fixed inset-0 z-50"
      onPointerDown={close}
      onContextMenu={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <Panel items={menu.items} at={{ x: menu.x, y: menu.y }} first={menu.first} close={close} />
    </div>
  );
}

/**
 * One level of the menu, kept inside the window: `at` is where it wants its
 * top-left corner; a submenu passes the row it opens from as `beside`, so it
 * can open to the left instead when there is no room on the right.
 *
 * Keys (docs/MENUS.md §3): ↑ ↓ Home End between rows, ← → along a row of icons or colours, → into a
 * submenu and ← back, Enter / Space picks, Esc / Tab closes. The highlighted row is the focused one;
 * the pointer moves the focus too, so there is one highlight.
 */
function Panel({
  items,
  at,
  beside,
  label,
  first,
  onBack,
  close,
}: {
  items: MenuItem[];
  at: { x: number; y: number };
  beside?: DOMRect;
  /** The row a submenu belongs to. */
  label?: string;
  /** Focus the first row (opened by a key), else the menu itself. A submenu opened by hovering takes none. */
  first: boolean;
  /** ← in a submenu: back to the row it opened from. */
  onBack?: () => void;
  close: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(at);
  const [open, setOpen] = useState<{ index: number; rect: DOMRect; byKey: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    let x = at.x;
    if (x + width > window.innerWidth - 8) x = beside ? beside.left - width + 4 : window.innerWidth - width - 8;
    const y = Math.min(at.y, window.innerHeight - height - 8);
    setPos({ x: Math.max(8, x), y: Math.max(8, y) });
  }, [at.x, at.y, beside]);

  useEffect(() => () => clearTimeout(timer.current), []);

  useEffect(() => {
    const el = ref.current;
    if (first) el?.querySelector<HTMLElement>(ROW)?.focus({ preventScroll: true });
    else if (!beside) el?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first]);

  const onKey = (e: React.KeyboardEvent) => {
    const el = ref.current;
    if (!el) return;
    const now = document.activeElement as HTMLElement;
    const line = now.closest("[data-line]");
    let to: HTMLElement | null = null;
    if (e.key === "Escape" || e.key === "Tab") close();
    else if (line && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
      // Along the icons / colours; ← at the start goes back from a submenu.
      const all = [...line.querySelectorAll<HTMLElement>(ROW)];
      to = all[all.indexOf(now) + (e.key === "ArrowRight" ? 1 : -1)] ?? null;
      if (!to && e.key === "ArrowLeft") onBack?.();
    } else if (e.key === "ArrowRight") {
      if (now.dataset.sub) setOpen({ index: Number(now.dataset.sub), rect: now.getBoundingClientRect(), byKey: true });
    } else if (e.key === "ArrowLeft") onBack?.();
    else {
      // A row of icons is one step for ↑ ↓: its first icon.
      const rows = [...el.querySelectorAll<HTMLElement>(ROW)].filter((r) => !r.previousElementSibling || !r.parentElement?.dataset.line);
      const from = line ? line.querySelector(ROW) : now;
      to = arrowTarget(rows, from === el ? null : from, e.key);
      if (!to) return;
      clearTimeout(timer.current);
      setOpen(null);
    }
    e.preventDefault();
    e.stopPropagation();
    to?.focus();
  };
  /** The pointer's row takes the focus, so the keys go on from there. */
  const point = (e: React.PointerEvent<HTMLElement>) =>
    document.activeElement !== e.currentTarget && e.currentTarget.focus({ preventScroll: true });

  const hover = (i: number, row: HTMLElement | null, sub: boolean) => {
    clearTimeout(timer.current);
    // A short delay so passing over a row on the way to a submenu doesn't close it.
    timer.current = setTimeout(() => setOpen(sub && row ? { index: i, rect: row.getBoundingClientRect(), byKey: false } : null), sub ? 80 : 160);
  };

  const run = (fn: () => void) => {
    close();
    fn();
  };

  const row = "flex w-full items-center gap-6 rounded px-2.5 py-1.5 text-left outline-none";
  const sub = open ? items[open.index] : undefined;

  return (
    <>
      <div
        ref={ref}
        role="menu"
        aria-label={label}
        tabIndex={-1}
        onKeyDown={onKey}
        // Off the menu nothing is highlighted (a submenu keeps its row).
        onPointerLeave={() => !open && ref.current?.contains(document.activeElement) && ref.current.focus({ preventScroll: true })}
        className="absolute min-w-44 outline-none animate-slide-down rounded-lg border border-line bg-raised p-1 shadow-xl"
        style={{ left: pos.x, top: pos.y }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {items.map((it, i) => {
          if (it.header !== undefined)
            return (
              <div key={i} role="presentation" className="px-2.5 pt-1 pb-1.5 text-xs text-dim">
                {it.header}
              </div>
            );
          if (it.separator) return <div key={i} role="separator" className="mx-1.5 my-1 border-t border-line" />;
          if (it.colors)
            return (
              <div key={i} role="group" aria-label="色" data-line className="flex items-center gap-1.5 px-2.5 py-1.5" onPointerEnter={() => hover(i, null, false)}>
                {COLORS.map((c) => (
                  <button
                    key={c.key}
                    title={c.label}
                    role="menuitemradio"
                    aria-checked={it.colors.current === c.key}
                    aria-label={c.label}
                    tabIndex={-1}
                    onPointerMove={point}
                    onClick={() => run(() => it.colors.onPick(c.key))}
                    className={`h-4 w-4 rounded-full ring-offset-1 ring-offset-raised outline-none hover:scale-110 focus:scale-125 in-data-[focus=key]:focus:ring-2 in-data-[focus=key]:focus:ring-accent ${
                      it.colors.current === c.key ? "ring-2 ring-fg" : ""
                    }`}
                    style={{ background: c.hex }}
                  />
                ))}
                <button
                  title="色をなしにする"
                  role="menuitemradio"
                  aria-checked={it.colors.current === null}
                  aria-label="色なし"
                  tabIndex={-1}
                  onPointerMove={point}
                  onClick={() => run(() => it.colors.onPick(null))}
                  className="flex h-4 w-4 items-center justify-center rounded-full border border-dim text-[10px] leading-none text-dim outline-none hover:text-fg focus:scale-125 focus:text-fg in-data-[focus=key]:focus:ring-2 in-data-[focus=key]:focus:ring-accent"
                >
                  ×
                </button>
              </div>
            );
          if (it.icons)
            return (
              <div key={i} role="group" data-line className="flex items-start px-0.5 py-0.5" onPointerEnter={() => hover(i, null, false)}>
                {it.icons.map((b, j) => (
                  <button
                    key={j}
                    title={b.title}
                    aria-label={b.title}
                    role={b.active === undefined ? "menuitem" : "menuitemcheckbox"}
                    aria-checked={b.active}
                    tabIndex={-1}
                    onPointerMove={point}
                    onClick={() => run(b.onClick)}
                    className={`group flex w-13 flex-col items-center gap-0.5 rounded px-0.5 pt-1.5 pb-1 outline-none focus:bg-accent-fill focus:text-white ${
                      b.active ? "text-accent" : "text-fg"
                    }`}
                  >
                    {b.icon}
                    <span className={`text-[10px] leading-tight whitespace-nowrap ${b.active ? "text-fg group-focus:text-white" : ""}`}>{b.label}</span>
                  </button>
                ))}
              </div>
            );
          if (it.submenu)
            return (
              <button
                key={i}
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={open?.index === i}
                tabIndex={-1}
                data-sub={i}
                disabled={it.disabled}
                className={`${row} ${open?.index === i ? "bg-ink/10" : ""} focus:bg-ink/15 disabled:off`}
                onPointerMove={point}
                onPointerEnter={(e) => !it.disabled && hover(i, e.currentTarget, true)}
                onClick={(e) => !it.disabled && setOpen({ index: i, rect: e.currentTarget.getBoundingClientRect(), byKey: usingKeyboard() })}
              >
                <span className="flex-1">{it.label}</span>
                <ChevronRight size={13} className="-mr-1 opacity-60" />
              </button>
            );
          return (
            <button
              key={i}
              role={it.checked === undefined ? "menuitem" : "menuitemcheckbox"}
              aria-checked={it.checked}
              tabIndex={-1}
              disabled={it.disabled}
              onPointerMove={point}
              className={`group ${row} focus:bg-accent-fill focus:text-white disabled:off ${it.danger ? "text-danger-ink" : ""}`}
              onPointerEnter={() => hover(i, null, false)}
              onClick={() => run(it.onClick)}
            >
              <span className="flex-1">
                {it.checked !== undefined && <span aria-hidden className={`mr-1.5 ${it.checked ? "" : "invisible"}`}>✓</span>}
                {it.label}
              </span>
              {it.hint && <span className={`text-xs ${it.disabled ? "" : "text-dim group-focus:text-white"}`}>{it.hint}</span>}
            </button>
          );
        })}
      </div>
      {sub?.submenu && open && (
        <Panel
          key={open.index}
          label={sub.label}
          items={sub.submenu}
          first={open.byKey}
          onBack={() => {
            setOpen(null);
            ref.current?.querySelector<HTMLElement>(`[data-sub="${open.index}"]`)?.focus();
          }}
          at={{ x: open.rect.right - 4, y: open.rect.top - 5 }}
          beside={open.rect}
          close={close}
        />
      )}
    </>
  );
}
