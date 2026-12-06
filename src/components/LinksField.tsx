// 詳細パネルの「紐づけ」の節の本文（docs/LINKS.md「詳細パネル」。見出しは Inspector）。
// いま押せる操作だけを出す（案A、2026-12-06）：紐づけなしなら「親に紐づける…」、
// 親なら子の行ごとの採用と外す、子なら「これを採用」「これを親にする」「親から外す」。
// 無効のライブラリでは本文を出さず、見出しの行に `LinksOffNote` を置く。
// 親と子の関係図は見出しの「関係を見る」から開く（`LinksTree`）。
import { convertFileSrc } from "@tauri-apps/api/core";
import { ArrowUpFromLine, Link2, Link2Off, Network, Star, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { linkedIn, makeParent, toggleAdopted, unlinkItems } from "../lib/actions";
import { api, type Item } from "../lib/api";
import { useStore } from "../store";

const btn = "flex h-7 items-center gap-1.5 rounded-md border border-frame px-2 text-xs hover:bg-hover";
const hint = "text-[11px] leading-relaxed text-dim";
const label = "mb-1 text-[11px] text-dim";

function Thumb({ item }: { item: Item }) {
  return (
    <span className="flex size-7 shrink-0 items-center justify-center overflow-hidden rounded bg-raised">
      <img src={convertFileSrc(item.thumbPath)} alt="" draggable={false} className="size-full object-contain" />
    </span>
  );
}

/** Selects a child, opening its parent's row first so the child is in the list. */
function showItem(item: Item, parentId: string | null) {
  const s = useStore.getState();
  if (parentId && !s.openParents.has(parentId)) s.toggleParent(parentId);
  s.setSelection([item.id]);
}

/** 無効のライブラリで、見出しの行の右に出す 1 行。説明（設定の「親子の紐づけ」）への入口。 */
export function LinksOffNote() {
  return (
    <span className="ml-auto flex items-center gap-2 font-normal tracking-normal">
      <span>使っていません</span>
      <button className="text-accent hover:underline" onClick={() => useStore.getState().openSettings("libraryLinks")}>
        説明を見る
      </button>
    </span>
  );
}

/** 子の 1 行：押すとその子を選ぶ。右に採用（★）と外す（×）。 */
function ChildRow({ item, parentId }: { item: Item; parentId: string }) {
  const icon = "flex size-6 shrink-0 items-center justify-center rounded text-dim hover:bg-hover hover:text-fg";
  const listed = useStore((s) => s.rawItems.some((i) => i.id === item.id));
  return (
    <div className="flex items-center gap-1 rounded-md bg-raised p-1 pr-1.5 hover:bg-ink/10">
      <button
        className="flex min-w-0 flex-1 items-center gap-2 text-left disabled:off"
        disabled={!listed}
        title={listed ? undefined : "絞り込みや検索で、いまの一覧には出ていません"}
        onClick={() => showItem(item, parentId)}
      >
        <Thumb item={item} />
        <span className="min-w-0 flex-1 truncate text-xs">{item.name}</span>
      </button>
      <button
        className={`${icon} ${item.adopted ? "text-amber-500 hover:text-amber-500 dark:text-amber-400" : ""}`}
        title={item.adopted ? "採用を外す" : "これを採用にする（子のうち 1 つ）"}
        aria-label={item.adopted ? "採用を外す" : "採用にする"}
        aria-pressed={!!item.adopted}
        onClick={() => void toggleAdopted(item.id, item)}
      >
        <Star size={13} fill={item.adopted ? "currentColor" : "none"} />
      </button>
      <button className={icon} title="この子の紐づけを外す（いまのフォルダに残ります）" aria-label="紐づけを外す" onClick={() => void unlinkItems([item.id], true)}>
        <X size={13} />
      </button>
    </div>
  );
}

type Family = { parent: Item | null; children: Item[] };

/** 同じ一覧の読み直し（`rev`）のあいだは、同じ項目を 1 回だけ読む（節の本文と「関係を見る」で共有）。 */
let familyRev = -1;
const familyCache = new Map<string, Promise<Family>>();
function loadFamily(id: string, rev: number): Promise<Family> {
  if (rev !== familyRev) {
    familyRev = rev;
    familyCache.clear();
  }
  let p = familyCache.get(id);
  if (!p) {
    p = api.itemFamily(id).catch(() => ({ parent: null, children: [] }));
    familyCache.set(id, p);
  }
  return p;
}

/**
 * 1 件の親と子。一覧に出ているものではなく DB から読む（絞り込みや検索で子が一覧から
 * 外れていても、親は親として出す）。一覧が読み直されるたび（`rev`）に読み直す。
 */
function useFamily(id: string | undefined) {
  const rev = useStore((s) => s.rev);
  const [family, setFamily] = useState<(Family & { id: string }) | null>(null);
  useEffect(() => {
    if (!id) return;
    let live = true;
    void loadFamily(id, rev).then((f) => live && setFamily({ id, ...f }));
    return () => {
      live = false;
    };
  }, [id, rev]);
  return family?.id === id ? family : null;
}

/**
 * 親とその子のすべて（関係図用）。子を選んでいるときは、その親の子（兄弟）も読む。
 * 紐づけが無ければ null。
 */
function useTree(single: Item | undefined) {
  const rev = useStore((s) => s.rev);
  const [state, setTree] = useState<{ id: string; tree: { root: Item; children: Item[] } | null } | null>(null);
  useEffect(() => {
    if (!single) return;
    let live = true;
    void (async () => {
      const f = await loadFamily(single.id, rev);
      const root = f.parent ?? single;
      const children = f.parent ? (await loadFamily(f.parent.id, rev)).children : f.children;
      if (live) setTree({ id: single.id, tree: children.length ? { root, children } : null });
    })();
    return () => {
      live = false;
    };
  }, [single, rev]);
  // 読んでいるあいだは前の図のまま（兄弟を選んだとき、図が消えて閉じないように）。
  return { tree: state?.tree ?? null, loaded: !!single && state?.id === single.id };
}

/**
 * 見出しの右の「関係を見る」と、押すと詳細パネルの左に重ねて出す関係図（docs/LINKS.md「関係図」）。
 * 親を上に、子をその下に線でつないで並べ、選んでいる項目を青くする。行を押すとその項目を
 * 選び、図は開いたまま（同じ家族のあいだを行き来できる）。ほかの場所を押す・Esc・紐づけの
 * 無い項目を選ぶと閉じる（キーで別の家族の項目へ移ったときは、その家族の図に変わる）。
 * 紐づけが無い項目では「関係を見る」を出さない。
 */
export function LinksTree({ single }: { single: Item | undefined }) {
  const { tree, loaded } = useTree(single);
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<{ top: number; right: number } | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const listed = useStore(useShallow((s) => (tree ? [tree.root, ...tree.children].filter((i) => s.rawItems.some((r) => r.id === i.id)).map((i) => i.id) : [])));

  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      const t = e.target as Node;
      if (!pop.current?.contains(t) && !anchor.current?.contains(t)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);
  // 紐づけの無い項目を選んだ・紐づけが無くなった：閉じる。別の家族の項目を選んだときは、その家族の図に変わる。
  useEffect(() => {
    if (open && loaded && !tree) setOpen(false);
  }, [open, loaded, tree]);
  if (!tree || !single || (loaded === false && !open)) return null;

  const toggle = () => {
    const b = anchor.current?.getBoundingClientRect();
    const panel = anchor.current?.closest("aside")?.getBoundingClientRect();
    if (b) setAt({ top: Math.max(8, Math.min(b.top - 8, window.innerHeight - 360)), right: window.innerWidth - (panel?.left ?? b.left) + 8 });
    setOpen((o) => !o);
  };
  const row = (item: Item, child: boolean) => {
    const me = item.id === single.id;
    const can = listed.includes(item.id);
    return (
      <div key={item.id} className="flex items-center">
        {child && <span aria-hidden className="mr-1 mb-3 ml-2.5 h-5 w-3.5 shrink-0 rounded-bl-md border-b-[1.5px] border-l-[1.5px] border-line" />}
        <button
          disabled={!can && !me}
          aria-current={me ? "true" : undefined}
          title={can || me ? undefined : "絞り込みや検索で、いまの一覧には出ていません"}
          onClick={() => !me && showItem(item, child ? tree.root.id : null)}
          className={`flex min-w-0 flex-1 items-center gap-2 rounded-md border p-1 text-left disabled:off ${
            me ? "border-tonal-edge bg-tonal text-on-tonal" : "border-line bg-raised enabled:hover:bg-ink/10"
          }`}
        >
          <Thumb item={item} />
          <span className="min-w-0 flex-1 truncate text-xs">{item.name}</span>
          {item.adopted && <Star size={12} fill="currentColor" className="shrink-0 text-amber-500 dark:text-amber-400" aria-label="採用" />}
        </button>
      </div>
    );
  };
  return (
    <>
      <button
        ref={anchor}
        onClick={toggle}
        aria-expanded={open}
        title="親と子の関係を図で見る"
        className={`ml-auto flex items-center gap-1 rounded px-1 font-normal tracking-normal text-accent hover:underline ${open ? "underline" : ""}`}
      >
        <Network size={12} /> 関係を見る
      </button>
      {open && at && (
        <div
          ref={pop}
          role="dialog"
          aria-label="紐づけの関係"
          style={{ top: at.top, right: at.right }}
          className="fixed z-40 flex max-h-[min(70vh,32rem)] w-72 animate-slide-down flex-col gap-2 rounded-lg border border-line bg-raised p-3 text-xs font-normal tracking-normal text-fg shadow-xl"
        >
          <div className="text-[11px] font-semibold text-dim">紐づけの関係</div>
          <div className="flex min-h-0 flex-col gap-1 overflow-y-auto">
            {row(tree.root, false)}
            {tree.children.map((c) => row(c, true))}
          </div>
          <div className="text-[11px] text-dim">行を押すとその項目を選びます。Esc で閉じる</div>
        </div>
      )}
    </>
  );
}

/** 有効のときの本文。無効のときは呼ばない（Inspector が見出しに `LinksOffNote` を出す）。 */
export function LinksField({ ids, single }: { ids: string[]; single: Item | undefined }) {
  const family = useFamily(single?.id);
  const parent = family?.parent ?? undefined;
  const children = family?.children ?? [];
  const parentListed = useStore((s) => !!parent && s.rawItems.some((i) => i.id === parent.id));
  const pick = () => useStore.getState().setPicker("parent");

  // 複数選択：紐づける・（紐づいたものを含むときだけ）外す。
  if (!single) {
    const unlinkable = linkedIn(ids).length;
    return (
      <div className="flex flex-wrap gap-1.5">
        <button className={btn} onClick={pick}>
          <Link2 size={13} /> 親に紐づける…
        </button>
        {unlinkable > 0 && (
          <button className={btn} onClick={() => void unlinkItems(ids)}>
            <Link2Off size={13} /> 紐づけを外す（{unlinkable} 件）
          </button>
        )}
      </div>
    );
  }

  // 読み終えるまでは何も出さない（「紐づけはありません」と言い切らない）。
  if (!family) return <div className="h-7" />;

  // 子：親を見せ、自分に効く操作を名前で言い分ける。
  if (single.parentId) {
    return (
      <div>
        <div className={label}>親</div>
        {parent ? (
          <button
            className="flex w-full items-center gap-2 rounded-md bg-raised p-1 text-left enabled:hover:bg-ink/10 disabled:off"
            disabled={!parentListed}
            title={parentListed ? undefined : "いまの一覧には出ていません"}
            onClick={() => useStore.getState().setSelection([parent.id])}
          >
            <Thumb item={parent} />
            <span className="min-w-0 flex-1 truncate text-xs">{parent.name}</span>
          </button>
        ) : (
          <span className="text-xs text-dim">親はゴミ箱の中です</span>
        )}
        <div className="mt-2 flex flex-wrap gap-1.5">
          <button
            className={btn}
            title={single.adopted ? "採用の印を外す" : "子のうち、これに決めたものの印（親ごとに 1 つ）"}
            onClick={() => void toggleAdopted(single.id)}
          >
            <Star size={13} fill={single.adopted ? "currentColor" : "none"} /> {single.adopted ? "採用を外す" : "これを採用"}
          </button>
          <button className={btn} title="これを親にして、いまの親とほかの子をこの下に付け替える" onClick={() => void makeParent(single.id)}>
            <ArrowUpFromLine size={13} /> これを親にする
          </button>
          <button className={btn} title="紐づけを外す（いまのフォルダに残ります）" onClick={() => void unlinkItems([single.id])}>
            <Link2Off size={13} /> 親から外す
          </button>
        </div>
      </div>
    );
  }

  // 親：子の一覧。行ごとに採用と外す。
  if (children.length > 0) {
    return (
      <div>
        <div className={label}>子 {children.length} 件</div>
        <div className="flex flex-col gap-1">
          {children.map((c) => (
            <ChildRow key={c.id} item={c} parentId={single.id} />
          ))}
        </div>
        <p className={`mt-1.5 ${hint}`}>子を足すには、一覧で項目をこの親の上へドラッグします</p>
      </div>
    );
  }

  // 紐づけなし。
  return (
    <div>
      <p className="mb-2 text-xs text-dim">紐づけはありません</p>
      <button className={btn} onClick={pick}>
        <Link2 size={13} /> 親に紐づける…
      </button>
      <p className={`mt-1.5 ${hint}`}>一覧でこの項目を別の項目の上へドラッグしても、その子にできます</p>
    </div>
  );
}
