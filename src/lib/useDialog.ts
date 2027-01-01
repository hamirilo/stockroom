import { useEffect, useRef, type CSSProperties } from "react";
import { rememberFocus } from "./focus";

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], summary, video[controls], [tabindex]';

/** 開いているダイアログ。いちばん上のものだけが Tab を受ける。 */
const open: HTMLElement[] = [];

/** Tab で止まる部品（見えているものだけ。ラジオは組で 1 つ）。 */
function stops(box: HTMLElement): HTMLElement[] {
  return [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => {
    if (el.tabIndex < 0 || !el.getClientRects().length || getComputedStyle(el).visibility === "hidden") return false;
    if (!(el instanceof HTMLInputElement) || el.type !== "radio" || el.checked) return true;
    return !box.querySelector(`input[type="radio"][name="${CSS.escape(el.name)}"]:checked`);
  });
}

/**
 * ダイアログのフォーカス（docs/UI.md「ダイアログ」）：開いたら中へ移し（`first`、
 * 無ければダイアログ自身）、Tab を中だけで回し、閉じたら元の場所へ戻す。
 * 返したものをダイアログの箱に広げる。名前は `label` か `labelledBy` のどちらか。
 * Esc で閉じるのは、それぞれのダイアログが受け持つ。
 */
export function useDialog({
  label,
  labelledBy,
  first,
  isOpen = true,
}: {
  label?: string;
  labelledBy?: string;
  /** 初めにフォーカスする部品のセレクタ。 */
  first?: string;
  /** 閉じているあいだも部品が残るダイアログだけ渡す。 */
  isOpen?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // 開く前のフォーカスは描くときに覚える（中の部品が先にフォーカスを取ることがある）。
  const restore = useRef<(() => void) | null>(null);
  if (!isOpen) restore.current = null;
  else restore.current ??= rememberFocus();

  useEffect(() => {
    const box = ref.current;
    if (!isOpen || !box) return;
    const back = restore.current;
    open.push(box);
    if (!box.contains(document.activeElement)) ((first && box.querySelector<HTMLElement>(first)) || box).focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || open.at(-1) !== box) return;
      const all = stops(box);
      const now = document.activeElement as HTMLElement;
      const i = all.indexOf(now);
      const inside = box.contains(now);
      // 端にいるとき、外へ出てしまっているとき（押したボタンが消えたなど）だけ手で移す。
      let to: HTMLElement | undefined;
      if (!all.length) to = box;
      else if (e.shiftKey && (!inside || now === box || i === 0)) to = all.at(-1);
      else if (!e.shiftKey && (!inside || i === all.length - 1)) to = all[0];
      if (!to) return;
      e.preventDefault();
      to.focus();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      open.splice(open.indexOf(box), 1);
      back?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  return {
    ref,
    tabIndex: -1,
    role: "dialog",
    "aria-modal": true,
    "aria-label": label,
    "aria-labelledby": labelledBy,
    // 箱そのものにフォーカスがあるときは輪を出さない。
    style: { outline: "none" } as CSSProperties,
  } as const;
}
