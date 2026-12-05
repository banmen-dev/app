import { sql, type Expression, type RawBuilder } from 'kysely';

// 値の一覧を、1つの値（JSON の配列）で渡す IN の右辺（SELECT value FROM json_each(?)）。並べる数によらず bind は1つなので、
// 一覧が長くても D1 の1文あたりの bind の上限（100）に当たらない。空の一覧は、何も当たらない右辺になる
export function jsonList(values: readonly string[]): RawBuilder<string> {
  return sql<string>`(select value from json_each(${JSON.stringify(values)}))`;
}

// 鍵と値の組の一覧（[鍵, 値] の JSON の配列）から、key に当たる値を引く副問い合わせ。無ければ NULL。
// 行ごとに違う値を1つの UPDATE で書くとき（スプリントに入れるタスクごとの列の中の位置）に使う。bind は jsonList と同じく1つ。
// 鍵を列の名前でなく式で渡す点が jsonLookup（json-lookup.ts。キーごとの値をオブジェクトで渡す）と違う
export function jsonPairLookup(
  pairs: readonly (readonly [string, string])[],
  key: Expression<unknown>,
): RawBuilder<string> {
  return sql<string>`(select json_extract(value, '$[1]') from json_each(${JSON.stringify(pairs)}) where json_extract(value, '$[0]') = ${key})`;
}

// 鍵と値の組の一覧（[鍵, 値] の JSON の配列）を、列 id と pos を持つ行にした副問い合わせ。bind は1つ。
// 行ごとに違う値を1つの UPDATE で書くとき、UPDATE ... FROM で結ぶ（jsonPairLookup の相関副問い合わせは行ごとに配列を引き直すので、
// 件数の2乗に比例して遅くなる。スプリントの終了の持ち越しが使う）。呼び出し側が `.as('p')` で別名を付ける
export function jsonPairRows(pairs: readonly (readonly [string, string])[]) {
  return sql<{
    id: string;
    pos: string;
  }>`(select json_extract(value, '$[0]') as id, json_extract(value, '$[1]') as pos from json_each(${JSON.stringify(pairs)}))`;
}

// スプリントから外れた変更の履歴（{"sprint": [前, null]}、JSON）。前は alias の表の今の名前（sprintLogRefSql）
export function sprintLeftLogSql(alias: string): RawBuilder<string> {
  return sql<string>`json_object('sprint', json_array(${sprintLogRefSql(alias)}, null))`;
}

// スプリントを移った変更の履歴（{"sprint": [前, 後]}、JSON）。前と後は prev と next の表の今の名前（sprintLogRefSql）
export function sprintMovedLogSql(prev: string, next: string): RawBuilder<string> {
  return sql<string>`json_object('sprint', json_array(${sprintLogRefSql(prev)}, ${sprintLogRefSql(next)}))`;
}

// アーカイブへ移す履歴（{"story": [{id, title}, null], "sprint": [{id, name}, null], "tray": [前, "archive"]}、JSON）。
// 外した親（別名 st の stories）とスプリント（別名 sp の sprints）は、書く時点の題と名前を引く。無ければその鍵は置かない。tray は別名 t の tasks の今の置き場所
export function taskArchiveLogSql(): RawBuilder<string> {
  return sql<string>`json_patch(json_patch(case when st.id is null then '{}' else json_object('story', json_array(json_object('id', st.id, 'title', st.title), null)) end, case when sp.id is null then '{}' else ${sprintLeftLogSql('sp')} end), json_object('tray', json_array(t.tray, 'archive')))`;
}

// アーカイブから受信箱へ戻す履歴（{"tray": ["archive", "inbox"]}。完了の印を外すときは completed_at と completed_by も、JSON）。
// 別名 t の tasks の今の値と、別名 cu の users（完了した人）から、書く時点の値を引く。task-reopen と同じ形
export function archiveRestoreLogSql(): RawBuilder<string> {
  return sql<string>`json_patch(json_object('tray', json_array('archive', 'inbox')), case when t.completed_at is null then '{}' else json_object('completed_at', json_array(t.completed_at, null), 'completed_by', json_array(case when t.completed_by is null then null else json_object('id', t.completed_by, 'name', coalesce(cu.name, '')) end, null)) end)`;
}

// 変更の履歴に残すスプリントの値（{"id", "name"}、JSON）。alias の表（sprints の別名）の行が無ければ NULL。
// 名前が空のスプリントは、期間（YYYY-MM-DD〜YYYY-MM-DD）を名前にする。書くときの今の名前を引くので、読んでから書くまでに
// 名前が変わっても、履歴は書いた時点の名前になる。
// json() で包み、CASE を通しても JSON として json_array に入れる
export function sprintLogRefSql(alias: string): RawBuilder<string | null> {
  const ref = (column: string) => sql.ref(`${alias}.${column}`);
  return sql<
    string | null
  >`json(case when ${ref('id')} is null then null else json_object('id', ${ref('id')}, 'name', coalesce(${ref('name')}, ${ref('start_on')} || ${'〜'} || ${ref('end_on')})) end)`;
}

// 変更の履歴の changes_json（{"列": [前, 後]}。json_valid の CHECK がある）の、変えた列の名前の一覧（JSON の配列。保存した順）。
// 値は読まない（本文の値は長いので、Worker へ運ばない）。update の行だけで評価し、ほかの action は NULL（JSON を読まない）。
// alias は change_logs の別名。最近の更新（recent-activity）が使う
export function changedColumnsSql(alias: string): RawBuilder<string | null> {
  return sql<
    string | null
  >`(case when ${sql.ref(`${alias}.action`)} = 'update' then (select json_group_array(key) from json_each(${sql.ref(`${alias}.changes_json`)})) end)`;
}
