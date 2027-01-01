/**
 * キーボードで部品にいるのか、マウスで押した直後なのかを見分ける。
 *
 * 一覧とビューアはキー（Space・Enter・Delete…）を window で受ける。マウスでボタンを押した直後の
 * Space はビューアを開く（今までの使い方）が、キーボードでボタンへ移ったときの Space はそのボタンの
 * ものにする。`:focus-visible` は使えない：Chromium（WebView2）では、マウスで押したボタンも
 * 次のキーを押した時点で `:focus-visible` になる。
 */
const CONTROL = 'button, a[href], summary, [role="button"], [tabindex]:not([tabindex="-1"])';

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
window.addEventListener("focusin", (e) => (byPointer = last === "pointer" ? (e.target as Element) : null), true);

/** `target`（キーの届いた先）が、キーボードで移った部品の中か。 */
export function onKeyboardControl(target: EventTarget | null): boolean {
  const el = (target as Element | null)?.closest?.(CONTROL);
  return !!el && el !== byPointer;
}

/** いまのフォーカスを覚え、あとで戻す関数を返す。マウスで押した部品は、戻したあともそう扱う。 */
export function rememberFocus(): () => void {
  const el = document.activeElement as HTMLElement | null;
  const pointed = el === byPointer;
  return () => {
    if (!el?.isConnected || el === document.body) return;
    el.focus();
    if (pointed) byPointer = el;
  };
}
