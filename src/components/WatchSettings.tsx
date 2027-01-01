// 設定 → ライブラリ「受け取りフォルダ」（docs/WATCH.md）。決めたフォルダの直下に置かれたファイルを取り込み、
// 元は「取り込み済み」へ移す。設定はこの PC の settings.json に、ライブラリごとに持つ（library.db には入れない）。
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { FolderInput, FolderOpen, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type WatchFolder } from "../lib/api";
import { folderPaths } from "../lib/grouping";
import { composing } from "../lib/ime";
import { buildKindsLabel } from "../lib/limits";
import { isMac } from "../lib/shortcuts";
import { useStore } from "../store";
import { RowButton, Switch } from "./SettingsFrame";

const DONE_DIR = "取り込み済み";

const STATE_LABEL: Record<NonNullable<WatchFolder["state"]>, string> = {
  watching: "監視中",
  off: "止めています",
  missing: "見つかりません",
  unreadable: "読めません",
};

const selectClass = "h-7 min-w-0 flex-1 rounded-md border border-edge bg-bg px-2 text-xs outline-none focus:border-accent";

/** 区切り（、, 空白以外の全角・半角カンマ）で分けたタグの名前。 */
const splitTags = (s: string) =>
  s
    .split(/[,、，]/)
    .map((t) => t.trim())
    .filter(Boolean);

export function WatchSettings() {
  const [list, setList] = useState<WatchFolder[] | null>(null);
  const [busy, setBusy] = useState(false);
  const run = useStore((s) => s.run);

  const reload = useCallback(() => {
    api.listWatchFolders().then(setList, () => setList([]));
  }, []);

  useEffect(() => {
    reload();
    // 状態（監視中・見つかりません…）が変わったら読み直す。
    const unlisten = listen("watch-status", reload);
    return () => {
      unlisten.then((f) => f());
    };
  }, [reload]);

  const act = async (f: () => Promise<WatchFolder[]>) => {
    setBusy(true);
    try {
      setList(await f());
    } catch (e) {
      useStore.getState().toast(String(e), true);
    } finally {
      setBusy(false);
    }
  };

  const add = async () => {
    const dir = await open({ directory: true, title: "受け取りフォルダを選択" });
    if (typeof dir === "string") await act(() => api.addWatchFolder(dir, null, []));
  };

  return (
    <div>
      <p className="mb-4 text-xs text-dim">
        選んだフォルダの直下に置かれた{buildKindsLabel()}を、このライブラリへ自動で取り込みます。取り込んだ元のファイルは、
        そのフォルダの中の「{DONE_DIR}」へ移します（消しません）。サブフォルダの中は見ません。
        監視するのは、このライブラリを開いている間だけです。設定はこのパソコンに保存します。
      </p>

      {!list ? (
        <p className="text-xs text-dim">確認中…</p>
      ) : list.length === 0 ? (
        <p className="rounded-md border border-line px-3 py-2 text-xs text-dim">受け取りフォルダはありません。</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-bg/40">
          {list.map((w) => (
            <WatchRow
              key={w.path}
              w={w}
              busy={busy}
              onChange={(enabled, folder, tags) => act(() => api.updateWatchFolder(w.path, enabled, folder, tags))}
              onRemove={() => act(() => api.removeWatchFolder(w.path))}
              onReveal={() => run(() => api.revealPath(w.path))}
            />
          ))}
        </ul>
      )}

      <div className="mt-3">
        <RowButton onClick={() => void add()} disabled={busy}>
          <Plus size={13} />
          フォルダを追加…
        </RowButton>
      </div>
    </div>
  );
}

function WatchRow({
  w,
  busy,
  onChange,
  onRemove,
  onReveal,
}: {
  w: WatchFolder;
  busy: boolean;
  onChange: (enabled: boolean, folder: string | null, tags: string[]) => void;
  onRemove: () => void;
  onReveal: () => void;
}) {
  const folders = useStore((s) => s.folders);
  const paths = useMemo(() => folderPaths(folders), [folders]);
  const [tags, setTags] = useState(w.tags.join("、"));
  useEffect(() => setTags(w.tags.join("、")), [w.tags]);
  // 入れる先のフォルダが消えていたら未分類へ入る（watch.rs）。
  const folder = w.folder && folders.some((f) => f.id === w.folder) ? w.folder : null;
  const saveTags = () => {
    const next = splitTags(tags);
    if (next.join("\n") !== w.tags.join("\n")) onChange(w.enabled, w.folder, next);
  };
  const problem = w.state === "missing" || w.state === "unreadable";

  return (
    <li className="space-y-2 px-3 py-2.5">
      <div className="flex items-center gap-2">
        <FolderInput size={16} className="shrink-0 text-accent" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium" title={w.path}>
            {w.path}
          </div>
          <div className={`text-xs ${problem ? "text-danger-ink" : "text-dim"}`}>
            {w.state ? STATE_LABEL[w.state] : "確認中…"}
            {w.state === "unreadable" &&
              (isMac
                ? "。システム設定 → プライバシーとセキュリティ → ファイルとフォルダ で Stockroom に許可してください"
                : w.error && `（${w.error}）`)}
          </div>
        </div>
        <Switch checked={w.enabled} disabled={busy} onChange={(on) => onChange(on, w.folder, w.tags)} />
      </div>
      <label className="flex items-center gap-2 text-xs text-dim">
        <span className="w-14 shrink-0">入れる先</span>
        <select
          className={selectClass}
          value={folder ?? ""}
          disabled={busy}
          onChange={(e) => onChange(w.enabled, e.target.value || null, w.tags)}
        >
          <option value="">未分類</option>
          {paths.map(({ folder: f, path }) => (
            <option key={f.id} value={f.id}>
              {path}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2 text-xs text-dim">
        <span className="w-14 shrink-0">タグ</span>
        <input
          className={`${selectClass} text-fg`}
          value={tags}
          placeholder="付けない（「、」で区切って複数）"
          disabled={busy}
          onChange={(e) => setTags(e.target.value)}
          onBlur={saveTags}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !composing(e)) (e.target as HTMLInputElement).blur();
          }}
        />
      </label>
      <div className="flex justify-end gap-2">
        <RowButton onClick={onReveal}>
          <FolderOpen size={13} />
          {isMac ? "Finder で表示" : "エクスプローラで表示"}
        </RowButton>
        <RowButton onClick={onRemove} disabled={busy}>
          <Trash2 size={13} />
          外す
        </RowButton>
      </div>
    </li>
  );
}
