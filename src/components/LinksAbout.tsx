// 「親子の紐づけとは」：設定の「親子の紐づけ」のページで、使い始める前に読む説明（docs/LINKS.md「説明ページ」）。
// 無効のあいだはページの本文、有効にしたあとは設定の下に畳んで残す。
import { buildHas } from "../lib/limits";
import { Film, Folder, Image, LayoutList, Link2, Star, Tag } from "lucide-react";

function Point({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-2.5">
      <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-tonal text-on-tonal">{icon}</span>
      <div className="min-w-0">
        <div className="text-xs font-semibold">{title}</div>
        <div className="mt-0.5 text-xs leading-relaxed text-dim">{children}</div>
      </div>
    </div>
  );
}

/** 例は、このビルドが扱う種類のもの（src/lib/limits.ts）。 */
const VIDEO = buildHas("video");

/** 親 1 つと子 3 つの小さな図。 */
function Picture() {
  const child = (adopted: boolean) => (
    <span className="relative flex h-10 w-14 items-center justify-center rounded-md border border-line bg-raised text-dim">
      <Image size={16} />
      {adopted && <Star size={11} fill="currentColor" className="absolute top-1 right-1 text-amber-500 dark:text-amber-400" />}
    </span>
  );
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-lg border border-line bg-raised/60 p-4">
      <div className="flex flex-col items-center gap-1">
        <span className="flex h-14 w-20 items-center justify-center rounded-md border border-line bg-raised text-dim">
          {VIDEO ? <Film size={20} /> : <Image size={20} />}
        </span>
        <span className="text-[11px] text-dim">{VIDEO ? "親：投稿する動画" : "親：完成した画像"}</span>
      </div>
      <Link2 size={16} className="text-dim" aria-hidden />
      <div className="flex flex-col items-center gap-1">
        <div className="flex gap-1.5">
          {child(true)}
          {child(false)}
          {child(false)}
        </div>
        <span className="text-[11px] text-dim">{VIDEO ? "子：サムネイル案（★ は採用）" : "子：別案や制作途中（★ は採用）"}</span>
      </div>
      <p className="min-w-48 flex-1 text-xs leading-relaxed text-dim">
        1 つのファイル（親）に、関係するファイル（子）を付けておきます。
        {VIDEO ? "ほかに、完成した画像に制作途中の画像を、動画に切り出した静止画を、など。" : "ほかに、元の写真に切り抜いた画像を、など。"}
      </p>
    </div>
  );
}

export function LinksAbout() {
  return (
    <div className="flex flex-col gap-4">
      <Picture />
      <div className="grid grid-cols-1 gap-x-6 gap-y-3.5 sm:grid-cols-2">
        <Point icon={<Folder size={14} />} title="子は親と同じフォルダに入る">
          紐づけると子は親のフォルダへ移り、親を動かすと一緒に動きます。子だけを別のフォルダへは移せません
        </Point>
        <Point icon={<LayoutList size={14} />} title="一覧では親の 1 行にまとまる">
          親に「親 3 ›」の印が付き、▸ で子を開きます。「表示」の「紐づけ」で、まとめて開け閉めできます
        </Point>
        <Point icon={<Tag size={14} />} title="評価・タグ・メモは子が自分で持つ">
          検索や絞り込みで子だけが当たったときは、親の行に「中に該当あり」と出ます
        </Point>
        <Point icon={<Star size={14} />} title="子の 1 つに「採用」の印">
          {VIDEO ? "サムネイル案のうち決めたもの、など。動画なら、採用した子を一覧のサムネイルにできます" : "いくつかの案のうち決めたもの、など"}
        </Point>
      </div>
      <div className="grid grid-cols-1 gap-x-6 gap-y-3 text-xs leading-relaxed sm:grid-cols-2">
        <div>
          <div className="font-semibold">紐づけ方</div>
          <div className="text-dim">一覧で項目を、親にしたい項目の上へドラッグします。右クリックや詳細パネルの「親に紐づける…」からもできます</div>
        </div>
        <div>
          <div className="font-semibold">やめるとき</div>
          <div className="text-dim">
            使うのをやめると、このライブラリの紐づけと採用の印をすべて外します（項目はいまのフォルダに残ります）。元には戻せません
          </div>
        </div>
      </div>
    </div>
  );
}
