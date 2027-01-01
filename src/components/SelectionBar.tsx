import { Download, FolderInput, MoreHorizontal, RotateCcw, Tag, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { RotateLeft, RotateRight } from "../lib/icons";
import { deleteSelection, exportSelection, orient } from "../lib/actions";
import { api } from "../lib/api";
import { appliesTo, command, isEnabled, keyText } from "../lib/commands";
import { comboText } from "../lib/shortcuts";
import { selectionBarShown, useStore } from "../store";
import { showItemMenu } from "./Grid";
import { TagInput } from "./Inspector";

/**
 * まとめて行う操作のバー。一覧の下に浮かぶ（docs/MENUS.md §7）。
 * 詳細パネル（情報タブ）には操作を置かず、選んだものに「何かをする」のはここに集める。
 *
 * - 2 件以上を選んでいるときに出す。ゴミ箱の中だけは 1 件でも出し、中身を［復元］［完全に削除］にする
 * - 面は「有効」の色（tonal）。ダークは青みの面、ライトは淡い青
 * - 左から：件数、印（お気に入り・ピン留め）とシェルフ、回転、移動・書き出し・「その他」（右クリックと同じ）、
 *   区切りの右にゴミ箱。ゴミ箱は赤い文字と名前付きで離し、押し間違えないようにする
 * - 幅が足りなければ段階的に畳む（`STEPS`）：名前を外す（印 → 「その他」→ 移動など → ゴミ箱）→ 操作を「その他」に任せる
 *   （回転 → 印とシェルフ → 移動・タグ・書き出し）。並びは変えず、「その他」とゴミ箱はどの幅でも残す
 */
export function SelectionBar() {
  const count = useStore((s) => s.selected.size);
  const isTrash = useStore((s) => s.view.kind === "trash");
  const shown = useStore(selectionBarShown);
  const state = useStore();
  const bar = useRef<HTMLDivElement>(null);
  useFold(bar, shown);
  if (!shown) return null;
  const ids = [...state.selected];

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center px-4">
      <div
        ref={bar}
        role="toolbar"
        aria-label="選択したものの操作"
        className="group pointer-events-auto flex max-w-full animate-fade-in items-center gap-0.5 rounded-[14px] border border-tonal-edge/50 bg-tonal px-2 py-1.5 text-[13px] text-on-tonal shadow-xl shadow-black/40"
      >
        <span className="flex shrink-0 items-center gap-2 pr-1.5 pl-2.5 text-sm font-bold tabular-nums">
          <span className={HIDE.count}>
            {count} 件<span className={HIDE.words}>を選択中</span>
          </span>
          <button
            title="選択を解除（Esc）"
            aria-label="選択を解除（Esc）"
            onClick={() => state.setSelection([])}
            className="flex h-6 w-6 items-center justify-center rounded-full bg-ink/10 hover:bg-ink/20"
          >
            <X size={13} />
          </button>
        </span>
        <Sep />
        {isTrash ? <TrashActions ids={ids} /> : <Actions ids={ids} />}
      </div>
    </div>
  );
}

/** ふだんの一覧。 */
function Actions({ ids }: { ids: string[] }) {
  const state = useStore();
  const rotatable = appliesTo(command("item.rotateCw"), state);

  // 印とシェルフ。名前は固定（押すたびに変わる言い方はツールチップへ）で、隣を押し出さない。
  const flag = (id: string) => {
    const c = command(id);
    const Icon = c.icon;
    const key = c.keys?.[0];
    const on = c.checked?.(state);
    return (
      <Btn
        key={id}
        title={`${c.label ? c.label(state) : c.title}${key ? `（${comboText(key)}）` : ""}`}
        onClick={() => c.run(useStore.getState())}
        disabled={!isEnabled(c, state)}
        active={on}
        label={c.title}
        hide="flag"
      >
        {Icon && <Icon size={15} fill={on && id !== "item.tray" ? "currentColor" : "none"} />}
      </Btn>
    );
  };
  const more = (e: React.MouseEvent) => {
    const index = state.items.findIndex((i) => i.id === ids[0]);
    if (index < 0) return;
    const r = e.currentTarget.getBoundingClientRect();
    showItemMenu({ clientX: r.left, clientY: r.top - 4 }, state.items[index], index);
  };

  return (
    <>
      <Group fold={FOLD.flags}>
        {flag("item.favorite")}
        {flag("item.pin")}
        {flag("item.tray")}
        <Sep />
      </Group>
      {rotatable && (
        <Group fold={FOLD.rotate}>
          <Btn title={`左に回転（${keyText("item.rotateCcw")}）`} onClick={() => orient(ids, "rotateCcw")}>
            <RotateLeft size={15} />
          </Btn>
          <Btn title={`右に回転（${keyText("item.rotateCw")}）`} onClick={() => orient(ids, "rotateCw")}>
            <RotateRight size={15} />
          </Btn>
          <Sep />
        </Group>
      )}
      <Group fold={FOLD.ops}>
        <Btn
          title={`フォルダへ移動…（${keyText("item.moveTo")}）`}
          onClick={() => state.setPicker("move")}
          label="移動…"
          hide="op"
        >
          <FolderInput size={15} />
        </Btn>
        <TagButton ids={ids} />
        <Btn title={`書き出し…（${keyText("list.export")}）`} onClick={() => exportSelection(ids)} label="書き出し…" hide="op">
          <Download size={15} />
        </Btn>
      </Group>
      <Btn title="そのほかの操作（右クリックと同じ）" onClick={more} label="その他" hide="more">
        <MoreHorizontal size={15} />
      </Btn>
      <DangerSep />
      <Btn
        title={`ゴミ箱へ移動（${keyText("item.trash")}）`}
        onClick={() => deleteSelection(ids)}
        label="ゴミ箱へ"
        hide="last"
        danger
      >
        <Trash2 size={15} />
      </Btn>
    </>
  );
}

/**
 * 「タグ…」：選んだものにまとめてタグを付ける（docs/SHELF.md。シェルフを一覧に広げて選び、ここで付ける）。
 * バーの上に入力欄を出す。Enter で付けて、続けて入力できる。Esc か外のクリックで閉じる。
 */
function TagButton({ ids }: { ids: string[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("pointerdown", away);
    return () => window.removeEventListener("pointerdown", away);
  }, [open]);
  return (
    <div ref={box} className="relative flex">
      <Btn title="タグを付ける" onClick={() => setOpen((o) => !o)} active={open} label="タグ…" hide="op">
        <Tag size={15} />
      </Btn>
      {open && (
        <div
          data-modal
          className="absolute bottom-full left-1/2 mb-3 w-64 -translate-x-1/2 rounded-lg border border-line bg-raised p-2 text-fg shadow-xl"
        >
          <div className="mb-1.5 px-0.5 text-[11px] text-dim">{ids.length} 件にタグを付ける</div>
          <TagInput
            up
            autoFocus
            exclude={new Set()}
            onDone={() => setOpen(false)}
            onAdd={(names) => {
              const s = useStore.getState();
              s.rememberTags(names);
              s.run(() => api.addTags(ids, names));
            }}
          />
        </div>
      )}
    </div>
  );
}

/** ゴミ箱の中：復元と完全に削除（詳細パネルから移した）。 */
function TrashActions({ ids }: { ids: string[] }) {
  const run = useStore((s) => s.run);
  return (
    <>
      <Btn title="元の場所に戻す" onClick={() => run(() => api.restoreItems(ids))} label="復元">
        <RotateCcw size={15} />
      </Btn>
      <DangerSep />
      <Btn title="完全に削除（元に戻せません）" onClick={() => deleteSelection(ids)} label="完全に削除" danger>
        <Trash2 size={15} />
      </Btn>
    </>
  );
}

const Sep = () => <div className="mx-1.5 h-5 w-px shrink-0 bg-on-tonal/25" />;
const DangerSep = () => <div className="mx-2 h-5 w-px shrink-0 bg-danger/50" />;

/**
 * 幅が足りないときに畳む順番。よく使う操作ほど後に畳む。バーに `data-fold="flag more …"` と並べ、
 * それぞれの部品が自分の名前を見て隠れる。幅は件数の桁・回転の有無・OS の書体で変わるので、
 * 決まった幅ではなく、ゴミ箱のボタンがバーに収まるまで 1 つずつ畳む（`useFold`）。
 */
const STEPS = ["flag", "more", "op", "last", "rotate", "flags", "words", "ops", "count"] as const;
/** 名前を外す。 */
const HIDE = {
  flag: "group-data-[fold~=flag]:hidden",
  more: "group-data-[fold~=more]:hidden",
  op: "group-data-[fold~=op]:hidden",
  last: "group-data-[fold~=last]:hidden",
  words: "group-data-[fold~=words]:hidden",
  count: "group-data-[fold~=count]:hidden",
} as const;
/** まとまりごと「その他」（右クリックと同じメニュー）に任せる。 */
const FOLD = {
  rotate: "group-data-[fold~=rotate]:hidden",
  flags: "group-data-[fold~=flags]:hidden",
  ops: "group-data-[fold~=ops]:hidden",
} as const;

function useFold(ref: React.RefObject<HTMLDivElement | null>, shown: boolean) {
  const fit = useCallback(() => {
    const bar = ref.current;
    if (!bar) return;
    for (let n = 0; n <= STEPS.length; n++) {
      bar.dataset.fold = STEPS.slice(0, n).join(" ");
      const end = bar.getBoundingClientRect().right - parseFloat(getComputedStyle(bar).paddingRight);
      if (bar.lastElementChild!.getBoundingClientRect().right <= end + 0.5) return;
    }
  }, [ref]);
  // 件数や選んだものが変わるたびに（名前・ボタンの数が変わる）。
  useLayoutEffect(fit);
  useEffect(() => {
    const room = ref.current?.parentElement;
    if (!shown || !room) return;
    const ro = new ResizeObserver(fit);
    ro.observe(room);
    return () => ro.disconnect();
  }, [shown, fit, ref]);
}

const Group = ({ fold, children }: { fold: string; children: React.ReactNode }) => (
  <div className={`flex shrink-0 items-center gap-0.5 ${fold}`}>{children}</div>
);

function Btn({
  title,
  onClick,
  label,
  hide,
  active,
  danger,
  disabled,
  children,
}: {
  title: string;
  onClick: (e: React.MouseEvent) => void;
  label?: string;
  hide?: keyof typeof HIDE;
  active?: boolean;
  danger?: boolean;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={`flex h-[34px] shrink-0 items-center gap-1.5 rounded-md px-1.5 whitespace-nowrap disabled:off ${
        danger
          ? "bg-panel text-danger-ink enabled:hover:bg-raised"
          : active
            ? "bg-ink/10 font-semibold enabled:hover:bg-ink/15"
            : "enabled:hover:bg-ink/12"
      }`}
    >
      {children}
      {label && <span className={hide ? HIDE[hide] : undefined}>{label}</span>}
    </button>
  );
}
