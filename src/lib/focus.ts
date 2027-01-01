/**
 * キーボードで部品にいるのか、マウスで押した直後なのかを見分ける。
 *
 * 一覧とビューアはキー（Space・Enter・Delete…）を window で受ける。マウスでボタンを押した直後の
 * Space はビューアを開く（今までの使い方）が、キーボードでボタンへ移ったときの Space はそのボタンの
 * ものにする。`:focus-visible` は使えない：Chromium（WebView2）では、マウスで押したボタンも
 * 次のキーを押した時点で `:focus-visible` になる。
 */
const CONTROL = 'button, a[href], summary, [role="button"], [role="treeitem"], [tabindex]:not([tabindex="-1"])';

let last: "pointer" | "key" = "pointer";
/** マウスで押して（またはその結果として）フォーカスが移った部品。 */
let byPointer: Element | null = null;

window.addEventListener(
  "pointerdown",
  (e) => {
    last = "pointer";
    byPointer = (e.target as Element).closest?.(CONTROL) ?? null;
  },
  true,
);
window.addEventListener("keydown", () => (last = "key"), true);
window.addEventListener(
  "focusin",
  (e) => {
    byPointer = last === "pointer" ? (e.target as Element) : null;
    mark();
  },
  true,
);

/** `<html data-focus="key">`：キーボードでフォーカスを移したときだけ、行や一覧に輪を出す（CSS 用）。 */
const mark = () => (document.documentElement.dataset.focus = byPointer ? "pointer" : "key");

/** 直前の操作がキーか（メニューを開いたとき、最初の項目へ移すかなど）。 */
export const usingKeyboard = () => last === "key";

/** `target`（キーの届いた先）が、キーボードで移った部品の中か。一覧そのもの（`data-list`）は、一覧のキーを使うので数えない。 */
export function onKeyboardControl(target: EventTarget | null): boolean {
  const el = (target as Element | null)?.closest?.(CONTROL);
  return !!el && el !== byPointer && !el.matches("[data-list]");
}

/** いまのフォーカスを覚え、あとで戻す関数を返す。マウスで押した部品は、戻したあともそう扱う。 */
export function rememberFocus(): () => void {
  const el = document.activeElement as HTMLElement | null;
  const pointed = el === byPointer;
  return () => {
    if (!el?.isConnected || el === document.body) return;
    el.focus({ preventScroll: true });
    // 行にいるあいだだけ出るボタン（サイドバーの「…」）は、先に行へ移すと出てくる。
    if (document.activeElement !== el) {
      el.parentElement?.closest<HTMLElement>(CONTROL)?.focus({ preventScroll: true });
      el.focus({ preventScroll: true });
    }
    if (pointed) byPointer = el;
    mark();
  };
}

/** 一覧になった部品の中で、↑↓・Home・End の行き先。端では反対側へ回る。どれでもないキーなら null。 */
export function arrowTarget<T extends Element>(all: T[], now: Element | null, key: string): T | null {
  if (!all.length) return null;
  const i = all.findIndex((el) => el === now || el.contains(now));
  if (key === "ArrowDown") return all[(i + 1) % all.length];
  if (key === "ArrowUp") return all[i <= 0 ? all.length - 1 : i - 1];
  if (key === "Home") return all[0];
  if (key === "End") return all[all.length - 1];
  return null;
}
