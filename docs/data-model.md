# Banmen データモデル

状態: 確定。要件定義（`requirements.md`）を D1（SQLite）のテーブルに落としたもの。マイグレーションは #1931 で1本（`migrations/0001_create_tables.sql`）にまとめ直した（`docs/development.md` の「DB を作り直してよい期間」）。まとめ直す前の 0001〜0062 を当てた後の表、索引、ビュー、トリガーをそのまま写し、ストーリーをスプリントに入れる形（#1930）の列と表（`stories.sprint_id`、`points`、`estimate_minutes`、`plan_position`、`tasks.estimate_minutes`、`plan_position`、`sprint_entries.story_id`、`completions.story_id`、`work_logs`）を足した。この文書の「0050 で足した」「`migrations/0040_...`」のような番号とファイル名は、まとめ直す前のマイグレーションを指す経緯で、ファイルは git の履歴にだけある。共通の表は15表、残りは組織の中の表

## 決まりごと

- 名前はスクラムの言葉で、テーブルは複数形のスネークケース、列はスネークケース。
- 主キーは UUIDv7 の文字列（`TEXT`）で、列名は `id`。行を作る Worker が採番する。単一の行しか持たない表と、他の表の組を主キーにする表は除く。主キーの列には `NOT NULL` も書く。SQLite の通常の表では、`PRIMARY KEY` だけでは NULL を拒まないため。
- 日時は UTC の ISO 8601（`2026-10-20T01:23:45.678Z`）を `TEXT` で持ち、列名は `_at` で終える。
- 日付は `YYYY-MM-DD` を `TEXT` で持ち、列名は `_on` か `_date` で終える。検査は `CHECK (x IS date(x))`。`=` で比べない。`date()` は形の崩れた値に NULL を返し、`=` の比較が NULL になると CHECK は通ってしまうため。`IS` なら空の列は通り、形の崩れた値は当たる。
- 月は `YYYY-MM` を `TEXT` で持ち、列名は `_month` で終える。検査は `CHECK (x || '-01' IS date(x || '-01'))`。
- 真偽は `INTEGER` の 0 と 1 で持ち、列名は `is_` で始める。検査は `CHECK (x IN (0, 1))`。
- 列挙は `TEXT` に `CHECK (x IN (...))` を付ける。値は英語の小文字とスネークケース。取り込み元に固有の値（取り込み元の種類、取り込む範囲の種類）は CHECK に書かず、取り込み元の型の一覧でアプリが検証する。SQLite では CHECK を後から変えられず、取り込み元を足すたびに表を作り直すことになるため。
- JSON は `TEXT` に `CHECK (json_valid(x))` を付け、列名は `_json` で終える。
- 本文とコメントは `CHECK (length(x) <= 100000)` で10万字に抑える。
- 論理削除は `deleted_at` で持つ。一覧の索引は `deleted_at IS NULL` の部分索引にする。
- SQL は D1 で通る SQLite の方言で書く（部分索引、`json_valid`、`date()`、CHECK を使う）。
- 外部キーは張る。D1 は検査が有効。`ON DELETE` は付けず、物理削除はアプリが順に行う。
- 外部キーの子の列には、親の行を消すときの検査に使える索引を持つ。SQLite は子の列を等価条件で引くので、その列を先頭に置く主キーや索引があれば共用する。空にできる列に検査用の索引を足すときは、その列が `IS NOT NULL` の行だけを含める。論理削除された子の行も検査されるため、`deleted_at IS NULL` や `left_at IS NULL` の部分索引では足りない。索引を足すと D1 の書き込み行数が増える。現行の不足分は #406 で補い（まとめ直す前の 0040）、`test/schema.test.ts` が親行の `DELETE` の実行計画で検査に索引が使われることを確かめる。
- 作成日時と更新日時は `created_at`、`updated_at` で、更新はアプリが書く。
- 手で並べ替える並びは、分数の並び（fractional indexing）の文字列 `position` で持つ。間に入れても他の行を書き換えない。新しく入ったものは末尾の値を取る。同時に作ると同じ値になりうるので、読むときは `position, id` の順で並べる（同じ値の行は `id` の順で、同じミリ秒の中では作った順とは限らない）。並べ替えは、移す先の中で直前の行とその次の行（移す行を除き、完了した行も含む）の間の値を取る。直前の行と次の行が同じ値なら、間に入る値が無いので、直前の行と同じ値で `id` が後ろの行（同じ値の続き）を、移す行と一緒に、直前の行の値と次の違う値の間で振り直す（同じ `batch()` で書く。決まりは `tasks` の「並べ替えと親の移動」）。値は `fractional-indexing` のパッケージで作る（ワークスペースを作るときの最初の列も同じ）。例外は、エピックとストーリーの削除で配下をまとめて移す末尾の値で、子の数によらず1つの文で振るため SQL の中で作る（移す先の最後の値（`ORDER BY position DESC LIMIT 1`。無ければ `a0`）の後ろに、元の並びの順番を桁をそろえた10進数で足し、`V` で閉じる。最後の値が接頭辞なので、どの値も既存の行より後ろで、順番の桁がそろうので文字列の比較でも元の並びのまま。小数の部分が `0` で終わらないので `fractional-indexing` の鍵としてそのまま使える。式は `src/server/db/tail-position.ts` の `tailPosition` の1か所に置く。続けて削除すると、末尾の値はそのたびに順番の桁と `V` の分だけ伸びる（次に末尾へ足す行は `generateKeyBetween` で短い値に戻る）。「書き込みの単位」の「エピックとストーリーの削除」）。
- 集計（積載量、ポイントの合計、ベロシティ）は保存せず、読むたびに計算する。
- 1つの D1 に複数の組織を入れる。組織の中の行は、リクエストの組織から辿って引く。ID だけで行を引かず、必ず `organization_id` か、組織を確かめた `workspace_id` で絞る。他の組織の行が見えないことはテストで確かめる。
- 表を共通の表と組織の中の表に分け、後から組織ごとにデータベースを分けられるようにしておく。決まりは「データベースの分け方」。

### #406 の適用と旧版の実行計画

（まとめ直す前の 0040 を本番に当てたときの記録。まとめ直した `0001_create_tables.sql` は空の D1 に当てるので統計を採らない。新版は `INDEXED BY` で索引を指定する。）マイグレーションは新版へ切り替える前に適用し、コードを旧版に戻した後も索引を残す。配下削除でストーリーごとにワークスペース全体を読む計画を避けるため、競合するワークスペース起点の索引 `tasks_workspace_fk` と `stories_workspace_fk` の統計を採る。論理削除の有無、ストーリー配下の完了日時、コメントの並びなど、既存の問い合わせで絞り込みや並べ替えに使う列は、該当する外部キーの後ろに置く。タスクの挿入では `workspace_id` の索引1本と、空でない参照列に応じて最大5本の索引エントリーが増える。完了日時や論理削除日時だけを変える場合は、この移行で足した複合索引のうち、空でない `story_id` と `repository_id` に応じて最大2本のエントリーを置き換える。移動で索引に含む参照列が変わると、その索引も更新する。

検証用 DB（6万タスク、3千ストーリー）では、既存の索引統計がない場合と、`tasks_story_open` にだけ統計がある場合の両方で、`0040` 適用後の旧版で、未完了のバックログを無絞り込みまたは担当で読む計画と、配下の件数・ポイントの集計が、ストーリーごとにワークスペースのタスクを読み直した。これは適用から切り替えまでと、旧版に戻したときの性能上の制約になる。新版は `tasks_story_open` で未完了行を読み、集計は `tasks_story` で引く。両方とも `INDEXED BY` で指定するので、どちらかの索引を削除したり部分索引の条件を変えたりするときは、先に指定を外すか新しい索引に切り替えた版を出し、その後に古い索引を別のマイグレーションで消す。旧版でもリポジトリで絞る場合は、リポジトリとストーリーの両方で引ける索引を用意した。

## 全体の構成

| まとまり | テーブル |
| --- | --- |
| アカウント | `accounts`、`account_profiles`、`account_logins`、`password_credentials`、`sessions`、`api_tokens`、`account_consents`、`oauth_states`、`rate_limits` |
| 組織 | `organizations`、`users`、`user_avatars`、`organization_holidays`、`delegatees`、`source_payload_cleanup_generations` |
| ユーザーの稼働 | `user_capacity_settings`、`user_monthly_overrides`、`user_time_off` |
| ワークスペース | `workspaces`、`workspace_point_rates`、`workspace_holidays`、`memberships`、`invitations`、`allocations` |
| ワークスペースの定義 | `board_columns`、`detail_fields`、`categories`、`repositories` |
| タスクの雛形 | `task_templates`、`task_template_items`、`task_template_item_field_values` |
| 接続 | `connections`、`connection_scopes`、`connection_status_mappings` |
| 計画と作業 | `epics`、`stories`、`tasks`、`task_sources`、`review_request_cycles`、`task_source_payloads`、`task_field_values`、`comments`、`attachments`、`sprints`、`sprint_entries`、`kind_conversions`、`work_logs` |
| Wiki | `wiki_pages`、`wiki_page_revisions` |
| 記録 | `completions`、`notifications`、`favorites`、`change_logs` |

親子の向きの要点。

- アカウントは人ごとに1行で、組織をまたぐ。ログインの手段（初版で開くのは GitHub と Google。メールアドレスとパスワードは実装してあるが閉じている）とは `account_logins` で結び、特定の手段に依存させない。ログインとセッションはアカウントに付く。
- 人は、ログインの手段（`login_provider`）と手段の中の不変の ID（`login_subject`）の組で見分ける。GitHub では `github` とユーザー ID、Google では `google` と `sub`、パスワードでは `password` と発行した UUID（`password_credentials.login_subject`）。アカウントができる前の管理者の指名と招待も、この組で持つ。
- Google の人への指名と招待は、`sub` が分からないうちはメールアドレス（`login_email`）と招待の URL の秘密のハッシュ（`claim_token_hash`）で持ち、`login_subject` を空にしておく。本人が招待の URL から Google でログインしたときに、その行へ `sub` を埋める（下の「メールアドレスで待つ指名と招待」）。
- ユーザーは組織ごとの人で、アカウントと組織の組に1行。組織の中の表はすべてユーザーを指し、アカウントは指さない。
- 組織の直下のもの（`users`、`workspaces`、`organization_holidays`、`delegatees`、`change_logs`、組織の Wiki のページ（`wiki_pages`））は `organization_id` を持つ。
- ワークスペースの中のものは、すべて `workspace_id` を持つ。権限の検査と絞り込みを1つの列で行うため、親から辿れるものにも持たせる。`organization_id` は持たせず、`workspaces.organization_id` で組織を確かめる。
- Wiki のページ（`wiki_pages`）は、組織の Wiki とワークスペースの Wiki で1つの表を共有する。組織の Wiki のページは `organization_id` だけを、ワークスペースの Wiki のページは `workspace_id` だけを持ち（どちらか一方だけ。`CHECK`）、組織の直下のものとワークスペースの中のものの決まりを1行ずつで守る。版（`wiki_page_revisions`）は ID も `workspace_id` も持たず、必ずページを確かめてから触る（`task_field_values` と同じ）。
- サブタスクの親はストーリー・バグ・タスク（`tasks.story_id`）。ストーリー・バグ・タスクの親はエピックだけ（`stories.epic_id`）。
- 取り込んだタスクは `tasks` の1行に `task_sources` の1行が付く。手で作ったタスクには付かない。

## データベースの分け方

初めは全組織を1つの D1 に入れる。容量か負荷が足りなくなったら、決まった数の D1 に組織を振り分ける。そのときにコードを書き直さずに済むよう、今から次の決まりを守る。

### 共通の表と組織の中の表

| 区分 | テーブル | 置き場所 |
| --- | --- | --- |
| 共通 | `accounts`、`account_profiles`、`account_logins`、`password_credentials`、`sessions`、`api_tokens`、`account_consents`、`oauth_states`、`rate_limits`、`organizations`、`organization_contracts`、`billing_administrators`、`billing_admin_events`、`stripe_customers`、`stripe_events` | 共通の DB に1つだけ |
| 組織の中 | それ以外のすべて | 組織が置かれた DB |

添付ファイルの中身は D1 ではなく R2 に置く。`wrangler.jsonc` の binding は `ATTACHMENTS`、本番のバケット名は `banmen-attachments`。組織のデータ（添付ファイルとプロフィール画像）のキーの先頭は組織の ID なので、D1 を分けても R2 は分けずに済む。組織の ID で始まらないキーは、定期処理の進捗と成功時刻の `system/`、下のフィードバックの `feedback/`。プロフィール画像の中身も同じバケットに、`<組織の ID>/avatars/<users.id>/<画像の ID>` で置く（`user_avatars`）。組織の接頭辞の下に置くので、組織のデータを消す手順（`docs/operations.md`）で接頭辞ごと消える。

定期処理の進捗は `system/` のカーソルに置く（取り込みは `system/sync-imports-cursor`、鍵の入れ替えは `system/rotate-credential-keys-cursor`）。式ごとの成功時刻は空のオブジェクト `system/scheduled-success/minute`、`system/scheduled-success/quarter-hour`、`system/scheduled-success/hour` の書き込み時刻を使う。この3つは組織の容量に数えず、組織を消すときにも消さない。

フィードバック（`docs/requirements.md` の「機能」の「フィードバック」）は D1 に行を持たず、同じバケットの `feedback/<フィードバックの ID>/` に、添えた画像と `meta.json`（送った人のアカウントの ID、送った画面の URL（オリジンとパスだけ。招待と認証の画面では持たない）と route ID、文、画像の ID と種類と大きさ、送った日時）を置く。画像のキーは `feedback/<フィードバックの ID>/<画像の ID>`（画像の ID は UUIDv7）。画像を先に、`meta.json` を最後に書く。フィードバックの ID はサーバーが送信ごとに作る UUIDv7 で、クライアントから受けない。公開の Issue の本文にはこの ID と運用者の閲覧の口のリンクを載せ、運用者はそこから R2 のファイルを辿る。書く順と失敗の扱いは要件の「フィードバック」の節。組織の接頭辞の外に置くので、D1 を分けても動かさず、組織のデータを消す手順でも消えない（`system/cleanup-attachments-cursor` と同じく、組織の削除の対象にしない）。消すのは R2 のライフサイクルの規則（接頭辞 `feedback/`、180 日。`docs/operations.md` の「R2」）だけで、アプリは消さない。見るのは運用者だけ。

- 共通の表から組織の中の表へは外部キーを張らない。
- 組織の中の表から共通の表へ張る外部キーは、`users.account_id` と、`users`、`workspaces`、`organization_holidays`、`delegatees`、`change_logs`、`wiki_pages`（組織の Wiki のページだけが持つ列）の `organization_id` だけにする。分けるときはこれらを外し、アプリの検査に替える。
- 共通の表と組織の中の表を1つの SQL で結合しない。`users` にログイン名とアバターを添えるときも、`accounts` と `account_logins` を別に引いてアプリで合わせる。例外は、運用者が手で流す、解約した組織のデータを消す SQL だけ（`organizations` の節）。

### 読み書きの入口

- 組織の中の表は、リクエストの組織から DB を選ぶ1つの関数を通して読み書きする。今はどの組織でも同じ DB を返す。
- 共通の表は、共通の DB を返す別の関数を通して読み書きする。
- 1回の `batch()` に、共通の表と組織の中の表を混ぜない。今これに当たる操作は「書き込みの単位」の組織の作成、組織の停止と再開、お試しの期限切れによる停止（定期処理）、人数と添付ファイルの上限の変更、契約の変更、メンバーの離脱、ユーザーの無効化で、どれも2回に分けて書く。運用者の管理者の指名し直しは、共通の表を読むだけで、書くのは組織の中の表の1回の `batch()`。
- 組織をまたいで読む処理は、1つの関数にまとめる。当たるのは、ログインできるか（アカウントが無い人に、入れる組織か届いた招待があるか）、ログインの直後の組織の選択、届いた招待の一覧、初めてのログインで `users.account_id` を埋めること、招待の URL の秘密のハッシュから待っている指名と招待を引くこと、運用者の一覧の管理者の状態と組織ごとの集計（人数、ワークスペースとタスクの数、最後に使われた日時）を数えることと、全組織のダッシュボードで本人の今日やること、ワークスペース、最近の更新を読むこと。今は組織の中の表を持つ DB が1つで、`allOrganizationDatabases()`（`db/select-database.ts`）が返す DB ごとに、組織の中の表（`users`、`memberships`、`invitations`）を引き、共通の表（`organizations`）を別の問い合わせで引いて、アプリで合わせる。`users` と `invitations` は、アカウントに結んだログインの手段と ID の組ごとに、`users_login` と `invitations_login_pending` の索引で引く（全件を読まない）。分けたときは、この関数だけを、DB の一覧を全部返す形に直すか、共通の DB にログインの ID（`login_provider` と `login_subject`）と組織の組の索引、招待の URL の秘密のハッシュと組織の組の索引を持つ形に直す。どちらにするかは分けるときに決める。
- 全組織の今日やること（`my-today`）は、`cross-organization.ts` の `readAccountTaskOrganizations` に組織をまたぐ処理をまとめる。組織の選択と同じ `readAccountOrganizations` で入れる組織を決め、自分用（1アカウントに1つ）を名前によらず先に、残りを名前順（同名は slug 順）に並べて10個までを対象にし、超えた数を返す（全組織のダッシュボードの自分用の面が、上限の外で読めなくならないように）。対象ごとの `enterOrganization` による認可・再認証と、確かめた入口と本人のユーザー ID を渡す callback の読み取りを、この関数の中で行う。未認可の入口は返さない。`today` と共有する読み取りで、本人が所属する閉じていないワークスペースの本人のタスクだけを読み、使わないスプリントゴールの問い合わせは行わない。共通の表と組織の中の表は結合せず、同じ `batch()` に混ぜない。1組織のタスク読み取りの失敗はその組織だけの失敗として返す。組織に入るときと同じ認証の期限・再認証の判定を通し、再認証が必要な組織のタスクは返さず、その組織を読めなかったものとして返す。既知の認可エラー以外の失敗は、安全な固定の種類（`Error`、`TypeError`、`RangeError`、`UnknownError`）と組織 ID だけをログに記録する。例外の名前が書き換えられている場合や未知の投げ値は `UnknownError` とし、本文、タスクの題、認証情報、例外の message と stack は記録しない。
- 組織をまたいで読む関数（`listAccountOrganizations`）の前提。アカウントは必ず1つ以上のログインを持つ（0件なら、一覧は何も引かずに空を返す）。`users` の行のログイン（`login_provider`、`login_subject`）は、結んだアカウントのログインのどれかである。一覧はログインの手段と ID で `users` を引いてから `account_id` で絞るのに対し、`enterOrganization` は `account_id` で引くので、この前提が崩れると、一覧と入れる組織がずれる。ログインの付け替えや統合を入れるときは、この関数を直す。結ぶ書き込み（ログインのたびの、`account_id` が空の行の埋め直し）は、この前提を崩さない。
- 組織の選択（`listAccountOrganizations`）が返す届いた招待は、1組織1件で、組織の名前と slug だけを持つ（`{ organization_name, slug }`）。slug は、その組織の招待の画面（`/<slug>/invitations`）へ移り、届いた招待の一覧、承諾、辞退の操作（`invitation-list`、`invitation-accept`、`invitation-decline`。`invitations` の節）をその組織の slug の下で呼ぶのに使う。ワークスペースや招待した人など、組織の中の値は入れない。
- ログインできる人は、運用者、アカウントがある人、停止していなければ入れた組織か届いた招待がある人（停止した組織の分も数える）。アカウントがある人は、入れる組織を失っていても通すので、判定の読み取りを走らせるのはアカウントが無い人（初めてのログイン）だけ。その判定は `listAccountOrganizations` と同じ読み取り（`readAccountOrganizations`）を通し、入れる組織か届いた招待が、停止していない組織に1つでもあるか（`hasLoginAccess`）と、停止していなければ入れた組織が停止した組織に1つでもあるか（`readLoginAccess` の `suspended`）を答える。2つの場面で結果が違う。
  - 組織の選択（`my-organizations`）: アカウントに結ばれる前の行（`account_id` が空で、ログインの手段と ID が一致する、指名で待っていた行）は数えない。結ばれるまでその組織には入れない（`enterOrganization` は `account_id` で引く）ため。返すのは、入れる組織、届いた招待、停止していなければ入れた組織のうち停止したもの（`suspended`。名前と slug と `kind` だけ。名前順、同名は slug 順）。入れる組織にも `kind` を返す。停止した組織は、入れる組織と届いた招待には出さない。
  - ログインのとき（`completeLogin`）: 結ばれる前の行も数える。ログインのたびに `users.account_id` を結ぶので、これから入れる行だから。初めてのログインではアカウントが無くても引ける。
- `linkLoginToAccount` は、組織で絞らずに `users.account_id` と `updated_at` を書く、この読み書きの入口だけの例外（組織の中の操作の処理は、組織の ID で絞らないと書けない）。呼ぶのは、ログインのたびの結び直しと、運用者の組織の作成と管理者の指名し直しの書いた後の結び直し（運用者の道具の `linkLogin` 経由）。絞るのは、ログインの手段と ID が一致することと、`account_id` が空であること。読む文と書く文は、どちらも `users_login` の索引に乗る。1つのアカウントに複数のログインの手段を結ぶとき（#57）は、同じ組織に同じアカウントの行が2つできて、`users_organization_account`（`organization_id` と `account_id` の一意）に当たりうる。#57 で、この前提と判定と、結ぶ UPDATE を見直す。

### 入ってから書くまでの停止

組織が停止しているかは、組織に入るとき（`enterOrganization`、`src/server/db/enter-organization.ts`）に共通の表の `organizations.suspended_at` を1回読んで確かめる。組織の中の表に書く操作（タスクやストーリーの書き込み、ワークスペースの作成、組織の休日の登録など）は、書く文の条件に `suspended_at` を入れられない。共通の表と組織の中の表を1つの SQL で結合せず、1回の `batch()` にも混ぜないため（「共通の表と組織の中の表」「読み書きの入口」）。

そのため、入った後に運用者が組織を停止すると、その要求は停止した組織の DB にも行（操作によっては `change_logs` も）を書く。この窓は受け入れ、塞がない。

- 窓は要求の単位で、停止より前に入った要求の中だけにある。停止の直前に入った要求が並行していれば、どれも書き終えうる。停止の後に入る要求は書かずに止まる（403 の `organization_suspended`、入れない人は 404）ので、続けては書けず、読めるものも増えない。
- 書く直前に `suspended_at` を読み直す形は取らない。読み直してから書くまでの間にも停止されうるので、窓は縮むだけで無くならないため。
- 招待の URL から結ぶ処理は組織に入るときの確かめを通らないが、結ぶ前に停止を1回読むだけなので、読んでから結ぶまでに同じ窓を持つ。結ばれても、その組織には入れない（「メールアドレスで待つ指名と招待」の 5）。

### 分けるとき

- wrangler の設定に、決まった数の D1（`DB_0`、`DB_1` など）を並べる。D1 の接続は設定に固定で書くもので、組織を作るたびには増やせないため。
- `organizations` に置き場所の列を足し、組織の DB を選ぶ関数はその列を見る。
- マイグレーションは、共通の DB と、組織を置くすべての DB に当てる。組織の中の表の定義はどの DB でも同じにする。
- 組織を移すときは、その組織の行を書き出して移し先へ入れ、`organizations` の置き場所を書き換える。手順は運用の手順書に書く。
- 組織ごとに Durable Objects の SQLite を持つ形は選ばない。API が Durable Objects を経由する形になり、マイグレーションの当て方も変わって、作りが大きく変わるため。

### 分ける目安

- 応答を保存する組織では、量の大半は取り込み元の応答（`task_source_payloads`）で、1件 5〜10KB とみると、上限いっぱい（タスク5万件）の組織で 0.5GB 前後になる。これは平均サイズを仮定した見積もりで、1件 512 KiB の上限に近い応答が5万件あれば、JSON の合計だけで約24 GiB になる。応答の組織別の保存容量上限は無く、大きな応答が多いと共有 D1 の容量に影響する。保存しない組織には応答の容量がかからない。1つの D1 の上限は 10GB。
- 容量が上限の半分を超えたら、分ける準備を始める。
- D1 は1つのデータベースへの問い合わせを順に処理するため、容量より先に負荷が効くことがある。分けるのは、画面の API が 500ms の目安を超える状態が続き、索引や問い合わせを直しても戻らないとき。

## アカウント

### accounts

人ごとの1行。組織をまたぐ。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | PK | |
| last_login_at | TEXT | | |
| created_at、updated_at | TEXT | NOT NULL | |

- 初めてログインできたときに、`account_logins` の行と同じバッチで作る。ログインを押しただけでは作らない。入れる組織（停止した組織の分も数える）も届いた招待も無い人の行は、ログインのボタンからは作らない。会員登録の画面（`/signup`）から始めた往復（`oauth_states.is_signup` が 1）は、この人の行も作る（すでにアカウントがある人には新しく作らない）。ただし運用者（下の一覧に載った人）は、入れる組織が無くても作る。運用者の画面に組織の外から入るため。アカウントができた後は、入れる組織を失っても行は残り、ログインできる。
- 運用者かどうかは、この表ではなくシークレットのログインの ID（`github:12345`、`google:<sub>` の形）の一覧で決める。

### account_logins

アカウントとログインの手段の結び付き。初版は1つのアカウントに1行だけ（GitHub か Google。パスワードは閉じている間は使われない）で、結ぶ操作を足したら1つのアカウントに複数の行を結べる。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| login_provider | TEXT | PK | ログインの手段（初版で開くのは `github` と `google`。`password` は実装してあり閉じている）。値はログインの手段の型の一覧でアプリが検証する |
| login_subject | TEXT | PK | 手段の中の不変の ID。GitHub ではユーザー ID を10進の文字列で、Google では ID トークンの `sub` を受け取った文字列のまま、パスワードでは `password_credentials.login_subject`（発行した UUID）を持つ。数値に直さない（Google の `sub` は JavaScript の数値で正確に表せない桁数がある） |
| account_id | TEXT | NOT NULL、FK accounts | |
| login_name | TEXT | NOT NULL | ログインのたびに書き直す表示用の名前。GitHub ではログイン名、Google ではプロフィールの名前（`name`。無ければ「Google ユーザー」）、パスワードでは `password_credentials.display_name`。Google とパスワードのメールアドレスは持たない |
| display_name | TEXT | | 手段の側の名前。組織で初めてユーザーを作るときの表示名の既定 |
| avatar_url | TEXT | | |
| created_at、updated_at | TEXT | NOT NULL | |

- 索引: `(account_id)`。

### password_credentials

メールアドレスとパスワードでログインする人の資格情報（手段 `password`。`migrations/0010_add_password_credentials.sql`）。共通の表。`accounts` と `account_logins` の行は、ほかの手段と同じく、初めてログインできたときに作る（アカウントが無く、入れる組織も招待も無い人のアカウントは作らない）。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| login_subject | TEXT | PK | 手段 `password` の中の ID。発行した UUID で、`account_logins` と `users`、`invitations` の `(password, login_subject)` に当たる。メールアドレスは ID にしない（後から変えられるようにするため） |
| email | TEXT | NOT NULL、UNIQUE、`CHECK (email = lower(trim(email)) AND email GLOB '?*@?*')` | ログインに使うメールアドレス。そろえた形（`src/shared/email.ts`。「メールアドレスで待つ指名と招待」と同じそろえ方）で持ち、共通の DB で一意にする。ログにも応答にも出さない |
| password_hash | TEXT | NOT NULL、`CHECK (password_hash GLOB 'pbkdf2-sha256$[1-9]*$?*$?*')` | `pbkdf2-sha256$<反復回数>$<塩の base64url>$<鍵の base64url>`（PBKDF2-HMAC-SHA256、16 バイトの塩、32 バイトの鍵。`src/server/auth/password-hash.ts`）。形を CHECK で縛り、平文のパスワードを入れる取り違えを DB で止める |
| display_name | TEXT | NOT NULL、`CHECK (length(display_name) BETWEEN 1 AND 100)` | 手段の側の名前（Google のプロフィールの名前にあたる）。ログインのたびに `account_logins.login_name` と `display_name` に写す |
| password_changed_at | TEXT | NOT NULL | パスワードを決めた（変えた）日時。ハッシュの回数を上げて書き直したときは変えない |
| created_at、updated_at | TEXT | NOT NULL | |

- 索引: `email` の UNIQUE の索引が、ログインのときにメールアドレスで引くのを兼ねる。
- パスワードは NFC にそろえ、コードポイントで12〜128文字（`src/shared/password.ts`）。対になっていないサロゲートを含む入力は断る（UTF-8 にすると U+FFFD に置き換わり、別の文字列が同じパスワードとして通るため）。合わない入力は照合せずに、違うパスワードと同じ応答にする。
- 反復回数は 100,000（本番の Workers の WebCrypto が受ける上限）。保存した回数が今の回数より少ない行は、ログインの成功時に今の回数で書き直す（`password_hash` と `updated_at`。読んだ値と同じ行だけに当てるので、並行したログインやパスワードの変更を上書きしない）。
- 照合は保存した回数で1回回し、鍵を `crypto.subtle.timingSafeEqual` で比べる。無いメールアドレスと形の合わない入力でも、決まったダミーの値で今の回数を1回回し、所要時間でメールアドレスの有無を見分けさせない。
- 行を作る入口は、パスワードの手段を開いているときの管理者の指名 URL（#257）。メンバーの招待 URL は #258 で扱う。初版では手段を閉じているので、この入口は使えない。
- 解約した組織のデータを消す SQL は、この表を消さない（`organizations` の節）。

### sessions

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| token_hash | TEXT | PK、`CHECK (length(token_hash) = 64 AND token_hash NOT GLOB '*[^0-9a-f]*')` | Cookie に入れたランダムな ID（32 バイトの乱数の base64url、43文字）の SHA-256 を小文字の16進（64文字）にしたもの。ハッシュする前の値を入れる取り違えを DB で止める。`claim_token_hash` の列（`oauth_states`、`users`、`invitations`）も同じ CHECK を持つ |
| account_id | TEXT | NOT NULL、FK accounts | |
| created_at | TEXT | NOT NULL | ログイン（セッションの作成）の時刻。セッションの延長では変えない。`token-create` は、この時刻から `API_TOKEN_REAUTH_MINUTES` 分以内に限る（ちょうどの時刻も含む） |
| api_token_seen_at | TEXT | UTC のミリ秒付き ISO 8601（24文字、`strftime` と一致）の CHECK。NULL 可 | このセッションが確かめた API トークンの発行日時。NULL は `created_at` を UTC ミリ秒表記へ揃えて読む（旧版と seed の互換用）。既存行も追加時に同じ変換で埋める。読めない作成日時は NULL を残し、読み取りでは最古値 `0000-01-01T00:00:00.000Z` として未確認を隠さない |
| last_used_at | TEXT | NOT NULL | 使うたびに書き直す |
| expires_at | TEXT | NOT NULL | `last_used_at` の30日後 |

- 索引: `(account_id)`。ログアウトは今のセッションの行だけを消す。入れる組織を失ったことでは行を消さない（すべてのワークスペースから外れた人、停止した組織にしか入れない人、運用者の一覧から外れた人も、アカウントがあればセッションは残る）。行が消えるのは、ログアウト、ログインし直したときの古い行の置き換え、設定の全失効（`credentials-revoke-all`。今のセッションと同時刻以前に作られた、そのアカウントのほかの行を消す。比較は `julianday(created_at)` で日時として行い、UTC のミリ秒表記と旧来の SQLite 表記を同じ時刻として扱う。削除対象の作成日時が読めなければ最古として扱い、残さない。実行セッションの作成日時が `julianday` で読めないときは、全失効の書き込み前に 401 の `unauthenticated` で断り、セッションもトークンも変えない。実行元の日時の事前確認と書き込みは別の読み取りであり、この間に日時が変わることは想定しない。作成日時は本番では挿入後に変えないため、正常な行が事前確認後に不正日時へ変わる経路はない。この前提を変えて作成日時の更新を追加するときは、両方の書き込み文にも有効な日時の条件を加える必要がある。今のセッションより後の行は残すため、古い盗難 Cookie が全失効を繰り返しても本人の再ログインを消せない。今のセッションの行が `token_hash` と `account_id` で残っているときだけ消すので、同じアカウントの同時刻に作られた2つのセッションが同時に実行しても、書き込みが先に通った側のセッションは残り、後の側は何も消さずに 200 で件数 0 を返す。「書き込みの単位」）、期限切れ。
- 組織に入れるかは、リクエストのたびにその組織の `users`、`memberships`、`invitations` で確かめる。1つの組織で無効にされたり外れたりしても、セッションは消さない。入れる人でも `sessions.created_at` が `users.credentials_not_before` 以前なら 401 の `organization_reauth_required` にし、ログインし直す案内を出す。同じミリ秒の認証は、無効化より前か後かを区別できないので拒む。比較は日時として行い、読めない日時も拒む。組織の外とほかの組織での利用は変えない。
- 書き込みを減らすため、`last_used_at` は前回から1時間以上たったときだけ書き直す。
- `expires_at <= 定期処理の基準の時刻` の行を、毎分の定期処理で消す（「期限切れの行の掃除」）。
- 新しいセッションの `api_token_seen_at` は、同じアカウントの有効なセッション（`expires_at` が今より後）の確認日時の最小を引き継ぐ。他に無ければ新しいログインの時刻。置き換える古いセッションも含め、挿入と同じ文の副問い合わせで読む。発行時は、トークンの挿入と同じバッチで発行したセッションだけを発行日時まで進める。確認日時は戻さない。
- `token-notice-seen` は画面が見せた最新の発行日時まで進める。そのアカウントの最新の発行日時を上限とし、未来の日時でも以後の発行を確認済みにはしない。他のセッションは書き換えない。

### api_tokens

画面以外のクライアントが `Authorization: Bearer` で API を呼ぶためのトークン（PAT）。トークンを発行した人のアカウントに付く。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| token_hash | TEXT | PK、`CHECK (length(token_hash) = 64 AND token_hash NOT GLOB '*[^0-9a-f]*')` | 生の値 `bnp_`（旧名の `sgp_` で発行済みのものも、`API_TOKEN_LEGACY_LAST_DAY` までは読める）+ 32 バイトの乱数の base64url（43文字）の SHA-256 を小文字の16進（64文字）にしたもの。生の値は発行の応答で1回だけ返し、DB にもログにも残さない。形は `sessions.token_hash` と同じ CHECK |
| account_id | TEXT | NOT NULL、FK accounts | トークンを発行した人。呼び出しはこの人として行う |
| name | TEXT | NOT NULL、`CHECK (length(name) BETWEEN 1 AND 100)` | 発行した人が付ける、用途を思い出すための名前。SQLite の `length()` は NUL（U+0000）で数えるのをやめて CHECK に落ちるので、発行の入力の検証で NUL を断る |
| scope | TEXT | NOT NULL、`CHECK (scope IN ('read', 'write'))` | `read` は読み取りの操作（`mode: 'read'`）だけ、`write` は読み取りと書き込みの両方を呼べる |
| created_at | TEXT | NOT NULL | |
| last_used_at | TEXT | | 最後に使った日時。一度も使っていなければ空。使うたびに今へ書き直す（前の値が今より前のときだけ） |
| expires_at | TEXT | NOT NULL | 発行の日時から90日以内の固定の日時（`API_TOKEN_MAX_LIFETIME_DAYS`）。使っても延ばさない |
| revoked_at | TEXT | | 取り消した日時。取り消していなければ空 |
| authenticated_at | TEXT | NULL 可、`????-??-??T??:??:??*Z` の GLOB CHECK（ミリ秒の桁数は固定しない） | 発行元のセッションの `created_at`。組織の認証の線と比べる。旧版の行や seed の NULL は `created_at` として読み、既存行は追加時に新しい CHECK の UTC 形式に合う `created_at` だけで埋め、合わない行は NULL のまま読み取り時に元の値へフォールバックする |

- 索引: `(account_id)`。その人のトークンを取り消すときと、一覧が引く。
- 読めるのは、`token_hash` の行があり、`revoked_at` が空で、`expires_at` が基準の時刻より後のとき。形が違う値（`API_TOKEN_PATTERN` に合わない。最終日を過ぎた `sgp_` も含む）は DB を引かずに断る。
- 入れる組織を失ったことでは取り消さない（`sessions` と同じ。アカウントがあれば、組織の外の操作で使える）。`revoked_at` を書くのは、本人が取り消したときと、設定の全失効（`credentials-revoke-all`。実行したセッションの行が残っているときだけで、先に自分のセッションを消された側は何も取り消さず、件数 0 を返す。「書き込みの単位」）を実行したときだけ。取り消したトークンは戻さない。
- 行数の上限: 1アカウントの有効な行（`revoked_at` が空で、`expires_at` が基準の時刻より後）は20件まで（`API_TOKEN_MAX_ACTIVE`）。発行の `INSERT` を `INSERT ... SELECT ... WHERE (有効な行の数) < 20` の1文にして守り、同時に発行しても超えない。発行元のセッションが有効でも入らなかったとき（`changes` が 0）は 409 の `conflict`（`details.reason` は `limit`）。取り消し済みと期限切れの行は数えない。一覧は上限と同じ件数までを返す（超えないはずの保険）。
- Cookie からの発行は、発行元の `sessions.created_at` を、組織の線の比較と同じ JavaScript の日時の解釈で UTC ミリ秒表記へ揃えて `authenticated_at` に写す。INSERT の存在条件は、読んだセッションの作成時刻が変わっていないことも確かめる。トークンの発行日時では比べないので、古い Cookie で新しいトークンを発行しても組織の線を越えられない。ログインし直したセッションからトークンも発行し直す必要がある。セッションを渡さないテストの発行は発行日時を使う。
- Cookie からの発行は、同じ `INSERT ... SELECT ... WHERE` の中で、発行元の `sessions` の行が `token_hash` と `account_id` で一致し、`expires_at` が発行の基準時刻より後であることも確かめる。全失効などでセッションが消えていればトークンを作らず、401 の `unauthenticated`。`changes` が 0 のときはセッションを読み直し、上限の409と区別する。セッションを渡さないテスト・seed の発行にはこの条件を付けない。
- 取り消し済みの行も、`expires_at` を過ぎるまで残す。期限を過ぎた行（`expires_at <= 定期処理の基準の時刻`）を、毎分の定期処理で消す（「期限切れの行の掃除」）。
- 発行、一覧、取り消しは、マイプロフィールの画面から行う操作（`token-create`、`token-list`、`token-revoke`。どれも Cookie のセッションだけ）。発行は、上のセッション検査と件数上限を条件に 1 行を `INSERT` し、挿入0件なら401と409を区別する。発行したセッションの確認日時の更新を同じバッチで行う。生の値は応答で1回だけ返す。一覧は呼んだ人の、`revoked_at` が空で `expires_at` が今より後の行を、`created_at` の新しい順に返し、値は返さない（`id` は `token_hash`）。取り消しは呼んだ人の行だけを指し、他人の行と存在しない行は同じ 404。先に行を読んで 404 と成功を分け、書く文は `revoked_at IS NULL` の行だけを `UPDATE` するので、取り消し済みの行の `revoked_at` は書き直さない。

### account_consents

利用者が同意した利用規約とプライバシーポリシーの版を残す追記専用の記録。共通の表で、組織の中の表とは混ぜない。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| account_id | TEXT | NOT NULL、FK accounts | 同意したアカウント |
| terms_version | TEXT | NOT NULL、日付形式の CHECK | 同意した利用規約の版 |
| privacy_version | TEXT | NOT NULL、日付形式の CHECK | 同意したプライバシーポリシーの版 |
| consented_at | TEXT | NOT NULL | 同意した日時（ISO 8601） |

- 索引: `(account_id, consented_at)`。アカウントの最新の同意を読む。
- 行は消さず、書き換えず、`consent-record` の `batch()` で足す。同じ現在版への二度目の同意は行を足さず成功する（最新の行が今の2つの版と一致するかの確かめと INSERT を1文にし、同時の送信でも行は増えない）。
- 同意の門: アカウントの最新の行（`consented_at`、同時刻なら版の大きい順）の `terms_version` と `privacy_version` が、どちらも今の版（`src/lib/legal/versions.ts`）と一致するときだけ同意済み。行が無い、片方が古い、最新の行が古い（より前の行が今の版でも）ときは未同意で、`consent-status` の `current` が偽になる。登録の関数（`execute()`）は、認証の直後、組織に入る前（組織の中の表を引く前）、API トークンの範囲の検査より前に、この表を1回だけ共通の入口で読む。未同意なら 403 の `terms_required` で、組織の中の表には触れない。共通の表だけを読み、組織の中の表と結合せず、`batch()` にも混ぜない。飛ばせるのは `skipsConsent` を付けた `me`、`logout`、`consent-status`、`consent-record` の4つ（`docs/development.md` の「操作の定義」）。

### oauth_states

ログインの手段の OAuth の state と PKCE の code_verifier、OpenID Connect の nonce。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| state | TEXT | PK | |
| login_provider | TEXT | NOT NULL | 戻ってきたときにどの手段で確かめるか |
| code_verifier | TEXT | NOT NULL | |
| nonce | TEXT | | OpenID Connect の手段（Google）で、ID トークンの `nonce` と比べる値。GitHub では空。Google で空の行は、アプリが拒む |
| claim_token_hash | TEXT | | 招待の URL から始めたログインで、その URL の秘密の SHA-256。戻ってきたときに、待っている指名か招待を引く |
| is_signup | INTEGER | NOT NULL、DEFAULT 0、`CHECK (is_signup IN (0, 1))` | 会員登録の画面（`/signup`）から始めた往復なら 1。開始の `GET /api/auth/<手段>/start` が、`signup` のクエリがちょうど `1` の1つのときだけ 1 にする（`?signup=1&signup=0` や `?signup=true` は 0）。招待の URL の POST の開始は 0。戻り先が行から読み、1 ならアカウントも組織も招待も無い人のアカウントも作る。クエリの値は書き換えられるので、戻りの URL の値は見ない（`migrations/0015_add_oauth_states_signup.sql`） |
| return_to | TEXT | `CHECK (return_to GLOB '/*' AND return_to NOT GLOB '//*' AND return_to NOT GLOB '/\*' AND return_to NOT GLOB '*[^ -~]*')` | ログイン後に戻る画面のパス。自分のサイトのパスだけで、`//` や `/\` で始まる別のサイトへの移動は DB でも拒む。印字できる ASCII に限る（ブラウザは URL のタブと改行を取り除くので、`/<タブ>/evil.example` が `//evil.example` になる）。DB の CHECK が拒むのは、この大まかな形だけ。長さ（512文字まで）、`.` と `..` の区間、パスの `\`、`api`、`login`、`signup` で始まる値などの細かい検査は、アプリ（`src/shared/return-to.ts`）が持ち、合わない値は `/` に直す。長さを絞るのは、未ログインの人が書かせられる1行を小さく保つため |
| expires_at | TEXT | NOT NULL | 作ってから10分 |

- `state` は HttpOnly の Cookie にも同じ値で置く。戻り先では、クエリの `state` と Cookie の値が合うことを確かめてから、この表の行を `DELETE ... RETURNING` で消して読む。Cookie が無い、合わない戻りは、行にも Cookie にも触れず、レート制限にも数えずに断る（ログインの CSRF を止める）。照合に通った戻りは、行と Cookie を使い切る。枠を数えるのは、行を使い切れた戻りだけ（ブラウザ以外の相手は Cookie を自由に付けられるので、行の無い `state` で枠の行を書かせない）。
- 使ったら消す（1つの `state` は1回しか通らない）。使われずに切れた行は、`expires_at <= 定期処理の基準の時刻` の行を、毎分の定期処理で消す（「期限切れの行の掃除」）。

### rate_limits

ログイン（OAuth の手段とパスワード）、画面のエラーの送信（`POST /api/client-errors`）、手動の同期、招待（GitHub に問い合わせる `invitee-resolve` と `invitation-create`。`invitation-create` は GitHub に問い合わせない Google の招待も同じ枠で数える）、完成の定義の変更（`workspace-dod-update`。10 万字の本文を書く）、コメントの作成と編集（`comment-create`、`comment-update`。10 万字の本文を何件でも足せる。どれも 10 分に 30 回）、Wiki のページの作成、保存、アップロード（`org-wiki-page-create`、`org-wiki-page-update`、`org-wiki-upload` と、`workspace-wiki-` で始まる同じ3つ。保存のたびに版を残し、1ページが最悪で約 40MB になる。どれも 10 分に 30 回。`upload` はファイル数ぶんを数える）、添付ファイルを上げる操作（`attachment-upload`。組織の合計の上限と掃除が入るまでの仮の蓋で、10 分に 60 回）、フィードバックの送信（アカウントごとに 1 時間に 10 回と、全体の枠 `feedback:global` の 1 時間に 60 回）のレート制限。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| key | TEXT | PK | `login:<IP>`（ログインの開始と戻り先。`CF-Connecting-IP`。IPv6 は上位 64 ビットに丸めた `login:2001:db8:1:2::/64` と、上位 48 ビットの `login48:2001:db8:1::/48` の2つ。IPv4 を写した IPv6 は IPv4 に直す。解釈できない値と IP の無いリクエストは `login:unknown`）、`login:global`（ログインの開始の全体の枠）、`client-error:<IP>`（画面のエラーの送信。IP の丸め方はログインと同じで、IPv6 は `client-error:<…>::/64` と `client-error48:<…>::/48`、解釈できない値は `client-error:unknown`）、`client-error:global`（画面のエラーの送信の全体の枠）、`feedback:global`（フィードバックの送信の全体の枠。アカウントごとの枠は操作の定義の `rateLimit` で数える）、`operation:<操作の名前>:<アカウントの ID>`（操作の定義の `rateLimit`）、`password:<IP>`（パスワードのログイン。IP の丸め方はログインと同じで、IPv6 は `password:<…>::/64` と `password48:<…>::/48`、解釈できない値は `password:unknown`）、`password-email:<そろえたメールアドレスの SHA-256 の16進>`（パスワードのログインの、メールアドレスごとの枠。メールアドレスそのものは持たない） |
| window_start_at | TEXT | NOT NULL | 窓の最初の呼び出しの日時 |
| count | INTEGER | NOT NULL | 窓の中の呼び出しの数。操作の定義の枠は、上限を超えた呼び出しも数える。ログインと画面のエラーの送信の枠と `feedback:global` は、覗いた時点で上限に届いていれば数えない（覗いた後に並行した呼び出しは、上限を少し超えて数えることがある） |

- 1文の upsert（`INSERT ... ON CONFLICT DO UPDATE ... RETURNING count`）で数える。`window_start_at` から窓の長さがたっていれば、`window_start_at` を今に、`count` を 1 に戻す。返った `count` が上限以下なら通す。
- 重みつきで数える枠は `upload`（Wiki の .md のアップロード）だけ。ファイル数 N は入力の中にあり、操作の定義の `rateLimit` は入力を読む前に1回だけ数える（重みを持たない）ので、`upload` は入力を検証した後に、`count` を N 増やす upsert（窓が切れていれば `count` を N に戻す）を1文で送る。上限（10 分に 30 回）を超えるなら 429 で断り、書き込みはしない。`define.ts` の `weightedRateLimit`（`max`、`windowSeconds`、検証済み入力から件数を返す `weight`）で定義する。通常の `rateLimit` と同時には付けられない。
  - `upload` の定義は「重み関数だけを持ち、通常の `rateLimit` は付けない」。付けると、入力を読む前に1、検証後に N で二重に数える。
  - 数える位置は、権限の検査とワークスペースの確認（404、閉じていれば 409）の後、入力の検証の後、書き込みの前。検証で落ちた要求は数えない（落ちた要求は書き込みをしないため。JSON 本文はこの2操作だけ16 MiBまで読み、ほかの操作は従来の1 MiBを保つ。大きなJSONでは、パース前に文字列の外の構造記号（括弧・カンマ・コロン）を512個までに抑え、大量のオブジェクトをメモリーに展開させない。正常な20ファイルはこの範囲に収まる。20件×10万字がJSONのエスケープで約12 MBになる場合も収め、不正なUTF-8は置換せず400で断る）。
  - 本文を読む前に、`requestRateLimit` でアカウント・操作ごと1分60要求も別に数える（`request:<操作名>:<アカウントID>`）。認証・組織の権限・トークン範囲の後、JSONを読む前に判定し、不正入力も数える。61要求目以降は本文を読まず429。この枠とファイル件数の枠は別で、組織のWikiとワークスペースのWikiも操作名ごとの別枠。
  - 上限を超えた呼び出しも、重み N の分まで数える（ほかの枠の「超えた呼び出しも数える」と同じ）。断られた後に1ファイルを送り直しても、窓が切れるまで断られ続ける。
  - 書き込みの `batch()` が失敗しても、数えた分は戻さない（`rate_limits` は共通の表で、組織の中の表と1回の `batch()` に混ぜない）。
- ログインの枠は、数える前に行を読むだけで覗き、上限に届いた枠が1つでもあれば、どの行も書かずに断る。未ログインの人が、叩く速さに比例して行を書き換えさせられないようにするため。窓は固定で、断った呼び出しは `window_start_at` を動かさないので、上限の後を数えなくても断る効き目は同じ。覗いた後に並行して来た呼び出しはそれぞれ数えてから断るので、`count` が上限を超えるのは、そのとき飛んでいた呼び出しの分だけ。
- ログインは同じ IP から10分に60回まで（1回のログインで開始と戻り先の2回を数える）。IPv6 は、この /64 の枠に加えて、/48 の枠を10分に120回まで数え、どちらかを超えたら断る。/48 の枠を先に数え、超えていたら /64 の枠は数えない（/64 を変えて叩かれても、行を増やさない）。/48 の枠は、下の全体の枠より十分小さくし、1つの /48（家庭の /56 を含む1回線）だけで全体の枠を使い切れないようにする。値は `src/server/auth/rate-limit.ts` の定数。
- ログインの開始は、IP の枠に加えて、全部の IP を合わせた全体の枠 `login:global` を10分に600回まで数える。IP を多く持つ人が、IP の数に比例して `oauth_states` の行を書かせられないようにするため。
  - 順は、全体の枠を覗き、上限に届いていれば何も書かずに断る → IP の枠を覗いてから数える → 通った呼び出しだけ全体の枠を数える。全体の枠を先に数えると、断った呼び出しも数えるので、1つの IP から叩き続けるだけで全体の枠を使い切れる。この順なら、1つの IP が使える全体の枠は IP の枠の上限まで（IPv4 は60回、IPv6 の /48 は120回。窓の始まりは枠ごとに違うので、窓の境目をまたぐとその約2倍）。
  - 全体の枠が上限の間の開始は、`rate_limits` にも `oauth_states` にも書かない。
  - 覗いた後に並行した呼び出しがすり抜けても、最後に全体の枠を数えるので、通る開始（`oauth_states` を書く数）は上限を超えない。すり抜けた呼び出しが IP の行を書くことは止めず、受け入れる（全体の枠が埋まる瞬間に飛んでいた呼び出しの分だけ）。
  - 居座る `oauth_states` は、窓の境目をまたいでも約1,200行まで。叩かれ続けたときの書き込みは、索引と掃除の削除を含めて開始1回で約10〜15行、月に約2,500万〜4,000万行で、Workers Paid の込みの5,000万行に収まる。
  - 戻り先は全体の枠で数えない。戻り先が数えるのは `state` の行を使い切れたものだけで、行は開始が書いたものしか無いので、開始の全体の枠で間接的に絞られる。GitHub から戻った人を、全体の枠で断らないため。
  - 断ったときの画面は IP の枠と同じ `too_many`。ログの `outcome` は `too_many_global` で、IP の枠の `too_many` と見分ける。
- 画面のエラーの送信（`POST /api/client-errors`。ログイン前も受ける）は、ログインの開始と同じ順と覗き方で、キーを分けて数える。10分に、同じ IP（IPv6 は /64）から20回、IPv6 の /48 は40回、全体の枠 `client-error:global` は300回まで。どれも Workers Logs に1行を出す数の上限で、全体の枠で1日の行を最悪で約4万行に抑える。全体の枠を埋められると、その10分は他の人の画面のエラーが残らない（ログインの枠とは別なので、ログインは止まらない）。
- 数えるのは、利用者が始めた画面の移動の開始と、`state` の行を使い切れた戻りだけ。開始は、`Sec-Fetch-Mode` が `navigate`、`Sec-Fetch-Dest` が `document`、`Sec-Fetch-Site` が `same-origin` か `none` で、`Sec-Purpose` に prefetch と prerender を含まないもの。どのヘッダーも、送らない古いブラウザは通す。ほかのサイトが `<img>`、`fetch()`、`<iframe>`、リンクの移動、先読みで読ませても、被害者の枠は減らず、`oauth_states` の行もできない。
- 残る限界: `Sec-Fetch` を送らない古いブラウザには、`<img>` で読ませる攻撃が通る。同じ IP を共有する人（同じオフィス）が、意図して枠を使い切ることは止められない。IP を多く持つ人は、IPv4 なら約10個（窓の境目をまたげば約5個）、IPv6 なら約5個（窓の境目をまたげば約3個）の /48 で全体の枠を使い切り、新しいログインを止められる。止まるのは新しいログインだけで、ログイン済みの人はセッションの期限まで使い続ける。覗いて断った呼び出しにも、Workers のリクエストと D1 の読み出しの料金はかかる。行の無い `state` を Cookie と合わせて送る戻り先も、枠では止まらず `oauth_states` の `DELETE` まで届く（消す行が無いので書き込みは0行）。リクエストの量そのものを止めるのは、ドメインを取った後の WAF の役目。
- パスワードのログイン（`POST /api/auth/password/login`）は、OAuth のログインと別のキーで数える。10分に、同じ IP（IPv6 は /64）から30回、IPv6 の /48 は60回、同じメールアドレス（そろえた形の SHA-256）に向けて10回まで。順はログインの IP の枠と同じく、全部の枠を覗いて上限に届いた枠があれば何も書かずに断り、通ったら /48、/64（か IPv4）、メールアドレスの順に数える。照合の前に、成功も含めて数え、メールアドレスの登録の有無に依らず数える。そろえられないメールアドレスは IP の枠だけを数える。全体の枠は置かない（未ログインの人が書かせられる行は IP の枠で抑えられ、1回の照合の CPU は約 12ms）。アカウントは締め出さず、窓が過ぎれば通る。値は `src/server/auth/rate-limit.ts` の `PASSWORD_LOGIN_RATE_LIMITS`。
- パスワードの指名 URL の照会は OAuth ログインのネットワーク枠（`login:`、`login48:`）を使う。承諾はパスワードのネットワーク枠（`password:`、`password48:`）と、指名されたメールアドレスの枠（`password-email:`）を使う。
- フィードバックの送信は、アカウントごとの枠（操作の定義の `rateLimit`、1時間に10回。権限の検査の後、入力を読む前に、断った呼び出しも数える）に加えて、全部のアカウントを合わせた全体の枠 `feedback:global` を1時間に60回まで数える。公開のリポジトリへの荒らしと GitHub の二次レート制限に備えるため。全体の枠は、入力の検証の前に覗いて上限に届いていればどちらの枠も書き換えずに断り、検証を通った呼び出しだけを、画像を R2 に書く前に数える（数えて上限を超えたら、R2 にも GitHub にも何も書かずに断る）（画面のエラーの送信の全体の枠 `consumeClientErrorRateLimits` に倣う。アカウントの枠で断った呼び出しと検証で落ちた呼び出しで全体の枠を減らさない）。起票が GitHub で失敗しても、数えた分は戻さない。タイムアウトなどで起票の成否が分からない場合も `503 unavailable` を返す。送り直すたびに各枠を数え、先の要求が GitHub に届いていた場合は同じ文の Issue が立つことがある。残る限界: 会員登録が開いているので、6つのアカウントで全体の枠を使い切ると、その1時間はほかの人が送れない。
- 手動の同期の「接続ごとに5分に1回」は、この表ではなく `connections.last_manual_sync_at` で判定する。
- `window_start_at <= 定期処理の基準の時刻 - 最長の窓` の行を、毎分の定期処理で消す（「期限切れの行の掃除」）。最長の窓は、ログイン（パスワードを含む）と画面のエラーの送信の枠（`src/server/auth/rate-limit.ts`）、フィードバックの全体の枠 `feedback:global`、操作の定義の `rateLimit` の窓のうち最も長いもの。フィードバックの枠が1時間なので、短い窓の枠の行（IP のキーを含む）も最大1時間残る。全体の枠の定数は `longestRateLimitWindowMs` に足し、操作の定義の窓を縮めても最長の窓から外れないようにする。短い窓の枠を過ぎていても、最長の窓の内にある行は残す。最長の窓に入らない窓の枠は、`consumeRateLimit` が例外にする。

### 期限切れの行の掃除

`sessions`、`oauth_states`、`rate_limits` の期限を過ぎた行は、毎分（`* * * * *`）の定期処理（`src/server/scheduled/`）が消す。

- 基準の時刻は3表で共通で、`controller.scheduledTime`。
- 消す文は表ごとに1文で、1文につき1万行まで。D1 は `DELETE ... LIMIT` を受けないので、`WHERE <主キー> IN (SELECT <主キー> FROM <表> WHERE <期限の条件> LIMIT 10000)` の形にする。表ごとに別の `batch()` で送る。
- 消した件数が1万行に届いた表は、同じ文をもう一度送る。1回の定期処理で1つの表に送る文は20回まで、かつ定期処理の開始から20秒まで。どちらか先に尽きたら止め、残りは次の回に消す。普段は1文で終わる。
- 1つの表が失敗したら、その表はそこで止め、残りの表は続け、全部を終えてから定期処理は例外で終わる。
- 期限の列に索引は無い。消す行が少ない回は表を全部読む。表が数十万行で常にとどまるようになったら、索引を見直す。
- `api_tokens` の期限を過ぎた行（`expires_at <= 基準の時刻`）も、同じ毎分の定期処理が消す。上の3表とは別の処理（`cleanup-api-tokens.ts`）で、手で発行する上限90日のトークンなので行は少なく、上限や繰り返しを持たず1文で消す。消した件数があった回だけ、表名と件数を1行ログに出す。3表の掃除が失敗しても、この掃除は続ける（逆も同じ）。どちらかが失敗すれば、定期処理は例外で終わる。

## 組織

### organizations

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | PK | |
| slug | TEXT | NOT NULL、UNIQUE、`CHECK (slug GLOB '[a-z0-9]*' AND slug NOT GLOB '*[^a-z0-9-]*' AND length(slug) BETWEEN 2 AND 40)` | URL の先頭に入れる名前。後から変えない |
| name | TEXT | NOT NULL | 組織の表示名 |
| kind | TEXT | NOT NULL、`team` か `personal`、既定 `team`（`CHECK (kind IN ('team', 'personal'))`） | 組織の種類。`team` はチーム用、`personal` は会員が自分だけで使う自分用。自分用は人数が本人1人（`member_limit` 1）、添付ファイルが 1GB、`trial_ends_on` が空で、招待と管理者の指名ができない。名前は固定の「自分用」。後から変えない（マイグレーション `0017_add_organization_kind.sql`。既存の行は `team`） |
| suspended_at | TEXT | | 停止した日時。入っていれば誰も入れず、取り込みの同期など利用中の組織向けの定期処理も止める。既に依頼された取り込み元応答の消去は継続する |
| purge_on | TEXT | | 解約で停止したときの、データを消す予定日（解約で停止した日か、停止中に解約へ切り替えた日の30日後）。一時的な停止では空 |
| suspension_cause | TEXT | NULL 可、`CHECK (suspension_cause IS NULL OR suspension_cause IN ('operator', 'trial', 'billing'))`（#1907。`0061`。足すだけの変更） | 停止の理由。`operator` は運用者の停止（停止と、停止の理由の切り替えが書く）、`trial` はお試しの期限切れの定期処理、`billing` は Stripe のサブスクリプションの解約（webhook の `customer.subscription.deleted`）。停止していなければ NULL（運用者の再開が NULL に戻す）。マイグレーションの前から止まっていた行も NULL のまま（運用者が止めたものと同じに扱い、自動で再開しない）。自動で再開してよいのは `trial` と `billing` で、`purge_on` が空のときだけ（払えば解ける停止。「書き込みの単位」の契約への反映）。`operator` と NULL と、消す予定日のある停止（運用者の解約）は、運用者が再開するまで戻らない |
| member_limit | INTEGER | NOT NULL、既定 15、`CHECK (member_limit > 0)` | 人数の上限。契約（`organization_contracts`）のある組織は、契約を書く操作がプランの値を入れる（「書き込みの単位」の契約の変更）。未契約の組織は運用者が値で決める（`organization-quota-update`。「書き込みの単位」の人数と添付ファイルの上限の変更） |
| attachment_quota_bytes | INTEGER | NOT NULL、既定 32212254720 | 添付ファイルと Wiki の最新本文・過去版（30日保持分を含む）の合計の上限（既定 30GB）。決め方は `member_limit` と同じで、契約のある組織はプランの標準の容量に追加容量の口数を足した値 |
| attachment_quota_warned_at | TEXT | | 合計が上限の80%を超えた通知の周期の開始日時。合計が80%を下回るか、上限を上げたら空に戻す |
| attachment_quota_warning_pending_at | TEXT | | その周期の通知の配信待ち日時。共通 DB の確保後に組織 DB への配信に失敗しても、同じ日時を使って再試行する。配信完了、80%未満、上限の引上げで空に戻す |
| attachment_quota_check_pending_at | TEXT | | 保存後の容量確認待ち日時。通常の応答はこの安価な印の更新だけを待ち、本文と過去版の集計・配信は defer で続ける。非NULLの間は日時を単調に更新し、読んだ世代と日時が一致するときだけ空に戻す |
| attachment_quota_check_generation | INTEGER | NOT NULL、既定 0、0〜9007199254740991 の CHECK | 確認待ちを登録する同じ UPDATE で増やす世代。印を空に戻しても残す。周期の確保と印の消去で読み取った世代を照合し、古い集計が新しい周期を使い切ったり変更待ちを消したりする ABA を防ぐ |
| stores_source_payload | INTEGER | NOT NULL、既定 0 | 取り込み元の応答（`task_source_payloads`）を保存するか。管理者が `source-payload-setting` で読み、`source-payload-setting-update` で共通 DB の組織の行を更新する |
| source_payload_generation | INTEGER | NOT NULL、既定 0、0 以上の安全な整数 | 保存設定を 1 から 0 に変えた回数 |
| source_payload_cleanup_due_at | TEXT | ミリ秒付きの UTC 日時、NULL 可 | 応答の消去が残っている場合の次回処理日時（UTC）。空なら処理待ちなし |
| created_by_operator | TEXT | NOT NULL | 作った運用者のログインの ID（`github:12345`、`google:<sub>` の形）。会員が自分で作った組織は `'self-service'`（運用者のログインの ID と重ならない） |
| created_by_account_id | TEXT | FK accounts | 会員が自分で作った組織の作成者。運用者が作る組織は空 |
| trial_ends_on | TEXT | `CHECK (trial_ends_on IS date(trial_ends_on))` | 会員が作ったお試しの期限（UTC の日付）。運用者が作る組織は空。期限の翌日（UTC）に入ってから、定期処理（毎時 0 分）が停止していない組織を一時的な停止にする（当日までは止めない）。運用者が再開したら空にして、お試しを終える（以後は止まらない）。運用者が契約を付けたとき（「書き込みの単位」の契約の変更）も空にしてお試しを終えるが、停止は解かない。停止では変えず、期限を過ぎて止まった組織の期限は再開まで残る（「書き込みの単位」の定期処理による停止と、組織の停止と再開） |
| created_at、updated_at | TEXT | NOT NULL | |

- `organization` の応答は、管理者で `trial_ends_on` があるときだけ `trial: { ends_on, days_left }` を返す。`ends_on` は期限の日付、`days_left` は期限の UTC の日付から `now()` の UTC の日付を引いた整数（当日は0、過ぎていれば負の値）。メンバーと期限の無い組織には `trial: null` を返す。期限は共通の入口で組織に入るときに読み、組織の中の表との結合や batch には混ぜない。
- `organization` の応答は、`include_plan: true` を指定した管理者の呼び出し（組織の管理の画面のプランの節）にだけ `plan: { contract, member_limit, attachment_quota_bytes, seats_used, checkout_enabled, portal, subscribed }` を返す。`checkout_enabled` は、プランの変更を Stripe Checkout で行うか（請求のフラグがオンで、`STRIPE_SECRET_KEY` と `STRIPE_WEBHOOK_SECRET` があり、`STRIPE_PRICES` に定額プランの月払いと年払いの8つの Price が揃っているとき真。`stripeCheckoutEnabled`。#1902）。`subscribed` は `stripe_customers` にサブスクリプションの ID の記録があるか（`checkout_enabled` が偽なら読まずに false）、`portal` は組織の管理者に Stripe のカスタマーポータル（プランと支払いの周期の変更、支払い方法の更新）を開けるか（`checkout_enabled` が真で、`STRIPE_PORTAL_ADMIN_CONFIGURATION` が `bpc_` の形で、`subscribed` が真で、チーム用の組織（`kind = 'team'`）のうち契約が個別（`custom`）でないとき真。#1903）。`stripe_customers` は共通の表なので、組織の中の表とは別の文で、組織の ID で絞って読む。`contract` は `organization_contracts` の行（`plan`、`billing_interval`、`extra_10gb_units`、`extra_50gb_units`、`custom_member_limit`、`custom_attachment_quota_bytes`）で、行の無い未契約の組織は null。`member_limit` と `attachment_quota_bytes` は `organizations` の今の上限（契約のある組織はプランから決まった値）。`seats_used` は今の人数（`seatHoldersIn` と同じ数え方。招待の上限と `member-list` の `seats` と同じ値）で、組織の DB を契約の読み取りと別の文で数える。メンバーと、指定しない呼び出し（組織の枠）には `plan: null` を返し、契約の表を読まない。共通の DB で `organizations` に `organization_contracts` を左結合して組織の ID で絞って読み（組織の道具の `readOrganizationPlan`）、組織の中の表との結合や batch には混ぜない（#1190）。
- `list-organizations` の各行は `trial_ends_on: string | null` と `trial_expired: boolean` を返す。`trial_expired` は期限があり、その日付が `now()` の UTC の日付より前のときだけ真（当日は偽）。停止中も期限があれば返す。
- 運用者の画面、または会員の画面で作る。会員が作るときは作成者を `created_by_account_id` に記録する。ベータの間（`SELF_SERVICE_TRIAL_DAYS` が null。`src/shared/organization-plan.ts`）は `trial_ends_on` を空にし、同じ `created_by_account_id` で `kind = 'team'` の行が無い場合だけ INSERT する（停止中も数え、自分用は数えない。当たれば 409 の `team_limit`）。正式の後（お試しの日数が 30）は、UTC の作成日の30日後を `trial_ends_on` に記録し、同じ `created_by_account_id` で `trial_ends_on IS NOT NULL` の行が無い場合だけ INSERT する（当たれば `trial_limit`）。ベータに入るとき、停止していない組織の期限をマイグレーション `0058_clear_trials_for_beta.sql` で外した（期限を過ぎて止まった組織は運用者が再開する）。最初の管理者の `users` と `change_logs` は組織の DB の別の batch() で入れる。
- `created_by_account_id` には、外部キーの検査に使う部分索引（`created_by_account_id IS NOT NULL`）を持つ。
- 自分用の組織は1アカウントに1つまでで、部分 UNIQUE 索引 `organizations_personal_owner`（`created_by_account_id`。`WHERE kind = 'personal'`）が最後の守りになる。チーム用の組織（`kind = 'team'`）は索引に入らず、お試し中の組織の上限（`trial_ends_on IS NOT NULL` の行で数える）とは別に数える。自分用の行は `kind` が `personal`、`member_limit` が 1、`attachment_quota_bytes` が 1073741824（1GB）、`trial_ends_on` が空、`created_by_operator` が `'self-service'`、`created_by_account_id` が本人で、`name` は固定の「自分用」。
- `organization`、`my-organizations`（`organizations` と `suspended` の各行）、`list-organizations`（運用者。各行）の応答は `kind` を返す。画面は `kind` が `personal` の組織を、名前の代わりに辞書の「自分用」で出す。運用の画面の一覧は、どの行にも `kind` を種類の印（辞書の「自分用」「チーム用」）で出し、自分用の行は人数 / 上限の列と管理者の状態を出さず、管理者の指名と上限の変更の操作も置かない（サーバーは同じ値を返し、上限の変更は API が受ける。画面が出さないだけ。`docs/design.md` の運用）。招待の作成（`invitation-create`）、招待する人の解決（`invitee-resolve`。GitHub に問い合わせる前に断る）、管理者の指名と解除（`user-admin-update`）は、組織に入るときに引いた `kind` が `personal` なら、何も読まず書かずに 409 の `conflict`（`details.reason` が `personal_organization`）で断る。運用者の管理者の指名し直し（`organization-admin-reassign`）も、組織を引いた `kind` が `personal` なら同じ理由で断る（下の運用者の指名し直しの項）。運用者は `organization-quota-update` で自分用の `member_limit` と添付の上限を変えられる（運用者の権限として、チーム用と同じく変えられる）が、自分用の人数の守りは上限の値でなく `kind` で行うので、上限を上げても人は増えない。最初にやること（`first-steps`）は、自分用の出力から、完了できない手順（リーダーの `invite_members`、管理者の `invite_by_admin`）を外す。
- アプリが使う名前（`api`、`login`、`signup`、`operator`、`terms`、`privacy` など）を slug にできないことは、アプリが検査する。`consent` は、規約への同意の画面（`/consent`）の経路で、予約している。予約した名前の一覧は `src/shared/organization-slug.ts` に持ち、画面の最上段のルートを足したら合わせて足す（`scripts/organization-slug.test.ts` が照合する）。
- 続けて書く `users` と `change_logs` の入口は、組織の作成の関数（`src/server/db/create-organization.ts`）が作る。入口を作れるのは `organizations` に挿入した組織の ID だけで、任意の組織の ID から入口を作る関数は `db/` の外へ出さない。既にある組織の中の表に運用者や定期処理が書くものは、組織の中の入口を渡さず、決まった書き込みだけをする関数にする。お試しの期限切れによる停止の `change_logs` は、履歴を1行足すだけの関数 `appendScheduledChangeLog`（`src/server/db/scheduled-change-log.ts`。`operator` も `actor_user_id` も空に書き、`entity_type` は `organization`。import できるのは定期処理 `src/server/scheduled/` のファイルだけで、運用者の道具だけの関数とは別の扱いで ESLint の入口を守る規則が止める。`appendOperatorChangeLog` は定期処理から使えない）。停止、再開、停止の理由の切り替えの `change_logs` は、履歴を1行足すだけの関数 `appendOperatorChangeLog`（`src/server/db/operator-change-log.ts`）、管理者の指名し直しの `users` と `change_logs` は、指名し直すだけの関数 `reassignOrganizationAdmin`（`src/server/db/operator-reassign-admin.ts`。書き方は「書き込みの単位」の管理者の指名し直し）。組織を確かめた結果はこれらの関数の中で作って外へ出さず、停止中の組織にも書ける。組織の ID は、呼び出し側が共通の表の `organizations` から読んだ値を渡し、行が無い ID は `change_logs.organization_id` の外部キーが断る。これらの関数を import できるのは運用者の道具（`operator-tools.ts` の `appendChangeLog` と `reassignAdmin`。`operator` の列に運用者のログインの ID を入れる）だけで、ESLint の入口を守る規則（`eslint.config.db-entry.js`）が止める。同時に作られて `slug` の UNIQUE に当たったときは、`slug` の行が今あるかを読み直し、重なりとして 409 を返す。
- 人数は保存せず、招待のたびと、メンバーの画面と運用者の組織の一覧を開くたびに数える。対象は、無効にしていない管理者と、いずれかのワークスペースに今所属しているか承諾待ちの招待を持つ人（まだアカウントのない人への招待を含む）で、同じ人は1人とする。招待のうち、閉じたワークスペースへの招待と、同じ組織で無効にされた人（同じ `(login_provider, login_subject)`）への招待は数えない。人数が `member_limit` 以上なら、まだ数えられていない人の招待と、管理者への指名（`user-admin-update`。「書き込みの単位」の管理者の指名と解除）を断る。運用者の管理者の指名し直しは、組織の作成の最初の管理者と同じく上限を見ない。すでに数えられている人（同じ `(login_provider, login_subject)` の、無効でない管理者、いずれかのワークスペースに今所属している人、数えられる承諾待ちの招待を持つ人）は、上限でも招待できる。数えるのは GitHub に問い合わせた後で、数えてから書くまでの間に同時に招待されたときはそのまま認める（超えるのは同時に送った招待の数まで）。
- 閉じたワークスペースの承諾待ちの招待は数えないので、開き直す（`workspace-reopen`。「書き込みの単位」のワークスペースを開き直す）と、その招待の人が新しく数えられる。開き直しは書く前に、そのワークスペースの承諾待ちの招待の人（期限の過ぎた Google の招待と、同じ組織で無効にされた人への招待を除く。`seatHoldersOfWorkspaceInvitations`）のうち、すでに数えられている人を除いた人数 `adding` を求め、今の人数 `used` に足して上限を見る。`adding` が 1 以上で `used + adding` が `member_limit` を超えるときだけ、何も書かずに 409（`member_limit_reached`、`details` は `{ used, limit, adding }`）で断る。ちょうど上限に達する開き直しは通す。`adding` が 0 の開き直しは、段階を下げて人数が上限を超えている組織でも通す。断られた管理者は、上限を見直す（運用者に頼む）か、ほかのユーザーを無効にして人数を減らすと、同じワークスペースを開き直せる。閉じている間は招待を取り消せない。招待の承諾（`invitation-accept`）は上限を見ない（承諾待ちの招待は数えているため、開き直しで上限を守る）。数えてから書くまでの間に同時に増えた分は、招待と同じく認める（`adding` の人数は文の条件に入れない）。別々のワークスペースの開き直しを同時に送ると、それぞれが検査を通り、超える量は各ワークスペースの `adding` の合計までになりうる。開き直しの `adding` も `personKey` で数えるので、メールアドレスで待つ招待と、`sub` を持つ所属の同一人物は別々の人として数える。そのため、人数がちょうど上限の組織では、本来 `adding` が 0 の開き直しが断られうる（招待の作成と同じ既存の限界。「メールアドレスで待つ指名と招待」の数え方に従う）。
- 無効にされた人への承諾待ちの招待は数えないので、無効の間に招待し直した招待は、有効に戻す（`user-enable`。「書き込みの単位」のユーザーの有効化）と、その人が新しく数えられる。有効化は書く前に、有効に戻す本人のログイン（`login_provider`、`login_subject`）への承諾待ちの招待のうち、無効にした日時以後に作ったもの（開いたワークスペース、同じ組織。`hasSeatInvitationOfLogin`。期限は見ない。本人のログインに結ばれた行は claim の列が空で、期限の過ぎた Google の招待はメールアドレスで待つ行にしか無く当たらない）があるかを見て、あれば `adding` を 1（無効の人は今は数えられていないので常に 1。同じ人への招待が複数でも 1）、無ければ 0 とする。無効にする前に作った招待は、有効化の同じ `batch()` が取り消して人数に加わらないので、無効の間に本人が結んで承諾待ちで残っていても数えない。`adding` が 1 で、今の人数 `used`（`seatHoldersOf`）に足した `used + adding` が `member_limit` を超えるときだけ、何も書かずに 409（`member_limit_reached`、`details` は `{ used, limit, adding }`）で断る。無効の間に作った招待は、断っても取り消さずに残す。ちょうど上限に達する有効化は通す。`adding` が 0 の有効化（招待が無い、無効にする前に作った招待だけ、閉じたワークスペースへの招待だけ、メールアドレスで待つ Google の招待だけ（結ばれるまで本人のログインに当たらない）、別の組織の招待だけ）は、段階を下げて人数が上限を超えている組織でも通す（このときは人数も数えない）。断られた管理者は、上限を見直す（運用者に頼む）か、ほかのユーザーを無効にして人数を減らすか、リーダーにその人への招待を取り消してもらうと、同じ人を有効に戻せる。数えてから書くまでの間に同時に増えた分は、招待、開き直しと同じく認める（`adding` の人数は文の条件に入れない）。超える量は、同時に送った有効化と招待の人数までで、データは壊れない。
- 人数を数える関数は `src/server/db/seats.ts` の1つ（`seatHoldersIn`）に置く。組織の ID の束を受け、組織ごとの数える人（1人の見分け方 `personKey` の集合）を返す。どの文も `organization_id IN (...)` で組織に絞り、組織の ID は束縛の上限で区切る。招待の上限の検査と member-list の `seats` は、確かめた組織の入口だけを受ける `seatHoldersOf` から1つの組織で呼び、運用者の組織の一覧（`users` の節の、運用者の組織の一覧の集計の箇条書き）は組織をまたぐ入口ごとに組織の ID の束で呼ぶ。数え方は同じなので、同じ組織なら同じ数になる。
- 解約した組織は、`purge_on` を過ぎたら運用の手順でこの組織の行をすべて消し、R2 の `<organization_id>/` で始まるファイルも消す。再開したら `suspended_at` と `purge_on` を空に戻し、お試しの期限 `trial_ends_on` も空にする。`purge_on` は、解約で停止した日時の UTC の日付の30日後（`YYYY-MM-DD`）。停止中に解約へ切り替えたときは、切り替えた日時の UTC の日付の30日後。`purge_on` が今日（UTC の日付）より前の組織は、再開も一時的な停止への切り替えもできない（409 の `purge_due`。消す SQL のガードと同じ境目で、予定日の当日まではできる。「書き込みの単位」の組織の停止と再開）。運用者の組織の一覧は、この組織に `purge_due` を真で返す。
- 消す手順は `docs/operations.md` の「解約した組織のデータを消す」。消す SQL は `scripts/purge-organization.ts` が1行に1文で書き出し（組み立ては `scripts/purge-organization-sql.ts`）、運用者が1文ずつ流して、組織の中のすべての表と最後に `organizations` の行を、外部キーの子から順に消す。どの文も、その組織が解約で停止していて `purge_on` を過ぎている（`purge_on < date('now')`、UTC の日付）ことを条件にするので、一時的な停止と予定日の当日までの組織では何も消えない。共通の表のうち `accounts`、`account_profiles`、`account_logins`、`password_credentials`、`sessions`、`api_tokens`、`oauth_states`、`rate_limits` は消さない（アカウントをどうするかは #407。セッションと API トークンは、入れる組織を失ったことでは消えず、期限切れ、ログアウト、本人の取り消しでだけ消える）。この SQL は条件の確かめに共通の表の `organizations` を組織の中の表の文から引く（「データベースの分け方」の例外で、DB が1つの今だけ使える）。組織ごとに DB を分けるときは、確かめを共通の DB で先に行う形に直す。

### billing_administrators・billing_admin_events（#1240）

どちらも共通のDBに置く。組織内のusers・membershipsと結合せず、請求担当の追加や承諾でその行を作らない。請求専用の人は既存の人数集計に入らず、兼任は既存のusers/所属だけで数える。

`billing_administrators` は `id`（UUIDv7、PK）、`organization_id`（organizationsへのFK）、`account_id`（accountsへのFK）、`status`（pending/active/declined/revokedのCHECK）、`is_bootstrap`（INTEGER NOT NULL、既定0、0/1のCHECK）、`invited_by`（指名したaccountsへのFK）、`created_at`、`updated_at`を持ち、組織とアカウントの組を一意にする。本人が承諾したactiveだけが請求担当で、pendingには管理権限がない。`is_bootstrap = 1` は運用者の初回指名で、承諾済み担当者がまだいない間だけ有効。通常の指名（0）は指名元が現在もactiveの間だけ有効。担当者の解除UPDATEとremoved監査の後、同じbatchでその人が出した通常pendingもrevokedにする。指名元を後に再指名しても旧指名は復活せず、自動失効はremovedイベントの結果として扱う。失敗した解除では他の指名を失効させない。運用者自身が担当者を兼任しても、残った初回指名を通常の指名として扱わない。最初の承諾のUPDATEとaccepted監査に続け、同じbatchで残りの初回pendingをrevokedにして失効を確定する。未契約組織で後に全員が解除されても旧指名は復活しない。未承諾にはまだ権限がないため、この自動失効はacceptedイベントの結果とし、removedイベントは追加しない。承諾が失敗した場合は自動失効も行わない。辞退・解除・指名元の失効・初回指名の失効した行を現在の担当者が再指名するとidを新しくし、古い指名への応答は無効にする。失効済みまたは消去予定日を過ぎたpendingは本人の指名一覧に出さない。失効済み・解除済み（revoked）への応答は404、読んだ後に失効した競合は409。承諾済み・辞退済みidへの再送は409。

`billing_admin_events` は `id`（UUIDv7、PK）、`organization_id`（organizationsへのFK）、`actor_account_id`（操作者のaccountsへのFK）、`target_account_id`（対象者のaccountsへのFK）、`action`（invited/accepted/declined/removedのCHECK）、`created_at`を持つ。権限の変更直後に同じ共通DBのbatchで、直前の文が変更したときだけ挿入する。再送・拒否で架空の監査を足さない。組織ごとに日時/idの降順で最新50件を返す。50件より前もDBから削除しない。操作者・対象者のプロフィール名を添え、未設定ならアカウントIDで返す。ログインの手段の個人情報は引かない。

一覧は、1担当者が管理する組織は数十件まで、1組織の請求担当者は数名〜数十名の想定で、現在は全件を返す。担当者の一覧を一度に比較して交代先を確認するため、人数の途中で切らない。担当組織は `account_id,status` の索引、担当者は一意索引の先頭の `organization_id` で絞り、他組織の全件を読まない。座席上限では件数を抑えないので、いずれかが千件を超えたとき、または一覧の応答・転送量・描画が遅くなったときにカーソルページングへ改める。監査は当初から最新50件に絞る。

操作は組織外のlogin/cookieOnly（初回指名のみoperator）。共通DBの専用認可でslugと現在のactive担当を突き合わせ、第三者と存在しない組織は同じ404にする。指名・解除の書く文にも現在の担当のEXISTS条件を置く。本人応答はaccount_idと指名idとpendingを条件とし、契約のある組織の最後のactive解除は同じ書く文の中の人数条件で防ぐ。停止していても担当者を引き継げるが、消去予定日を過ぎた組織へは書かない。

担当組織の契約と使用量（#1241）。`my-billing-organizations` の `organizations` の各行は `{ slug, name, kind, plan, state }` で、`plan` は `organization_contracts` の `plan`（行が無ければ null）、`state` は停止していなければ `active`、停止して `purge_on` が空なら `suspended`、`purge_on` があれば `cancelled`。`billing_administrators`、`organizations`、`organization_contracts` の共通の表だけを1つの文で読む。`billing-organization-summary`（入力 `slug`）は `{ kind, state, purge_on, purge_due, trial_ends_on, contract, member_limit, attachment_quota_bytes, usage: { seats_used, attachment_used_bytes }, checkout_enabled, repurchase, portal, subscribed }` を返す（`checkout_enabled` は `organization` の `plan.checkout_enabled` と同じ判定。#1902。`portal` は `checkout_enabled` が真で、共通の表 `stripe_customers` に組織の顧客が結ばれているとき真で、停止中も真。`subscribed` はサブスクリプションの記録があるとき真で、`checkout_enabled` が偽なら false。どちらも担当を確かめた後、組織の ID で絞った別の文で読む。#1903）。`contract` は `organization-plan-update` の応答と同じ契約の形（未契約は null）。`purge_on` は停止中だけ返し、停止していない組織では列に値が残っていても null。`purge_due` は運用者の一覧と同じ境目（停止していて `purge_on` が Worker の時計の今日（UTC）より前。D1 の日付は見ない）。開くたびに数えるので、アカウントと操作ごとに1分に30回までにする。まず共通の DB で `organizations` に `organization_contracts` を左結合し、slug と現在の active の担当を条件にして読む（担当外は404）。続けて、確かめた組織の ID から関数の中だけで組織の入口を作り（`src/server/db/billing-summary.ts` の `readBillingOrganizationSummary`。入口は関数の外へ出さない）、人数（`seatHoldersIn` と同じ数え方。招待の上限と `member-list` の `seats` と同じ値）と容量（`organizationStorageBytes`。容量の通知と同じ値）を数える。共通の表と組織の中の表は別の文・別の batch で読み、結合しない。数えた後に共通の DB で active を確かめ直し、読む間に解除されていれば404にする。関数が返すのは人数と容量の合計の2値だけで、ワークスペースの名前と内訳、タスク数、最終利用日時は戻り値の型に含めない。この関数は請求の操作の文脈（`OutsideAccount.billingOrganization`）だけが使い、`eslint.config.db-entry.js` で import 元を `src/server/operations/account.ts` に限る。停止中と消去予定日を過ぎた組織も、消すまでは読める。

表の追加で既存行を書き換えない。解約組織の消去は監査と権限をorganizationsより先に消す。コードを戻してもスキーマは戻さないため、旧版のpurgeスクリプトで消去せず最新版の生成器を使う。既存の組織作成の補償削除には、この表の行がまだ存在しない。accountsの退会（#1790）は未実装で、このFKと最後の担当者の保護を守る経路を作る。最後の担当者の保護は、契約の行（`organization_contracts`）か Stripe の顧客（`stripe_customers`）がある組織で、承諾済みの担当者を0人にしない（担当者の解除の UPDATE の条件。#1904）。退会は `lastBillingAdministrations`（`src/server/db/billing.ts`。そのアカウントがただ1人の承諾済み担当者で、契約か顧客がある組織）が空でないうちは断る。Stripe の顧客と契約は組織に結ぶので、担当者の交代では書き換えない。

### organization_contracts

組織の契約（プラン、支払いの周期、追加容量の口数）。組織と1対1の共通の表で、行が無い組織は未契約（お試し中の組織、運用者が作って契約を付けていない組織、追加容量の無い自分用の組織）。ベータの間は決済サービスとつながず、支払いはアプリの外で受ける。運用者が運用者の画面で書き、組織の管理者も組織の管理の画面で、承諾済みの請求管理者も請求の画面で、定額プラン（スモール、チーム、ビジネス、プロ）と支払いの周期を書く（`organization-plan-change`、`billing-plan-change`。個別の契約と自分用の組織は運用者だけ。`business.md` の「契約と支払いの管理」）。決済サービスの ID や支払いの状態、契約の更新日は、連携するときに列を足す（マイグレーション `0028_add_organization_contracts.sql`、`0032_add_custom_contract_limits.sql`、`0039_expand_organization_contract_plans.sql`）。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| organization_id | TEXT | PK、FK organizations | |
| plan | TEXT | NOT NULL、`CHECK (plan IN ('personal', 'small', 'team', 'business', 'pro', 'custom'))` | プラン。`personal` はパーソナル（自分用の組織の追加容量の契約に使う。#1191）、`small` はスモール（3人・10GB）、`team` はチーム、`business` はビジネス、`pro` はプロ（50人・100GB）、`custom` は個別に人数と標準容量を決めた契約（人数は51人以上に限らない）。自分用の追加容量の契約には `personal` を書く |
| billing_interval | TEXT | NOT NULL、`CHECK (billing_interval IN ('monthly', 'yearly'))` | 支払いの周期。`monthly` は月払い、`yearly` は年払い。追加容量も同じ周期で払う |
| extra_10gb_units | INTEGER | NOT NULL、既定 0、`CHECK (extra_10gb_units >= 0)` | 追加容量 ＋10GB の口数。口数の上限は CHECK に持たず、`organization-storage-update` の入力で0〜100の整数に絞る。プランの変更では変えない |
| extra_50gb_units | INTEGER | NOT NULL、既定 0、`CHECK (extra_50gb_units >= 0)` | 追加容量 ＋50GB の口数。扱いは `extra_10gb_units` と同じ |
| custom_member_limit | INTEGER | NULL 可、`CHECK` で整数・1〜10,000 | 個別の人数の上限。`custom` のときだけ1〜10,000の整数を持つ |
| custom_attachment_quota_bytes | INTEGER | NULL 可、`CHECK` で整数・1GB〜100TB・1GBの倍数 | 個別の標準容量。`custom` のときだけ1〜102,400GBの整数をバイトで持つ。1GB = 1024³ バイト |
| created_at、updated_at | TEXT | NOT NULL | |

- 人数と添付ファイルの上限は、契約から決まる値を `organizations.member_limit` と `attachment_quota_bytes` に写して持つ。人数と容量を検査するコード（招待、開き直し、有効化、添付ファイルの保存、容量の通知）は今までどおり `organizations` の2列を読む。写す値はプランの標準の値（パーソナル 1人・1GB、スモール 3人・10GB、チーム 15人・30GB、ビジネス 30人・100GB、プロ 50人・100GB。1GB = 1024³ バイト）に、添付ファイルだけ口数 × 10GB と口数 × 50GB を足したもの（`src/shared/organization-plan.ts` の `contractLimits`）。未契約組織の上限の段階（`quotaTiers`）はチームとプロの標準値を使い、自分用の容量（`PERSONAL_ATTACHMENT_QUOTA_BYTES`）も同じ定数から作る。旧ビジネスの人数上限50人は運用者が契約を保存するまで残る（`operations.md` の「既存の50人ビジネス契約を付け替える」）。
- 個別の2列は `0032_add_custom_contract_limits.sql` で空にできる列として足す（既存行は NULL のまま）。`custom` では個別の2列を標準値として `contractLimits` に渡す。通常プランでは両列を NULL に戻す。値の組と範囲は契約を書く操作で検査し、新しい2列の範囲と整数は CHECK でも検査する。旧版がプランだけを変えても動くよう、`plan` と個別の列の組の CHECK は付けない。追加容量の操作はこの2列を維持する。自分用の組織に個別契約がある不整合な行は標準値の有無にかかわらず追加容量の変更を409で断る。基準値が空の古い個別契約も追加容量の変更を409で断り、先にプランの変更で基準値を設定する。契約の変更と追加容量の変更の `expected` と書き込み条件には個別の2列も含め、旧クライアントの省略は NULL として扱う。個別の値を変えた契約との競合は409で断る。個別契約の変更履歴は `custom_member_limit` と `custom_attachment_quota_bytes` の前後をプラン・周期と一緒に記録する。
- 契約のある組織の上限は、運用者が値で変えられない（`organization-quota-update` は 409 の `conflict`、`details` は `{ reason: 'plan_managed' }`）。契約と上限がずれないようにするため。
- 契約を外して未契約に戻す操作は無い。解約は組織の停止（解約）で表し、契約の行は、解約した組織のデータを消す手順で `organizations` の行の直前に消す（`scripts/purge-organization-sql.ts`）。
- `list-organizations`（運用者。各行）は `contract: { plan, billing_interval, extra_10gb_units, extra_50gb_units, custom_member_limit, custom_attachment_quota_bytes } | null` を返す。`organizations` と契約の表は、どちらも共通の表なので1つの文で左結合して読む（共通の表と組織の中の表は結合しない）。


### stripe_customers・stripe_events（#1901、#1902）

決済サービス Stripe とつなぐ土台の2表。どちらも共通の表で、組織の中の表と結合せず、同じ `batch()` にも混ぜない。ベータの間は請求のフラグ（`STRIPE_BILLING_ENABLED`、既定 `"false"`）がオフで、Stripe は呼ばず、行は作られない（`docs/operations.md` の「Stripe」）。購入は Stripe Checkout、支払い方法・請求書・解約は Stripe のカスタマーポータル、結果は webhook で契約へ反映する（人の決定、2026-12-03）。マイグレーション `0059_add_stripe_tables.sql` で対応と受けたイベントの記録を足し（#1901）、`0060_add_stripe_subscription_event_at.sql` で契約へ反映した順序を残す列を足した（#1902。足すだけの変更）。#1902 は、初めての購入（Checkout）と、サブスクリプションの作成・更新の契約への反映までを持つ。解約（サブスクリプションの削除）は #1907 で足し（組織を一時的に止め、買い直しで再開する。`0061_add_organization_suspension_cause.sql`）、買った後のプランと周期の変更（カスタマーポータル）は #1903 で足す。

`stripe_customers` は組織と Stripe の顧客の1対1の対応。行が無い組織は Stripe とつながっていない。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| organization_id | TEXT | PK、FK organizations | |
| stripe_customer_id | TEXT | NOT NULL、UNIQUE、`CHECK (stripe_customer_id GLOB 'cus_*' AND length(stripe_customer_id) > 4)` | Stripe の顧客の ID。1つの顧客は1つの組織だけに結ぶ |
| stripe_subscription_id | TEXT | NULL 可、`CHECK` で `NULL` か `sub_` で始まる値（接頭辞だけは不可）。空でない値は部分一意索引（`stripe_customers_subscription`、`WHERE stripe_subscription_id IS NOT NULL`）で一意 | Stripe のサブスクリプションの ID。結ぶ前は NULL。NULL の行は何行でも置ける |
| subscription_event_at | TEXT | NULL 可、`CHECK` で `NULL` か `length = 24` の ISO のミリ秒つきの UTC（#1902。`0060`） | 最後に処理したサブスクリプションのイベント（契約へ反映したもの、反映しない status のもの、解約のもの）の `created`（UNIX 秒）を ISO にした値。処理する前は NULL。これより古いイベントで新しい契約を上書きしないための印。解約で記録を空にした後も残し、終わったサブスクリプションの遅れたイベントで記録し直さないために使う（#1907） |
| created_at、updated_at | TEXT | NOT NULL、`CHECK (length(x) = 24 AND x GLOB '????-??-??T??:??:??.???Z')` | ISO のミリ秒つきの UTC（`organization_contracts` と同じ形） |

- 結ぶのは `linkStripeCustomer`（`src/server/db/stripe.ts`）。戻り値は `linked`、`already_linked`（同じ組織と同じ顧客の2回目。行を変えない）、`customer_taken`（顧客が別の組織に結ばれている）、`organization_linked_elsewhere`（組織が別の顧客に結ばれている。顧客も別の組織に結ばれているときもこちら）、`organization_not_found`（組織の行が無い）。後ろの3つは何も変えない。顧客の ID が `cus_` と英数字の形でなければ `RangeError` を投げる。戻り値は内部の分岐に使い、利用者への応答にそのまま出さない（別の組織の顧客があることを伝えないため）。読んでから書く間に別のリクエストが先に結んだときは、`ON CONFLICT DO NOTHING` で書かれず、読み直して結果を決める。顧客から組織は `organizationIdOfStripeCustomer`、組織から顧客と契約の ID は `stripeCustomerOf` で引く。
- サブスクリプションの ID は `recordStripeSubscription`（`src/server/db/stripe.ts`）が、顧客が組織に結ばれていて、ID がまだ空か同じ ID の行にだけ書く（Checkout の完了か、サブスクリプションのイベントの先に届いた方。別のサブスクリプションの ID で上書きしない）。記録が空の行には、`subscription_event_at IS NULL OR subscription_event_at < <イベントの created>`（`eventAt`。同じ時刻は書かない）のときだけ書く（解約で記録を空にした後に、同じサブスクリプションの遅れた `updated` や `checkout.session.completed` が届いて、終わったサブスクリプションをまた記録しないため。#1907）。同じ ID が既に記録されている行は、印に関わらず書いてよい。同じ ID が別の組織の行にあれば、一意の索引に当たらないよう何も書かない（`false`）。この ID が空でない組織は、Checkout を作らない（`organization-checkout-start` と `billing-checkout-start` は 409 の `conflict`、`details` は `{ reason: 'subscription_exists' }`。変更はカスタマーポータル）。解約で記録が空になった組織は、停止中でも Checkout を作れる（買い直し。「書き込みの単位」の Checkout の作成）。
- `subscription_event_at` は、契約を書く `batch()` の先頭の条件付きの UPDATE（同じ顧客と、記録したサブスクリプションの ID の行で、`subscription_event_at IS NULL OR subscription_event_at <= <イベントの created>`。Stripe は created と updated を同じ秒に送ることがあるので、以下にする）が書く。この UPDATE が当たったときだけ、同じ `batch()` の契約の文が書く（どちらも共通の表なので混ぜてよい。`previousStatementChanged`）。当たらなければ古いイベントなので、何も書かず、履歴も残さない。契約が今と同じで書く必要が無いときと、`status` が対象外（`active` と `trialing` 以外）で契約を書かないときも、この印だけは進める（`advanceStripeSubscriptionEventAt`。そのイベントの後に、古いイベントが届いて上書きしないため）。
- 組織の ID は呼び出し側が確かめた値を渡す（Checkout を始める操作は組織の管理者か承諾済みの請求管理者の権限を確かめてから、`client_reference_id` と `metadata` に入れて Stripe へ送る。webhook は署名を確かめてから、Stripe に持たせた組織の ID（`client_reference_id`、サブスクリプションの `metadata.organization_id`）を使う）。
- 組織を消す手順（`scripts/purge-organization-sql.ts`）は、`organizations` を指す外部キーがあるので、この表の行を `organizations` の行より前に消す必要がある。消す文は `organization_contracts` の後、`organizations` の前に置く（`stripe_events` は組織に結ばないので消さない）。Stripe 側の顧客とサブスクリプションは消さない。

`stripe_events` は受けた webhook のイベントの記録。主キーは UUIDv7 でなく、Stripe が採番したイベントの ID をそのまま使う（外のサービスの ID で重複を見分ける表なので、上の「決まりごと」の例外）。イベントの ID を1回だけ残し、同じイベントの2回目を飛ばすために使う。本文、顧客のメール、署名は持たない。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | PK、`CHECK (id GLOB 'evt_*' AND length(id) > 4 AND length(id) <= 255)` | Stripe のイベントの ID |
| type | TEXT | NOT NULL、`CHECK (type <> '' AND length(type) <= 255)` | イベントの種類（`invoice.paid` など）。処理を持たない type も記録する |
| is_handled | INTEGER | NOT NULL、既定 1、`CHECK (is_handled IN (0, 1))` | 処理を終えたか。0 は処理を持たない type で記録だけした行と、処理が保留にした行（運用者が直せば反映できる。#1902） |
| received_at | TEXT | NOT NULL、ISO のミリ秒つきの UTC の `CHECK`（上と同じ形） | 記録した日時 |

- 書くのは webhook の受け口（`POST /api/billing/stripe/webhook`）。順は、処理済み（`is_handled = 1`）の ID か、記録だけした ID で今も処理が無ければ処理せず 200、処理を呼ぶ（処理を持たない type は呼ばない）、成功したら `recordStripeEvent`（`ON CONFLICT DO NOTHING`。処理を持たない type と、処理が `deferred`（保留）を返したものは `is_handled = 0`）で記録し、記録だけした ID を後から足した処理で拾ったときは `markStripeEventHandled` で 1 にして 200。ID と type は 255 字までで、超えたら受け口が 400 にする。処理が投げたときは記録せず 500 にし、Stripe の再送で処理し直す。記録済みかの確かめと記録は別の文なので、同じ ID を同時に2回受けると処理が2回走りうる（処理が成功した後の記録の失敗でも、再送で処理し直す）。処理は何度走っても結果が同じになるように書く。契約を書き換える処理は、イベントの `created` と `stripe_customers.subscription_event_at` を比べる条件付きの UPDATE にして、古いイベントや遅れて届いたイベントで新しい契約を上書きしない。組織の中の表（`change_logs`）に残すときは、イベントの ID で重複を見分ける。
- 古い行を消す定期処理は、この版には無い。1行は ID と type と日時だけなので、増える速さは Stripe のイベントの数に比例する。消す必要が出たら `received_at` で消す（Stripe の再送は3日までなので、それより古い行は照合に要らない）。

Price の対応（プランと支払いの周期から Stripe の Price の ID）は表に持たず、`wrangler.jsonc` の vars の `STRIPE_PRICES`（JSON の文字列）に置く。キーは自分で選べる定額プランと周期の8つ（`small:monthly`、`small:yearly`、`team:monthly`、`team:yearly`、`business:monthly`、`business:yearly`、`pro:monthly`、`pro:yearly`）、値は `price_` で始まる ID。形が合わなければ対応なしとして扱う（例外にしない。`src/server/billing/stripe-config.ts`）。

### users

組織ごとの人。アカウントと組織の組に1行。

`credentials_not_before` は、管理者が無効にするときと、他人が管理者でない人の最後の今の所属を外すときに、その操作のバッチの中で進める。自己離脱や、管理者である人の除外、同じ組織にほかの今の所属が残る除外では進めない（閉じたワークスペースの所属も数える）。線は巻き戻さず、有効化、管理者への再指名、招待の承諾でも残す。戻った人はログインし直し、API トークンも発行し直す。行の無い人と無効の人、所属も招待も管理者の資格も無い人は、線の比較より先に従来どおり 404 にする。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | PK | |
| organization_id | TEXT | NOT NULL、FK organizations | |
| account_id | TEXT | FK accounts | アカウントができる前（管理者の指名で待つ間）は空 |
| login_provider | TEXT | NOT NULL | 突き合わせに使うログインの手段。`account_logins` と同じ値 |
| login_subject | TEXT | | 突き合わせに使う手段の中の不変の ID。`account_logins` と同じ値。Google とパスワードの指名で `sub` を結ぶ前は空 |
| login_email | TEXT | | `sub` が分かる前に突き合わせるメールアドレス（そろえ方は下の「メールアドレスで待つ指名と招待」）。メールアドレスで待つ手段（`google` と `password`）の指名で使い、`sub` を埋めたら空にする |
| claim_token_hash | TEXT | UNIQUE | 招待の URL の秘密の SHA-256。`sub` を埋めたら空にする |
| claim_expires_at | TEXT | | 招待の URL の期限（作ってから14日）。`sub` を埋めたら空にする |
| name | TEXT | NOT NULL | この組織での表示名。初回は手段の側の名前かログイン名。メールアドレスで指名して待つ間はメールアドレスで、`sub` を埋めるときにログインの手段の名前に書き直す |
| is_admin | INTEGER | NOT NULL、既定 0 | 管理者（ギルドマスター） |
| work_start_on | TEXT | | 稼働開始日。空なら区切らない |
| work_end_on | TEXT | | 稼働終了日。空なら区切らない |
| disabled_at | TEXT | | 無効にした日時。入っていればこの組織に入れない |
| credentials_not_before | TEXT | NULL 可、24文字・ミリ秒3桁の UTC ISO 形式の CHECK | この日時以前の認証では、この組織に入れない。初期値は NULL（制限なし）。既存の無効なユーザー（`disabled_at IS NOT NULL`）はマイグレーション実行時刻で補完し、有効な既存行は NULL |
| last_seen_at | TEXT | | この組織に最後に入った日時。1時間に1回まで書く |
| theme | TEXT | `simple`、`simple_light`、`simple_dark` か NULL（`CHECK` は消した中世風の `medieval` とネオンの `modern` も許すが、アプリは書かない。0027 と 0041 のマイグレーションが NULL に戻した） | 自分で選んだテーマ。NULL はシンプル（自動）で、`organization` の操作は `simple` として返す（組織の既定に従っていた人も、組織の既定を写さずシンプル（自動）になる）。マイプロフィールの画面（`me-theme-update`）で変え、変えると `updated_at` が動く。変更の履歴（`change_logs`）には残さない。消した中世風（`medieval`）を選んでいた行は、マイグレーション 0027 で NULL に戻した。ネオン（`modern`）を選んでいた行は、0041 で NULL に戻した |
| created_at、updated_at | TEXT | NOT NULL | |

- 表の制約: `CHECK ((login_subject IS NULL) = (login_email IS NOT NULL))`、`CHECK ((login_email IS NULL) = (claim_token_hash IS NULL) AND (login_email IS NULL) = (claim_expires_at IS NULL))`、`CHECK (login_email IS NULL OR (login_provider IN ('google', 'password') AND login_email = lower(trim(login_email))))`。
- 一意: `(organization_id, login_provider, login_subject)`。`login_subject` が空の行どうしは、SQLite では NULL が重ならないので当たらない。待っている指名は、運用者が指名し直すと消すので、メールアドレスの一意は持たない。
- 一意: `(organization_id, account_id) WHERE account_id IS NOT NULL`。アカウントと組織の組に1行。1つのアカウントに複数のログインの手段を結んだ後も、同じ人が1つの組織に2行持たないようにする。
- 既存の無効なユーザーの線は、マイグレーション実行時刻（`strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`）で補完する。旧トークンには元のセッションの作成時刻がなく、無効化の後に古い Cookie から発行したトークンもありうるため、`disabled_at` のコピーではそのトークンを止められない。元の認証時刻は復元できないので、移行時点までの認証を保守的に止める。`disabled_at` の値は参照・変換せず、形式が異なる値や不正な暦の値を線へ複製しない。線を24文字の固定形式だけにすることで、`max()` の文字列比較と時刻順を揃える。形式に合っても暦として読めない値は、入場時の日時比較が安全側に拒否する。管理者の所属を外すだけでは、管理者として入れる資格が残るので線を進めない。管理者の指名の解除だけも失効の対象外で、再指名時に古い認証で入れる場合がある（既に別の線が残っていれば、その線は守る）。管理者の最後の所属を外し、指名を解除してから再招待する操作順でも、いずれも線を進めないため、古い Cookie と API トークンで入れる。この操作順を失効の対象に広げることは含めない。
- 索引: `(login_provider, login_subject)`。ログインのときに入れる組織を引く。
- 索引（外部キーの検査）: `(account_id) WHERE account_id IS NOT NULL`。
- 表示するログイン名とアバターは `account_logins` から引く。ただし、本人が上げたプロフィール画像（`user_avatars`）があれば、そちらを優先する（`userAvatarsOf`。下の `user_avatars`）。
- 会員が組織を作るとき（`create-my-organization`）は、作った人が最初の管理者になる。`is_admin = 1`、`account_id` は呼んだアカウント、ログインの手段と ID と `name` は、そのアカウントの最も早いログイン（`account_logins` を `created_at`、`login_provider`、`login_subject` の順に並べた先頭）の値。`change_logs` の `actor_user_id` は作った人の `users` の ID。運用者の指名の解決も結び直しも要らない。
- 運用者が組織を作るときは、最初の管理者をログインの ID に解決し（GitHub はユーザー名からユーザー ID へ。Google とパスワードは解決せず、`login_email` と URL の秘密で待つ）、`is_admin = 1` の行を入れる。GitHub の `name` は解決したユーザー名。GitHub のユーザー名が指すのは個人のアカウントだけで、組織のアカウント（応答の `type` が `Organization`）は断る。`account_id` は、指名のときに共通の DB の `account_logins` を（ログインの手段と ID で）引き、当たればその書き込みで埋める。既にアカウントのある人（別の組織で使っている人）が、ログインし直さずに新しい組織へ入れるため。当たらなければ空で待ち、その人が初めてログインしたときに埋める（`linkLoginToAccount`）。`account_logins` は共通の表なので、読むのは共通の入口から、`users` の書き込みとは別の文で行う。引いて当たらなかった人が、`users` を書くまでの間に初めてログインを終えたときは、`users` を書いた後に `account_logins` を引き直し、当たれば `linkLoginToAccount` で結ぶ（`account_id` が空の行だけに当たるので、何度流しても同じ結果）。指名の `change_logs` に結んだ `account_id` を残すのは、指名の書き込みと同時に結んだとき（`account_logins` に当たったとき）だけ。書いた後の結び直しは、`users.account_id` だけを書く。結び直しが失敗しても組織の作成は成功として返し、`organizations` と `users` は残る。ログには組織の ID と例外の名前だけを出し、次のログインで結ばれる。
- 運用者による管理者の指名し直し（`organization-admin-reassign`、#217）も、指し方、`account_id` の埋め方、書いた後の結び直しは組織の作成と同じ。どの組織にも（管理者の状態が `active` の組織にも、停止中の組織にも）指名できる。ただし自分用の組織（`kind` が `personal`。持ち主1人だけ）には2人目の管理者を足さないので、GitHub に問い合わせる前、招待の URL を作る前に、何も書かずに 409 の `conflict`（`details.reason` が `personal_organization`）で断る（GitHub でも Google でも同じ）。人数の上限は見ない。同じバッチで、その組織の `account_id` が空の行（GitHub でまだログインしていない指名と、メールアドレスで待つ行。期限切れも含む）を前の指名として消す。`account_id` が空の行は運用者の指名でしか入らない（招待の承諾はアカウントのある人が書く）。消した待つ行の URL は、待つ行が無くなるので使えなくなる。前の管理者（アカウントに結ばれた行）の印は外さない（外すのは組織の管理者の操作）。指名する人自身の行は消さない。指名する人が同じ組織に既にいるときは、新しい行を入れずにその行を管理者にする（`is_admin = 1`、`disabled_at` を空。無効にされていれば戻す）。既にいる行は、GitHub では同じ `(github, ID)` の行と、既にアカウントのある人ならそのアカウントに結ばれた行（別の手段でこの組織に入っている同じ人）で、アカウントに結ばれた行を先に選ぶ。既にいる行がまだアカウントに結ばれておらず、指名する人が既にアカウントを持つ（組織の作成の書いた後の結び直しが失敗したときなど）ときは、その行の `account_id` を埋め、ログインし直さずに入れるようにする。既に有効な管理者で、結ぶアカウントも無ければ `users` は書かない。前の指名は、読んだ行でなく書く時点のその組織の `account_id` が空の行に当てて消す（並行した2回の指名し直しで、先の指名が残らないため）。ワークスペースの所属（`memberships`）を持つ前の指名は消さず残す（組織の管理者が、まだログインしていない指名の行をワークスペースの最初のリーダーに選べ、`memberships.user_id` がその行を指すため）。代わりに管理者の印を外し（`is_admin = 0`）、管理者の解除の記録（`user` の `update`、`{"is_admin": [1, 0]}`）を運用者の操作として残す。印を外さないと、取り消したつもりの人が後でログインすると管理者として入れてしまうため。取り消しの記録（`delete`）は作らず、消した数にも数えない。GitHub で解決した人が操作する運用者自身（運用者のアカウントに結んだ GitHub のログインのどれか。結んだログインが引けなければ運用者のログインの ID）なら、GitHub に問い合わせた後、書く前に 400（`invalid_input`、`nominee_is_operator`）で断り、前の指名も消さない。Google のメールアドレスは運用者のログインと突き合わせられないので止めない。この判定は誤操作を防ぐためのもので、運用者が意図して入る道（自分の Google のメールアドレス、結んでいない別の GitHub のアカウント）は残る（`docs/requirements.md` の「組織と運用者」、`docs/operations.md` の「管理者の指名し直し」）。組織の作成の最初の管理者は運用者自身でもよい。Google とパスワードは、いつも新しい待つ行を入れ、結ぶときに同じ `sub` の行へまとめる処理（「メールアドレスで待つ指名と招待」の 6）に任せる。
- 運用者の組織の一覧は、組織ごとの管理者の状態を持つ。`none` は無効でない管理者（`is_admin = 1`）の行が無い組織、`pending` はその行があるが、どれも `account_id` が空の組織（指名した人がまだログインしていない）、`expired` は `pending` のうち、空の行がどれも Google の指名で待つ行で、招待の URL の期限が過ぎている組織、`active` はそれ以外。`login_subject` が空の行（Google の指名で待つ行）は、管理者の数や最後の管理者の検査には数えないが、ここでは `account_id` が空の管理者の行として `pending` に数える。運用者の画面が「ログイン待ち」と出すため。組織をまたいで読む関数に置き、一覧の組織の ID を `organization_id IN (...)` で渡して、1回の問い合わせで数える（束縛の上限で区切る）。人の名前や ID は返さない。
- 運用者の組織の一覧は、組織ごとの集計も持つ（`list-organizations` の `seats`、`workspace_count`、`task_count`、`attachment_used_bytes`、`attachment_quota_bytes`、`last_used_at`）。数と日時だけで、人の名前、ID、ログインの ID、メールアドレス、ワークスペースやタスクの名前は返さない。
  - 人数（`seats.used`）: `organizations` の「人数」と同じ関数（`src/server/db/seats.ts`）で数える。上限（`seats.limit`）は `member_limit`。画面は `used >= limit` で「上限に達した」の印を出す
  - ワークスペースの数（`workspace_count`）: 閉じていない（`closed_at` が空）ワークスペース
  - タスクの数（`task_count`）: 削除していない（`deleted_at` が空）タスク。受信箱、アーカイブ、閉じたワークスペースの分も含める。`workspaces` と結んで `workspaces.organization_id` で絞り、組織ごとに `GROUP BY` する
  - 最後に使われた日時（`last_used_at`）: その組織の `users.last_seen_at` の最大。無効にした人も含める。だれも使っていなければ `null`
  - 添付ファイルの上限（`attachment_quota_bytes`）: `organizations` の列のまま返す。合計（`attachment_used_bytes`）は、全ワークスペースの添付ファイルと、組織および全ワークスペースの Wiki の題・本文・過去版の UTF-8 バイト数。削除後の保持分と閉じたワークスペースも数える
  - 読み方: 共通の表（`organizations`）を共通の入口で読んだ後、組織の中の表を組織をまたぐ入口ごとに、組織の ID の束（`organization_id IN (...)`、束縛の上限で区切る）で読む。共通の表と組織の中の表を1つの文や1回の `batch()` に混ぜない。区切りごとに、人数の2文と、ワークスペースの数、タスクの数、最後に使われた日時の3文を、それぞれ1回の `batch()` で読む。DB を複数にしたときは、人数は DB ごとの集合を合わせ、数は足し、日時は新しい方を取る。初版の組織の数（数十まで）では、一覧を件数で区切らず、全部の組織を1回で数える。人数の文は組織ごとの所属と承諾待ちの招待をすべて読み、タスクの数は削除していないタスクを索引（`tasks_workspace_tray`）の上で全部数えるので、読む量は組織の数とタスクの数に比例する。見直す目安: 組織の数が数十を超えたとき、または運用の画面の一覧の応答が遅くなった（D1 の読んだ行の数が増えた）とき。そのときは、一覧を件数で区切って区切りの組織だけを数えるか、集計を保存して定期処理で書き直す形に変える
  - DB を分けるとき: 組織をまたいで数える `organizationUsageIn`（`db/cross-organization.ts`）と、人数を数える `seatHoldersIn`（`db/seats.ts`）は、入口の一覧（`allOrganizationDatabases()` の DB ごと）を受けて回る。DB を分けるときは、この2つと管理者の状態（`adminStatusesIn`）を、組織の ID をその組織の DB の入口だけに渡す形に直す（今は全部の DB に全部の組織の ID を渡し、行の無い DB は何も返さない）
- `login_subject` が空の行（Google の指名で待つ行）は、管理者の数にも最後の管理者の検査にも数えない。
- 最後の管理者を解除できないことはアプリが検査する。解除と無効化の文の条件に「同じ組織に、ほかに無効でなく `login_subject` のある管理者がいる」を `EXISTS` で入れる（「書き込みの単位」の管理者の指名と解除、ユーザーの無効化）。文には、呼んだ人が今も無効でない管理者である `EXISTS` も入れる。D1 は書き込みを1つずつ流すので、同時の解除で管理者が0人にならない。2人が同時にお互いを解除したときは、後の文を呼んだ人の `EXISTS` が止め（先の文で呼んだ人が解除されている）、2人が同時にそれぞれ自分を解除したときは、後の文をほかの管理者の `EXISTS` が止める（先の文で、ほかにいた管理者が解除されている）。どちらも、読み直して相手がまだ管理者でほかにいなければ 409（`last_admin`）を返す。
- 組織の管理の画面のユーザーの一覧（`user-list`、管理者だけ、読み取り）は、同じ組織の `login_subject` のある行を、有効な人（`disabled_at` が空）を先に、無効の人を後ろに、それぞれ `name`、`id` の順に、件数で区切らずに全部返す。件数はその組織の `users` の行数で、抜けた人と無効の人の行も消さずに残るので `member_limit` では抑えられない（想定は数十〜数百）。それでも区切らないのは、読むのが索引（`users_organization_login` の先頭の `organization_id`）の上の1組織の行だけで、画面が全員を1つの表で見て指名と無効化を選ぶため。見直す目安は、組織の行が千を超えたとき。各行は ID、名前、アバター（上げたプロフィール画像（`user_avatars`）があればその URL、無ければ `account_logins.avatar_url`。後者は共通の表なので組織の道具の `avatarsOf` で別に引く）、管理者か、`disabled_at`、閉じていないワークスペースの今の所属の数、`last_seen_at`。
- 無効にする（`disabled_at` を入れる）と、その人は組織に入れない。同じ `batch()` で、管理者なら `is_admin` を 0 にし（有効に戻した時点で、招待なしに管理者として入れないため）、その人のログイン（`login_provider`、`login_subject`）への承諾待ちの招待を組織のすべてのワークスペースで取り消し（有効に戻した後に、招待し直さずに承諾できないため）、閉じたものも含めたすべてのワークスペースの所属を終えて担当を外し（開き直したときに、無効だった人が所属と担当に残らないため）、その人のプロフィール画像（`user_avatars` の行と R2 のファイル。下の `user_avatars`）を消し、すべてのワークスペースのその人の接続を `user_disabled` で止めて認証情報を消す（`connections`）。有効に戻すと `disabled_at` を空にし、所属も管理者の指名も戻らず、プロフィール画像も戻らない。同じ `batch()` で、その人のログインへの承諾待ちの招待のうち、無効にした日時より前に作ったものを取り消す（Google のメールアドレスで待つ招待は無効化のときには当たらず、無効の間に本人が招待の URL から結ぶとその人のログインになるため。無効の間に作った招待は、管理者が招待し直したものなので残す。その招待の人は有効に戻した時点で新しく人数に数えられるので、足すと上限を超えるときは有効に戻せず 409（`member_limit_reached`）で断る。`organizations` の「人数」を参照）。限界: 結ばれないまま残った Google のメールアドレスの招待は、`users` にメールアドレスが残らないので、その人への招待と見分けられず取り消せない。有効に戻した後に本人がその URL から結べば、招待し直さずに承諾できる。入るには招待し直すか、管理者に指名し直す（所属を残すと、一覧と担当の候補と人数で、無効の人を除く条件があちこちに要るため）。自分は無効にできない。
- 招待された人は、承諾した時点でその組織の行を作る（すでにあれば使う）。招待の時点では `invitations` にログインの ID（Google では `sub` が分かるまでメールアドレス）だけを持つ。

### user_avatars

組織ごとのプロフィール画像（#1265）。1人1行で、行の有無が「上げた」かを表す。画像の中身は R2（`ATTACHMENTS`）に置き、この表はキー、種類、大きさ、配る URL に入れる画像の ID を持つ。メタデータを `users` の列にしないのは、`ALTER TABLE` で足す列には「キーと種類が揃って有るか、揃って空か」の `CHECK` を後から付けられないため。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| user_id | TEXT | PK、NOT NULL、FK users | 画像を持つ人。1人1行 |
| id | TEXT | NOT NULL、UNIQUE | 画像の ID（UUIDv7）。配る URL（`/api/<slug>/user-avatar/<id>`）に入れ、差し替えるたびに新しくする |
| organization_id | TEXT | NOT NULL | 組織。外部キーは張らない（下） |
| object_key | TEXT | NOT NULL、UNIQUE、`CHECK (object_key = organization_id \|\| '/avatars/' \|\| user_id \|\| '/' \|\| id)` | R2 のキー。形を DB で揃え、別の組織の接頭辞のファイルを指す行を作れなくする |
| content_type | TEXT | NOT NULL、`CHECK (content_type IN ('image/png', 'image/jpeg', 'image/webp'))` | 中身から決めた種類。配るときの `Content-Type` はこの値を使う（R2 のメタデータは読まない） |
| size_bytes | INTEGER | NOT NULL、`CHECK (typeof(size_bytes) = 'integer' AND size_bytes BETWEEN 1 AND 524288)` | 512KiB まで |
| created_at | TEXT | NOT NULL、24文字・ミリ秒3桁の UTC ISO 形式の `CHECK` | 上げた日時 |

- 作ったのは `migrations/0034_add_user_avatars.sql`（#1265）。組織の中の表。広げる変更で、前の版のコードはこの表を読み書きしない。
- 外部キーは `user_id` → `users` だけ。`organization_id` には張らない（組織の中の表から共通の表へ張ってよい `organization_id` は `users`、`workspaces`、`organization_holidays`、`delegatees`、`change_logs`、`wiki_pages` だけ）。外部キーの検査の索引は主キーの `user_id` で足りる。`users` の行を消すのは、まだログインしていない待ちの行だけ（「メールアドレスで待つ指名と招待」）で、待ちの行は画像を持てない。`organization_id` と `users.organization_id` の一致は DB では確かめず、アプリが `INSERT ... SELECT` で `users` の行から組む。
- 表は `WITHOUT ROWID` にしない（添付と同じ作り）。`id` と `object_key` の一意が自動の索引になり、配る操作は画像の ID（`id`）で引く。
- R2 のキーは `<organization_id>/avatars/<user_id>/<id>` で、末尾の `<id>` は表の `id` と同じ値。キーと ID を別に作ると、食い違ったときにどちらが正か決めが要るため。組織の接頭辞の下に置くので、組織のデータを消す手順（`docs/operations.md`）で接頭辞ごと消える。
- 操作は `me-avatar-upload`、`me-avatar-delete`、`user-avatar`（`organization` の権限）。ワークスペースを全部抜けた一般のメンバーは `organization` の権限を持たず自分で外せないので、組織に入れなくなる書き込みが画像を消す（下の「組織に入れなくなったとき」）。上げる・外す操作は入力に人の ID を持たず、呼んだ本人（`actor.userId`）の行だけを触る。
- 上げる流れ: 本文を `maxBodyBytes`（512KiB）まで、実際に読んだバイト数も数えて読み、`readAvatarImage` で種類と縦横（1〜512px）と動く画像かを確かめる。合わなければ 400 の `invalid_input`（512KiB を超える本文は添付と同じく 413）。次に、新しい ID（UUIDv7）でキーを作って R2 に書き、その後に、前のキーを条件にした UPSERT（`INSERT ... SELECT FROM users WHERE` その人が組織にいて無効でなく、今も組織に入れる（管理者か、閉じたワークスペースを含めて今の所属がある） `ON CONFLICT (user_id) DO UPDATE ... WHERE object_key = <前のキー>`。前の行が無ければ `DO NOTHING`）を1回の `batch()` で送る。行が書けなければ（別の差し替えが先に済んだ、無効にされた、組織に入れなくなった）新しいキーを消して 409（`conflict`）。書けた後に前のキーを消し、失敗は件数だけをログに出す。`batch()` が失敗したと見えたとき（D1 が書いた後に応答だけが失われることがある）は、その人の行を引き直す。新しい ID の行があれば書けたとして続け（前のキーを消して 200）、無ければ新しいキーを消して 500、引き直せなければどちらのファイルも消さずに 500 にし、残したファイルの件数だけをログに出す（行が指すファイルを消すより、どの行からも指されないファイルが残るほうが安全なため）。
- 外す流れ: 自分の行を `RETURNING object_key` で消し、返ったキーの R2 のファイルを消す（失敗は件数だけをログに出す）。画像が無くても 200 で、外した後のアバター（ログインの手段のアイコンか `null`）を返す。
- 動く画像は断る。PNG は `IDAT` より前に `acTL` のチャンクがあるか（フレーム数によらない）、WebP は `VP8X` のアニメーションの印が立っているか、で見る。画面から上げるときはブラウザが静止画に描き直すので、断るのは API と CLI から直に上げたときだけ。縦横は PNG の `IHDR`、JPEG の SOF0〜SOF2、WebP の `VP8`・`VP8L`・`VP8X` から読む（読めない画像は断る）。読むのはヘッダーだけで、画素のデータまで復号できることは確かめない（サーバーは復号しない。壊れた画像は画面が頭文字の円に戻す）。
- 配る操作（`user-avatar`、`GET /api/<slug>/user-avatar/<id>`）は画像の ID と組織で引く。別の組織の ID、外した画像、R2 にファイルが無い行は 404。200 の応答だけ `Cache-Control: private, max-age=3600`（定義の `cacheControl`。`docs/development.md` の「操作の定義」）にし、404 と添付のダウンロードは `private, no-store`。`nosniff` と添付と同じ sandbox の CSP を付ける。差し替えると URL が変わるので長めにキャッシュでき、組織を抜けた人がキャッシュから最長1時間見られることは受け入れる。
- アバターの優先: 一覧とメンバー、`organization` の `me.avatar_url` は、`user_avatars` の行があればその URL、無ければ `account_logins.avatar_url`（`userAvatarsOf`。`users` と `user_avatars` は組織の中の表なので organization_id で絞って1回の `batch()` で読み、`account_logins` は共通の表なので別の問い合わせで引いて合わせる）。
- 無効にする（`user-disable`）と、その人の行を同じ `batch()` で消し、書いた後に R2 のファイルを消す。有効に戻しても画像は戻らず、アバターはログインの手段のアイコン（無ければ `null`）のまま。この表を知らない前の版に戻している間に無効にした人の行は残り、新しい版に戻すとまた配られる（戻した間だけの限界として受け入れる）。
- 組織に入れなくなったとき（#1273）: 所属を終える `membership-leave`（本人が抜ける、リーダーか管理者が外す）と、管理者の解除（`user-admin-update` の `is_admin: false`）は、同じ `batch()` の最後に、その人の行を `RETURNING object_key` で消す文を置き、書いた後に R2 のファイルを消す（失敗は件数だけをログに出し、操作は成功にする。結果は文の位置で読む）。消す文は先頭の文（所属や `users` の UPDATE）の成否と別の条件で効くので、先頭の文が外れて 404 などで断るときも、消した行が返っていれば R2 のファイルを消してから断る（行だけ消えてファイルが残らないため）。消す条件は「この要求で所属が終わった（その所属の `left_at` がこの要求の時刻。離脱のほかの文と同じ見方）か、この要求で解除した（直前に置いた解除の記録の文が行を変えた。`previousStatementChanged`）」「`is_admin = 0`」「組織の中に `left_at IS NULL` の所属が1つも無い（閉じたワークスペースの所属も数える）」で、組織に入れる判定（`src/server/db/enter-organization.ts`）の裏返し。離脱の「この要求で終えた」は、離脱のほかの文（担当を外すタスク、外された人の `credentials_not_before`）と同じく時刻の一致で見るので、時計が止まって同じミリ秒に2つの要求が同じ所属を終えると、負けた要求の文も当たりうる。そのときも消えるのは組織に入れない人の行だけで、勝った要求が既に消しているので、限界として受け入れる。後の2つは `cannotEnterOrganization`（`src/server/operations/organization-departure.ts`）にまとめ、外された人の `credentials_not_before` の文と上げる操作の条件も同じ関数を使う。所属し直しても（招待の承諾）、指名し直しても戻さない（行を消すので戻す元が無い。無効から有効に戻したときと同じ）。変更の履歴は残さない。運用者の指名し直し（`operator-reassign-admin`）が外すか消すのはまだログインしていない待ちの行だけで、画像を持てないので当てない。この表を知らない前の版に戻している間に入れなくなった人の行は残り、新しい版に戻すとまた配られる（無効化と同じく、戻した間だけの限界として受け入れる）。
- 消せなかった R2 のファイル（行を消した後の失敗、書いたが行に負けたファイルの削除の失敗）は、どの行からも指されずに残る。件数だけをログに出し（キーと例外の文は出さない）、組織を消す手順の接頭辞の削除で消える。定期処理での片付けは、ログの件数が増えてから別の Issue で決める。
- 組織を消す SQL（`scripts/purge-organization-sql.ts`）は `user_avatars` を `users` より前に消す。
- `seed` は画像を入れない。

### organization_holidays

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| organization_id | TEXT | PK、FK organizations | |
| holiday_on | TEXT | PK、`CHECK (holiday_on IS date(holiday_on) AND holiday_on BETWEEN '2000-01-01' AND '2099-12-31')` | 2000〜2099 年の日付だけ |
| name | TEXT | `CHECK (name IS NULL OR length(name) BETWEEN 1 AND 40)` | 「元日」など。無くてよい（空は NULL で、空の文字列は持たない） |
| created_by | TEXT | NOT NULL、FK users | |
| created_at | TEXT | NOT NULL | |

- 作ったのは `migrations/0004_add_organization_holidays.sql`（#194）。積載量（#66）が、全員の稼働しない日として読む。
- 索引: `(created_by)`。外部キーの検査。組織ごとの一覧は主キーの先頭の `organization_id` で引く。
- 全件一覧と登録・削除は管理者だけ（`organization-holiday-list`、`organization-holiday-add`、`organization-holiday-delete`）。ワークスペースのメンバーは `gantt-view` で表示期間内の日付と名前を読める。どの文も `organization_id` を確かめた組織で絞る。管理画面の一覧は日付の古い順に全件を返す。
- 日付は 2000〜2099 年だけ。貼り付けた一覧の年の打ち間違い（1926、2206 など）を、暦にある日付のまま入れないため。画面の解析は理由 `out_of_range` で示し、API は 400 で断り、DB の CHECK も当たる。`YYYY-MM-DD` の形どうしなら文字の順が日付の順なので、`BETWEEN` で比べる。
- 名前は前後の空白を除いて 40 字まで（コードポイントで数える）。見えない文字（制御文字、ゼロ幅のスペースなど）を含む名前は断る。決まりは `src/shared/text-rules.ts` の `shortTextProblem` と同じで、空だけは通して NULL にする。画面の貼り付けの解析（`src/shared/holiday.ts`）と API の検証が同じ判定を使う。
- 一括の登録は `INSERT ... ON CONFLICT DO NOTHING ... RETURNING holiday_on` で行う。登録済みの日付は飛ばし、名前も書き換えない。入った件数は `RETURNING` の行で数え、送った件数との差を登録済みとして返す。1回に送れるのは 100 件まで。D1 の1文の束縛は 100 個までなので、5列の行を 20 件ずつの文に分け、全部を1回の `batch()` で送る（途中で落ちれば何も入らない）。同じ送信の中で同じ日付が重なれば 400 で断る。
- 削除は組織と日付で1行を消す。消えた行が無ければ 404 の `not_found`。確かめのダイアログは挟まない（入れ直せるため）。
- 休日の登録と削除は `change_logs` に書かない。組織の変更の履歴（#193）が扱うのは、権限、組織の設定、運用者の操作で、休日は積載量の入力にすぎないため。

## ユーザーの稼働

### user_capacity_settings

1日の時間、許容幅、稼働する曜日の履歴。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| user_id | TEXT | PK、FK users | |
| effective_month | TEXT | PK | 適用開始月 |
| daily_hours | REAL | NOT NULL、0〜24 | 1日の時間 |
| tolerance_percent | REAL | NOT NULL、0〜100 | 許容幅（基準に対する割合） |
| working_weekdays | INTEGER | NOT NULL、1〜127 | 稼働する曜日。日曜を 1、月曜を 2 … 土曜を 64 とするビットの和 |
| created_at | TEXT | NOT NULL | |

- 行がなければ、8時間、12.5%、月〜金（62）を使う。1つだけ変えたときも、すべてを入れた行を作る。
- ある月の値は、`effective_month <= その月` のうち最も新しい行。
- 月の境目は UTC。保存できるのは翌月の行で、同じ月に設定し直すと翌月の行だけが置き換わる。

### user_monthly_overrides

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| user_id | TEXT | PK、FK users | |
| month | TEXT | PK | |
| hours | REAL | NOT NULL、0 以上 | その月のユーザーの基準の上書き |
| created_at、updated_at | TEXT | NOT NULL | |

- 当月以降の行は保存・更新・取り消しができる。過去の行は読み取り専用。一覧は月の新しい順に50件ずつ読む。
- 2つの表は `users` を通して組織で絞る。本人と同じ組織の管理者が操作できる。まだアカウントに結び付いていないユーザーは対象外。
- `users.work_start_on`、`work_end_on` は本人と同じ組織の管理者が設定する。西暦1年以降の日付を入力でき、両方を指定したときは終了日が開始日と同じか後になる。

### user_time_off

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| user_id | TEXT | PK、FK users | |
| off_on | TEXT | PK、`CHECK (off_on IS date(off_on) AND off_on >= '0001-01-01')` | 休みの日付 |
| kind | TEXT | NOT NULL、`full` か `half` | 終日か半日 |
| created_at | TEXT | NOT NULL | 最初に登録した日時 |

- 同じ人の同じ日には1行まで。再登録するとその日の区分が変わる。理由は保存しない。
- 本人と同じ組織の管理者が登録、削除できる。一覧は日付の新しい順に50件ずつ読む。`users` を通して組織で絞り、まだアカウントに結び付いていないユーザーは対象外。

## ワークスペース

### workspaces

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | PK | |
| organization_id | TEXT | NOT NULL、FK organizations | |
| name | TEXT | NOT NULL | |
| timezone | TEXT | NOT NULL | IANA のタイムゾーン名。作った人のブラウザの値を既定にする。時差の表記（`+09:00` など）は受けず、`Intl.DateTimeFormat` で作れる名前を `resolvedOptions().timeZone` にそろえて保存する（`asia/tokyo` は `Asia/Tokyo`）。正式名の一覧とは突き合わせない。ブラウザが旧名（`Asia/Calcutta` など）を返すことがあるため |
| week_start | INTEGER | NOT NULL、0〜6、既定 1 | 週の始まり。0 が日曜 |
| definition_of_done_md | TEXT | 10 万字まで | 完成の定義（Markdown）。空なら `NULL` で、出さない。書くのは `workspace-dod-update`（下の「書き込みの単位」の「完成の定義の変更」）、読むのは `workspace` の操作 |
| sprint_name_template | TEXT | 100 字まで | スプリントの命名ルール。空なら `NULL`（ルール無し） |
| sprint_number_next | INTEGER | NOT NULL、既定 1、`CHECK (sprint_number_next >= 1)` | 次に作るスプリントの番号。削除しても戻さない |
| issue_prefix | TEXT | NULL 可、英大文字2〜10字。同じ組織で一意 | 課題 ID の接頭辞。設定は一度だけ |
| issue_number_next | INTEGER | NOT NULL、既定 1、`CHECK (issue_number_next >= 1)` | 種類をまたいで共通の次の課題番号 |
| closed_at | TEXT | | 閉じた日時。入っていれば読み取り専用 |
| deleted_at | TEXT | CHECK (deleted_at IS NULL OR closed_at IS NOT NULL) | 終了済みのワークスペースを論理削除した日時 |
| created_by | TEXT | NOT NULL、FK users | |
| created_at、updated_at | TEXT | NOT NULL | |

- 命名ルールと次の番号は `workspace` の読み取りと `sprint-list.defaults` の `sprint_name_template`、`sprint_number_next` で返す。更新は `workspace-sprint-naming-update`（リーダー、管理者を含む）。空は `NULL`、ルールの字数・断る文字はスプリント名と同じで、知らない `{…}` は 400 の `invalid_input`。閉じたワークスペースは 409 の `workspace_closed`。同じ値なら何も書かず、変更時だけ変わった欄の前後を変更の履歴に残す。
- 変数は `{n}`、`{yyyy}`、`{yy}`、`{mm}`、`{m}`、`{dd}`、`{d}`、`{w}`。日付は開始日、`{w}` は `ceil(日 / 7)`（その月の何回目のその曜日か）。共有の `expandSprintName` は展開後に100字を超えると `null` を返し、画面は初期値を入れず検証で知らせる。保存するスプリント名は人が確定した文字列で、API は自動展開せず、ルールの変更でも過去の名前を書き換えない。
- マイグレーション `0036_add_workspace_sprint_naming.sql` は、既存の次の番号を削除していないスプリントの数＋1（終了済みを含む）で埋める。作成するたび名前の変数の有無によらず1つ進み、削除では戻らない。この番号加算では `workspaces.updated_at` も作成時刻に更新するため、スプリントを作るだけでもワークスペースの更新日時が変わる。次の番号が最大安全整数（9007199254740991）のときは作成を409の `conflict` で断り、行・番号・履歴を変えない。設定で番号を小さく直せば再作成できる。同時に作成する画面で同じ番号の名前になることは許す（名前は重複可）。
- マイグレーション適用後でも、版の切り替え前やコードだけを rollback した間に旧版でスプリントを作ると、次の番号は進まない。新しい版に戻した際は、リーダーが設定（`workspace-sprint-naming-update`）で次の番号を直す。削除や手動設定の前歴があるため、スプリント数＋1への自動補正は行わない。設定画面でも直せる。CLIを使う場合は、`docs/development.md` の「CLI（bop）」で `bop` を入れて接続先とAPIトークンを設定し（URL を置かない接続先は本番へつなぐ）、まず `bop call workspace --org <slug> --workspace <workspace-id>` で保存済みの `sprint_name_template` を読む。次の番号は、既存のスプリント名・変更履歴とチームの採番を照合し、旧版稼働中の作成、削除、手動設定を踏まえて人が決める。その上で `bop call workspace-sprint-naming-update '{"sprint_name_template":<読んだ現在値>,"sprint_number_next":<人が決めた次番号>}' --org <slug> --workspace <workspace-id>` を呼ぶ（山括弧の部分を置き換える。ルールの現在値はJSONの文字列なら二重引用符を含めて、空なら `null` を省略せずそのまま渡す。`workspace_id` は `--workspace` が補う）。
- 索引: `(organization_id)`。組織のワークスペースの一覧に使う。
- 索引: `(created_by)`。外部キーの検査。
- 組織とワークスペースは言葉づかいの列を持たない。列（`board_columns`）と決まった欄（`detail_fields`）の名前は移行せず、保存した名前を使う。ベータの前は DB を作り直してよい（`docs/development.md` の「DB を作り直してよい期間」）ので、作り直せば列と決まった欄にはスクラムの名前が付く。
- 閉じることと開き直すことを、画面では「終了する」「再開する」と呼ぶ（`docs/design.md` の組織の管理の画面）。この文書と API の操作の名前（`workspace-close`、`workspace-reopen`）は、閉じると開き直すのままにする。
- 組織の種類（`organizations.kind`）ごとに、ワークスペースの個数の上限がある（`src/shared/organization-kind.ts` の `WORKSPACE_LIMITS`。自分用は 3、チーム用は無制限）。数えるのは同じ組織の利用中の `workspaces`（`closed_at IS NULL`）だけ。閉じると枠が空き、作成・開き直しのどちらにも空き枠が必要。終了したもののタスク・履歴・添付ファイルは残し、添付ファイルは容量に引き続き含める。上限で断る手順は、下の「書き込みの単位」のワークスペースの作成・開き直し。
- 論理削除では `closed_at` を残し、`deleted_at` を付ける。通常の認可、一覧、招待、取り込みの対象から外す。削除された対象の所属は組織への入場・人数に数えない。関連する行と R2 オブジェクトは保持し、添付・Wiki の容量内訳には削除日時付きで返す。対象が最後の所属で、組織に入れなくなった非管理者のプロフィール画像は、行を同じバッチで消し、R2 のファイルをバッチの後に消す。ユーザーを無効化・有効化するときは、論理削除済みのワークスペースの招待、所属、タスクの担当を更新対象から外す。依頼先を削除したときも、論理削除済みのワークスペースのタスクは更新しない。運用者のタスク数と組織の容量は保持中のデータを集計に含める。
- 閉じても、そのワークスペースの接続（`connections`）の行は書き換えない。接続の同期（`src/server/db/import-sync.ts`）は、`closed_at` の入ったワークスペースを飛ばす。開き直せば、次の同期から元に戻る。
- 名前は前後の空白を除いて、1〜50 字（コードポイントで数える。絵文字も1字）。制御文字（`Cc`）、ゼロ幅のスペース（U+200B）、行と段落の区切り（U+2028、U+2029）、向きを変える制御（U+202A〜U+202E、U+2066〜U+2069）、語結合子などの見えない演算子（U+2060〜U+2064）、BOM（U+FEFF）は受けない。この決まりは `src/shared/hidden-characters.ts` の1か所に置き、組織の表示名と GitHub の表示名（取り除く）も同じ文字を扱う。ZWJ（U+200D）でつないだ絵文字、旗のタグ文字、ZWNJ（U+200C）を使うペルシア語やインド系の文字、方向の印（LRM、RLM、ALM）の名前は通す。空白、書式の文字（`Cf`）、U+3164、U+2800、U+115F、U+1160、U+FFA0 を除いて何も残らない名前は、空の名前と同じ扱いにする。重複は許す（一意の制約を持たず、閉じたものと同じ名前もありうるため）。
- ワークスペースの一覧（`workspace-list`）と最初のリーダーの候補（`workspace-leader-candidates`）は、件数に上限を付けず全件を返す。通常のチーム用はワークスペースが数十、リーダーの候補は数十から数百を想定する。途中で切り捨てると、管理者から過去のワークスペースや指せる人が見えなくなるため。
- 自分用は利用中こそ3個までだが、終了済みを残して枠を再利用するため、累積のワークスペース・既定の列・変更の履歴に総数の上限はなく、利用期間とともに増える（#771 の「終了したものが何個あっても、利用中が2個以下なら作成・再開できる」に従う）。利用中の上限で保存済み件数が抑えられるとは扱わない。一覧の取得と描画の負荷は総件数に応じて増える。
- 一覧の分割を見直す目安は、組織の総件数が千を超えるか、一覧の応答・描画が遅くなったとき。開発者・運用者は、管理者として呼び出した `workspace-list` の応答の `workspaces.length` で終了済みを含む総件数を確認できる（画面の集計は利用中だけ）。応答時間は操作の構造化ログの `durationMs` とブラウザの Network、描画時間はブラウザの Performance で測る。見直すときは過去の記録への到達性を保つ絞り込み・ページ分けを行い、保存件数の上限で過去の記録を削除しない。
- ワークスペースの一覧の人数（`workspace-list` の `member_count` と `leader_count`）は、メンバーの一覧（`member-list`）が返す人と同じ条件で数える（次の項目）。
- メンバーの一覧（`member-list`）も件数に上限を付けない。1つのワークスペースの所属と承諾待ちの招待は数十人の想定で、1回の応答に収まる。返す人は、今所属し（`memberships.left_at` が空）、無効でなく（`users.disabled_at` が空）、`users.login_subject` のある人。並びはリーダーが先、続いて参加日、名前、ID。各人に、アバターの画像の URL を `avatar_url` で添える。上げたプロフィール画像（`user_avatars`）があればその URL、無ければログインの手段の側の画像の URL（`account_logins.avatar_url`）。後者は共通の表なので、組織の道具（`avatarsOf`）を全員の ID で1回呼んで引き（道具の中の問い合わせは、組織の中の表（`users` と `user_avatars`）と `account_logins` に分かれる）、アカウントに結ばれる前の人とアバターの無い人は `null`。アバターは一般のメンバーにも返す（同じワークスペースの人の顔が見えるようにするため。GitHub のアバターの URL は数字のユーザー ID を含むので、そこから GitHub のアカウントが分かるが、GitHub の側で公開されている情報として受け入れる。2026-10-26 に決めた）。担当の候補を読むタスクの引き出しと起票のダイアログも同じ操作を呼び、使わないアバターの問い合わせも走るが、数十人の想定なので操作を分けない。承諾待ちの招待（`status = 'pending'`。期限の過ぎた Google の招待も含め、切れたかを `expired` で返す）は、リーダーと管理者（所属していない管理者を含む）にだけ返し、一般のメンバーには `null` を返す。招待した日と期限の日は、`invitations.created_at` と `claim_expires_at` をワークスペースのタイムゾーンの日付にした値。組織の人数（`organizations` の「人数」）と上限（`member_limit`）も、招待と同じくリーダーと管理者にだけ `seats` で返し、一般のメンバーには `null` を返す。

### workspace_point_rates

ポイントの換算比率の履歴。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| workspace_id | TEXT | PK、FK workspaces | |
| effective_month | TEXT | PK | |
| hours_per_point | REAL | NOT NULL、0 より大きい | 1ポイントの時間 |
| created_at | TEXT | NOT NULL | |

ワークスペースを作るときに、作った月で 4 の行を入れる。

`workspace-point-rate-list` は、適用開始月の新しい順に履歴を返し、ワークスペースのタイムゾーンで今月以前の最新の行を今月の値として返す。`workspace-point-rate-set` は翌月以降の行を作るか更新する。D1 が書く時点でも適用開始前であることを確かめる。適用が始まった月には 409 の `conflict`（`point_rate_month_started`）を返す。設定した月と時間の前後を `change_logs`（`entity_type = 'workspace'`、`action = 'update'`、`point_rate: [前, 後]`）に同じ `batch()` で記録する。新規の月の「前」は `null`。同じ月に同じ値を送ったときは書き込まない。#1807 では、保存できる将来月と時間は既存の表の制約に従い、履歴は対象のワークスペースの全行を返す。

### workspace_holidays

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| workspace_id | TEXT | PK、FK workspaces | |
| holiday_on | TEXT | PK | |
| name | TEXT | | |
| created_by | TEXT | NOT NULL、FK users | |
| created_at | TEXT | NOT NULL | |

- 索引: `(created_by)`。外部キーの検査。

#### 課題 ID の採番

- `workspace-issue-prefix-set` はリーダーと組織管理者が使う。初回の設定と既存課題への採番を同じ書き込みで行う。同じ値の再送は成功し、別の値への変更と組織内の重複を 409 で断る。接頭辞の変更は DB のトリガーでも拒否し、閉じたワークスペースや論理削除行の接頭辞も、組織内で以前の参照と取り違えないよう予約する。
- 初回はエピック、ストーリー（バグとタスクを含む）、サブタスクをまとめ、種類変更前の最初の作成日時と UUID の順に採番する。種類変更で置き換えた元の行は採番対象から外し、復元できるよう通常の論理削除行も採番する。
- 新規作成は取り込みを含め、作成のトランザクション内で、挿入に連動する D1 のトリガーがワークスペースの次の番号を進め、課題の行に番号を書く。削除で番号は戻さない。種類変更で新しい行を作る場合は元の番号を引き継ぐ。コードだけを旧版に戻した間も番号を保つ。旧版の種類変更時に新しい行へ仮に割り当てた番号は欠番とする。画面や検索では `PREFIX-123` の形にし、UUID と取り込み元のキーは別に持つ。

- 課題の表を作り直すマイグレーションでは、番号と索引を写す。各表を参照する `workspace_issue_rows` のビューと、そのビューを使うトリガーを外してから表を作り直し、同じマイグレーションで戻す。挿入時に採番する各表のトリガーも張り直す。`workspaces` を作り直す場合は接頭辞と次の番号、接頭辞の索引・不変のトリガー・バックフィルのトリガーを引き継ぐ。この表を参照する3つの挿入時採番トリガーは作り直しの前に外し、後で戻す。`kind_conversions` を作り直す場合も、バックフィルと番号を引き継ぐトリガーを張り直す。

### memberships

所属の期間の履歴。抜けて戻ったら新しい行を作る。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | PK | |
| workspace_id | TEXT | NOT NULL、FK workspaces | |
| user_id | TEXT | NOT NULL、FK users | |
| role | TEXT | NOT NULL、`leader` か `member` | 今のロール。変えた記録は `change_logs` に残す |
| joined_on | TEXT | NOT NULL | 参加日（ワークスペースのタイムゾーン） |
| left_on | TEXT | | 離脱日。空なら所属している |
| joined_at | TEXT | NOT NULL | |
| left_at | TEXT | | |

- 一意: `(workspace_id, user_id) WHERE left_at IS NULL`。今の所属は1人1行。
- `CHECK ((left_on IS NULL) = (left_at IS NULL))`、`CHECK (left_on >= joined_on)`。離脱の日付と日時はそろって入り、離脱日は参加日より前にならない。今の所属の一意は `left_at` で、積載量の期間は `left_on` で見るので、片方だけ入った行は2つの判定を食い違わせる。
- 索引: `(user_id, left_at)`。外部キーの検査と、ログインできるか、今日やることに出すワークスペースはどれか（今の所属）を引く。
- 索引（外部キーの検査）: `(workspace_id, left_at, user_id)`。
- 積載量では、日がいずれかの行の `joined_on`〜`left_on` に入るかで、所属していた期間を数える。
- 管理者が所属していないワークスペースを操作するときは、行を作らない。担当の候補は、この表の今の所属から選ぶ。

### invitations

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | PK | |
| workspace_id | TEXT | NOT NULL、FK workspaces | |
| login_provider | TEXT | NOT NULL | 招待した人のログインの手段 |
| login_subject | TEXT | | 招待のときに解決した、手段の中の不変の ID。Google では `sub` が分かるまで空 |
| login_email | TEXT | | `sub` が分かる前に突き合わせるメールアドレス（そろえ方は下の「メールアドレスで待つ指名と招待」）。メールアドレスで待つ手段（`google` と `password`）の招待で使い、`sub` を埋めたら空にする。今作るメンバー招待は `google` の行だけで、`password` の待つ招待は #258 で扱う |
| claim_token_hash | TEXT | UNIQUE | 招待の URL の秘密の SHA-256。`sub` を埋めたら空にする |
| claim_expires_at | TEXT | | 招待の URL の期限（作ってから14日）。`sub` を埋めたら空にする |
| login_name | TEXT | NOT NULL | 招待のときの名前（表示用）。GitHub ではユーザー名、Google ではメールアドレス。メンバーの画面の承諾待ちの招待（`member-list`）に、リーダーと管理者にだけ出す。Google の招待ではメールアドレスもそのまま出る |
| role | TEXT | NOT NULL、`leader` か `member` | |
| invited_by | TEXT | NOT NULL、FK users | |
| status | TEXT | NOT NULL、`pending`、`accepted`、`declined`、`revoked` | |
| responded_at | TEXT | | 承諾、辞退、取り消しの日時 |
| created_at | TEXT | NOT NULL | |

- 表の制約: `users` と同じ3つの CHECK（`login_subject` と `login_email` のどちらか一方、`login_email` と `claim_token_hash` と `claim_expires_at` はそろって入るか空、`login_email` は `google` と `password` の行だけで、そろえた形）。
- 一意: `(workspace_id, login_provider, login_subject) WHERE status = 'pending'`、`(workspace_id, login_provider, login_email) WHERE status = 'pending' AND login_subject IS NULL`。
- 索引: `(login_provider, login_subject) WHERE status = 'pending'`。ログインの可否と招待の一覧に使う。
- 索引: `(invited_by)`。外部キーの検査。
- 索引（外部キーの検査）: `(workspace_id)`。
- メンバーの画面の承諾待ちの招待（`member-list`）は、`status = 'pending'` の行を、期限の過ぎたものも含めて `created_at`、`id` の順に、リーダーと管理者（所属していない管理者を含む）にだけ返す。一般のメンバーには返さない。
- 今の所属がある人は招待できないことを、アプリが検査する。Google の招待では、メールアドレスを `sub` に結べないため、所属の検査は `sub` を埋めるときに行う（下の「メールアドレスで待つ指名と招待」）。
- Google の招待（`invitation-create` の `provider: google`）は、リーダーと管理者がメールアドレスで作る。そろえたメールアドレスを `login_email` と `login_name` に入れ、`login_subject` を空にし、招待の URL の秘密のハッシュと期限（14日）を持つ。秘密は応答の本文（`invite` の `url` と `expires_at`）にだけ入れる。所属と承諾待ちの検査はしない（`sub` が分からないため）。書くものと条件は「書き込みの単位」の招待（Google）。
- Google で招待し直すときは、同じワークスペースの同じ `login_email` の承諾待ちの招待（`login_subject` が空のもの。期限切れも含む）を同じバッチで `revoked` にし、取り消しの記録を残す。古い招待の URL は、招待が承諾待ちでなくなるので結べない。`sub` を埋めた後の招待は、メールアドレスを持たないので取り消さない（同じ `sub` の承諾待ちが2つになれば、結ぶときに待っていた招待を取り消す。「メールアドレスで待つ指名と招待」の 6）。
- 届いた招待の一覧（`invitation-list`、権限 `invitee`、読み取り）は、招待された人が組織の slug の下で読む。返すのは、この組織のワークスペースへの `status = 'pending'` の招待のうち、`(login_provider, login_subject)` が呼んだ人のアカウントに結んだログインのどれかに当たるもの。ログインは共通の表（`account_logins`）なので、組織の道具の `myLogins()` で別の問い合わせとして引き、招待の文には値として渡す。招待は `workspaces` を結合して `workspaces.organization_id` で絞る。Google の招待で `login_subject` が空のもの（招待の URL から結ぶ前）は当たらない。閉じたワークスペースへの招待も出し、`closed` で示す（承諾できず、辞退はできる）。各招待の ID、ワークスペースの ID と名前、ロール、招待した人の今の名前（組織で絞った `users`）、招待した日（`created_at` をワークスペースのタイムゾーンの日付にした値）を、`created_at`、`id` の順に返す。件数の上限は付けない。承諾待ちの招待はワークスペースとログインごとに1件（上の一意）なので、1人に返る件数は組織のワークスペースの数（数十の想定）とログインの数で抑えられる。組織の名前も添える（招待だけの人は `organization` の操作を読めないので、画面がこれで組織の名前を出す）。
- 承諾（`invitation-accept`）と辞退（`invitation-decline`）は、どちらも権限 `invitee` で、入力は招待の ID だけ。書くものと条件は「書き込みの単位」の招待の承諾と招待の辞退。前に抜けた人が承諾すると、同じ `users` の行に新しい所属の行を足す。

### メールアドレスで待つ指名と招待

メールアドレスで指す手段は `login_subject` を空にした行で待つ。Google は管理者の指名（`users`）とメンバーへの招待（`invitations`）を扱う。パスワードは、手段を開いている間に管理者の指名を扱う。本人が URL を使って手続きしたときに、手段の中の不変の ID を結ぶ。

招待の URL を作るとき。

- 秘密は 32 バイトの乱数を base64url（43文字）にし、URL のフラグメント（Google は `/invite#<秘密>`、パスワードの指名は `/invite/password#<秘密>`）にだけ入れる。フラグメントはサーバーに届かず、Referer にも付かないので、ログに残らない。DB には SHA-256 の `claim_token_hash`（`sessions.token_hash` と同じく小文字の16進）だけを持つ。
- 招待と指名を作る API は、秘密を応答の本文にだけ入れ、`Cache-Control: no-store` を付ける。ヘッダーと `change_logs` には入れない。URL は作った直後の画面にだけ出す。
- メールアドレスは、前後の空白を除き、ASCII の英大文字だけを小文字に直してから `login_email` に入れる。ASCII の外の文字を含むものは受け付けない。ドットや `+` 以降は読み替えない。招待と指名の入力と、ID トークンの `email` の両方に、同じ1つの関数を通す。
- `claim_expires_at` は作ってから14日にする。

本人が Google の招待の URL を開いたとき。

1. 画面は `location.hash` から秘密を読み、すぐ SvelteKit の `goto` の `replace` で URL を `/invite` に置き換える（履歴の項目を増やさない）。`goto` は非同期なので、移動を終えるまでの短い間は URL に秘密が残る。浅いルーティング（`shallow`）は元の URL を履歴の項目の state に残すので使わない。ボタンは URL から秘密が消えてから出し、消えなければ使えない旨を出す。読んだ秘密は、読み込み中の表示で画面が作り直されても使えるよう、文書の間だけ画面の module の変数に持ち、ほかの画面へ移るときとページを離れるときに消す。`/invite` の画面のヘッダーは `Referrer-Policy: no-referrer`。
2. 画面に「Google でログイン」のボタンを出し（組織の名前は、秘密を API に送る前なので出さない）、押してからログインを始める。リンクを先読みする仕組み（メールの安全確認、チャットのプレビュー）でログインが始まらないようにするのが狙い。ボタンは、隠し欄に秘密を入れたフォームを `POST /api/auth/google/start` に送る（`form.submit()`）。すでにログインしていても、Google のログインを通す。秘密の形が合わない URL（無い、短い、長い）は、ボタンを出さずに使えない旨を出す。
3. ログインを始める API は、秘密を POST の本文（`application/x-www-form-urlencoded` の `claim_token` 欄）でだけ受ける。URL のクエリでは受けない。ほかのサイトからのフォームの POST（`Sec-Fetch-Site: cross-site`）は、本文を読まず、数えず、行も書かず、ログインの画面へ戻す。決まった形（base64url の43文字）でなければ、ハッシュも DB の問い合わせもせずに断り、`/login?error=invite` へ移す。サーバーがハッシュにして `oauth_states.claim_token_hash` に入れ、戻り先は `/` にする。この API と戻り先も、ログインのレート制限（`login:<IP>`）で数える。
4. 戻ってきたら ID トークンを確かめ（`development.md` の「Google のログイン」）、`email_verified` が真偽値の `true` のときだけ先に進む。
5. 組織をまたいで読む関数で、`claim_token_hash` が一致し、`login_subject` が空で、`claim_expires_at` が過ぎていない行を引く（`invitations` は `status = 'pending'` も）。`login_email` がトークンの `email` をそろえた値と一致しないとき、組織が停止しているときは、当たらなかったものとする。指名で、同じ組織の同じ `sub` の行が待っている行より後に無効にされていたとき（`disabled_at` が待っている行の `created_at` より後）も同じ。当たらなければ、理由を分けずに「この招待の URL は使えません」と出す。どのメールアドレスに招待したかは出さない。結べなかったログインは、ほかの組織に入れる人でも、セッションを作らず、アカウントも作らず、`/login?error=invite` へ移す。この結ぶ処理は、入れる組織があるかの判定（`hasLoginAccess`）より前に流す。組織の停止の確認は、書く前に1回読むだけである。共通の表（`organizations`）と組織の中の表を1回の `batch()` に混ぜない決まりのため、読んでから書くまでに停止されると結ばれうる。結ばれると、その後のログインの判定は停止した組織の分も数えるので、ログインは通り、`/` にその組織が停止として出る。組織の中は `enterOrganization` が 403 の `organization_suspended` を返すので、その組織には入れない。
6. 当たった行の組織で、次の文を1回の `batch()` に並べて書く。読んでから書くまでに、指名し直し、取り消し、期限切れ、同じ URL の二重の戻りが起こりうるので、どの文にも「待っている行がまだ有効」という同じ条件を付ける: `EXISTS (SELECT 1 FROM <表> WHERE id = :pending_id AND login_subject IS NULL AND claim_token_hash = :hash AND claim_expires_at > :now)`（`users` は `AND disabled_at IS NULL`、`invitations` は `AND status = 'pending'` も）。`:now` は、待つ行を読み終えて `batch()` を組む直前の時刻にする。読んだ時刻のままだと、読んだ後で期限を越えた行が結べてしまう。これで一意の制約に当たらず、もう一度流しても同じ結果になる。
   - 指名（`users`）: 同じ組織に同じ `sub` の行があれば、その行を `is_admin = 1` にし、`disabled_at` を空にする。続けて待っていた行を消す。無ければ、待っていた行に `sub` を埋め、`login_email`、`claim_token_hash`、`claim_expires_at` を空にし、`name` を Google のプロフィールの名前に書き直す（`AND NOT EXISTS (同じ組織の同じ sub の行)`）。
   - 招待（`invitations`）: 同じワークスペースに同じ `sub` の承諾待ちの別の招待がある（`id <> :pending_id`）か、その人がもうそのワークスペースに所属していれば、待っていた招待を `revoked` にする（書く列は `status` と `responded_at`）。取り消した招待は、`login_email`、`claim_token_hash`、`claim_expires_at` を持ったまま残す。`login_subject` が空なら `login_email` が入っているという CHECK（`(login_subject IS NULL) = (login_email IS NOT NULL)`）のため、空にできない。無ければ、`sub` を埋め、`login_email`、`claim_token_hash`、`claim_expires_at` を空にする（`AND NOT EXISTS (…)`）。招待では、同じ組織で無効にされた人にも `sub` は埋まる。入れるかどうかは、ログインの判定（`hasLoginAccess`）が無効にされた人を除いて決める。
   - どちらも、結んだことを `change_logs` に残す（`entity_type` は `user` か `invitation`、`action` は `update`、`actor_user_id` は結んだ本人、`operator` は空）。指名した運用者は、指名したときの `change_logs` で分かる。`changes_json` には `login_email`、`claim_token_hash`、`claim_expires_at` を入れず、待っていた行の名前は「Google の招待（ログイン待ち）」と残す。
   - 文の並びは、`change_logs` の記録を先に、統合と取り消しを次に、`sub` を埋める文を最後にする。記録を変える文の後ろに置くと、先の文が待っている行を変えた後は「待っている行がまだ有効」の条件が外れて、記録が入らないため。記録の条件は、実際に行を変える文と同じにする。
   - どの文も行を変えなかったら（`meta.changes` がすべて 0）、当たらなかったときと同じ文言を返す。
7. そのあとは、GitHub と同じく `sub` で入れる組織を引き、アカウントを作り、`users.account_id` を埋める。`sub` を埋めるのをアカウントを作るより先にするのは、入れる組織も届いた招待も無いのに、アカウントが無い人のアカウントを作らないため。GitHub でログイン済みの人が招待の URL から Google でログインしたときも、セッションを Google のアカウントのものに替える（GitHub のアカウントとはまとめない）。結んだ後の行き先は、指名なら結んだ組織の `/<slug>`、招待なら届いた招待が出る `/`。
8. 6 の途中で失敗しても、行は待ったままで、期限までは同じ招待の URL を開き直せば結べる。結んだ後の 7 で失敗したときは、`sub` を埋めた後で秘密を使い切っているので、招待の URL は使えない。ログインの画面（`/login`）から Google でログインすれば、`sub` で当たって入れる。

パスワードで指名された本人が URL を開いたとき。

1. 画面は Google と同様に URL のフラグメントを履歴から置き換える。秘密は URL やログに渡さず、同じオリジンへの JSON の POST の本文の `claim_token` で送る。
2. `POST /api/auth/password/nomination/inspect` は秘密のハッシュから、期限内で未使用の `password` の管理者指名を探す。使える URL を持つ人には、指名されたメールアドレスと `password_credentials` に資格情報があるかを返す。メールアドレスは画面で変更できない。期限切れ・使用済み・取り消し済みは同じ 404 を返す。
3. `POST /api/auth/password/nomination/accept` は指名を再確認する。資格情報が無い人は表示名（1〜100文字）とパスワードを本人が決める。確認欄も同じ規則でそろえ、パスワードと一致するときだけ、新しい UUID とハッシュを資格情報に書く。資格情報がある人は現在のパスワードで照合する。指名のメールアドレス、保存済みの表示名、パスワードなどの資格情報はそのまま使う。承諾の試行回数はパスワードのログインと同じ枠で抑える。照会には既存の OAuth ログインのネットワーク枠を使う。
4. 組織側の書き込みでも指名が有効なことを条件にし、資格情報の UUID を `login_subject` に結んで秘密を消費する。取り消しで行が残っていても、管理者の印が外れていれば結べない。その後は通常のログインに合流し、セッションを発行して指名された組織を開く。照合後にパスワードが変わっていれば、古い照合結果でセッションは発行しない。
5. 資格情報を作る共通のバッチと指名を結ぶ組織のバッチは別で、同じメールアドレスに並行して資格情報が作られたときは、最初に保存された資格情報を使う。資格情報を作った後で指名を結べなければ資格情報は残る。同じメールアドレスの有効な指名 URL で再試行するときは、先に設定したパスワードを使う。再指名で資格情報は消えない。指名を結んだ後に応答を受け取れなかったときは、通常のパスワードログインから入れる。

`login_subject` が空の `users` の行は、運用者の画面の「指名済み、ログイン待ち」のほかには、ユーザーの一覧にも担当の候補にも出さない。待つ間の `name` がメールアドレスのため。

結んだ後はログインの手段とその中の不変の ID で見分ける。手段の側でメールアドレスが変わっても、結んだ行はそのまま当たる。

期限を過ぎて結ばれていない招待は、人数に数えず、招待の一覧に「期限切れ」と出す。期限を過ぎた指名は、運用者の画面に「期限切れ」と出し、運用者が指名し直す。運用者の組織の一覧の管理者の状態は、結ばれた管理者がおらず、結ばれていない管理者の行がどれも期限の過ぎた待つ行なら `expired`、期限内の待つ行か結ばれていない GitHub の指名が1つでもあれば `pending` とする。

人数（`organizations` の「人数」）の数え方: `sub` の行は `(login_provider, login_subject)`、待つ行は `(login_provider, login_email)` で1人。すでに所属している人をメールアドレスで招待すると、結ぶまでの間だけ2人に数える（結んだときに取り消す）。

### allocations

メンバーの月ごとの配分の履歴。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| workspace_id | TEXT | PK、FK workspaces | |
| user_id | TEXT | PK、FK users | |
| effective_month | TEXT | PK | |
| percent | INTEGER | NOT NULL、0〜100、`percent % 5 = 0` | |
| set_by | TEXT | NOT NULL、FK users | |
| created_at | TEXT | NOT NULL | |

- 行がなければ配分は未設定。その月に所属しているワークスペースが1つだけなら 100% とみなす。この判定は保存せず読むときに行う。
- 索引: `(user_id, effective_month)`。本人の配分の合計に使う。`user_id` の外部キーの検査にも使う。
- 索引: `(set_by)`。外部キーの検査。

## ワークスペースの定義

### board_columns

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | PK | |
| workspace_id | TEXT | NOT NULL、FK workspaces | |
| name | TEXT | | リーダーが付けた名前。完了の列は空で、名前は辞書の `done` から出す |
| is_done | INTEGER | NOT NULL、既定 0 | 完了の列 |
| position | TEXT | NOT NULL | |
| wip_limit | INTEGER | 1〜99、完了の列は空 | 列の上限（仕掛かりの数の目安）。空は上限なし |
| deleted_at | TEXT | | |
| created_at、updated_at | TEXT | NOT NULL | |

- 一意: `(workspace_id) WHERE is_done = 1`。完了の列はワークスペースに1つ。
- 索引: `(workspace_id, position) WHERE deleted_at IS NULL`。`detail_fields`、`categories`、`repositories` も同じ索引で一覧を引く。
- 索引（外部キーの検査）: `(workspace_id, deleted_at, position)`。
- `CHECK (is_done = 1 OR name IS NOT NULL)`。
- `CHECK (wip_limit IS NULL OR (wip_limit BETWEEN 1 AND 99 AND is_done = 0))`。完了の列は溜まるのが正しい状態なので、上限を付けない。
- 完了の列を末尾に置くことは、読むときに `ORDER BY is_done, position` で守る。完了の列の `position` は使わない。
- 削除は論理削除にする。変更の履歴と完了の記録が列を指すため。最後に残った完了以外の列と完了の列を削除できないことは、アプリが検査する。
- 操作は `column-list`（`member`、読み取り）、`column-create`、`column-update`（`name` と `wip_limit`）、`column-move`、`column-delete` で、後ろの4つは `leader`（管理者を含む）の書き込み（`src/shared/operations/column/`、処理は `src/server/operations/column.ts`）。一覧は削除していない列を `ORDER BY is_done, position, id` で返し（完了の列は最後で `name` は空。閉じたワークスペースでも読める）、各列に `task_count`（削除すると移り先へ移る、進行中と先のスプリントの未完了のタスクの数。完了の列は 0）を添える。画面（スプリントの画面の列の並びと設定）は完了の列の名前を辞書から出す。
  - `name` は前後の空白を除いて 1〜30 字（`workspaces.name` と同じ字数の数え方と断る文字。上限は `src/shared/column.ts` の `COLUMN_NAME_MAX_LENGTH`）。同じワークスペースの削除していない完了以外の列と同じ名前は 409（`conflict`、理由は `duplicate_name`。前後の空白を除いた後の完全一致で比べ、大文字と小文字、全角と半角は別の名前とみなす）。削除していない完了以外の列が 12 件（`COLUMNS_PER_WORKSPACE`）あれば足すのは 409（`conflict`、理由は `limit`）。理由の一覧は `src/shared/operations/column/column.ts` の `columnConflictReasons`（`duplicate_name`、`limit`、`last_column`、`done_column`、`target_required`、`target_invalid`、`changed`）。どちらも書く文の条件（足すのは `INSERT ... SELECT ... WHERE NOT EXISTS (同じ名前) AND (数) < 12`、名前の変更は同じ名前が無いことと読んだ名前のままであることを条件にした `UPDATE`）で守り、同時に足しても重複を作らず上限を超えない。足す位置は完了以外の列の末尾。
  - 上限（`wip_limit`）は `column-update` の省ける欄で受ける（`name` と `wip_limit` はどちらも省けるが、どちらも無ければ 400 の `invalid_input`）。1〜99 の整数で、`null` は上限を外す（`src/shared/column.ts` の `COLUMN_WIP_LIMIT_MIN`、`COLUMN_WIP_LIMIT_MAX`）。上限は目安で、超えてもタスクの移動（`task-column-move`）と追加は止めない（止めると、取り込みの同期（#911）で列が決まるタスクを置けなくなる）。画面（ボードの列の見出し）が件数を「件数 / 上限」で出し、超えたら警告の色にする。`UPDATE` の `SET` には送られた欄だけを入れる（名前だけの変更が、読んだ後にほかの要求が決めた上限を古い値で書き戻さないため）。上限だけの変更は名前を条件にせず、同時に決めたら後に書いた値が残る。上限の変更は変更の履歴に残さない（並べ替えと同じく、列の見た目の設定のため）。`column-list` と `sprint-board` の列に `wip_limit` を返す（完了の列は常に `null`）。
  - 完了の列は、足す、名前を直す、上限を決める、並べ替える、並べ替えの直前に指す対象に入らない。読む文も書く文も `is_done = 0` で絞るので、完了の列を指すと、無い列（別の組織、別のワークスペース、削除済みを含む）と同じ 404 になる。並べ替え（`column-move`）は `categories` の並べ替えと同じ決まり（`after_column_id`。`null` は先頭、省くと末尾、自分自身は 400 の `invalid_input`、同じ値の振り直しも同じ）で、完了の列は並びに入らない。並べ替えは `change_logs` に残さない。
  - 変更の履歴は `entity_type = 'workspace'`、`entity_id` はワークスペースの ID、`action = 'update'`（組織の変更の履歴の画面が出す `create`、`close`、`reopen` にしない）で、列の追加は `{"column": [null, {id, name}]}`、名前の変更は `{"column": [{id, name: 前}, {id, name: 後}]}`、削除は `{"column": [{id, name}, null]}`（タスクを移したときは `"target_column": [null, {id, name}]` も）。同じ `batch()` の中で、変えた文が行を書いたときだけ入れる（`previousStatementChanged`）。
  - 削除（`column-delete`）の入力は `column_id` と省ける `target_column_id`。完了の列は 409（`done_column`）、完了以外で最後の1つは 409（`last_column`）、移すタスクがあるのに `target_column_id` が無ければ 409（`target_required`）、移し先が削除する列自身か完了の列なら 409（`target_invalid`）、削除する列と移し先が無ければ（別の組織、別のワークスペース、削除済みを含む）404。移すのは、進行中と先のスプリント（削除していない `planned` と `active`）の、削除していない未完了のタスクで、移し先の列のそのスプリントでの末尾へ、元の列の中の順（`column_position`、`id`）を保って置く。終了したスプリントのカードは変えず、削除した列を指したまま残る（終了したスプリントの中身は変えない。終了したスプリントのカードを読む画面と操作は今無い。読むようになったら、削除した列も名前を出す）。移したタスクごとに `change_logs`（`entity_type = 'task'`、`action = 'update'`、`{"column": [{id, name}, {id, name}]}`。`task-column-move` と同じ形）を書く。書き方は「書き込みの単位」の「列の削除」。
  - 取り込み元の状態から列への対応（`connection_status_mappings`）は、列の削除と同じ `batch()` で、その列を指す行を消す（履歴の行があるときだけ動く文。その状態は先頭の列に置く扱いになる）。タスクの移動の文を最後に置くので、移した件数は最後の文の `changes` から読む。

### detail_fields

タスクの詳細の決まった欄の定義。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | PK | |
| workspace_id | TEXT | NOT NULL、FK workspaces | |
| name | TEXT | NOT NULL | |
| position | TEXT | NOT NULL | |
| deleted_at | TEXT | | |
| created_at、updated_at | TEXT | NOT NULL | |

- 索引（外部キーの検査）: `(workspace_id, deleted_at, position)`。

ワークスペースを作るときに、「受け入れ基準」の1行を入れる。

- 削除は論理削除にする。削除した欄の値の行（`task_field_values`）は残すが、削除した欄は引き出しに出さない。復活の操作と、削除した欄の値を見る画面は持たない。
- 操作は `detail-field-create`、`detail-field-update`（`name`）、`detail-field-move`、`detail-field-delete` で、どれも `leader`（管理者を含む）の書き込み。一覧は `detail-field-list`（`member`、読み取り。削除していない欄を `position, id` の順に `{ id, name }` で返す。閉じたワークスペースでも読める）で読む。区分とリポジトリの操作と同じ決まりを、同じ処理（`src/server/operations/definition.ts` の `DefinitionSpec`）で動かす。
  - `name` は `workspaces.name` と同じ決まり（前後の空白を除いて 1〜50 字）。同じワークスペースの削除していない同じ名前は 409（`conflict`、理由は `duplicate_name`）、削除していない欄が 10 件（`DETAIL_FIELDS_PER_WORKSPACE`）あれば足すのは 409（`conflict`、理由は `limit`）。理由の一覧は区分と同じ `definitionConflictReasons`。どちらも書く文の条件（足すのは `INSERT ... SELECT ... WHERE NOT EXISTS (同じ名前) AND (数) < 10`、名前の変更は同じ名前が無いことと読んだ名前のままであることを条件にした `UPDATE`）で守り、同時に足しても重複を作らず上限を超えない。足す位置は末尾。名前を直しても値の行は欄の ID に結んであるので残る。
  - 並べ替え（`detail-field-move`）は `categories` の並べ替えと同じ決まり（`after_field_id`。null は先頭、省くと末尾、自分自身は 400 の `invalid_input`、同じ値の振り直しも同じ）。並べ替えは `change_logs` に残さない。
  - 作成、変更、削除は `change_logs`（`entity_type = 'detail_field'`。作成は `create`、変更は `update` で変えた列だけ、削除は `delete` で `{"deleted_at": [null, 日時]}`）に残す。削除は、定義の削除と履歴の2文だけを1つの `batch()` に並べる（振っていた先を戻す文は無い）。閉じたワークスペースへの書き込みは 409（`workspace_closed`）。無い欄（削除済み、別のワークスペース、別の組織を含む）は 404。

### delegatees

自分用の組織の依頼先の名簿。組織直下に置き、組織のどのワークスペースからも選べる。担当の `users` とは別の表で、ログインは持たない。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | PK | |
| organization_id | TEXT | NOT NULL、FK organizations | |
| name | TEXT | NOT NULL | 前後の空白を除いて 1〜50 字 |
| deleted_at | TEXT | | 論理削除 |
| created_at、updated_at | TEXT | NOT NULL | |

- 組織の物理削除のために `(organization_id)`、一覧のために `(organization_id, name) WHERE deleted_at IS NULL` の索引を持つ。`delegatee-list`（`organization`、読み取り）は、削除していない行を名前、ID の順に返す。チーム用の組織でも読み取りは断らない。
- `delegatee-create`、`delegatee-update`（名前）、`delegatee-delete` は管理者の書き込み。名簿と `task-delegate` の書き込みの先頭に共通の検査を置き、チーム用では何も読み書きせず 409（`conflict`、`details.reason = 'team_organization'`）で断る。
- 名前は区分と同じ正規化と比較にする。同じ組織の削除していない行どうしの同名は 409（`conflict`、`details.reason = 'duplicate_name'`）。一意の索引ではなく、作成と変更の文の `NOT EXISTS` で同時の書き込みにも守る。削除した名前は足し直せる。
- 削除は論理削除。閉じたワークスペースと削除済みのタスクも含め、組織の未完了のタスクの `delegatee_id` を空にする。完了したタスクは参照を残し、`task-detail` は削除後も名前を返す。完了を戻すときは、削除済みの依頼先だけを同じ更新で外し、完了を戻した履歴にも依頼先の解除を残す。有効な依頼先は保持する。戻す直前に名簿が削除された場合は変更競合で断り、読み直してから戻す。名前の写しは持たない。
- 作成、変更、削除は、区分と同じ形の `change_logs`（`entity_type = 'delegatee'`）を同じ `batch()` で残す。別組織、削除済み、存在しない依頼先の ID はすべて 404。
- 削除していない依頼先は組織ごとに50人まで。区分と同じ上限にそろえ、`INSERT ... SELECT` の件数条件で並行登録も止める。超えたら 409（`conflict`、`details.reason = 'limit'`）。一覧も名前順で最大50人を返す。

### categories

区分の定義。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | PK | |
| workspace_id | TEXT | NOT NULL、FK workspaces | |
| name | TEXT | NOT NULL | |
| is_billed_monthly | INTEGER | NOT NULL、既定 0 | 月ごとに計上する |
| position | TEXT | NOT NULL | |
| deleted_at | TEXT | | |
| created_at、updated_at | TEXT | NOT NULL | |

- 索引（外部キーの検査）: `(workspace_id, deleted_at, position)`。

- 削除は論理削除にする。完了の記録と変更の履歴が指したまま残り、集計では元の名前で出す。
- 削除したら、その区分を振っていたエピック、ストーリー、タスクの `category_id` を空にして区分なしに戻す。削除と同じバッチで書く。
- 操作は `category-create`、`category-update`（`name`、`is_billed_monthly`）、`category-move`、`category-delete` で、どれも `leader`（管理者を含む）の書き込み。一覧は `category-repository-list`（`member`、読み取り。区分とリポジトリを `position, id` の順に返す。閉じたワークスペースでも読める）で読む。リポジトリの操作（`repository-create`、`repository-update`、`repository-move`、`repository-delete`）も同じ決まりで、欄は `name` だけ。入る先との結び付け（`provider`、`source_container_id`）は #67 で足す。
  - `name` は `workspaces.name` と同じ決まり（前後の空白を除いて 1〜50 字）。同じワークスペースの削除していない同じ名前は 409（`conflict`、理由は `duplicate_name`。前後の空白を除いた後の完全一致で比べ、大文字と小文字、全角と半角は別の名前とみなす）、削除していない行が 50 件あれば足すのは 409（`conflict`、理由は `limit`）。理由の一覧は `src/shared/operations/definition/definition.ts` の `definitionConflictReasons`。どちらも書く文の条件（足すのは `INSERT ... SELECT ... WHERE NOT EXISTS (同じ名前) AND (数) < 50`、名前の変更は同じ名前が無いことと読んだ名前のままであることを条件にした `UPDATE`）で守り、同時に足しても重複を作らない。足す位置は末尾。
  - 変更は `story-update` と同じく、送った欄のうち今の値と違うものだけを、読んだ値のままなら、という条件つきで書く。`is_billed_monthly` を切り替えても、すでにある完了の記録の `billing_month` は変えない。
  - 並べ替え（`category-move`、`repository-move`）は、`tasks` の「並べ替えと親の移動」と同じ決まり（`after_category_id`、`after_repository_id`。null は先頭、省くと末尾。同じ値の振り直しも同じ）で、親は無い。並べ替えは `change_logs` に残さない。
  - 削除は論理削除で、振っていた行（区分はエピック、ストーリー、タスクの削除していない行、リポジトリはタスクの削除していない行）の `category_id`、`repository_id` を空にし、空にした行ごとに `change_logs`（`entity_type` はその行の種類、`action = 'update'`、`{"category": [{id, name}, null]}` か `{"repository": [{id, name}, null]}`）を、削除と同じ `batch()`（1つのトランザクション）で書く。並べる文は、定義の削除、表ごとに1文の履歴（`INSERT INTO change_logs ... SELECT ... FROM <表> WHERE workspace_id = ? AND <列> = ? AND deleted_at IS NULL` に、自分の削除が通った定義の行（`deleted_at` が自分の時刻）を結んだもの。区分の名前は定義の行から取り、`json_object` で組む）、表ごとに1文の戻す `UPDATE`（同じ条件）で、履歴を戻す文より前に置く。振っていた行の数によらず文の数は決まっている。履歴の `id` は行ごとに SQL の中で UUIDv7 の形に作る（先頭の48ビットは `created_at` と同じアプリの時刻、残りは `randomblob`。`src/server/db/uuid-sql.ts`）。削除した後は、振る書き込みが削除していない行だけを条件にするので、新しく振られない。完了の記録（`completions.category_id` と `billing_month`）は変えない。
  - 作成、変更、削除は `change_logs`（`entity_type` は `category`、`repository`。作成は `create`、変更は `update` で変えた列だけ、削除は `delete` で `{"deleted_at": [null, 日時]}`）に残す。閉じたワークスペースへの書き込みは 409（`workspace_closed`）。無い行（削除済み、別のワークスペース、別の組織を含む）は 404。
- エピック、ストーリー、タスクに振るとき（作成と変更）は、同じワークスペースの削除していない区分とリポジトリだけを、読む文と書く文の条件（`EXISTS`）の両方で受け、無ければ 404。区分は親のないもの（エピック、親のないストーリーとタスク）にだけ振れ、親のあるものへ送ると 409（`conflict`、理由は `has_parent`。`categoryConflictReasons`）。

### repositories

タスクに振るリポジトリの定義。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | PK | |
| workspace_id | TEXT | NOT NULL、FK workspaces | |
| name | TEXT | NOT NULL | リーダーが付けた名前 |
| provider | TEXT | | 結んだ入る先の取り込み元の種類。`task_sources.provider` と同じ値 |
| source_container_id | TEXT | | 結んだ入る先の ID。`task_sources.source_container_id` と同じ値 |
| source_container_name | TEXT | | 結んだときの入る先の表示名 |
| position | TEXT | NOT NULL | |
| deleted_at | TEXT | | |
| created_at、updated_at | TEXT | NOT NULL | |

- `CHECK ((provider IS NULL) = (source_container_id IS NULL) AND (provider IS NULL) = (source_container_name IS NULL))`。入る先は結ばないか、3つの列をそろえて結ぶ。
- 一意: `(workspace_id, provider, source_container_id) WHERE deleted_at IS NULL AND provider IS NOT NULL`。同じ入る先を2つのリポジトリに結ばない。
- 索引（外部キーの検査）: `(workspace_id, deleted_at, position)`。
- 入る先は取り込み元の種類を問わず結べる。どの入る先を結ぶかは、リーダーが接続の取り込む範囲の一覧から選ぶ。
- 削除は論理削除にする。変更の履歴が指したまま残る。削除したら、振っていたタスクの `repository_id` を空にする。削除と同じバッチで書く。
- 操作の決まりは `categories` と同じ。

## 接続

### connections

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | PK | |
| workspace_id | TEXT | NOT NULL、FK workspaces | |
| owner_user_id | TEXT | NOT NULL、FK users | 登録したメンバー |
| provider | TEXT | NOT NULL | 取り込み元の種類（初版は `backlog` と `github`）。値は取り込み元の型の一覧でアプリが検証する |
| name | TEXT | NOT NULL | 本人が付けた表示名 |
| status | TEXT | NOT NULL、`active`、`error`、`stopped` | |
| stopped_reason | TEXT | `auth_failed`、`owner`、`leader`、`member_left`、`workspace_closed`、`user_disabled` | 停止の理由。`status = 'stopped'` のときは必ず入り、ほかは空（`CHECK`）。書くのは `auth_failed`（同期の認証失敗）、`member_left`、`user_disabled`（離脱と無効化）、`owner`（本人が止めた）、`leader`（リーダーか管理者が止めた。`connection-stop`）。`workspace_closed` は使わない（閉じたワークスペースは接続の行を書き換えず、同期で飛ばす。「ワークスペース」の節）。値は `CHECK` に残るが、どこからも書かない（`CHECK` を縮めるのは、使わなくなった版を出した後の別の PR） |
| scope_mode | TEXT | NOT NULL、`include` か `exclude`、既定 `include` | 対象を挙げるか、除外を挙げるか |
| ignore_source_due | INTEGER | NOT NULL、既定 0 | 取り込み元の期限を無視する |
| ignore_source_due_generation | INTEGER | NOT NULL、既定 0 | 次の同期が全部を読む印（`last_success_at` と `sync_state_json` の空）を置く保存、つまり `ignore_source_due` の値を変える保存と範囲の保存のたびに 1 ずつ進む世代（名前は前者だけの頃のまま。改名は縮める変更なので別の PR）。同期は読んだ世代を覚え、終わりの書き込みで今の世代と違えば、保存が置いた印を上書きしない |
| settings_json | TEXT | NOT NULL、既定 `'{}'`、`json_valid` | 取り込み元に固有の設定。Backlog のスペースのドメインとユーザー ID、GitHub の PAT を発行したユーザーの ID（担当分の判定に使う「自分」）と PAT の持ち主（ユーザーか組織。範囲の候補を出す先）など。型が検証する |
| credential_ciphertext | TEXT | | 暗号化した認証情報。退会で消す |
| credential_key_version | INTEGER | | 暗号化に使った鍵の版 |
| credential_last4 | TEXT | | 画面に出す末尾4文字 |
| sync_state_json | TEXT | NOT NULL、既定 `'{}'`、`json_valid` | 続きが無ければ `{}`。版2は `version: 2`、`position: {scope, cursor, phase, after, targetId?, targetRevision?}`、認証情報の指紋 `credential`、現在の候補頁 `scopeBatch: {candidates, next}`、候補取得位置 `candidateCursor`、通常項目（Issue/PR）だけを走査する `itemsOnly`、保留したレビューの位置・候補頁 `reviewRetry`、発見の走査を終えた後の「取り込み済みの項目を不変の ID で取りに行く段」の続き `known: {after}` を持つ。phase は items / reviews / targets、after は照合済みの最後の task_id。`known.after` は最後に取りに行った取り込み済みの項目の task_id。発見の走査の続きではないので、`known` だけがあっても進行中の同期には数えず（次の同期は差分の起点から発見の走査を先にやり直し）、残りの予算で `known.after` より後の項目から取る（全件を取り終えたら `{}` に戻す）。通常項目（Issue/PR）だけの途中保存・完走では、レビューの失敗の記録と最後の成功日時を更新しない。認証情報の指紋が無い旧形式と版が違う形式は破棄する。旧版が読む root の resume は書かず、旧版へのコードの戻しでは Issue 走査を安全に先頭から再開する。前回成功した時点は last_success_at が持つ。差分で取るため、進行中の同期の差分の起点 `since` と始めた時刻 `startedAt` も持つ（同期の始めに決め、続きの間は変えない。`since` が無ければ全部を読む。全部を読み終えたとき `last_success_at` に `startedAt` を書く）。認証情報の指紋が合わず捨てた続きの後も全部を読む |
| reconcile_state_json | TEXT | NOT NULL、既定 `'{}'`、`json_valid` | 1日1回の照合の続きの位置。進行中は `{after, startedAt}`（`after` は最後に確かめた項目の task_id、`startedAt` はその回の照合を始めた日時）、無ければ `{}`。照合は、`last_reconciled_at` から1日たつか進行中のとき、発見の走査の前に、1回の同期で最大20項目まで確かめる（取り込み済みの項目を不変の ID で取りに行く段と同じ項目、同じ取得口 `fetchKnownItem`）。上限か時間に達するか、取り込み元の障害（権限、5xx、届かない）が3件続くと、位置を保存して止め、次の同期で続きから確かめる。位置は同期の結果（`sync_state_json`）とは別の文で書き、発見の走査が失敗した回（PAT で読めなくなったリポジトリ）でも残す。認証の失敗は接続を止め、その項目では印を動かさない（それまでに取れなかった・取れた項目の書き込みは残る）。照合の想定外の失敗は、失敗した項目を飛ばして位置を進め、例外の種別だけをログに出して打ち切り、発見の走査へ進む。項目を確かめられなかった同期では、取り込み済みの項目を取りに行く段を飛ばさない。印が付いた項目は、値が変わらなくても通常の同期が読めたときに印を外す。照合が項目を確かめた同期では、取り込み済みの項目を取りに行く段は飛ばし、その段の続きは消さずに持ち越す |
| last_success_at | TEXT | | |
| last_reconciled_at | TEXT | | 最後に終えた照合を始めた日時。1日たつと次の照合を始める。認証情報の更新、削除、離脱で空に戻し、次の同期で照合し直す |
| last_error_message | TEXT | | |
| last_error_at | TEXT | | |
| consecutive_failures | INTEGER | NOT NULL、既定 0 | |
| last_manual_sync_at | TEXT | | 手動の同期の受付を5分に1回に抑える |
| deleted_at | TEXT | | |
| created_at、updated_at | TEXT | NOT NULL | |

- `CHECK`: `credential_ciphertext`、`credential_key_version`、`credential_last4` は3つとも空か3つとも入る。`deleted_at` が入っていれば認証情報は空。
- 索引: `(workspace_id) WHERE deleted_at IS NULL`、`(owner_user_id)`。`owner_user_id` は外部キーの検査にも使うので、部分索引にしない。
- 索引（外部キーの検査）: `(workspace_id, deleted_at)`。
- 定期処理は停止していない組織を ID 順に巡る。組織ごとに閉鎖・削除されていないワークスペースの接続を `status IN ('active', 'error') AND deleted_at IS NULL` で絞る。登録者が有効でワークスペースに所属している接続のうち、範囲を指定した `include` と、すべての `exclude` を対象にする。`last_success_at` が空の接続を先に、残りを古い順に処理する。同じ値なら接続の ID 順にする。
- 1回に10接続、50組織、60秒を上限にする。開始した頁の処理と続きの保存は終えてから止める。巡回の開始時刻と処理位置は R2 の `system/sync-imports-cursor` に保存し、次の回で残りを処理する。巡回の開始後に作られた組織・接続と、その巡回中に同期に成功した接続は次の巡回で選ぶ。接続の中で頁の上限に達したときは、既存の `sync_state_json` から次の同期を続ける。
- 同期を始める前に組織の停止状態を確かめ直す。すでに始まった接続の同期は完了することがある。認証の失敗では接続を停止する。ほかの失敗はエラーにして、残りの接続や組織の処理を続ける。上限で未処理の接続が残った場合はそちらを先に巡り、一巡した次の回からエラーの接続も再試行する。
- 削除は論理削除にする。取り込んだタスクが `task_sources.connection_id` で指すため。削除したら認証情報の列を消す。
- 作成と削除を繰り返すと、論理削除の行と履歴は増える。`CONNECTIONS_PER_MEMBER_MAX` は削除していない行だけを数え、作成には 10 回 / 600 秒の上限がある。削除した行を数える、ワークスペースあたりの上限、定期処理での削除は、実害が出るまで入れない（#1634 で見送りと決めた）。
- 停止と削除の操作は `connection-stop` と `connection-delete`（どちらも `member`）。登録した本人と、そのワークスペースのリーダー、管理者だけが対象にできる（ほかは 403。別のワークスペース、別の組織、削除済みは 404）。停止は `status = 'stopped'` と理由（本人は `owner`、リーダーと管理者は `leader`）を書く。本人が認証情報で再開できる理由（`auth_failed`、`member_left`、`user_disabled`）で止まっている接続も、止めると理由を `owner` か `leader` に書き換え、再開しない停止にする。それ以外の理由で止まっている接続は理由を書き換えない。削除は `deleted_at` を入れ、認証情報の3列、`sync_state_json`、`reconcile_state_json`、`last_success_at` を消す（範囲と取り込み済みのタスクは残す）。どちらも閉じたワークスペースでは 409 の `workspace_closed`（止まっている接続の停止も同じ。開いていれば何もせず 200）。停止と削除が同時に走り、停止が接続を読んだ後に削除が先に入ったときの停止は、削除済みと同じ 404（停止の履歴は書かない）。リーダーと管理者に開くのは停止と削除だけで、範囲の保存（`connection-scopes-save`）と認証情報の更新は本人のまま。
- 登録者がワークスペースを抜けると、そのワークスペースのその人の接続を `member_left` で止め、ユーザーを無効にすると、その人のすべての接続を `user_disabled` で止めて認証情報の列を消す（「書き込みの単位」のメンバーの離脱とユーザーの無効化）。既に止まった接続の理由は書き換えない。
- 範囲の候補（`connection-scope-candidates`）と範囲の保存（`connection-scopes-save`）は、持ち主が去って止めた接続では、保存した認証情報を復号せず、取り込み元にも問い合わせずに 409 の `connection_stopped` で断る。断るのは、`member_left`、`user_disabled` で止めた接続（書かれない `workspace_closed` の行があっても同じに見る）と、本人かリーダーが止めた（`owner`、`leader`）接続（止めた接続では保存した認証情報を使わせない。`member_left` を `leader` に書き換えた接続も同じ）と、止まった接続の持ち主が今そのワークスペースのメンバーでないとき（離脱と無効化は既に止まった接続の理由を書き換えないので、先に `auth_failed` などで止まった接続は理由だけでは分からない）。保存は候補を取っている間に止まった接続にも書かない。持ち主が所属している `auth_failed` の接続と、動いている接続（メンバーでない管理者の接続も）は範囲を選び直せる。`workspace_closed` で止める処理は今は無い（閉じたワークスペースの保存は `workspace_closed` の 409 で先に断る）。
- `credential_*` と `sync_state_json` は API で返さない。返すのは `credential_last4` まで。
- 鍵の入れ替えは `credential_key_version` が現行（シークレットの最大の版）より小さい行を選び、組織ごとに復号して現行の鍵で暗号化し直す。毎時 0 分の定期処理（`0 * * * *`、`src/server/scheduled/rotate-credential-keys.ts`）が1回に200件・200組織・20秒まで書き直し、位置と巡回の終わり、飛ばした行と競合の持ち越し（`pending`）を R2 の `system/rotate-credential-keys-cursor` に残す（飛ばした行が残る間は巡回を終えた印を付けず、毎時の回が巡る）。書き直しの `UPDATE` は、読んだ暗号文と版のままの行だけに当たる（同じ間に更新された接続は上書きしない）。`sync_state_json` の `credential`（認証情報の指紋）が書き直し前の指紋と同じなら新しい指紋に写し、同期の続きの位置を保つ。`updated_at` と変更の履歴は動かさない。復号できない行は書き換えず、件数だけをログに出す。手順は `docs/operations.md` の「鍵の入れ替え」。
- `connection-update` は開いているワークスペースの、削除していない本人の接続の表示名を更新する。見つからない接続（別の組織、別のワークスペース、削除済みを含む）は 404、他人の接続は 403。認証情報を送ったときは、取り込み元で確かめて最新の鍵の版で暗号化し、末尾4文字と、同期・照合の続きの位置（`{}`）を更新する。
- 認証情報の更新時に `stopped_reason` が `auth_failed`、`member_left`、`user_disabled` のいずれかで、持ち主が今もそのワークスペースのメンバーなら、`status = 'active'` に戻し、停止理由、直近のエラーとその日時、連続失敗回数を空（回数は 0）にする（`user_disabled` は認証情報が消えているので、新しい認証情報が要る）。メンバーでない管理者（ワークスペースを抜けた管理者を含む）の更新では、認証情報だけを書き換えて停止のまま残す（同期は所属している持ち主の接続しか選ばないので、所属し直しただけでは自動で再開しない）。`owner`、`leader`、`workspace_closed`（書かれない）の停止は、認証情報を更新しても戻さない。範囲の行は止めても消していないので、再開の後は前の範囲で取り込みが始まる。最後に成功した日時は（再開の有無に関わらず）空にして次の同期で全部を読み、手動同期の受付日時は保持する。履歴と接続は同じバッチで書き、履歴には表示名の変更と認証情報を更新した印を残し、再開したときは `status` と `stopped_reason` の前後（`[前, 後]`）も足す。

### connection_scopes

取り込む範囲。`scope_mode` が `include` なら対象、`exclude` なら除外の一覧になる。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| connection_id | TEXT | PK、FK connections | |
| scope_kind | TEXT | PK | 範囲の種類（初版は `backlog_project`、`github_repo`）。取り込み元の型が定義し、アプリが検証する |
| source_id | TEXT | PK | 取り込み元の ID |
| source_name | TEXT | NOT NULL | 選んだときの表示名 |

`include` で行がなければ取り込まない。登録した直後はこの状態。

### connection_status_mappings

取り込み元の状態から列への対応。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| connection_id | TEXT | PK、FK connections | |
| source_status | TEXT | PK | 取り込み元の状態名 |
| column_id | TEXT | NOT NULL、FK board_columns | 完了の列は選べない（アプリが検査） |

列を削除したら、その列を指す行を消す（列の削除と同じ `batch()`）。索引: `(column_id)`（列の削除が対応を外す文と、外部キーの検査のため）。

- 対応は接続と状態名の組で持つ。同じ名前の状態は、取り込み元のプロジェクトやリポジトリをまたいで同じ列に置く。対応の無い状態は先頭の列に置く。
- 書くのは `connection-mapping-save`（`member`、登録した本人だけ）。接続の対応を全部置き換え、同じ入力で `connections.ignore_source_due` も書く。選べる列は、ワークスペースの削除していない、完了でない列だけ（完了の列と、無い列、別のワークスペースの列は 400。`details` の `code` は `column_done`、`column_unknown`）。入力は 50 件まで（同じ状態名は後の指定を採る）。
- 画面に出す選べる状態名（`connection-list` の `source_statuses`）は、その接続で取り込んだ項目の `task_sources.source_status` の重複を除いたものと、保存済みの対応の状態名を合わせたもの。取り込み元の型は状態の一覧を持たない。
- 使うのはスプリントに入れるとき（`sprint-task-add`）だけ。取り込んだタスクは、取り込み元の状態に対応する列（削除していない、完了でない列）に置き、対応が無いか対応先が消えていれば先頭の列に置く。列は、スプリントに入れた後の同期では動かさない（人が動かした列を同期で書き換えない）。

## 計画と作業

### epics

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | PK | |
| workspace_id | TEXT | NOT NULL、FK workspaces | |
| issue_number | INTEGER | NULL 可、正の整数 | 課題 ID の連番。接頭辞が未設定なら空 |
| title | TEXT | NOT NULL | |
| body_md | TEXT | | エピックの説明 |
| category_id | TEXT | FK categories | 配下のストーリーとタスクが引き継ぐ |
| due_on | TEXT | | |
| start_on | TEXT | `CHECK (start_on IS date(start_on))` | 開始日（#1741。0050 で足した。既にある行は空）。期日と並べて持ち、ガントチャートのバーの始まりになる。空にできる。開始日と期日が両方あるときは、開始日が期日以前（アプリが検査。下の「開始日の決まり」） |
| link_url | TEXT | `CHECK (link_url LIKE 'http://%' OR link_url LIKE 'https://%')` | http と https だけ。`stories` と `tasks` の `link_url` も同じ CHECK を持つ |
| requester_user_id | TEXT | NOT NULL、FK users | 依頼主。作った人のまま変わらない（替える操作は #1435 で外した） |
| created_by | TEXT | NOT NULL、FK users | 作った人。削除の権限に使う |
| completed_at | TEXT | | クリアした日時 |
| completed_by | TEXT | FK users | |
| position | TEXT | NOT NULL | バックログの最上段での並び |
| deleted_at | TEXT | | |
| created_at、updated_at | TEXT | NOT NULL | |

- 使わなくなった列 `reward_tier`（クリア報酬。#1434 で外した）、`canceled_at`、`canceled_by`（中止。#1435 で外した）と、CHECK `completed_at IS NULL OR canceled_at IS NULL`、索引 `epics_canceled_by` は、`migrations/0053_drop_epics_unused_columns.sql` で表を作り直して消した（#1776）。
- 索引: `(workspace_id, position) WHERE deleted_at IS NULL`。
- 索引（外部キーの検査）: `(requester_user_id)`、`(created_by)`、`(completed_by) WHERE completed_by IS NOT NULL`。
- 索引（外部キーの検査）: `(workspace_id, deleted_at, position)`、`(category_id) WHERE category_id IS NOT NULL`。
- 作る操作（`epic-create`）は、`requester_user_id` と `created_by` を呼んだ人、`after_epic_id` で同じワークスペースのエピックの並びに `position` を振る。省くと末尾、null は先頭、ID はそのエピックの直後（並びには完了したエピックも含む）。依頼主は作った人のまま変わらない（替える操作 `epic-requester-update` と、中止とその取り消し `epic-cancel`、`epic-uncancel` は #1435 で外した）。クリアと取り消し（`epic-complete`、`epic-reopen`）は下の「エピックのクリアと取り消し」。削除（`epic-delete`）は下の「エピックとストーリーの削除」。欄の決まりは `stories` と同じで、`title` は前後の空白を除いて 1〜200 字、`body_md` は 1 万字まで（`stories.body_md` と同じ正規化。空は `NULL`）、`due_on`、`start_on`、`link_url` も同じ。変える操作（`epic-update`）は `story-update` と同じ書き方で、`title`、`body_md`、`due_on`、`start_on`、`link_url`、`category_id` のうち送られて今の値と違う欄だけを、読んだ値のままなら、という条件つきで書く（「書き込みの単位」の「エピックの変更」）。書き始める前の値（`expected`。`title`、`body_md`、`due_on`、`start_on`、`link_url` の欄ごとで任意。エピックの引き出しの自動保存が添える）が今の値と違えば、何も書かず 409（`conflict`、`details` は `{"reason": "stale", "current": {欄: 今の値}}`）で断り、添えない呼び出し（CLI、MCP）は後の保存が勝つ。履歴は、同じ人が5分以内に同じ1つの欄だけを直すと1行にまとまる（「続けて直した分のまとめ」）。履歴は `entity_type = 'epic'` で、作ったときは `create`、変えたときは `update`（`{"列名": [前, 後]}`）。作る操作と変える操作は区分（`category_id`）も受ける（`categories` の「エピック、ストーリー、タスクに振るとき」）。区分の履歴は `{"category": [前, 後]}`（値は `{id, name}` か null）。ダイアログを開くときの読み取り（`epic-get`）は、1件のタイトル、本文、期日、開始日、リンク、区分の ID と、区分の名前（`epic` の外の `category`。`{id, name}` で、区分が無いか削除されているか引けなければ `null`。`epic-detail` と同じ。読み取り専用で区分の一覧を読まない引き出しが名前を出すのに使う）、クリアした日時（`epic` の外の `completed_at`。クリアしていなければ `null`。削除の確認が、クリア済みで配下のあるエピックの「配下を親なしで残す」を最初から選べなくするために読む）と、呼んだ人が削除できるか（`can_delete`。作った人かリーダー（管理者を含む））、まとめて削除できるか（`can_delete_children`。下の「削除」の `delete` の判定）、配下の件数（`children`。削除していないストーリーと、その下の削除していないタスク。完了したものも含む）を返し（本文は `backlog-tree` に載せない）、無い（別の組織、別のワークスペース、削除済みを含む）ときは 404 で、閉じたワークスペースでも読める。
- 開始日の決まり（#1741。`epics`、`stories`、`tasks` で同じ）: `start_on` は暦に存在する日付（YYYY-MM-DD）で、空は `NULL`。作る操作（`epic-create`、`story-create`、`task-create`）と変える操作（`epic-update`、`story-update`、`task-update`）が `start_on` を受け、`expected` にも任意で添えられる。開始日と期日（`due_on`）が両方あるときは、開始日が期日以前でなければならない（同じ日でもよい）。比べるのは Banmen で振った `due_on` だけで、取り込み元の期限（`task_sources.source_due_on`）とは比べない（取り込み元の期限は同期で変わり、後から食い違っても書き込みを止められないため）。作る操作は、入力の2つの値を比べ、変える操作は、変えた後の値（送られない欄は読んだ値）を比べる。違えば何も書かず 400（`invalid_input`、`details` は `[{"path": "start_on", "code": "start_after_due", "message": ...}]`。期日だけを開始日より前に直したときも同じ）。閉じたワークスペースは 409（`workspace_closed`）が先。書く文は、開始日と期日のどちらかを書くとき、両方が読んだときの値のままであること（`start_on IS :読んだ値`、`due_on IS :読んだ値`）を条件にする（読んでから書くまでに、もう一方が変わって前後が逆になるのを防ぐ。変わっていたら何も書かず、読み直してやり直す）。履歴は `{"start_on": [前, 後]}`（作ったときは値があるときだけ `[null, 日付]`）で、続けて直した分のまとめの対象。読む操作（`task-detail`、`story-get`、`epic-get`、`epic-detail`、`backlog-tree` の3段の行）は `start_on` を返す。種類の変更（`task-convert`、`story-convert`、`epic-convert`）は期日と同じく開始日を先の行へ写し、先の作成の履歴にも `start_on` を残す。取り込み元の開始日は取り込まず、タスクの雛形に開始日のずれは無い。既にある行の開始日は空のまま、埋めない。
- エピックのクリアと取り消し。どちらも `member` の書き込みで、依頼主とリーダー（管理者を含む）だけ（足りなければ 403 の `forbidden`）。入力は `workspace_id`、`epic_id`。無いエピック（別の組織、別のワークスペース、削除済みを含む）は 404、閉じたワークスペースは 409（`workspace_closed`）。
  - クリア（`epic-complete`）の条件は、配下の削除していないストーリーが1件以上あり、すべて完了していること。未完了が残っていれば 409（`conflict`、`details.reason` は `open_stories`）、配下が1件も無ければ 409（`empty`。何も無いエピックを完了にしないため）、すでにクリアしていれば 409（`completed`。2つの画面から同時にクリアした後の方を含む）。配下のストーリーの下にタスクが残るかは見ない（ストーリーの完了が、配下のタスクの完了を条件にしているため）。クリア報酬は無く、経験値も付けない。出力は `epic_id` と `completed_at`（#1434 で `reward_xp` と `recipient_count` を外した）。画面はトーストで知らせ、演出は出さない。
  - クリアは、先に `epics` と配下の件数を読み、1回の `batch()` で `epics` の条件つきの `UPDATE`（`completed_at`、`completed_by`、`updated_at`。条件は `completed_at IS NULL`、依頼主かリーダーであること、配下のストーリーが1件以上で未完了が無いこと、閉じていないワークスペース）と、直前の文に結んだ `change_logs`（`entity_type = 'epic'`、`action = 'complete'`、`{"completed_at": [null, 日時], "completed_by": [null, {id, name}]}`）を書く。通らなかったら読み直して断る理由を決め、理由が無ければやり直す（3回まで。使い切ったら 409 の `changed`）。同時に2回クリアしても、片方の `UPDATE` が通らず履歴も入らない。
  - 取り消し（`epic-reopen`）は、`completed_at` と `completed_by` を空に戻す。`UPDATE` は読んだ `completed_at` のままであることを条件にし、履歴は `action = 'reopen'`（`{"completed_at": [前, null], "completed_by": [前, null]}`）。クリアしていなければ 409（`not_completed`）。もう一度クリアできる。
  - クリアしたエピックの下へのストーリーの移動も、そこからの移動も、`story-move` が 409（`parent_completed`）で断る。クリア済みのエピックを配下を残して削除する（`epic-delete` の `children: 'keep'`）ことも、409（`epic_finished`）で断る（`children: 'delete'` は通る）。どちらも、完了したストーリーが親なしになると、別のエピックの下へ移して同じストーリーでもう一度クリアできてしまうため。クリアした後にエピックを削除すると取り消せなくなる（ストーリーの完了と同じ扱い）。ストーリーの作成（`story-create`）は親のエピックを受け、クリアしたエピックの下へは 409（`parent_completed`）で断る。
- エピックの画面の読み取り（`epic-detail`）。`member` の読み取りで、入力は `workspace_id`、`epic_id`。1回の `batch()` で、エピック、配下のストーリー、ワークスペースの設定を読む。読む表はどれも組織の中の表で、`epics`、`stories`、`tasks` はワークスペースで絞る。無い（別の組織、別のワークスペース、削除済みを含む）ときは 404 で、閉じたワークスペースでも読める。返すもの:
  - エピックの欄（`id`、`title`、`body_md`、`due_on`、`start_on`、`link_url`、区分（同じワークスペースの削除していない区分の ID と名前。無ければ `null`）、`completed_at`）。中止の日時 `canceled_at` は返さない（中止を外した #1435 の後、前の版の画面のために1版だけ `null` で返していたものを #1438 で外した。列は 0053 で消した）。
  - 依頼主（`id`、`name`、`left`）。名前は組織で絞った `users` から読み、離脱済みでも出す。`left` は、そのワークスペースに今の所属（`memberships.left_at` が空の行）が無いこと（`task-detail` の担当の `left` と同じ判定）。
  - 配下のストーリー（`stories`）。削除していないものを `position`、`id` の順に、`id`、`title`、`completed_at`、`points_done`、`points_all` で返す。ポイントは `backlog-tree` と同じ数え方で、ストーリーの `points`（未見積もりは 0）。`points_done` は完了したストーリーだけ（#1933）。
  - `today` と `week_start`（ワークスペースのタイムゾーンの今日と週の始まり。期日の印を決める）。
  - `can_manage`: 呼んだ人が依頼主か、リーダー（管理者を含む）か。クリアと取り消しの口を出す側の値で、読み取りの権限には使わない。
  - 討伐隊（`party`）、クリア報酬の段階と額、`can_join`、`joined` は #1434 で、`can_change_requester` は #1435 で外した。
- クリア報酬の段階の変更（`epic-reward-update`）は #1434 で、依頼主の変更（`epic-requester-update`）は #1435 で外した。
- 並べ替え（`epic-move`）。`member` の書き込みで、入力は `workspace_id`、`epic_id`、直前に置くエピック `after_epic_id`（null は先頭、省くと末尾）。並べる範囲は、ワークスペースの削除していないエピックの全部（完了したものも含む。動かせ、その前後にも置ける）。エピックは親を持たないので、`position` だけを書き、`change_logs` は残さない。位置の作り方と同じ値の行の振り直しは `tasks` の「並べ替えと親の移動」と同じ（`src/server/operations/move-position.ts`）。移すエピックか直前のエピックが無い（削除済み、別のワークスペース、別の組織を含む）ときは 404、直前のエピックが移すエピック自身なら 400（`invalid_input`）、閉じたワークスペースは 409（`workspace_closed`）。書く文は、直前のエピックが読んだ値の位置にあることを条件にし、読んでから書くまでに並びが変わっていれば 409（`conflict`、理由は `changed`）。同じ値の行が上限を超えれば 409（`conflict`、理由は `ties`）。
- 削除（`epic-delete`）と、ストーリーの削除（`story-delete`）。どちらも `member` の書き込みで、入力は `workspace_id`、`epic_id` か `story_id`、配下の扱い `children`（`keep` か `delete`。必須）。論理削除で、完了とクリアの記録（`completed_at`、`completions`）は残す。完了したものも削除できる。ただしクリア済みのエピックを `children: 'keep'` で削除することは、削除していない配下のストーリーがあるとき 409（`epic_finished`）で断る（`epic-delete` の定義のコメントを参照。配下が無ければ通る。`children: 'delete'` は通る）。画面（`TreeDeleteDialog`）は、理由と「配下もまとめて削除する」を選ぶか先にクリアを取り消すことを案内する。削除できるのは作った人（`created_by`）とリーダー（管理者を含む。`task-delete` と同じ判定）で、ほかは 403（`forbidden`）。無い（別の組織、別のワークスペース、削除済みを含む）ときは権限より先に 404、閉じたワークスペースは 409（`workspace_closed`）。
  - `keep` は直接の子だけを親なしにする。エピックなら配下のストーリーの `epic_id` を空にし（その下のタスクはストーリーの下のまま）、ストーリーなら配下のタスクの `story_id` を空にする。動かす子は、移す先（親のないストーリー、親のないバックログのタスク。どちらも完了したものを含む）の末尾に、元の並び（`position`、`id` の順）のまま置く（値の作り方は「決まりごと」。移す先の最後の値は `ORDER BY position DESC LIMIT 1` で読む）。親から引き継いでいた区分を子に写し、削除の前後で集計の区分を変えない。エピックの削除ではストーリーへエピックの区分を、ストーリーの削除ではタスクへストーリーが引き継いでいた区分（親のエピックの区分、ストーリー自身の区分の順）を書く。どちらも同じワークスペースの削除していない区分だけを写し、写すものが無ければ子の区分は今の値のまま。
  - `delete` は木の下すべてを片付ける。エピックなら配下のストーリーと、その下のタスク、ストーリーなら配下のタスク（どちらも完了したものを含む）。手で作ったタスクとストーリーは論理削除し、取り込んだタスク（`is_imported = 1`。`task-delete` が 409 にするもの）は削除せずアーカイブへ移す（`tray = 'archive'`、`story_id`、`sprint_id`、`column_id`、`column_position` を空、`position` はアーカイブの末尾に、親のストーリーの並び、その中のタスクの並びの順）。リーダー（管理者を含む）でない人の `delete` は、削除していない配下（エピックなら配下のストーリーと、その下の手で作ったタスク、ストーリーなら手で作ったタスク。完了したものも含む）の `created_by` がすべて呼んだ人のときだけ通し、他の人の作ったものがあれば 403（`forbidden`、`details.reason` は `others_children`。`src/shared/operations/delete-children.ts`）。取り込んだタスクは `created_by` が空で、削除せずアーカイブへ移すだけ（アーカイブはメンバーなら誰でもできる）なので数えない。読んだ時点で判定し、書く文すべての条件にも「他の人の作った配下が無い」を入れる（読んでから書くまでに他の人の子が移されても止まる）。`get` の `can_delete_children` は、`can_delete` が真で、リーダーか管理者か、他の人の作った配下が無いとき真。
  - 履歴（`change_logs`）は、削除した根と、まとめて削除したストーリーとタスクに `action = 'delete'`（`{"deleted_at": [null, 日時]}`）。親なしにした子に `action = 'update'` の `{"epic": [{id, title}, null]}` か `{"story": [{id, title}, null]}`（`story-move`、`task-move` と同じ形）で、写して区分が変わった行は同じ履歴に `{"category": [前, 後]}`（値は `{id, name}` か null）を足す。アーカイブへ移したタスクは `action = 'update'` の `{"story": [{id, title}, null], "tray": ["backlog", "archive"]}`。書き方は「書き込みの単位」の「エピックとストーリーの削除」。

### stories

エピック直下または親なしのストーリー・バグ・タスクを、同じ表と並び順で管理する。`story-create` は任意の `issue_type` を受け、`story-create`、`story-get`、`story-update` と `backlog-tree` は行の種類を返す。作成の履歴は `entity_type = 'story'` のまま、`changes_json.issue_type` に `[null, 種類]` を記録する。受け入れ条件は `story` にだけ書ける。3種類ともサブタスクの親にでき、既存の種類変更の対象には `story` を使う。作成・移動 API の `story_id` はこの表の ID を受ける。同じワークスペースのサブタスクの ID を親として指定すると 409（`subtask_cannot_have_children`）。他のワークスペースや組織の ID は 404。旧版が書いた受け入れ条件は保存され、画面ではストーリーだけに欄を出す。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | PK | |
| workspace_id | TEXT | NOT NULL、FK workspaces | |
| issue_number | INTEGER | NULL 可、正の整数 | 課題 ID の連番。接頭辞が未設定なら空 |
| epic_id | TEXT | FK epics | 親。空なら親なし |
| issue_type | TEXT | NOT NULL、既定値 `story`、CHECK | `story`、`bug`、`task`。既存の行と種類を指定せず作った行は `story` |
| title | TEXT | NOT NULL | |
| acceptance_criteria_md | TEXT | | 受け入れ条件 |
| body_md | TEXT | | |
| category_id | TEXT | FK categories | 親なしのときだけ入る（アプリが検査） |
| due_on | TEXT | | |
| start_on | TEXT | `CHECK (start_on IS date(start_on))` | 開始日。`epics.start_on` と同じ（0050） |
| link_url | TEXT | | |
| sprint_id | TEXT | FK sprints | 入っているスプリント（#1931 で足した。#1930）。空ならバックログ。配下のサブタスクの `tasks.sprint_id` は、同じ `batch()` で書く写しにし、ボード、今日やること、ガント、列の削除は `tasks.sprint_id` を読んだまま動く。入れる、外す、持ち越すのはストーリーの単位（#1932。`sprint_entries` の節） |
| points | INTEGER | `NULL` か 0、1、2、3、5、8、13 | ポイント（#1931 で足した）。空は未見積もり。#1933 から、ポイントはストーリーと親のないサブタスクが持ち、`story-update` で書く。完了したストーリーのポイントは直せない（409 の `conflict`、理由は `completed`） |
| estimate_minutes | INTEGER | `CHECK (estimate_minutes IS NULL OR (typeof(estimate_minutes) = 'integer' AND estimate_minutes BETWEEN 0 AND 100000))` | 見積もり時間（分。#1931 で足した）。上限の 100000 分は約 1,667 時間で、合計で桁あふれしないための保険。配下にサブタスクがあれば、読む側がサブタスクの見積もり時間の合計を使う（#1930 の決定）。書く操作は #1936 |
| plan_position | TEXT | | バックログとスプリントの塊の中の並び（#1931 で足した）。親のないサブタスクの `tasks.plan_position` と同じ尺度（分数の並び）で比べ、ストーリーと親のないサブタスクを1つの塊の中で自由に並べる。`position`（エピックの中の並び）とは別。空の行の扱いと書く操作は #1934 で決める |
| created_by | TEXT | NOT NULL、FK users | |
| completed_at | TEXT | | |
| completed_by | TEXT | FK users | |
| position | TEXT | NOT NULL | 親の中（親なしなら最上段）での並び |
| deleted_at | TEXT | | |
| created_at、updated_at | TEXT | NOT NULL | |

- 索引: `(workspace_id, epic_id, position) WHERE deleted_at IS NULL`。
- 索引（外部キーの検査）: `(created_by)`、`(completed_by) WHERE completed_by IS NOT NULL`。
- 索引（外部キーの検査）: `(workspace_id, epic_id, deleted_at, position)`、`(epic_id) WHERE epic_id IS NOT NULL`、`(category_id) WHERE category_id IS NOT NULL`。
- 索引（外部キーの検査）: `(sprint_id) WHERE sprint_id IS NOT NULL`（`stories_sprint_fk`。#1931）。塊の読み取りに使う索引は、読む操作を作るストーリー（#1932、#1934）で足す。
- 親を変えたら、新しい親の末尾の `position` を振る。
- 並べ替えと親の移動（`story-move`）は、`tasks` の「並べ替えと親の移動」と同じ決まりで、親は `epic_id`（null は親なし）、直前の行は `after_story_id`。違うのは次のとおり。移す先のエピックが無ければ（別の組織を含む）404、親を変えるとき、移す先のエピックも、今の親のエピックも、完了していれば（`epics.completed_at` が空でない）409（`conflict`、理由は `parent_completed`。親なしへ出す場合も同じ。完了済みのストーリーを出すと、クリア済みのエピックが空になり、同じストーリーで別のエピックをもう一度クリアできるため。書く文も今の親が終わっていないことを条件にする）。同じエピックの中の並べ替えは、エピックが完了していてもできる。完了したストーリーも動かせる。エピックの下へ移したら `category_id` を空にし、空にした区分は `tasks` と同じく履歴の `category` に残す。親が変わったときの履歴は `{"epic": [前, 後]}`（値は `{id, title}` か null）。
- `title` は `tasks.title` と同じ決まり（前後の空白を除いて 1〜200 字）。`acceptance_criteria_md` と `body_md` はそれぞれ 1 万字まで（コードポイントで数え、改行とタブ以外の制御文字と見えない文字は断る）。改行は `\n` にそろえ、前後の空行と末尾の空白だけを落とし、先頭の行の字下げは残す。空は `NULL`。列の CHECK（10 万字）は、決まりを超えた書き込みを止める保険。`link_url` は http と https の URL だけで 2048 字まで。ユーザー名とパスワードを含む URL は断り、保存する値は解釈した URL（`new URL(...).href`）にそろえる。`due_on` と `start_on` は暦に存在する日付で、空は `NULL`（開始日の決まりは `epics` の「開始日の決まり」）。
- 作る操作と変える操作は区分（`category_id`）も受ける。区分は親のないストーリーだけが持ち、エピックの下のストーリーへ送ると 409（`conflict`、理由は `has_parent`）。変える文は、区分を書くときは `epic_id IS NULL` も条件にする。作る操作（`story-create`）は、親のエピック（`epic_id`。任意）を受ける。親があれば、同じワークスペースの削除していないエピックでなければ 404（別の組織も 404）、完了したエピックなら 409（`conflict`、理由は `parent_completed`。「親を移す」と同じ）で断る。親のエピックと区分を一緒に送ると 409（`has_parent`）で、返す区分は親のエピックの区分（`inherited` が真）。親の条件は書く文にも入れる（読んでから書くまでにクリアか削除されたら何も書かず、読み直して 404 か 409 を返す）。`after_story_id` は同じ親の配下で位置を指す（親なしなら親のないストーリーの並び）。省くと末尾、null は先頭、ID はその課題の直後。完了した課題も並びに含み、種類がバグやタスクでも同じ。どちらも `created_by` は呼んだ人で、ストーリーと履歴は 1 回の `batch()` で書き、親のエピックの下に作ったときの履歴には `{"epic": [null, {id, title}]}` も残す（`story-move` と同じ値の形）。変える操作（`story-update`）は、送られた欄のうち今の値と違うものだけを、読んだ値のままなら、という条件つきで書き（書き方は「書き込みの単位」の「ストーリーの変更」）、変えた欄だけを `change_logs` に `{"列名": [前, 後]}` で残す。変える欄が無ければ何も書かない。ダイアログを開くときの読み取り（`story-get`）は、1件の全部の欄と、親のエピック（`epic_id`）、引き継ぎを解いた区分（`category`。`{ id, name, inherited }` か null。親のエピックがあればその区分で `inherited` が真）、呼んだ人が削除できるか（`can_delete`。作った人かリーダー（管理者を含む））、まとめて削除できるか（`can_delete_children`）、配下の件数（`children`。削除していないタスク。完了したものも含む）に加え、完了の状態として、完了した日時（`completed_at`。未完了は null）、配下の未完了のタスクの件数（`open_task_count`。削除していない `backlog` のタスクで、`story-complete` の判定と同じ）、親のエピックが完了しているか（`parent_finished`。削除したエピックは親として数えない）を返す（`backlog-tree` には載せない。ストーリーの引き出しはこの完了の状態を使い、木に頼らない）。削除（`story-delete`）は `epics` の「削除」と同じ決まり。無い（別の組織、別のワークスペース、削除済みを含む）ときは 404 で、閉じたワークスペースでも読める。
- 手での完了（`story-complete`）は、配下に削除していない未完了のバックログのタスクが無いときだけ `completed_at`、`completed_by`（呼んだ人）、`updated_at` を書く。配下にタスクが1件も無いストーリーも完了にできる（書き方は「書き込みの単位」の「ストーリーの完了」）。断るもの。無い（別の組織、別のワークスペース、削除済みを含む）ときは 404、すでに完了していれば 409（`conflict`、理由は `completed`。2つの画面から同時に完了にした後の方も同じ）、親のエピックが完了していれば 409（`conflict`、理由は `parent_completed`。完了にすると取り消せなくなるため。削除したエピックは親として数えない）、配下に未完了のタスクが残っていれば 409（`conflict`、理由は `open_tasks`）、閉じたワークスペースは 409（`workspace_closed`）。履歴は `action = 'complete'`、`{"completed_at": [null, 日時], "completed_by": [null, {id, name}]}`。同じ `batch()` で完了の記録（`completions` の `story_id` の行）を書く（#1933）。
- 完了の取り消し（`story-reopen`）は、`completed_at` と `completed_by` を空に戻し、完了の記録の行を消す（#1933）。ストーリーが終了か削除したスプリントに入ったまま（`stories.sprint_id` がそのスプリント）なら 409（`conflict`、理由は `sprint_closed`。ベロシティを終了の後から動かさないため。続きは新しいストーリーで起票する）。前に確定した `story_completed` の明細は打ち消さない（この版を出す前の完了で付いた明細も残る）。もう一度完了にできる。完了していなければ 409（`conflict`、理由は `not_completed`）、親のエピックが完了していれば 409（`conflict`、理由は `parent_completed`）。完了と同じく、削除したエピックは親として数えない（取り消せる）。エピックの削除（`epic-delete`）は、配下のストーリーを親なしにするか一緒に削除するので、削除したエピックの下に削除していないストーリーは残らない（それより前に入った行があれば、木には出ない）。履歴は `action = 'reopen'`、`{"completed_at": [前の日時, null], "completed_by": [{id, name}, null]}`。
- 完了と取り消しの 409 の `conflict` は、理由を `details.reason` に載せる（`open_tasks`、`completed`、`not_completed`、`parent_completed`、`sprint_closed`、`changed`。`src/shared/operations/story/story-complete.ts` の `storyCompletionConflictReasons`）。`changed` は、読んでから書くまでに別の要求が完了の回を変え、やり直しても書けなかったとき。
- サブタスクの親に選べる課題の一覧（`story-choices`、`member` の読み取り、#1500）。削除していない、完了していないストーリー・バグ・タスクを、エピックの順（`position`、`id`）にその下のもの（`position`、`id`）、続けて親のないものの順で、`{id, title, epic: {id, title} | null}` で返し、バグとタスクには `issue_type` を付ける。削除したエピックの下のストーリーは出さず、完了したエピックの下の完了していないストーリーは出す（`backlog-tree` の `choices.stories` と同じ候補。`task-move` は親のストーリーの完了だけを見る）。件数の上限は置かない（`backlog-tree` と同じく、ワークスペースの削除していないストーリーを全件読む。索引 `stories_workspace_epic` で `workspace_id` の範囲を走査し、完了したものは読んでから捨て、並びは式を含む `ORDER BY` のため一時の並べ替えになる。見直す目安は `backlog-tree` と同じ）。1つの文で読み、閉じたワークスペースでも読める。ボードのカードの「親を変更」が、ダイアログを開くときに呼ぶ
- 完了したストーリーへのタスクの作成と移動は 409（`tasks` の「並べ替えと親の移動」）。完了したストーリーの中の並べ替えはできる。

### tasks

この節の「タスク」は、画面で「サブタスク」と呼ぶ末端の作業を指す。既存の連携との互換性のため、DB の `tasks` や `task_id`、API と CLI の `task` を含む操作名と種類の値は引き続き使う。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | PK | |
| workspace_id | TEXT | NOT NULL、FK workspaces | |
| issue_number | INTEGER | NULL 可、正の整数 | 課題 ID の連番。接頭辞が未設定なら空 |
| is_imported | INTEGER | NOT NULL | 取り込んだタスク。作ったあとは変えない |
| created_via | TEXT | NOT NULL、既定 `manual` | CHECK で `manual`、`template` に限る。`is_imported = 1` なら `manual`。移行前の行は `manual` とし、将来の `ai` は `docs/ai.md` |
| tray | TEXT | NOT NULL、`inbox`、`backlog`、`archive` | 置き場所。手で作ったタスクは常に `backlog` |
| title | TEXT | NOT NULL | 取り込んだタスクは同期で書き直す |
| body_md | TEXT | | |
| link_url | TEXT | | 手で作ったタスクだけ |
| story_id | TEXT | FK stories | 親のストーリー・バグ・タスクを共通に参照する。空なら親なし |
| category_id | TEXT | FK categories | 親なしのときだけ入る（アプリが検査） |
| repository_id | TEXT | FK repositories | 0〜1つ。親から引き継がない |
| sprint_id | TEXT | FK sprints | 今入っているスプリント。履歴は `sprint_entries`。入れる（`sprint-task-add`）か、入れ先を付けて作る（`task-create` の `sprint`）と入る |
| column_id | TEXT | FK board_columns | スプリントの中の列 |
| assignee_user_id | TEXT | FK users | 担当。0〜1人 |
| delegatee_id | TEXT | FK delegatees | 依頼先。自分用の組織だけで、担当とは別に0〜1人 |
| points | INTEGER | `NULL` か 0、1、2、3、5、8、13 | 空は未見積もり。ストーリーの下のサブタスクは持たない（#1933。`task-create` と `task-update` は 409 の `points_in_story` で断り、`task-move` でストーリーの下へ移すと空にして履歴に `{"points": [前, null]}` を残す） |
| due_on | TEXT | | Banmen で振った期日 |
| start_on | TEXT | `CHECK (start_on IS date(start_on))` | 開始日（0050）。`epics.start_on` と同じ。取り込んだタスクにも振れる（期日と同じ扱い）。取り込み元の開始日は取り込まず、取り込み元の期限（`task_sources.source_due_on`）とも比べない |
| today_on | TEXT | | 「今日やる」の印を付けた日付 |
| estimate_minutes | INTEGER | `stories.estimate_minutes` と同じ CHECK | 見積もり時間（分。#1931 で足した）。空は未見積もり。書く操作は #1936 |
| plan_position | TEXT | | 親のないサブタスクの、バックログとスプリントの塊の中の並び（#1931 で足した）。`stories.plan_position` と同じ尺度。配下のサブタスクは使わない |
| completed_at | TEXT | | |
| completed_by | TEXT | FK users | |
| position | TEXT | NOT NULL | バックログでの並び（親の中、親なしなら最上段） |
| column_position | TEXT | | 列の中での並び |
| created_by | TEXT | FK users | 起票した人。取り込んだタスクは空 |
| created_at、updated_at | TEXT | NOT NULL | |
| deleted_at | TEXT | | |

- `CHECK (is_imported = 1 OR tray = 'backlog')`、`CHECK (is_imported = 0 OR link_url IS NULL)`、`CHECK (is_imported = 1 OR created_by IS NOT NULL)`。
- `CHECK (created_via IN ('manual', 'template'))` と `CHECK (is_imported = 0 OR created_via = 'manual')`。
- `CHECK (tray = 'backlog' OR (sprint_id IS NULL AND column_id IS NULL AND story_id IS NULL))`。受信箱とアーカイブのタスクは、スプリント、列、親を持たない。
- `CHECK ((sprint_id IS NULL) = (column_id IS NULL))`。スプリントに入っていれば列を持つ。
- 索引:
  - `(workspace_id, tray, position) WHERE deleted_at IS NULL`: 受信箱、アーカイブ、バックログの一覧
  - `(story_id, position) WHERE deleted_at IS NULL`: ストーリーの配下
  - `tasks_story_open`: `(story_id, position) WHERE deleted_at IS NULL AND completed_at IS NULL`: バックログの木のストーリーの配下の未完了のタスク（完了したタスクを読み飛ばさない。#165 で 5 万件を測って足した。数は下の「バックログの木」）
  - `(sprint_id, column_id, column_position) WHERE deleted_at IS NULL`: スプリントの列
  - `(assignee_user_id, deleted_at, completed_at) WHERE assignee_user_id IS NOT NULL`: 外部キーの検査と、今日やること、積載量（担当の未完了のタスク）
  - `(delegatee_id, completed_at) WHERE delegatee_id IS NOT NULL`: 依頼先の外部キーの検査と、名簿の削除で未完了のタスクから外す処理
  - `(workspace_id)` と、`sprint_id`、`column_id`、`category_id` の各単列に対する部分索引（それぞれ `IS NOT NULL`）: 外部キーの検査
  - `(repository_id, story_id, deleted_at, completed_at) WHERE repository_id IS NOT NULL`: 外部キーの検査と、旧版のバックログでリポジトリを絞ったときのストーリーごとの検索
  - `(story_id, deleted_at, completed_at, id) WHERE story_id IS NOT NULL`: 外部キーの検査と、バックログでストーリー配下の削除していないタスクを完了日時で絞る文
  - `(completed_by) WHERE completed_by IS NOT NULL`、`(created_by) WHERE created_by IS NOT NULL`: 外部キーの検査
- 手で作るタスクの `title` は、前後の空白を除いて 1〜200 字。字数の数え方と断る文字は `workspaces.name` と同じ。作る操作（`task-create`）は任意の `body_md` も受け取り、タスクと変更の履歴を同じ `batch()` で書く。本文は `stories.body_md` と同じ正規化で1万字まで、空と省略は `NULL`。本文があるときだけ、作成の履歴に `{"body_md": [null, 本文]}` を含める。任意の `due_on`（YYYY-MM-DD。`task-update` と同じ `dueOnSchema` で、`tasks.due_on` の CHECK と同じ判定。暦に無い日付は 400 の `invalid_input`）も受け取り、期日があるときだけ作成の履歴に `{"due_on": [null, 日付]}` を含める（#1501）。作成の応答は `backlog-tree` と同じタスクの行で、長い本文は含めない。正規化後の本文を読むときは `task-detail` を呼ぶ。
- 引き出しの読み取り（`task-detail`）と、引き出しで書いた後の値（`task-update`、`task-assign`）の `reopenable`（完了を戻せるか）は、閉じていないワークスペースで、`task-reopen` と同じ判定（`reopenBlockOf`）に当たらないとき真。バックログのタスク（`tray = 'backlog'`。アーカイブへ移った完了済みのタスクは偽）で、完了していて、スプリントに入っていないか入っているスプリントが削除していない進行中のもので、親のストーリーが完了していないこと。
- 引き出しで直す欄（`task-update`）の決まりは、ストーリーと同じ。`body_md` は 1 万字まで（`stories.body_md` と同じ正規化。空は `NULL`）、`link_url` は http と https の URL だけで 2048 字まで（解釈した URL にそろえる）、`due_on` と `start_on` は暦に存在する日付（開始日は期日以前。`epics` の「開始日の決まり」）。取り込んだタスクはリンクを持たず（上の CHECK）、タイトルは同期で書き直すので、どちらも直せない。完了したタスクのポイントは直せない（「書き込みの単位」の「タスクの変更」）。1件の読み取り（`task-detail`）は、これらの欄と、決まった欄の値（`fields`。`task_field_values` の項。`task-update` と `task-assign` の応答には載せない）、親のストーリー（`story_id`）、引き継ぎを解いた区分（`category`。`{ id, name, inherited }` か null。親のエピック、親のストーリー、タスク自身の順で、親から引き継いだものは `inherited` が真）、リポジトリ（`repository`。`{ id, name }` か null）、入っているスプリント（`sprint`。`backlog-tree` の行と同じ形）、担当（`assignee`。ID、名前と、今そのワークスペースに所属していないか（`left`。抜けた、無効にされた、所属が無い）。名前は組織で絞った `users` から、所属はそのワークスペースの `left_at IS NULL` の `memberships` から読む）、取り込んだタスクか、完了した日時、呼んだ人が削除できるかに加えて、期日の印を決める今日（`today`。ワークスペースのタイムゾーン）と週の始まり（`week_start`）を返す（`backlog-tree` と同じ決め方。ワークスペースの行は組織とワークスペースで絞って読む）。本文は長いので、バックログの木には載せない。
- アーカイブの一覧の読み取り（`archive-list`）は、削除していない `tray = 'archive'` のタスクを、アーカイブの末尾の並び（`position` の降順、`id` の降順。新しくアーカイブしたものが先頭）で200件まで返す。取り込み元の行と接続が結べるものだけを返し、全件の数（`total`）を添える。アーカイブした人と日時は、`change_logs` の `entity_type = 'task'` で `changes_json` の `tray` の後ろが `archive` の新しい行から読み、読めなければ null にする。閉じたワークスペースでも読める。`task-detail` は `tray` も返し、画面は取り込んだタスクで `archive` でないときだけ「アーカイブへ移す」を出す。
- `task-detail` はさらに `column`（`id`、`name`、`is_done`）、`story`（`id`、`title`、`issue_type`）、`epic`（`id`、`title`）、`today_on` を返す。親と列は認可済みの同じワークスペースの削除していない行だけを読む。`story.issue_type` を追加する前の API 応答にも対応するため、画面は値が省かれたときだけ「ストーリー」として表示する。`sprint-board` と `today` の `story` も同じ。スプリントに入っていなければ列は空。削除していないスプリントに入っていれば、計画中・進行中・終了済みのどれでも、そのタスクの位置として列を出す。列の解決はボードと同じで、完了済みは完了列、未完了で列未指定・削除済みなら先頭の未完了列。完了列の名前は空なので、画面は `is_done` と辞書で表示する。`today_on` は持ち越しと完了済みを含めて保存された日付をそのまま返す。親・列の移動はこの操作では行わない。
- 担当は `task-assign` で替える（`task-update` では替えない）。担当にできるのは、そのワークスペースに今所属している、無効でなく `login_subject` のある人（`task-create` と同じ条件。候補を出すメンバーの一覧（`member-list`）と同じ人で、Google で待っている行は担当にしない）で、外す（`NULL`）のはいつでもできる。完了したタスクの担当は替えない（`completions` が完了した時点の担当を使うため。直すのは完了の記録の修正）。取り込んだタスクの担当は替えられる。書き方は「書き込みの単位」の「タスクの担当の変更」。
- 依頼先は `task-delegate` で付け外す（`task-update` には混ぜない）。自分用の組織の、同じ組織の削除していない名簿から選び、未削除・未完了のバックログのタスクだけを対象にする。担当なしのタスクへ依頼先を付けると、担当を呼んだ本人にする。依頼先を外しても担当は残す。`task-detail` は `delegatee`（`{ id, name }` か null）を、削除済みの名簿の名前も含めて返す。変更の履歴の欄の名前は「依頼先」で、`delegatee` の前後を `{ id, name }` か null で残す。
- 「今日やる」は、`today_on` が今日（ワークスペースのタイムゾーン）なら今日の印、それより前で未完了なら持ち越しとして示し、`today_on` から今日までの日数を行に出す。印は完了にするか外すまで自動では外さない。完了にしても `today_on` は書き換えず、完了したタスクの印は今日やることの区分に使わない（完了を戻したとき、印が残っていれば持ち越しに戻る）。担当が替わったら消す（`task-assign` が担当を書く同じ文で `NULL` にする。同じ担当を送ったときは消さない）。印は、担当者本人だけが `task-today-mark` で付け外す（付けるときの日付はタスクのワークスペースのタイムゾーンの今日。付いている印を付け直しても日付は変えない）。
- 区分は、親のエピック、親のストーリー、タスク自身の順に、最初に入っているものを使う。読むときに結合して出し、タスクには写さない。完了の記録（`completions.category_id`）には、完了した時点の値を写す。
- `repository_id` は、取り込むときに `repositories` の `(workspace_id, provider, source_container_id)` が `task_sources` と一致する行があれば入れる。同期では書き換えない。
- 表示する期日は `due_on`、なければ `task_sources.source_due_on`（接続の `ignore_source_due` が 0 のとき）。`ignore_source_due` が 1 の接続は、同期が `source_due_on` を書かず、1 にした時点で取り込み済みの値も空にする。期限を書く文（取り込みと更新）は、同期が読んだ値でなく、行の持ち主の接続（`task_sources.connection_id`）の今の `ignore_source_due` を書く文の中で見て、1 なら空で書く（同期の途中で無視に変えても、残りの頁が保存で空にした期限を書き戻さない。`test/import/sync.test.ts`）。同じ項目を2つの接続が拾うときも、持ち主の接続の設定で決める。持ち主の接続が削除済みや停止中でも、行が残るかぎりその設定を使う。0 に戻す保存は `last_success_at` を空にし `sync_state_json` を `{}` に戻すので、次の同期が全部を読んで期限が戻る。無視を外した回の残りの頁は今の設定で期限を書き、読み終えた頁の期限は空のままだが、`ignore_source_due` を変える保存と範囲の保存は `ignore_source_due_generation` を進め、同期は読んだ世代を覚えて、終わりの書き込みの全種（`success`、`progress`、`auth_failed`、`error`）で今の世代と違えば `last_success_at` と `sync_state_json` を空にする（値の比較では同期の途中の 0→1→0 の往復を見逃すので、世代で判定する。違わなければ、失敗で状態を書かない分岐は `sync_state_json` に触れない）ので、次の同期が全部を読んで戻る。削除した接続の対応は使わない（スプリントに入れるとき、接続を結んで `deleted_at` の無いものだけ見る）。
- 完了したバックログの読み取り（`backlog-completed-tasks`。`member`、`read`、`workspace: true`）は閉じたワークスペースでも読める。入力は `workspace_id`、`story_id`（IDかnullで親なし）、任意の `before`（`{ completed_at, id }`。日時はミリ秒までのUTC ISO形式）、`limit`（1〜200、既定20）。組織とワークスペースで絞り、`tray = 'backlog'`、`deleted_at IS NULL`、`completed_at IS NOT NULL` の行だけを `completed_at` の降順、同じなら `id` の降順に返す。ストーリーが無い（別組織、別ワークスペース、削除済みを含む）ときは404。完了したストーリーも読める。応答の `tasks` は `id`、`title`、現在の `points`、`completed_at`、現在の担当 `assignee`（組織で絞った `users` の `{ id, name }` かnull。離脱者も含む）。続きがあれば最後の行の `{ completed_at, id }` を `next` に返し、次の `before` に渡す。無ければnull。親なしの分岐は `story_id` を単項の `+`（`unindexed('tasks.story_id')`）で索引に使わせず、`tasks_workspace_tray` で引く。`ANALYZE` の後は、`tasks_story` の統計が `story_id` の NULL を別々の値と数え、SQLite が `tasks_story` を選んで全組織の親なしタスクを読む計画に変わるため。ストーリーの分岐は `story_id` を先頭に持つ索引の等号条件で引く（`test/backlog-completed-tasks.test.ts` が `ANALYZE` の後の実行計画で確かめる）。木の応答には完了した行を載せない。
- バックログの木（`backlog-tree`。エピックとその配下のストーリー、親のないストーリー、ストーリーの配下の未完了のタスク、親のない未完了のタスク）は、件数に上限を付けず、1回の読み取りで全部を返す（上限や、ストーリーを開いたときに配下を読む形には分けない。下の測った数で決めた）。完了したタスクは行を返さず件数だけ返すが、完了したエピックと、完了したストーリーは行を返すので、返す行は使い続けると増える（読む行は完了したタスクの分も増える。ストーリーごとの合計は完了した分も数える）。上限で切ると、優先順位の後ろにあるタスクが見えなくなるため。ストーリーの配下を引く文は、`FROM stories CROSS JOIN tasks`（結ぶ条件は `WHERE`）で順序を固定する。INNER JOIN だと SQLite が `tasks_workspace_tray` を先に走査する計画を選ぶため。ストーリーは親のないものとエピックの下のものを `stories.workspace_id` だけで絞って1つの文で読み（`workspace_id` を先頭に持つ索引で引き、タスク側は `story_id` で引く。未完了の行は `tasks_story_open` を指定し、ストーリーごとに未完了の行だけを読む）、`epic_id` で分ける。削除したエピックの下のストーリーは出さない。配下の未完了のタスクは、`ORDER BY` を付けると索引を使わない計画になるので、読んだ後に `position`、`id` の順に並べる。担当と依頼先で絞るときは、その列を単項の `+` で索引に使わせない（`unindexed`）。`tasks_story_open` を足す前は、SQLite がストーリーごとに `tasks_assignee_user` を引く計画を選び、5 万件で 10 秒かかった（未完了の行を `story_id` で引く計画を保つ。`test/backlog-filter.test.ts` が実行計画で確かめる）。親のないタスクを引く文（木の親のない未完了のタスクと完了の件数、起票で親なしの末尾の位置を決める文、並べ替えで親なしの兄弟を引く文、ストーリーの削除（`keep`）で配下のタスクを親なしの末尾へ移す文）は、`story_id` を同じく単項の `+`（`unindexed('tasks.story_id')`）で索引に使わせず、`tasks_workspace_tray` で引く。`tasks_story` は `workspace_id` を持たず `story_id` が NULL の行を全組織のぶん持つので、`ANALYZE` の後は統計が NULL を別々の値と数え、SQLite が `tasks_story` を選んで全組織の親のないタスクを読んでから絞る計画に変わるため（`backlog-completed-tasks` の親なしの分岐と同じ止め方）。ストーリーの配下を引く文は、`story_id` の等号条件で引く。`test/backlog-filter.test.ts` が `ANALYZE` の後の実行計画で、親のない文が `tasks_workspace_tray` を使い `tasks_story` を使わないことを確かめる。
  - 5 万件で測った数（#165 で測り、#610 で 2026-10-31 に測り直した。測ったコミットは 72d4873 の1つ前（8d8a753）、環境はクラウドのセッション（4 コア）。`scripts/backlog-bench.ts`。手元の D1（`wrangler dev --local`）で API を往復した時間の中央値。エピック 50、ストーリー 1,000（800 はエピックの下）、タスクの 8 割はストーリーの下。目安は現実の形で 500 ms。数は手元の D1 の往復の値で、本番の D1 では測っていない。1回の読み込みは、ストーリーごとの合計のために、完了したものも含めてストーリーの配下のタスクを全部読む）:

    | 形 | 絞らない | 担当（自分） | 検索（1% に当たる語） | 応答の大きさ（絞らない） |
    | --- | --- | --- | --- | --- |
    | 現実の形（完了 45,000、未完了 5,000）、`tasks_story_open` なし | 274 ms | 227 ms | 194 ms | 1.4 MB |
    | 現実の形、`tasks_story_open` あり | 218 ms | 160 ms | 139 ms | 1.4 MB |
    | 最悪の形（未完了 50,000）、`tasks_story_open` あり | 799 ms | 367 ms | 224 ms | 11.6 MB |

    3行とも、検索を `instr` に書いた今の文を、`pnpm bench:backlog` で測った数（中央値。応答の大きさは、ベンチが文字数を 1000 で割って出す目安）。`tasks_story_open` なしの行は、`pnpm bench:backlog` の一時コピーで、`DB` を作った後（測る形を入れた後）に `wrangler d1 execute DB --local --persist-to <場所> --command "DROP INDEX tasks_story_open"` を1回流してから測った（`ANALYZE` は流していない。ベンチ自体に索引を落とす口は無い）。前の版の表のなしの行は、検索を `LIKE` で書いていた時期の数で、ほかの2行と条件が違っていた。

    表との開きの原因は、環境の違い。前の版の表を書いた #338 のコミット（7a75b56）を、この環境で `pnpm bench:backlog` にかけると、現実の形・索引ありの絞らない／担当／検索が 234／174／151 ms、最悪の形が 777／337／218 ms で、前の版の表（184／136／113 ms、659／332／207 ms）より 1.0〜1.3 倍遅かった。今のコードの数（上の表）は、この基準と同じか少し速く、コードが遅くなってはいない。実行計画も変わっていない（`test/backlog-filter.test.ts` の実行計画の確認が通る）。応答の大きさは、同じ形のデータで #338 のコミットの 10.9 MB から 11.6 MB に約 6% 増えたが、往復の時間は増えていない（増えた理由は調べていない）。

    現実の形は目安に収まるので、分けて読む形（木はエピックとストーリーだけを返し、配下はストーリーを開いたときに読む。親のないタスクは先頭の数百件と「さらに読む」）には分けない。区分、リポジトリ、エピック、担当なしで絞っても、現実の形で 114〜179 ms、最悪の形で 116〜341 ms（2026-10-31 に測った）。検索は索引が効かないが、表の 1% に当たる語（現実の形 139 ms、最悪の形 224 ms）も、当たらない語（現実の形 130 ms、最悪の形 202 ms）も、目安の 500 ms に収まるので、FTS5 は足さない。最悪の形の絞らない読み取りは、時間の多くが 11.6 MB の応答を作って運ぶ分で、未完了が数万件に積もる使い方が出てきたら、そのときに分けて読む形を決める。

    決まった欄の未記入の判定（#173。タスクの行ごとの `EXISTS` と、全体の件数の1文。#1263 で画面の印と件数ごと外し、今の `backlog-tree` は読まない）を足した後に、欄が 10 件ある形で測り直した（2026-11-02。#173 の最初のコミット（cf428ae）の作業コピー。環境はクラウドのセッションで、上の表を測った環境とは別で遅い。同じ環境で、変更前（e518346）も測って比べた。`pnpm bench:backlog` は欄を入れないので、`--prepare-only` で入れた D1 に欄を 10 件ずつ足し、同じ読み方を `backlog-tree` に送って測った。中央値、ms、10 回）:

    | 形・読み方 | 変更前（e518346） | 欄 10 件・値なし | 欄 10 件・全部書いてある |
    | --- | --- | --- | --- |
    | 現実の形・絞らない | 310 | 392 | 403 |
    | 現実の形・担当（自分） | 254 | 252 | 296 |
    | 現実の形・検索 | 209 | 226 | 243 |
    | 最悪の形・絞らない | 1,204 | 1,305 | 2,015 |
    | 最悪の形・担当（自分） | 614 | 639 | 1,091 |
    | 最悪の形・検索 | 386 | 387 | 719 |

    「全部書いてある」は、判定が10件の欄を最後まで引く最も重い形（未完了の全タスクに全部の欄の値を入れた）。現実の形（未完了 5,000）は 403 ms で、目安の 500 ms に収まる。最悪の形（未完了 50,000）の絞らない読み取りは、変更前から目安を超えていて（この環境で 1,204 ms）、判定で約 800 ms 増える（未完了のタスクごとの判定と、全体の件数の1文が、それぞれ 5 万行を引くため）。分けて読む形は、上のとおり未完了が数万件に積もる使い方が出てから決め、そのとき判定も読み分ける。
    見出しの3集計を追加した後の測定（2026-11-08、クラウドのローカル D1、`pnpm bench:backlog --runs 3`。上の未記入判定の表と違い、測るワークスペースに決まった欄も値も無い形）では、絞らない場合の中央値／最大は、未完了5千件で126／128 ms、未完了5万件で435／446 ms。8通りの読み方を両方の形で確認し、索引は追加しない。環境と欄の有無が違うため、上の1,204 msなどの値と直接比較しない。

- 課題の種類で絞る場合は `backlog-tree` の `issue_type` を指定する。同じ種類の行、条件に合う配下のサブタスク、道筋となるエピックを残す。エピックの合計は全種類を含む。
- バックログの絞り込み（`backlog-tree` の入力。決まりは `docs/requirements.md` の「絞り込みと検索」）。担当（`assignee_user_id`。ID、`'me'`（呼んだ人）、null（担当なし））、区分（`category_id`。引き継ぎを解いた区分の ID か null）、リポジトリ（`repository_id`）、エピック（`epic_id`。null は親のないストーリーと親のないタスクだけ）、依頼先（`delegatee_id`。ID か null（依頼先なし）。#907。候補は `delegatee-list` で読み、`choices` には載せない）、タイトルの検索（`query`）で、どれも省けば絞らない。絞るのはタスクの2つの文（ストーリーの配下と親のないタスク）の `WHERE` で、区分は `CASE`（親のないストーリーは自身、エピックの下ならエピック）と、生きている区分の `EXISTS` で決める。リポジトリは結んだ生きている行で決める。依頼先は担当と同じくタスクの `delegatee_id` で決め、2つの文とも単項の `+` で `tasks_delegatee_completed` を索引に使わせない（ストーリーの配下は `story_id` の索引、親のないタスクは `tasks_workspace_tray` を使う。`test/backlog-filter.test.ts` が実行計画で確かめる）。名簿から削除した人は未完了のタスクから外れているので、その ID は何にも当たらない。木の行の `delegatee` は組織で絞って結んだ `delegatees` の `{ id, name }` か null。どれもワークスペースで絞った行の中で当てるので、別のワークスペースや別の組織の ID は何にも当たらない（404 にはしない）。エピックとストーリーは絞らずに全部読み（ポイントの合計を全体の値で返すため）、検索しているときだけ、題が語をそろえて含むかの印（`title_hit`）を足して、どの親を残すかを Worker で決める。検索は語ごとに `instr(lower(title), lower(語)) > 0` を `AND` でつなぐ（`titleContainsAll`。`lower` は英字だけを小文字にするので、英字の大文字と小文字は区別せず、全角と半角はそろえない。`%`、`_`、`\` も普通の文字として探す）。ストーリーの配下のタスクは、タスク、ストーリー、親のエピック（`EXISTS`）のどれかの題がすべての語を含めば当たる。`LIKE` を使わないのは、D1 が `LIKE` の型を 50 バイトまでしか受けず、全角で 16 字を超える語を探せないため。検索の文字は前後の空白を除いて 100 字まで、語は 5 つまで。
- 絞り込みの選択肢（`backlog-tree` の `choices`）。担当（`assignees`）は、組織で絞った `users` のうち、そのワークスペースに今所属していて担当にできる人（`current` が真。`activeMemberName` と同じ条件）と、未完了のバックログのタスクの担当に残っている人（`tasks_assignee_user` で引く）を、今所属している人を先に名前の順で返す。エピック（`epics`）は、絞って木から消えたものも選べるよう、削除していないエピックを全部返す（`finished` は完了したもの。ストーリーの親に選べない）。絞っているときだけ、完了していないストーリー・バグ・タスク（`stories`。`id`、`title`、`epic_id`、引き継ぎを解いた `category`、バグとタスクには `issue_type`）も木の順で返し、起票と親を移すダイアログの親の候補にする（木から消えたストーリーも親に選べるように。絞っていなければ null で、画面は木から作る）。区分とリポジトリは `category-repository-list` で読む。どれも木と同じ `batch()` で読む（ストーリーとエピックは木の文の行から作る）。
- `backlog-tree` が返すもの。最上段は「エピック」「親のないストーリー」「親のない未完了のタスク」の3段で、それぞれ `position`（同じ値なら `id`）の順に並べる。エピックは、完了したものも含めて削除していないものを返し、`id`、`title`、`due_on`、`link_url`、`completed_at`（中止の列 `canceled_at` は #1438 で返さなくなった。長い `body_md` は載せない）、配下の削除していないストーリー（`position` の順。完了したものも含め、形は親のないストーリーと同じ）、配下のポイントの合計（`points_done` と `points_all`。配下のストーリーの合計）を付ける。ストーリーには `id`、`title`、`due_on`、`link_url`、`completed_at`（長い `acceptance_criteria_md` と `body_md` は載せない）、配下の未完了のタスク、配下の完了したタスクの件数（`completed_task_count`）と未完了のタスクの件数（`open_task_count`。絞って出していない行も数え、画面が完了にできるかを決める）、ポイント（`points`、`points_all` はストーリーの `points`（未見積もりは 0）、`points_done` は完了したストーリーならその値、未完了なら 0。#1933）を付ける。絞っても、件数とポイントの合計は、そのストーリーとエピックの全体の値を返す。タスクの行には `id`、`title`、`points`、`due_on`、担当、リポジトリ（`{ id, name }` か null）、入っているスプリント（`sprint`。同じワークスペースの削除していないスプリントの `{ id, name, start_on, end_on }` か null。画面は名前、無ければ期間を出す）、削除できるか（`can_delete`。`task-detail` と同じ判定で、作った人かリーダー（管理者を含む）で、取り込んでいないタスクなら真）を付ける。決まった欄が未記入か（行ごとの印と全体の件数）は返さない（#1263）。スプリントに入ったタスクも木から外さない。エピック、ストーリー、タスクの行には、引き継ぎを解いた区分（`category`。エピック、ストーリー、タスク自身の順に最初に入っているもので、`{ id, name }` か null）を付ける。区分とリポジトリは、同じワークスペースの削除していないものだけを結ぶ。親のない完了したタスクは件数だけ返し、絞っているときは返さない（`completed_count` が null）。ワークスペースのタイムゾーンでの今日の日付（`today`）と週の始まり（`week_start`）も返し、期日の印（過ぎた、今日、今週、それ以外）はこの2つと `src/shared/due.ts` で決める。組織とワークスペースで絞り、ストーリー側もワークスペースで絞る。
- バックログの見出しの3集計（`backlog-tree`）。組織とワークスペース内の `tray = 'backlog'`、未完了、削除していないタスク全体の件数を `open_count`、ポイントが null の件数（0 は見積もり済み）を `unestimated_count`、同じワークスペースの削除していないスプリントに入っていない件数を `unscheduled_count` で返す。絞り込みを適用せず、木と同じ `batch()` の追加の1文で集計し、`tasks_workspace_tray` の索引を使う。
- サブタスクの親は、同じワークスペースの削除していないストーリー・バグ・タスク。作るとき（`task-create` の `story_id`）に無ければ 404、完了していれば（`stories.completed_at` が空でない）409（`conflict`）。同じワークスペースにある未削除のサブタスクを親に指定すると 409（`subtask_cannot_have_children`）。`position` は親の配下の末尾。作るときはリポジトリ（`repository_id`）と、親のないときだけ区分（`category_id`。親と一緒に送ると 409 の `has_parent`）も受け、作ったときの履歴に `category`、`repository`（`[null, {id, name}]`）を残し、入れ先を付けたときは `sprint`（同じ形。名前は読んだときの名前で、名前の無いスプリントは期間）も残す。
- 並べ替えと親の移動（`task-move`）。入力は動かすタスク、移す先の親（`story_id`。null は親なし）、直前の行（`after_task_id`。null は先頭、ID はその行の直後、省くと末尾）。画面の「親を移す」は直前の行を送らず、移す先の末尾に置く。
  - 移す先の並びは、親の配下（親なしなら親のないタスク）の削除していないバックログのタスクを、完了したものも含めて `position, id` の順に並べ、移すタスクを除いたもの。直前の行とその次の行の間の値（`generateKeyBetween`）を振る。先頭なら最初の行の前、末尾なら最後の行の後。
  - 直前の行と次の行が同じ値（同時に作った行）なら、直前の行と同じ値で `id` が後ろの行の続きを、移す行と一緒に、直前の行の値と次の違う値（無ければ上限なし）の間で振り直す（`generateNKeysBetween`。最初の値が移す行、残りが続きの `id` の順）。親の行を全件は読まず、同じ値の続き（`position = 直前の値 AND id > 直前の id`。41 行まで）と、直前の値より大きい最初の1行だけを読む。続きが 40 行を超えたら、振り直さずに 409（`conflict`、理由は `ties`）で断る（1回の `batch()` を際限なく大きくしない。同じ値は同時に作った行にしかできないので、ふつうは数行）。振り直しの文は、移す行の更新が通った（その `id` の行が新しい `position`、親、`updated_at` を持つ）ことと、その行の `position` が読んだ値のままであることを条件にし、移す行の更新と同じ `batch()` で書く。振り直した行の `updated_at` も書く。
  - 断るもの。動かすタスクか移す先の親が無い（別の組織、同じ組織の別のワークスペースを含む）ときは 404。動かすタスクが受信箱かアーカイブにあるときも 404。直前の行が移す先に無い（別の親、削除済み、受信箱とアーカイブ、別のワークスペース、別の組織）ときも 404。直前の行が動かすタスク自身なら 400（`invalid_input`）。完了したタスクを動かすのは 409（`conflict`、理由は `task_completed`）。完了した親の下へ移すのは 409（`conflict`、理由は `parent_completed`）。同じ親の中の並べ替えは、親が完了していてもできる。同じワークスペースのサブタスクを親に指定すると 409（`subtask_cannot_have_children`）。閉じたワークスペースは 409（`workspace_closed`）。
  - 409 の `conflict` は、理由を `details.reason` に載せる（`parent_completed`、`task_completed`、`changed`、`ties`、`subtask_cannot_have_children`。`src/shared/operations/task/task-move.ts` の `moveConflictReasons`）。画面は理由で知らせる文を選ぶ。
  - 書く文は条件つきの `UPDATE`（読んだときの親のまま、閉じていないワークスペース、移す先の親が今もあり、親が変わるならその親が完了していない、直前の行が今も読んだ値の位置にある）で、変わった行が 0 なら読み直して理由を決める（閉じていれば `workspace_closed`、タスクか親か直前の行が無ければ 404、タスクが完了していれば `task_completed`、移す先の親が完了していれば `parent_completed`、どれでもなければ別の要求が先に親を移したか直前の行を動かしたので `changed`）。`updated_at` は並べ替えだけでも書く。
  - 親が変わったときだけ `change_logs`（`action` は `update`、`changes_json` は `{"story": [前, 後]}`、値は `{id, title}` か null）を、移す行の更新が通ったときだけ書く。並べ替えだけなら履歴を残さない。ストーリーの下へ移したら `category_id` を空にする（区分は親なしのときだけ入る）。空にした区分は、同じ履歴に `{"category": [{id, name}, null]}` で残し（`name` は読んだ時点の名前。改名と競合すると前の名前が残るが、`id` で引ける）、親が変わるときの書く文は区分が読んだ値（空も含む）のままであることも条件にする。応答は `task_id` と `story_id` で、`position` は返さない。
- タイトルの検索は `instr(lower(title), lower(語))` で行う（上の「バックログの絞り込み」）。取り込み元のキー（`task_sources.source_key`）で探すのは、`task_sources` が入るとき（#67）に同じ形で足す。5 万件で測って、ワークスペースの索引で絞れば足りた（上の数）。遅くなれば FTS5 を足す。

### task_dependencies

同じワークスペースのタスクに「先に終えるタスク」を付ける。1行は `prerequisite_task_id`（先に終える側）から `task_id`（待つ側）への関係を表す。

| 列 | 型 | 制約・意味 |
| --- | --- | --- |
| workspace_id | TEXT | NOT NULL、ワークスペースへの外部キー |
| prerequisite_task_id | TEXT | NOT NULL、先に終えるタスクへの外部キー |
| task_id | TEXT | NOT NULL、待つタスクへの外部キー |
| created_by | TEXT | NOT NULL、付けたユーザーへの外部キー |
| created_at | TEXT | NOT NULL、付けた日時 |

- 主キーは `(workspace_id, prerequisite_task_id, task_id)`。自分自身への参照を禁止する。両方向の読み取りと外部キー検査のために `(task_id, workspace_id)`、`(prerequisite_task_id, workspace_id)`、`(created_by)` の索引を持つ。
- `task-dependency-add` と `task-dependency-remove`（`member`、書き込み）は両端が同じワークスペースの削除していないタスクであることを確かめる。別の組織、別のワークスペース、削除したタスクの ID は 404。付けるときは両端がバックログに必要で、外すときはアーカイブ・受信箱の相手との関係も指定できる。自己参照、循環、どちらかのタスクの関係が両方向あわせて20件を超える追加は 409 の `conflict`（`details.reason` はそれぞれ `self`、`cycle`、`limit`）。循環と件数は書く文で確かめ、付け外しと両側のタスクの履歴（`prerequisite_task`、`dependent_task`）を同じ `batch()` で書く。同じ要求の再送は関係と履歴を増やさない。書き込めず再読込した時点でも競合の理由を特定できない場合は `changed` を返す。
- `task-detail` は `dependencies.prerequisites` と `dependencies.dependents` に相手の ID、題、完了日時を返す。API・CLI で非表示の関係の相手の ID を調べるときは `include_hidden_dependencies: true` を渡す。引き出しは既定のバックログのみを表示する。`task-dependency-candidates`（`member`、読み取り）は完了済みも含めて、題で絞ったバックログの候補を ID の降順で30件ずつ返す。応答の `next` は次の入力の `before` に渡す。自分自身と付けた相手は候補から外す。続きの絞り込みや並べ替えで全組織の主キーを走査しないよう、候補は `tasks_workspace_tray` の索引でワークスペースを先に絞る。
- アーカイブや受信箱では関係を隠し、バックログへ戻ると再び表示する。保存された関係は上限と循環検査に含める。関係があるタスクの種類変更は `has_dependencies` で断る。タスクを論理削除したときは同じ文のトリガーで両方向の関係を消す。削除を取り消しても関係は戻らない。削除による解消はタスクの削除で記録し、個別の付け外しとしては記録しない。`tasks` を作り直すマイグレーションでは `task_dependencies_after_task_delete` を張り直す。

### task_sources

取り込んだタスクの取り込み元への参照と、取り込み元が持つ属性。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| task_id | TEXT | PK、FK tasks | |
| workspace_id | TEXT | NOT NULL、FK workspaces | 一意のキーのために持つ |
| connection_id | TEXT | NOT NULL、FK connections | 最初に取り込んだ接続 |
| provider | TEXT | NOT NULL | 取り込み元の種類。`connections.provider` と同じ値で、一意のキーに使う |
| source_kind | TEXT | NOT NULL、`issue`、`pull_request`、`review_request` | 種別。取り込み元を問わず共通 |
| source_id | TEXT | NOT NULL | 取り込み元の不変の ID |
| reviewer_source_id | TEXT | NOT NULL、既定 `''` | レビュー依頼のレビュアーの取り込み元での ID。他の種別は空文字（`CHECK ((source_kind = 'review_request') = (reviewer_source_id <> ''))`） |
| review_cycle | TEXT | | 現在のレビュー依頼回の不透明な識別子。旧版の行は NULL |
| review_revision | INTEGER | NOT NULL、既定 0 | target 照合の更新ごとに増やす CAS 用の版。同時刻でも古い読取から更新しない |
| last_received_at | TEXT | UTCミリ秒の日時かNULL | 受信箱へ戻った日時。レビューの再依頼と、アーカイブから受信箱へ戻した（`archive-to-inbox`）日時が入る。この値だけでは、どちらで戻ったかを判定できない。NULLの初回行は tasks.created_at を到着日時に使う |
| source_key | TEXT | NOT NULL | 課題キーや `owner/repo#12` など、取り込み元での表示用のキー。検索・表示のほか、レビュー依頼の個別取得先を指定するときに使う。同一性は不変の `source_id` で確かめる |
| source_url | TEXT | NOT NULL | |
| source_container_id | TEXT | NOT NULL | Backlog のプロジェクトや GitHub のリポジトリなど、取り込み元で項目が入る先の ID。絞り込みに使う |
| source_container_name | TEXT | NOT NULL | |
| source_status | TEXT | NOT NULL | 取り込み元での状態名 |
| source_due_on | TEXT | `CHECK (source_due_on IS date(source_due_on))` | 取り込み元の期限（ワークスペースのタイムゾーンの日付に直して書く） |
| source_updated_at | TEXT | NOT NULL | 差分の判定に使う |
| is_source_done | INTEGER | NOT NULL、既定 0 | 「取り込み元で完了」の印。同期が付け外しする（閉じたら付き、開き直されたら外れる）。タスクの完了にはしない |
| missing_since_at | TEXT | | 「取り込み元で見つからない」の印を付けた日時。入っていれば印あり。照合が、不変の ID で取りに行って恒久的に取れなかった項目（取り込み元に無い、権限を失って見えない、ID が合わない）に付ける。付いていれば最初の日時を残し、取れた次の照合で外す。権限、5xx、届かないでは付けず、動かさない。完了した項目は取りに行かないので照合では付けない。印が付いた項目を通常の同期が読めて値を書いたときも、印を外す |
| last_seen_at | TEXT | NOT NULL | 取り込み元で最後に確認できた日時。同期が取り込み元の値を書いたときと、照合が項目を取れたときに進める（同期は値が変わらない項目を書かないので、確認だけでは進めない。進めるのは照合）。印が付いた項目では、画面の「最後に確認できたのは」にこの値を出す |
| created_at、updated_at | TEXT | NOT NULL | |

- 一意: `(workspace_id, provider, source_kind, source_id, reviewer_source_id)`。同じワークスペースで同じ項目を1件にまとめ、レビュー依頼だけはレビュアーごとに分ける。
- 索引: `(workspace_id, source_container_id)`、`(connection_id, source_status)`。後者は、`connection-list` が接続ごとに状態名の重複を除いて集める読み（カバリング索引で足りる）のため。`connection_id` だけで引く文と `connection_id` の外部キーの検査も、この複合索引の先頭の列で引くので、`connection_id` だけの索引は持たない（#1658）。この読みはワークスペースを結んだ接続（`connections.workspace_id`）で絞り、`task_sources.workspace_id` では絞らない（絞ると、ワークスペースの索引で `task_sources` を全件たどるか、カバリング索引にならない）。取り込みが3万件の接続で測った（`pnpm bench:loading --route '/[slug]/w/[id]/connections'`）。
- `workspace_id` は、`connection_id` の接続の `connections.workspace_id` と同じ。取り込みが入れるときだけ書き（同じワークスペースの接続を条件にする）、以後書き換えない（DB の制約ではなくアプリが守る）。`connection-list` の状態名の読みは、この一致を前提に `task_sources.workspace_id` では絞らない。
- 接続が削除されても行は残す。続けて同期する接続がなくなるだけ。

- レビュー依頼の既存行は、対象の PR を指定する target 付き照合で、不変の PR ID・レビュアー ID・リポジトリ ID が一致したときだけ更新する。発見の全走査で出ないことだけでは保存内容を変えない。照合で項目が返らない場合や、個別の不整合や 404/410 で照合できない場合も保存内容を保持する。同じ依頼回の提出・PR 終了では、同期の管理列と `is_source_done` を更新する。タスクの完了日時・完了者・配置、完了記録は保持する。
- 既存行の新しい依頼回では、すでに提出・終了していても同じタスクの `completed_at` / `completed_by` を空にして受信箱へ戻し、`story_id`、`sprint_id`、`column_id` / `column_position`、`today_on` を空にする。開いている `sprint_entries` は `removed` で閉じる。アーカイブにあるタスクも再依頼なら戻す。初回の `tasks.created_at` は保持し、`last_received_at` で再到着の日時と受信箱の並びを決める（この列には、アーカイブから受信箱へ戻した日時も入るので、値だけでは再依頼かどうかを判定できない）。同じ回の再同期では到着日時も進めない。通常の `task-reopen` は呼ばず、`completions` を保持する。同じ回では復帰しない。初めて依頼回を付ける旧版の NULL 行も初回復帰の対象にせず、以後の回から適用する。
- 状態の照合、タスクの復帰、所属記録、依頼回の記録は、組織・ワークスペース・接続・認証情報・読んだ版を条件にした同一 batch で保存する。古い取り込み元更新日時と処理済みの別の回は反映しない。

### review_request_cycles

レビュー依頼の処理済みの依頼回。組織の中の表で、タスクを通してワークスペースに属する。過去の回への遅れた応答で再復帰しないために残し、人の完了時の回単位重複防止でも使う。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| task_id | TEXT | PK の一部、FK tasks、NOT NULL | 同じタスクを保持する |
| review_cycle | TEXT | PK の一部、NOT NULL | 依頼回の不透明な識別子 |
| completion_id | TEXT | FK completions | その回の人による完了への参照。同期は NULL だけを書く。完了時に接続し、通常の取り消しで解除する |
| created_at | TEXT | NOT NULL、UTC ミリ秒の日時 | 初めて処理した日時 |

- 主キーは `(task_id, review_cycle)`。`completion_id` に索引を持つ。人の完了は現在の依頼回・版が読んだまま、かつその回の `completion_id IS NULL` を条件に、タスクの更新・完了記録・回への接続を同じ batch で保存する。提出や PR 終了の同期だけでは接続も付与もしない。依頼回がまだ NULL の旧行もレビューとして完了でき、回の接続は初回照合後から行う。
- 依頼回が非 NULL なのにこの表の行が無い状態は、同期が両方を同じ batch で書く通常の経路では作らない。不整合な行は完了時に自動修復せず、既存の競合と同じ 409 `conflict` で断り、完了記録を書かない。seed や手で直したデータも依頼回の行を用意する。依頼回を持たない旧行とは区別する。
- 欠けた依頼回は、人が原因と過去の完了・付与を確認して保存構造を整合させる。完了の再送や通常の同期で自動修復されるとは保証しない。seed は元の作成処理を直し、本番の修復は履歴を推測して埋めず人が手順を決める。API の専用 reason は追加せず、既存の `conflict` を維持する。
- 通常の `task-reopen` は現在の依頼回が指す完了だけを選び、参照を NULL に戻してから当該 `completions` を消す。再完了は同じ回の新しい記録へ接続する。外部の再依頼では過去の参照・完了・付与を保持する。組織の消去では completions / tasks より先に消す。完了参照を設定した後は、参照を解除しない旧版の task-reopen へコードだけ戻すと外部キー制約で拒否されるため、参照解除を含む版を使う。

### task_source_payloads

取り込み元の応答そのもの。一覧で読まない大きな列を `task_sources` から分ける。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| task_id | TEXT | PK、FK tasks | |
| payload_json | TEXT | NOT NULL、`json_valid` | 本文とラベルを含む応答。大きすぎる分は、大きい項目を落として JSON として有効な形のまま切り詰める |
| is_truncated | INTEGER | NOT NULL、既定 0 | |
| updated_at | TEXT | NOT NULL | |
| storage_generation | INTEGER | NOT NULL、既定 0、0 以上の安全な整数 | 取得を始めたときの組織の保存世代。既存の応答は世代 0 |

UTF-8 で 512 KiB に単独でも収まらないトップレベルの項目を落とす。残りの合計が上限を超える場合は、本文とラベルを優先し、ほかの大きい項目から落とす。残した項目は元の順で書く。本文と応答は API の返り値とログに含めない。

- 同期の開始時と書き込み直前に、共通 DB の `organizations.stores_source_payload` が 1 であることと世代の一致を確かめる。設定変更と書き込みが重なる場合は下の「`source_payload_cleanup_generations`」の条件で扱う。
- 1 から 0 に切り替える共通 DB の更新と同じトランザクションで、トリガーが世代を1つ進め、DB の現在時刻を消去の予定日時にする。0 から 1 に戻しても、消去の予定は残る。
- 毎分の定期処理は消去予定を過ぎた組織を古い予定から処理する。接続や稼働状態を問わず、ワークスペースの所属で絞り、記録した世代より前の応答を1文32件ずつ消す。処理は組織 DB の `batch()` で行う。失敗や上限で残った分は、次の回から再試行する。共通 DB で予定を更新・解除する場合は、読んだ世代と予定日時の両方が一致することを条件にする。
- 応答はタスクを作成・更新したときだけ、属性と同じ組織 DB の `batch()` で書く。対象は GitHub の Issue、PR、レビュー依頼で、手動・定期とも同じ経路を使う。応答の合計が大きい頁は、同じ項目の文を1回の `batch()` に保って分ける。
- 1 に切り替えても取り直さない。次に同期で更新された項目から、その同期が取得を始めたときの世代で保存する。消去処理より先に再有効化した場合も、新しい世代の応答は残る。

### source_payload_cleanup_generations

定期消去後に古い同期が応答を復活させないための、組織 DB 内の境界。組織に1行あり、行が無ければ最低世代は 0 とみなす。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| organization_id | TEXT | PK | 組織の ID |
| minimum_generation | INTEGER | NOT NULL、0 以上の安全な整数 | 保存できる最低世代。消去の `batch()` で進め、古い処理が遅れても戻さない |

同期は取得前に `readSourcePayloadGeneration` で保存が有効な場合の世代を読み、書き込みの直前にも共通 DB で同じ世代が有効か確かめる。組織 DB では応答を書く SQL 自体に `sourcePayloadGenerationAllowed` を入れる。既存の応答を更新するときは、既存行より古い世代で上書きしない条件も加える。この条件は新規・既存タスク、個別照合、レビュー依頼の各経路の応答の書き込みに適用する。共通 DB の読み直しの直後に無効化された場合も、消去の `batch()` より前に書いた旧世代の行は消去され、後に書こうとした行は SQL で外れる。世代が変わった同期でタスクの属性だけが更新された場合、応答は次にその項目が更新されたときに保存する。差分の起点は巻き戻さない。

### task_field_values

タスクの決まった欄の中身。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| task_id | TEXT | PK、FK tasks | |
| field_id | TEXT | PK、FK detail_fields | |
| value_md | TEXT | NOT NULL | 空にしたら行を消す |
| filled_via | TEXT | NOT NULL、既定 `manual` | CHECK で `manual`、`template` に限る。移行前の値は `manual`。値を手で変えたら `manual` にする。正規化後の値が同じときは更新しない。将来の `ai` は `docs/ai.md` |
| updated_by | TEXT | NOT NULL、FK users | |
| updated_at | TEXT | NOT NULL | |

- 索引: `(field_id)` と `(updated_by)`。どちらも外部キーの検査（主キーの2番目の `field_id` には先頭の列の索引が使えない）。主キーの先頭の `task_id` が、タスクへの外部キーの検査とタスクごとの読み出しを引く（`migrations/0016_add_task_field_values.sql`）。
- `CHECK (filled_via IN ('manual', 'template'))`。
- `CHECK (length(value_md) BETWEEN 1 AND 100000)`。空は持たず（空にしたら行を消す）、上限は `tasks.body_md` と同じ。アプリが守る上限は 1 万字で、下の「書く」の決まりに従う。
- 組織の中の表で、`workspace_id` は持たない（タスクを通してワークスペースと組織に結ぶ）。読む文も書く文も、タスクと欄を同じワークスペースの行として確かめてから触る。組織を消すときは `task_id` からタスクを通して消す（`scripts/purge-organization-sql.ts` の `task` の範囲）。
- 読み（`task-detail`）: 削除していない欄を `position, id` の順に値つき（`fields`。書かれていなければ `value_md` が null）で返す。バックログのタスクか（`in_backlog`。`tray = 'backlog'`）も返し、引き出しは今日やるの印と依頼先を直せるかに使う。
- 未記入の判定は持たない。#173 で入れた、未記入の行の印（`backlog-tree` の `unfilled`）、全体の件数（`unfilled_count`）、`task-detail` と `task-field-set` と `task-create` の `unfilled`、`plan-summary` の `lanes[].unfilled_count` は、#1263 で画面の印と件数ごと外した。空の欄は、`fields` の `value_md` が null かで分かる。完了の時点で欄がすべて埋まっているかを見る処理は、いまは無い。
- 書く（`task-field-set`、`member` の書き込み）。入力は `task_id`、`field_id`、`value_md`、`read_md`。`value_md` は `stories.body_md` と同じ正規化を通し（改行をそろえ、前後の空行と末尾の空白を落とす。1 万字まで。空白だけは null）、null なら行を消す。正規化した値が変わったときは `filled_via = 'manual'` を同じ文で書く。`read_md` は書く人が読んだときの値で、行が無ければ null。読んだ値のままなら書き、違えば 409（`conflict`、理由は `changed`。`taskFieldConflictReasons`）で断り、上書きも削除もしない。書く文の条件にする: 行が無い欄に書くのは `INSERT ... SELECT ... WHERE NOT EXISTS (その行)`、行のある欄に書くのは `UPDATE ... WHERE value_md = :読んだ値`、空にするのは `DELETE ... WHERE value_md = :読んだ値`。どれも、閉じていないワークスペース、削除していないタスク、削除していない欄（同じワークスペース）の `EXISTS` も条件にする。書く値と読んだ値が同じなら何も書かず、履歴も残さず、今の行を返す（今の行が読んだ値と違っても断らない）。書く文が0行だったとき、読み直した今の値がすでに書こうとした値（空にするなら行なし）と同じなら、成功した書き込みの再送（か同じ値を同時に書いた片方）として、409 にせず 200 で今の値を返す（履歴は先に通った書き込みの1件だけ）。同時に同じ欄へ書くと、先に通った 1 つだけが書き、負けた方は 409 の `changed`。完了したタスクにも書ける。取り込んだタスクにも書ける。
  - 無いタスク・削除した欄・別のワークスペースと別の組織のタスクと欄は 404（存在しないときと区別しない）。閉じたワークスペースは 409 の `workspace_closed`。出力は書いた後の欄（`{ id, name, value_md }`）。
  - 履歴は `change_logs`（`entity_type = 'task'`、`entity_id` はタスク、`action = 'update'`）に `{"field": [前, 後]}` の形で、値の全文は入れず、欄の `{ id, name }`（その欄に値があった／あるとき。名前は書いた時点の欄の名前）か null（無かった／無くなる）だけを残す。書いた（なし → あり）は `[null, {id, name}]`、直した（あり → あり）は `[{id, name}, {id, name}]`、空にした（あり → なし）は `[{id, name}, null]`。直前の書き込みが行を変えたときだけ、同じ `batch()` で入れる（`previousStatementChanged`）。`task-history` は `field` を `{ id, name }` か null で返し、画面は「『受け入れ基準』を書いた／直した／空にした」と出す。
  - 書き込みの単位は「書き込みの単位」の「決まった欄の値」。

### task_templates

ワークスペースで繰り返し使う雛形。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | PK | |
| workspace_id | TEXT | NOT NULL、FK workspaces | |
| name | TEXT | NOT NULL | 雛形の名前 |
| story_title | TEXT | | 空なら既存ストーリーへの追加専用 |
| story_acceptance_criteria_md | TEXT | | |
| story_body_md | TEXT | | |
| story_category_id | TEXT | FK categories | |
| revision | INTEGER | NOT NULL | 雛形と配下の項目・値をまとめた版。いずれかを変更すると進める |
| created_at | TEXT | NOT NULL | |
| updated_at | TEXT | NOT NULL | 雛形と配下を最後に変更した日時 |

- `workspaces.organization_id` で組織を確かめ、`workspace_id` で絞る。作成・編集・削除はリーダー（管理者を含む）、適用はメンバー。閉じたワークスペースへの書き込みは断る。同じワークスペースへの外部キーの参照先として `(workspace_id, id)` を一意にし、`story_category_id` に索引を置く。
- ストーリーのタイトルが空ならストーリーの情報を保存しない。本文、受け入れ条件、区分は対応するストーリーの欄と同じ制約に従う。項目と値の本文も、作られるタスク・決まった欄と同じ長さの CHECK を持つ。
- 雛形の作成・編集・削除は項目・値と履歴を含めて1回の `batch()` で書く。編集と削除は読み取った版を照合し、違う場合は書き込まず再読み込みを返す。適用済みの行とは履歴の写しで結ぶ。解約した組織の消去 SQL（`scripts/purge-organization-sql.ts`）には、値、項目、雛形の順に消す処理をマイグレーションと一緒に足す。コードを戻した後も、雛形の表がある間は追加後の生成器を使う。

### task_template_items

雛形に登録するタスク。1つの雛形に1〜50件。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | PK | |
| workspace_id | TEXT | NOT NULL、FK workspaces | |
| template_id | TEXT | NOT NULL | `workspace_id` と組にした外部キーで、同じワークスペースの雛形を指す |
| title | TEXT | NOT NULL | |
| points | INTEGER | | タスクと同じ |
| body_md | TEXT | | タスクの本文と同じ |
| repository_id | TEXT | FK repositories | |
| due_offset_days | INTEGER | | 空は期日なし。開始日を0日目とする非負の整数 |
| position | INTEGER | NOT NULL | 雛形の中での順序 |
| created_at、updated_at | TEXT | NOT NULL | |

- `(template_id, position)` を一意にする。組織を確認したワークスペースで絞り、雛形も同じワークスペースに結ぶ。外部キーの検査に `(workspace_id, template_id)` と `repository_id` の索引を持つ。ポイントはタスクと同じ列挙の CHECK を持つ。期日のずれは非負の整数の CHECK を持つ。
- 適用時のタイトルは `{対象}` の差し込み後に検査する。期日が暦の範囲を超える場合は作成前に断る。

### task_template_item_field_values

雛形のタスクの決まった欄の値。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| item_id | TEXT | PK、FK task_template_items | |
| field_id | TEXT | PK、FK detail_fields | |
| value_md | TEXT | NOT NULL | タスクの決まった欄と同じ。空は行を持たない |
| created_at、updated_at | TEXT | NOT NULL | |

- `task_field_values` と同じく `workspace_id` を持たず、項目と雛形を通して組織・ワークスペースで絞る。外部キーの検査のため `field_id` に索引を置く。保存時は欄、区分、リポジトリが同じワークスペースにあることを確かめる。プレビュー時点で削除済みの欄の値は飛ばし、削除済みの区分・リポジトリは空にする。プレビュー後に参照先が消えた場合は、除外後の内容で再確認を求める。

### comments

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | PK | |
| workspace_id | TEXT | NOT NULL、FK workspaces | |
| task_id | TEXT | NOT NULL、FK tasks | |
| author_user_id | TEXT | NOT NULL、FK users | |
| body_md | TEXT | NOT NULL、`CHECK (length(body_md) <= 100000)` | Markdown。削除したら空文字にする |
| edited_at | TEXT | | 最後に直した日時。入っていれば「編集済み」 |
| deleted_at | TEXT | | 入っていれば「削除されました」 |
| deleted_by | TEXT | FK users | 消した人。本人でなければ画面は「〇〇が削除しました」 |
| created_at | TEXT | NOT NULL | |

- 消したら中身がどこにも残らないようにする: `CHECK ((deleted_at IS NULL) = (body_md <> ''))`（消していない行の本文は空でなく、消した行の本文は空）、`CHECK ((deleted_at IS NULL) = (deleted_by IS NULL))`。編集の前の本文も残さない（`edited_at` と、`change_logs` の「誰がいつ直したか」だけを書く。前の本文を履歴に残すと、消した後も履歴に残るため）。
- 索引: `(task_id, created_at, id)`（`comments_task`）。一覧の並びとカーソルに `id` まで使う。
- 索引: `(workspace_id, created_at, id) WHERE body_md <> ''`（`comments_workspace_created`、`migrations/0037_add_recent_activity_indexes.sql`、#1262）。ホームの「最近の更新」（`recent-activity`）が、ワークスペースの消していないコメントを `created_at` と `id` の降順で引く。部分索引にするのは、前の版の `comment-list`（タスクで引く一覧と件数）が計画を取られないようにするため。全部の行を持つこの列構成の索引が `comment-list` の件数の文に選ばれると、ワークスペースの全コメントを読んでタスクで絞る計画になる。条件は `deleted_at IS NULL` でなく `body_md <> ''` にした（`CHECK ((deleted_at IS NULL) = (body_md <> ''))` で同じ行になる）。`comment-list` の件数の文は `deleted_at IS NULL` を持ち、`deleted_at IS NULL` の部分索引にするとそれに選ばれるため。`body_md <> ''` は `comment-list` のどの文にも無い。`recent-activity` のコメントの文は、同じ式を文字のまま書く（`src/server/db/recent-activity-filter.ts`。束縛した値では SQLite が部分索引の条件を示せない）。`test/recent-activity.test.ts` が、一覧が対象タスクのコメントを並べ替えなしに読めること、件数が索引で対象タスクに絞られること、`recent-activity` が部分索引を使うことを実行計画で確かめる。
- 索引（外部キーの検査）: `(author_user_id)`、`(deleted_by) WHERE deleted_by IS NOT NULL`。
- 索引: `(workspace_id, task_id, created_at, id)`（`comments_workspace_task_fk`）。先頭列はワークスペースの外部キーの検査に使う。コメント一覧と件数は、ワークスペースとタスクで絞って引ける。一覧の並びには `created_at` と `id` を使う。
- 操作は `comment-list`、`comment-create`、`comment-update`、`comment-delete`（どれも `member`。閉じたワークスペースでは読むだけで、書く3つは 409 の `workspace_closed`）。対象のタスクは `task-detail` と同じ（そのワークスペースの削除していないタスク。受信箱、アーカイブ、完了済みも含む）で、それ以外（無いタスク、削除したタスク、別のワークスペースと別の組織のタスクとコメント）は 404。存在（404）を権限（403）より先に決める。
- 一覧（`comment-list`）は、そのタスクのコメントを `workspace_id` で絞り、新しい順（`created_at` の降順、同じなら `id` の降順）に 51 件読んで、50 件を古い順（書いた順）にして返す。51 件目があれば、返した中で最も古いコメントの `{ created_at, id }` を `next` にし、次は `before` に渡して `created_at < :c OR (created_at = :c AND id < :id)` で読む。消したコメントも本文を空にして返し、50 件に数える。添えるのは、消していないコメントの数（`count`。タブの「コメント N」）、時刻を出すワークスペースの `timezone`、書いた人と消した人の今の名前（組織で絞った `users`。抜けた人、無効にされた人も名前を出す）、呼んだ人が直せるか（`can_edit`。書いた本人）と消せるか（`can_delete`。書いた本人とリーダー、管理者。`mayDeleteOwned` と同じ判定）。どちらも消したコメントと閉じたワークスペースでは偽。
- 一覧は、1件 10 万字までの本文を 50 件まで全文で返すので、応答が大きくなりうる。最悪は、4 バイトの文字（絵文字など）だけの 10 万字が 50 件並ぶときで、本文だけで約 20MB（JSON の逃がしで増えればそれ以上）。作成と編集はアカウントごとに 10 分に 30 回までなので、1人がこの状態を作るには数十分かかる。タスクの本文と同じ上限で、今はそのまま許す。困ったら、長い本文は先頭だけを返し、全文は1件ずつ読む形にする。
- 本文は、タスクの本文と同じ整え方（改行を `\n` にそろえ、前後の空行と末尾の空白を落とす）をし、空か空白だけなら 400。10 万字（コードポイント）を超えるか見えない文字を含めば 400。
- 直せるのは書いた本人だけ（リーダーと管理者も、人のコメントは直せない）で、それ以外は 403 の `forbidden`。版の番号は持たず、後から保存したほうを生かす。整えた本文が今と同じなら何も書かない。消せるのは書いた本人とリーダー（管理者を含む）で、それ以外は 403。消えたコメントへの編集と削除は、404 でなく 409 の `conflict`（`details.reason: 'deleted'`）で断る（消したコメントは「削除されました」として一覧に残り、見えているのに無いことになるため）。書き方は「書き込みの単位」の「コメントの作成」「コメントの編集」「コメントの削除」。

### attachments

タスクの履歴では添付の追加と削除の両方を表示する。`task-history` の添付の前後の値は ID や名前を返さず件数（元の値が null なら null）とし、削除は前に件数・後に null を返す。 保存時の履歴は `attachments: [null, [{id}, …]]`、削除時は `attachments: [[{id}], null]` とする。

添付ファイルの情報。`migrations/0018_add_attachments.sql` で作る組織の中の表。ファイルの中身は R2 に置く。

`attachment-list` は現在のワークスペース所属者（管理者を含む）が、削除していない同じワークスペースのタスクの確定した添付を読む操作。入力は `workspace_id`、`task_id`、任意の `after: { attached_at, id }`。画像・動画と本文に差し込んだ画像も含め、`attached_at` と `id` の降順で50件ずつ返す。51件目で続きの有無を判定し、続きがある場合だけ `next_cursor` を返す。未添付・別タスク・コメント・ストーリー・エピックの添付を混ぜない。出力は名前・型・容量・上げた人と名前・日時・削除可否。閉じたワークスペースでは削除不可。カーソルの行自体を消しても、添付した日時とIDの境界から続きを読む。 カーソルの日時はミリ秒3桁の UTC の形に限る。表示する上げた日時は `created_at` のままとし、昔上げたファイルを後から付けた場合も最初のページに出る。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | PK | |
| workspace_id | TEXT | NOT NULL、FK workspaces | |
| task_id | TEXT | FK tasks | |
| story_id | TEXT | FK stories | |
| epic_id | TEXT | FK epics | |
| comment_id | TEXT | FK comments | |
| object_key | TEXT | NOT NULL、UNIQUE、`CHECK (typeof(object_key) = 'text' AND object_key <> '')` | R2 のキー。`<organization_id>/<workspace_id>/<id>` |
| file_name | TEXT | NOT NULL、`CHECK (typeof(file_name) = 'text' AND length(file_name) BETWEEN 1 AND 255)` | 上げたときのファイル名。255字まで（コードポイントで数える。JS の `.length` の UTF-16 の数とは違う）。SQLite の `length` は最初の NUL の手前までしか数えないので、NUL と制御文字は上げる操作の入口で 400 にする |
| content_type | TEXT | NOT NULL、`CHECK (typeof(content_type) = 'text' AND content_type <> '')` | 中身の先頭のバイトで確かめた種類。分からなければ `application/octet-stream` |
| size_bytes | INTEGER | NOT NULL、`CHECK (typeof(size_bytes) = 'integer' AND size_bytes BETWEEN 1 AND 52428800)` | 整数に直せない値（`1.5`）は INTEGER の列でも REAL のまま入るので、型も確かめる |
| uploaded_by | TEXT | NOT NULL、FK users | 消す権限に使う |
| attached_at | TEXT | | 付く先が決まった日時。空なら書いている途中で上げたもの |
| created_at | TEXT | NOT NULL | |

- 上げる操作は `POST /api/<slug>/attachment-upload`（`member`、`workspace: true`、`write`、`body: 'binary'`）。入力 `{ workspace_id, file_name }` の JSON を `encodeURIComponent` してヘッダー `X-Operation-Input` に入れ、本文はファイルのバイトにする。ファイル名は制御文字と見えない文字（BOM を含む）を断り、片割れのサロゲートを含む文字列は 400 の `invalid_input` で断り、前後の空白を除いて `shortTextProblem(name, 255)` で検査する。字数はコードポイントで数える。
  - 断る順は、登録の今の順（認証、同意、組織、権限、API トークンの範囲、回数の上限）→ ヘッダーの入力 → `Content-Length` → ワークスペースの確かめ。ヘッダーが無い、URL の復号や JSON の解析に失敗、スキーマに合わないときは 400 の `invalid_input`。`Content-Length` が無い、10進の整数でない、0 のときも 400。52428800 を超えると 413 の `invalid_input`。別の組織と存在しないワークスペースは 404、同じ組織の所属していないワークスペースは 403（管理者は通る）、閉じていれば 409 の `workspace_closed`。ここまで本文を読まずに断る。
  - 種類は先頭の最大 64 バイトで決め、拡張子と申告の `Content-Type` は使わない。PNG（`89 50 4E 47 0D 0A 1A 0A`）、JPEG（`FF D8 FF`）、GIF（`GIF87a` / `GIF89a`）、WebP（`RIFF` と8バイト目から `WEBP`）を、それぞれ `image/png`、`image/jpeg`、`image/gif`、`image/webp` にする。4バイト目から `ftyp` があり、major brand が `isom`、`iso2`、`iso4`、`iso5`、`iso6`、`mp41`、`mp42`、`avc1`、`dash`、`M4V ` のどれかなら `video/mp4`。EBML（`1A 45 DF A3`）のヘッダーの DocType が `webm` なら `video/webm`。それ以外（HEIC、AVIF、QuickTime、DocType が `matroska` のものを含む）は `application/octet-stream`。
  - 本文を丸ごとメモリに読まず、`FixedLengthStream(Content-Length)` を通して R2 に流す。宣言した長さと実際の本文が違えば保存に失敗する。キーは確かめた組織とワークスペースの ID と新しい行の ID から `<organization_id>/<workspace_id>/<id>` にする。R2 に書いた後、Kysely の組織の入口の `batch()` で付く先のない行を入れる。`attached_at` は空、`uploaded_by` は呼んだ人、`size_bytes` は `Content-Length`、`content_type` は判定した種類。
  - R2 への書き込みか行の挿入に失敗したら、そのキーを R2 から消してから 500 の `internal` を返す。削除にも失敗したら、キーを出さずに、消せなかった件数を `level`、`code`（`internal`）、`requestId` とともにログに出す（残りは運用の削除手順で確かめる）。応答は `{ id, file_name, content_type, size_bytes, created_at }`。行の `id` は UUIDv7 で、`created_at` は R2 に書き終えた後の時刻（`now()`）。回数の上限は、仮にアカウントごとに 10 分に 60 回（組織の合計の上限（#68 のストーリー E）と付く先のない行の掃除（#746）が入るまで、1人が R2 に積む速さを抑える。両方が入ったら外す）。枠はアカウントごとで、組織をまたいで同じ枠を使う。登録の関数が入力を読む前に数えるので、400 と 413 で断った呼び出しも1回に数える（ほかの回数の上限と同じ数え方で、蓋の目的は1人が送る回数を抑えることにある）。所属、閉じたこと、組織の停止は本文を流す前に1回だけ確かめ、`INSERT` には条件を付けない。流している間に外されたか閉じられたときも行が入るが、付く先のない行は上げた本人にしか見えず、付ける操作が権限を確かめ直し、掃除で消える。R2 に書いた後で Worker が止まった（`catch` まで届かない）ときは、行の無いファイルが残り、掃除（行を起点にする）では消えない。生きている組織では拾わず、解約した組織を消すときにまとめて消える（`docs/operations.md` の「解約した組織のデータを消す」の手順 7）。`operation-list` から外す。API トークンでは呼べない（403。一覧に出ない操作をトークンで呼べないのと同じ判定）。
- 付く先は4つの列のうち多くても1つ: `CHECK ((task_id IS NOT NULL) + (story_id IS NOT NULL) + (epic_id IS NOT NULL) + (comment_id IS NOT NULL) <= 1)`。付く先が決まったら `attached_at` を入れる: `CHECK ((attached_at IS NULL) = (task_id IS NULL AND story_id IS NULL AND epic_id IS NULL AND comment_id IS NULL))`。
- 起票の画面やコメントの欄では、保存する前に上げるため、付く先のない行を先に作る。保存したときに、保存の操作が持つ添付の ID の行（本文に差し込んだ画像と、差し込まない画像でないファイルの両方。本文の参照の有無には頼らない）へ、付く先を入れる。上げた人が呼んだ人で、同じワークスペースの、付く先のない行だけを付ける。付く先のないまま1日たった行とファイルは定期処理で消す。
  - 付ける文: 付く先の列と `attached_at` を入れる `UPDATE` を、保存の操作（タスク、ストーリー、エピック、コメントの作成と変更）と同じ `batch()` の最後に入れる（「書き込みの単位」の付ける文）。別の `batch()` に分けない。条件は `id IN (渡した ID)`、`workspace_id`、`uploaded_by = :呼んだ人`、`attached_at IS NULL`。付く先の行が書けたことも条件にし（作成は作った行の `EXISTS`、変更はこの要求が書いた行の `EXISTS`）、付く先が書けずに添付だけが付くことを起こさない。渡した ID が0件なら、付ける文も下の件数の条件も足さない。
  - 全部か何もしないか: 保存の主な文（作成の `INSERT ... SELECT`、変更の `UPDATE`）の条件に、渡した ID のうち上の4つの条件に合う行の数が渡した ID の数と等しいことを足す。1つでも合わなければ何も書かない（付く先も添付も）。
  - 断り方: 条件に合わない ID は黙って読み飛ばさず、決まった形で断る。断る順は、入力（下の件数の上限。400）、その操作の今の順（無い付く先の 404、権限の 403、閉じたワークスペースの 409、親や付く先の状態の 409）、添付の 404、添付の 409。渡した ID の行を、その操作のほかの読み出しの後に、ワークスペースで絞って読み、合わなければ何も書かずに断る。読んでから書くまでに変わったとき（定期処理が消した、別の保存が付けた）は、件数の条件で何も書かず、読み直して同じ順で断る。無い ID、別の組織か別のワークスペースの ID、他の人が上げて付く先のない ID は、どれも存在しないときと同じ 404（`not_found`）。付く先のある ID（同じ付く先に付いたものも）は 409（`conflict`、`details.reason` が `attachment_attached`）。404 に当たる ID が1つでもあれば 404 を返し、無ければ 409 を返す。どちらも `details.attachment_ids` に、渡した ID のうちその理由に当たったものを入れる（呼んだ人が送った ID を返すだけ）。画面は、404 ならその ID を書いている途中の添付から外し、本文を保ったまま上げ直しを促す。
  - 付く先のない行は上げた本人にだけ見せる。返す（`/api/<slug>/attachments/<id>`）と消すは、付く先のない行なら `uploaded_by` が呼んだ人のときだけで、ほかの人（リーダーと管理者を含む）には存在しないときと同じ 404 を返す。付く先ごとの一覧には出ない（画面は上げたときの応答の ID を持つ）。本人が書いている途中で外すときは、付く先が無いので `change_logs` を書かず、`DELETE` の条件に `uploaded_by`、`workspace_id`、`attached_at IS NULL` を入れ、行が消えたときだけ R2 のファイルを消す。消えなければ（読んだ後に保存が付けた）読み直し、付く先のある行として「添付ファイルを消す」の決まりで扱う。
  - 件数の上限: 1回の保存で付ける ID は20件まで（`ATTACHMENTS_PER_SAVE`）。21件以上と、同じ ID を重ねて送ったものは 400（`invalid_input`）。D1 の束縛は1文100個までで、1文ごとに数える。最も多いのは作成と変更の主な文で、今の列と条件の値に、件数の条件の ID の20個と `workspace_id`、`uploaded_by`、件数の3個を足しても収まる見込み（組織の休日の登録が1文20行に区切るのと同じ目安）。実装では、最も束縛の多い文を20件で組んで100個以下であることをテストで確かめ、上限を上げるときは数え直す。画面は、書いている途中で上げた添付が20件に達したら、それ以上を上げずに上限を知らせる。
  - 付く先のない行を消す定期処理: 毎時0分の定期処理で、停止していない組織ごとに、読まずに1文で消す。`DELETE FROM attachments WHERE id IN (SELECT id FROM attachments WHERE workspace_id IN (SELECT id FROM workspaces WHERE organization_id = :組織) AND attached_at IS NULL AND created_at < :基準の時刻の1日前 LIMIT 50) AND attached_at IS NULL RETURNING object_key`（D1 は `DELETE ... LIMIT` を受けないので「期限切れの行の掃除」と同じ形。基準の時刻は `controller.scheduledTime`）。消した件数が50に届いたら同じ文をもう一度送り、1つの組織に送る文は20回まで、かつ定期処理の開始から20秒までとし、次の回は進捗の後ろの組織から続きを処理し、処理途中で止まった組織の残りは次の全走査で消す。R2 からは `RETURNING` が返したキーのうち `<organization_id>/` で始まるものだけを、まとめて消し、終わるまで待つ。始まらないキーは消さず、その件数をログに出す。読んでから消すまでに保存が付けた行は `attached_at IS NULL` に当たらず残る（付けたほうを残す）。先に消された行を付けようとした保存は、件数の条件で何も書かず 404 で断る。R2 より D1 を先に消すのは、逆にすると、消すまでの間に付いた行がファイルの無い行になるため。1つの組織が失敗しても残りの組織は続け、全部を終えてから定期処理は例外で終わる。
  - 定期処理の実装は `src/server/scheduled/cleanup-attachments.ts`、削除の文は `src/server/db/cleanup-attachments.ts`。組織の一覧は共通の入口で停止していない組織だけを ID 順に50件ずつ読む。停止の確認から削除までの窓は「入ってから書くまでの停止」と同じ扱いにする。組織の中の入口は削除の関数の中でだけ作り、組織のワークスペースで絞る。空振りや失敗も含め、削除の文を送る回数は全体で200回までにする（1組織の20回と全体20秒の上限も併用）。時間や回数の上限に達したら新しい削除を始めず、既に消した行の R2 の削除は終わるまで待つ。積み残しがありうる回は件数と上限の到達をログに出す。
  - 走査の進捗は R2 の内部オブジェクト `system/cleanup-attachments-cursor` に保存する（添付のキーの先頭は UUID の組織 ID なので重ならない）。本文は最後に処理した組織の ID だけで、全組織を見終えた回は空に戻す。全体の時間や回数の上限で止まった次の回は、その ID より後から続け、先頭の組織だけを繰り返して後ろに届かなくなることを防ぐ。1組織の回数の上限に達した分と、失敗した組織は、次の全走査で再試行する。全体の時間や回数の上限で組織の途中に止まった場合も、残りの行は次の全走査まで待つ。進捗をその組織に留めると、常に大量の行がある先頭の組織が後ろを止めうるため、この順にする。全体の200文は組織あたり少なくとも1文使うので、停止していない組織が4,800件なら、全組織を1周するだけで最短でも24回（24時間）かかる。行が多い場合や時間の上限に達する場合はさらに長くなる。ログの `complete` が24時間に一度も真にならない規模では、期限どおりの掃除を保つため、頻度・予算または走査の分割を見直す。進捗を読めなければ削除を始めず失敗し、保存が失敗したときは消した行を戻さず失敗する（再走査しても DELETE の条件で安全にやり直せる）。進捗の本文が64バイトを超えていれば先頭からやり直す。進捗にはファイル名やキーを入れず、ログにも本文を出さない。
  - R2 の削除が失敗しても D1 の行は戻さない。消せなかったキーの数だけをログに出し、キーと例外の文は出さない。残ったファイルは「行の無いファイル」の扱いで、解約した組織の削除手順で消す。組織の合計の上限と掃除で容量を守るため、アップロードの仮の回数の上限は使わない。
  - タスクの `task-update`、決まった欄の `task-field-set`、コメントの `comment-create` と `comment-update` は、任意の `attachment_ids` を受ける。タスクと決まった欄は `task_id`、コメントは `comment_id` だけを添付の付く先に入れる。本文が変わらなくても、添付があれば保存する。決まった欄が空のまま添付だけを保存するときは欄の行を作らず、タスクの更新を条件にして付ける。タスク・欄・コメント編集の履歴は `attachments: [null, [{id}, …]]` を既存の変更と同じ履歴に足す（本文・ファイル名は残さない）。コメント作成はコメント行そのものを記録とする。
  - 後のストーリーで決めること（#68）: ストーリーの変更の履歴の結び方（今は時刻と値の一致）を `previousStatementChanged` へ移すか、付く先のない行を管理画面の数でどう扱うか。容量制限では未添付も合計に含める。
- 消すときは行を物理削除する。論理削除にしないのは、戻す手段がなく、残すと容量の上限に数え続けるため。消したことは付く先の `change_logs` に残す。
- 組織の合計は、組織のワークスペースの `size_bytes` と、組織および各ワークスペースの Wiki の最新本文・過去版（題を含むUTF-8のバイト数、削除後30日の保持分を含む）を上げるたびに合算する。集計は保存しない。添付と Wiki の書く文が、同じ時点の使用量と増分で上限を確かめ、同時の要求でも超えない。上げたことで80%を超え、`organizations.attachment_quota_warned_at` が空なら、管理者全員に通知し、その日時を入れる。
- 添付ファイルの一覧は、付く先ごとに画像と動画を含むすべての行を返す。一覧の行に出す容量は `size_bytes`、上げた人は `uploaded_by`、上げた日時は `created_at`（書いている途中で上げたものが後で付く先に付いても、上げた日時は変わらない。`attached_at` は出さない）。本文に差し込んだ画像も、一覧の行として残る。
- 画面と Markdown からは `/api/<slug>/attachments/<id>` で参照する。本文への画像の差し込みは Markdown の `![説明](…)` だけで、`<img>` タグは使えない（`(…)` に入れる参照の書き方は、差し込みの実装で、この URL とそろえて決める）。返すときは権限を確かめ、`X-Content-Type-Options: nosniff` と `Cache-Control: private` を付ける。画像として出す4種類（PNG、JPEG、GIF、WebP）と動画として再生する2種類（MP4、WebM）以外は `Content-Disposition: attachment` で返す。動画は Range リクエストに応える。
  - GET（操作 `attachments`、`response: 'binary'`）は、組織の `workspaces` と結合して `organization_id` で絞り、同じ文で現在の所属（管理者を除く）を確かめ、未添付なら `uploaded_by` と本人の一致、付く先4列と `attached_at` が空であることも確かめる。R2 のキーも組織・ワークスペース・添付の ID と照合する。本人以外の未添付、未所属のワークスペース、ストーリー・エピックに付いた行は、この版では存在しないときと同じ 404。タスクに付いた行は削除されていない同じワークスペースのタスク、コメントに付いた行は削除されていない同じワークスペースのコメントと親タスクがある場合に限り、現在のメンバーと管理者が読める。R2 の本文をストリームのまま返し、メタデータの Content-Type は使わない。CSP の sandbox と `default-src 'none'`、`frame-ancestors 'none'` を付け、Cache-Control は権限の取消後に再検査できる `private, no-store` にする。ダウンロード名、Range、HEAD とエラー時のヘッダーは `docs/development.md` の「添付ファイルの配信」。
- 索引: `(task_id)`、`(story_id)`、`(epic_id)`、`(comment_id)` をそれぞれ NOT NULL の部分索引で、`(workspace_id)`（外部キーの検査）、`(workspace_id, created_at) WHERE attached_at IS NULL`（付く先のない行を消す定期処理。組織のワークスペースで絞るので `workspace_id` を先頭にする）、`(uploaded_by)`（外部キーの検査）。

### sprints

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | PK | |
| workspace_id | TEXT | NOT NULL、FK workspaces | |
| name | TEXT | | 空なら期間を名前として出す |
| goal | TEXT | | スプリントゴール |
| start_on | TEXT | NOT NULL | |
| end_on | TEXT | NOT NULL | 最終日 |
| status | TEXT | NOT NULL、`planned`、`active`、`closed` | |
| extended_days | INTEGER | NOT NULL、既定 0 | 延長した日数の合計。1以上ならベロシティから除く |
| is_goal_achieved | INTEGER | | 終了のときの記録。ゴールがなければ空 |
| started_at | TEXT | | |
| started_by | TEXT | FK users | |
| closed_at | TEXT | | |
| closed_by | TEXT | FK users | |
| deleted_at | TEXT | | 始まっていないものだけ |
| created_at、updated_at | TEXT | NOT NULL | |

- `CHECK (julianday(end_on) - julianday(start_on) BETWEEN 0 AND 27)`。長さは1〜28日。
- 一意: `(workspace_id) WHERE status = 'active' AND deleted_at IS NULL`。進行中は1つ。
- 索引: `(workspace_id, start_on) WHERE deleted_at IS NULL`。
- 索引（外部キーの検査）: `(started_by) WHERE started_by IS NOT NULL`、`(closed_by) WHERE closed_by IS NOT NULL`。
- 索引（外部キーの検査）: `(workspace_id)`。
- 期間を重ねないことはアプリが検査する。重なりは、同じワークスペースの削除していないスプリント（終了したものも含む。変える行そのものは除く）のうち `start_on <= :最終日 AND end_on >= :開始日` のものがあることで、作成と変更の書く文の条件（`NOT EXISTS`）に入れる。読んでから書くのではないので、2つの画面から同時に同じ期間を作っても、後の要求の文は先に入った行を見て何も入れず、409 の `conflict`（`details.reason` は `overlap`）になる。延長で後ろのスプリントを重なる分だけ押し出すときは、1回のバッチで全部を書き直す。間の空きで吸収できる分は動かさず、重ならないスプリントが出たらそこで止める。
- 名前は前後の空白を除いて 0〜100 字で、空（空白だけを含む）は `NULL`。字数の数え方と断る文字は `workspaces.name` と同じ（`src/shared/sprint.ts`）。長さは 1〜28 日で、開始日は今日より前でもよい。開始の操作（`sprint-start`）は、最終日がワークスペースの今日（タイムゾーンで数える）より前のスプリントを断る（409 の `conflict`、理由は `ended`）。開始日より前に始めることは許す。ゴールは始めるときに書く任意の文で、前後の空白を除いて 0〜200 字（コードポイントで数える）。改行は LF にそろえて入れられ、断る文字は名前と同じ（改行とタブは通す）。空白だけのゴールは空と同じで `NULL`（`src/shared/sprint.ts`）。始まっていないスプリントのゴールは `NULL`。
- 一覧（`sprint-list`、`member`、読み取り）は、削除していない `planned` と `active` を `start_on` の順に返し、作るときの初期値（開始日、長さ、`sprint_name_template`、`sprint_number_next`）を添える。各スプリントには、入っている削除していないストーリー（`stories`。`id`、`title`、`points`、`completed_at` を `position`、`id` の順。#1933。画面がポイントの合計、開始のダイアログの未見積もり、終了のダイアログの「配下がすべて完了なのに完了していないストーリー」の件数に使う）と、入っている削除していないタスク（`tasks`。`id`、`title`、`points`、担当（`{ id, name }` か null）、`completed_at`）を、列の順（`ORDER BY is_done, position, id`）、その中の `column_position`、`id` の順（同じ列の同じ位置の行は `id` の順）で添える。件数はその長さ。スプリントから引いてタスクを結び（`FROM sprints CROSS JOIN tasks`）、タスク側は `tasks_sprint_column` の索引で引く。計画の画面が、スプリントの行に入っているタスクを並べ、件数とポイントの合計を出すのに使う。入っているタスクは件数で区切らず全部返す。見込みは1スプリントに数十件、先のスプリントが十数本でも数百行で、計画の画面の応答が遅くなるか、1スプリントに数百件を入れる使い方が出てきたら、スプリントごとに件数だけ返して行は開いたときに読む形を考える。ワークスペースのタイムゾーンでの今日の日付（`today`）も返す。画面は、進行中のスプリントの `end_on` が `today` より前なら、終えるのを促す。初期値は、削除していないスプリント（終了したものも含む）のうち `end_on` がいちばん後のものの翌日と同じ長さ。無ければ、ワークスペースのタイムゾーンでの今日より後で最初の `week_start` の曜日（今日がその曜日なら翌週）と 14 日。閉じたワークスペースでも読める。件数に上限は付けず、先のスプリントの本数にも上限を置かない。作れるのはリーダーだけで、増やしても重くなるのはそのワークスペースの計画の画面だけのため（想定は数か月先までの数本から十数本）。上限で切ると、後ろのスプリントが見えないまま、重なりで作れない理由も分からなくなる。タスクの出し入れ（#238）でも、スプリントと入っているタスクを全部並べる。計画の画面が長くなって先のスプリントを探しにくくなったら、見せ方（今日以降の先頭の何本かと「さらに見る」など）を決める。
- 計画の画面の集計（`plan-summary`、`member`、読み取り。入力は `workspace_id`）は、ベロシティ、先のスプリントごとの集計、エピックごとのポイントを1回の `batch()` で読む。`sprint-list` は広げない（タスクの行まで返す重い操作で、集計は行が要らないため）。どの文もワークスペースで絞り、ワークスペースの行は組織でも絞る。閉じたワークスペースでも読める。
  - ベロシティ（`velocity`）は、削除していない `closed` で `extended_days = 0` のスプリントのうち、`start_on` の新しい 3 つ（3 つに満たなければあるだけ）の、完了の記録の `points` の合計の平均（記録はストーリーと親のないサブタスクの分がポイントを持ち、ストーリーの下のサブタスクの記録は `points` が空。#1933）。合計は `completions.sprint_id` がそのスプリントの行で数え（`(sprint_id)` の索引）、ポイントが空の記録は足さない。完了の記録の修正（#71）で直した `points` はそのまま使い、タスクの `points` は見ない。スプリントの外の完了（`sprint_id` が空）と、ほかのスプリントの記録は混ぜない。平均は丸めずに返し、画面が小数 1 桁で出す。対象が 0 なら `average` は `null`（画面は「まだ出ません」）。`sprints` には、平均に入れた各回（`counted` が真）と、その 3 つのうち最も古いものより後に始まった、延長した終了したスプリント（`extended_days >= 1`。`counted` が偽で、平均に入れない。新しい 6 つまで。3 つに満たなければ、終了した延長したスプリントの新しい 6 つまで）を、古い順に、各回の `points`、`extended_days` と一緒に返す。画面が除いたことを示すため。1つのタスクに完了の記録が複数行あっても（再依頼で未完了に戻って完了し直したとき）、`sprint_id` が合う全行の `points` を足す。再依頼の機能が入ったときに、数え方（最後の行だけにするかなど）を決める。
  - 先のスプリントごとの集計（`lanes`）は、削除していない `planned` と `active` を `start_on`、`id` の順に、入っている削除していない親のないタスクとストーリーのポイントの合計（`points`。未見積もりは 0。進行中で完了したものも含む）、件数（`task_count`。親のないタスクとストーリーの数）、そのうち完了していなくて `points` が空のものの件数（`unestimated_count`）を返す（#1933。ストーリーの下のタスクはポイントを持たないので数えない）。タスクの無いスプリントも 0 で返す。画面は `points` が `average` を上回るかで棒を赤にして文字で示す（同じ値は上回らない。比べるのは画面）。
  - エピックごとのポイント（`epics`）は、削除していない、完了していないエピックを `position`、`id` の順に、`title`、`due_on`、`points_done`、`points_all` で返す。数え方はバックログの木（`backlog-tree`）のエピックと同じ（配下の削除していないストーリーの、バックログの削除していないタスクのポイントの合計。`points_done` は完了したタスクの分、`points_all` は全体で、未見積もりは 0）。残りのポイントは `points_all - points_done`（配下の未完了のタスクのポイントの合計）で、画面が出す。ワークスペースのタイムゾーンでの今日（`today`）と週の始まり（`week_start`）も返し、画面が期日の印を決める。エピックには `LIMIT` を置かない。バックログの木（`backlog-tree`）が完了したエピックも含めて全部返すのと同じで、想定は1ワークスペースに数個から数十個のため。
- 作成（`sprint-create`）、変更（`sprint-update`）、削除（`sprint-delete`）はリーダー（管理者を含む）だけ。削除と期間の変更（`start_on`、`length`）は `planned` だけで、始まった（`active`、`closed`）スプリントは 409 の `conflict`（`details.reason` は `started`）。変更は `active` の `name` と `goal` にも使える。`goal` は `sprintGoalSchema` で検証し、`planned` へ送れば 409（`not_active`）、`closed` への変更は 409（`started`）。変更した列だけを読んだ値で条件づけ、状態も読んだままなら書く。別の組織、別のワークスペース、削除済みの ID は 404。変更の履歴は `entity_type = 'sprint'` で残す。削除すると、入っていたタスクをバックログへ戻す（`sprint_entries` の行を `removed` で閉じ、タスクの `sprint_id`、`column_id`、`column_position` を空にし、タスクごとの変更の履歴 `{"sprint": [前, null]}` を残す。同じ `batch()`。「書き込みの単位」の「スプリントの削除」）。
- 終了（`sprint-close`）はリーダー（管理者を含む）だけで、進行中（`active`）のスプリントを `closed` にし、終わらなかったタスクの行き先とゴールの達成を記録する（「書き込みの単位」の「スプリントの終了」）。入力は `sprint_id`、`carry_sprint_id`（持ち越し先。先のスプリントの ID か、`null` でバックログ）、`is_goal_achieved`（ゴールを書いて始めたスプリントでは真偽が要り、ゴールのないスプリントでは `null`。合わなければ 400 の `invalid_input`）。持ち越し先に選べるのは、削除していない `planned` のうち、終えるスプリントの最終日より後に始まり、最終日がワークスペースの今日以降のもの（最終日を過ぎたスプリントは始められない。違えば 409 の `conflict`、理由は `carry_target`）。進行中でないスプリント（始まっていない、終了した。2つの画面から同時に終えた後の要求を含む）は 409（`not_active`）、スプリントか持ち越し先が無い（別の組織、別のワークスペース、削除したものを含む）は 404、閉じたワークスペースは 409（`workspace_closed`）。最終日の前でも終えられる。終えたスプリントは `closed_at`、`closed_by`、`is_goal_achieved`（真偽。ゴールがなければ空）を持ち、期間と中身を変えられない。入れる、外す（`sprint-task-add`、`sprint-task-remove`）は 409（`closed`）、列の移動（`task-column-move`）は 409（`not_active`）、完了を戻す（`task-reopen`）は 409（`sprint_closed`）、変更と削除（`sprint-update`、`sprint-delete`）は 409（`started`）で断る。理由の一覧は `src/shared/operations/sprint/sprint-close.ts` の `sprintCloseConflictReasons`。終えたスプリントの完了したタスクは、完了の列に残る。延長（`sprint-extend`）も 409（`not_active`）で断る。
- 延長（`sprint-extend`）はリーダー（管理者を含む）だけ。入力は `workspace_id`、`sprint_id`、`days`（1〜27 の整数）、`end_on`（画面が読んだ今の最終日。`YYYY-MM-DD`）、出力は `{ sprint, shifted }`。`sprint` は延長後の要約、`shifted` は押し出した `{ id, name, start_on, end_on }`（この4項目だけ）の開始日順。読んだ進行中のスプリントの最終日が入力の `end_on` と違えば（別の人が先に延ばした）、足さずに 409（`changed`）で断る。やり直しの中で進行中の最終日が変わっていたときも同じで、足し直さない（同じ `days` と `end_on` を2回送ると、2回目は `changed` で最終日は1回分だけ延びる）。押し出す後ろの行だけが変わったときは、同じ最終日から押し出しを計算し直してやり直す。今の最終日に日数を足し、削除していない `planned` のうち今の最終日より後に始まるものを開始日順に見て、直前の新しい最終日以前に始まるものだけ重なる日数（直前の新しい最終日 − 開始日 + 1）だけ開始日と最終日を後ろへずらす。長さは保ち、重ならないものが出たら止める。計算は `src/shared/sprint.ts` の純粋な関数を API とダイアログで共有する。延長後が28日を超えるか暦を外れれば 400（`invalid_input`）、閉じたワークスペースは 409（`workspace_closed`）で、進行中でないことの断り（`not_active`）より先に判定する（`sprint-update` が `planned` にゴールを送って断る `not_active` も同じ）。進行中でなければ 409（`not_active`）、動かせないスプリントと重なれば 409（`overlap`）、無いスプリントは 404。書けなければ読み直し、競合が続けば3回まで試し、超えたら 409（`changed`）。延長日数は `extended_days` に加算し、ベロシティから除く。
- 開始（`sprint-start`）はリーダー（管理者を含む）だけで、`planned` のスプリントを `active` にし、ゴールを書く（「書き込みの単位」の「スプリントの開始」）。進行中は同時に1つで、2つ目は 409 の `conflict`（`details.reason` は `active_exists`）。始まった、終了したスプリントは 409（`started`）。最終日がワークスペースの今日より前のスプリントは 409（`ended`）。一覧（`sprint-list`）、画面（`sprint-board`）、作成、変更、開始、延長の応答のスプリント要約は `goal` と `extended_days` も持つ。
- スプリントの画面の読み取り（`sprint-board`、`member`、読み取り）は、進行中のスプリント（`status = 'active'`、削除していない。無ければ `sprint` が `null` で列は空）、ワークスペースの削除していない列（`ORDER BY is_done, position, id`。完了の列は最後）、その列に入っているカードと、スプリントに入っているストーリー（`stories`。`id`、`title`、`issue_key`、`issue_type`、`points`、`completed_at`。`points` は見出しの進みに足す（#1933）。配下が空のストーリーも出すため。#1932）を1回の `batch()` で読む。カードは入っている削除していないタスクを `column_position`、`id` の順に並べ、親のストーリーの `id`、`title`、`issue_type` と担当の名前を添える。親のストーリーの親のエピック（`epic`。`{id, title}`。削除したエピックは結ばず `null`）と、引き継ぎを解いた区分（`category`。`{id, name}`。親のエピック、親のストーリー、タスク自身の順で、どの段も同じワークスペースの削除していない区分だけを結ぶ。無ければ `null`）も添え、画面の絞り込み（#1502）とグループ（#1503）が使う。task-detail の `category` と違い、削除したエピックの区分は引き継がない（ボードは削除していないエピックだけを結ぶため）。完了したタスク（`completed_at` がある）は、`column_id` によらず完了の列に置く。削除した列を指す未完了のタスクは、先頭の完了でない列に置いて見失わない。ワークスペースのタイムゾーンでの今日（`today`）も返し、画面は「N 日のうち M 日目」と残りの日数を出す。閉じたワークスペースでも読める。
- カードの `reopenable`（完了を戻せるか）は、`task-reopen` と同じ判定（`src/server/operations/task-reopen.ts` の `reopenBlockOf`）で、バックログのタスクで（`tray = 'backlog'`）、完了していて、親のストーリーが完了していないとき真（スプリントは進行中のものだけを読む）。書き込めるか（閉じたワークスペースか）は画面が見る。カードの `can_delete`（削除できるか）は、`task-detail` と `backlog-tree` と同じ判定（作った人かリーダー（管理者を含む）で、取り込んでいないタスクなら真。完了したカードも同じ）。

### sprint_entries

タスクとスプリントの所属の履歴。#1931 で、ストーリーか親のないサブタスクのどちらか一方を指す形にした（#1930）。配下のサブタスクは行を持たない（ストーリーの行が配下の分も表す）。ストーリーを指す行は #1932 から書く。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | PK | |
| workspace_id | TEXT | NOT NULL、FK workspaces | |
| sprint_id | TEXT | NOT NULL、FK sprints | |
| task_id | TEXT | FK tasks | 親のないサブタスク（#1932 の前はすべてのタスク）。`story_id` とどちらか一方 |
| story_id | TEXT | FK stories | ストーリー（#1931 で足した）。`task_id` とどちらか一方 |
| added_at | TEXT | NOT NULL | |
| added_by | TEXT | NOT NULL、FK users | |
| ended_at | TEXT | | 出た日時。外したとき、スプリントの削除とタスクの削除で戻ったとき、始まっていないスプリントの中で完了にしたときはその日時。スプリントの終了で閉じる行（`completed` と `carried_over`）は、終了の日時 |
| outcome | TEXT | `completed`、`carried_over`、`removed` | 完了、持ち越し、外した。入っている間は空 |

- 作ったのは `migrations/0008_add_sprint_entries.sql`（#238）。ほかのワークスペースの中の表と同じく `workspace_id` を持ち、読み書きする文はどれも `workspace_id` でも絞る（同じスプリントの ID を指す別の組織の行があっても触らない）。
- `CHECK ((ended_at IS NULL) = (outcome IS NULL))`。出た日時と出方は同時に書く。
- `CHECK ((task_id IS NULL) <> (story_id IS NULL))`。タスクかストーリーのどちらか一方だけを指す。
- 一意: `(task_id) WHERE ended_at IS NULL`。1つのタスクが入っている行は1つ。
- 一意: `(story_id) WHERE ended_at IS NULL AND story_id IS NOT NULL`（`sprint_entries_story_open`）。1つのストーリーが入っている行は1つ。
- 索引（外部キーの検査）: `(story_id) WHERE story_id IS NOT NULL`（`sprint_entries_story`）。
- 索引: `(workspace_id, sprint_id)`（スプリントの行を引く。スプリントの削除と終了）、`(task_id) WHERE task_id IS NOT NULL`、`(added_by)`（外部キーの検査）。
- 索引（外部キーの検査）: `(sprint_id)`。
- スプリントに入れる単位は、ストーリーと親のないタスク（#1932）。ストーリーの `stories.sprint_id` と配下のタスク（削除していないもの。完了したものを含む）の `tasks.sprint_id` を常に一致させ、行（`sprint_entries`）はストーリーにだけ持つ。配下のタスクは行を持たない。決まりは次のとおりで、`test/sprint-story-unit.test.ts` が操作のたびに確かめる。
  - 入れる（`sprint-task-add`）の入力は `task_ids`（親のないタスク）と `story_ids`（ストーリー）で、合わせて 1〜200 件。ストーリーを入れると、配下の未完了のタスクを先頭の列（取り込んだタスクは状態に対応する列）の末尾へ、完了したタスクを完了の列の末尾へ置き、ストーリーの行を1つ足す。配下が空のストーリーも入れられる。`task_ids` に配下のタスクが混じれば、何も書かず 409（`in_story`）。完了した、削除した、無いストーリーは `skipped` に数える。書く文は、読んだ配下のタスクの集まりが変わっていないこと（数と `sprint_id`）を条件にする。
  - 外す（`sprint-task-remove`）の入力は `task_id` か `story_id` のどちらか一方。ストーリーを外すと、完了したものを含む配下のタスクが一緒にバックログへ戻る（列を空にする）。配下のタスクを `task_id` で外そうとすれば 409（`in_story`）。
  - 終了（`sprint-close`）は、未完了のストーリーと未完了の親のないタスクを持ち越す。未完了のストーリーの配下の完了したタスクも一緒に動き、持ち越し先がスプリントなら列と並びを保ち、バックログなら列を空にする。行の `outcome` は、ストーリーが完了していれば `completed`、そうでなければ `carried_over`。`carried_count` はストーリーと親のないタスクの数。
  - 親の付け替え（`task-move`）: 親のないタスクをストーリーの下へ移すと、親の `sprint_id` を写し（無ければバックログ。入るときは先頭の列の末尾）、自分の開いた行を `removed` で閉じる。別のストーリーの下へ移すと、新しい親の `sprint_id` を写す。親なしへ移すと、同じスプリントの同じ列に残り、自分の行を足す。スプリントに入っているストーリーの下に作る（`task-create`）と、親のスプリントの先頭の列の末尾に置き、行は足さない。入力の `sprint` が親のスプリントと違えば 409（`in_story`）。削除を取り消す（`task-restore`）と、親のスプリントへ戻る。親が終了したか削除したスプリントに入っていれば（完了を取り消したストーリーが残っているとき）、移すことと未完了のタスクを戻すことは 409（`sprint_closed`）で断る。
  - 始まっていないスプリントの中の配下のタスクは、完了してもスプリントを出ず、完了の列へ移る（親のストーリーと一緒に動くため）。完了の記録（`completions.sprint_id`）は空にする（始まる前の完了をベロシティに入れない）。配下を残してストーリーを削除すると、始まっていないスプリントにいる完了した配下はスプリントから外れる。完了を戻すと先頭の列へ戻る。
  - スプリントの削除とストーリーの削除（`tree-delete`）は、ストーリーの行を `removed` で閉じ、`stories.sprint_id` を空にする。ストーリーだけを消して配下を残すときは、配下のタスクに親のないタスクとしての行を足す。
  - スプリントに入っているストーリーは、種類を変えられない（`story-convert` でエピックかタスクにするとき 409 の `in_sprint`）。
  - ストーリーの変更の履歴は `entity_type = 'story'`、`{"sprint": [前, 後]}` で、配下のタスクにも同じ形を残す（`db/json-list.ts` の `sprintMovedLogSql`）。
- 親のないタスクの `sprint_id` があることと、そのタスクの入っている行（`ended_at` が空）が1つあることを常に一致させる（行の `sprint_id` はタスクの `sprint_id` と同じ）。入れる、外す、移す、スプリントの列の末尾の空の行で作る（`task-create` の `sprint`）、スプリントの削除、タスクの削除、始まっていないスプリントの中の完了は、タスクと行を同じ `batch()` で書く。
- 完了では書かない。進行中のスプリントの中で完了したタスクは、`sprint_id` を持ったまま完了の列の末尾へ移り、行は開いたまま残る。このスプリントで何がいつ完了したかは `completions`（`sprint_id`、`completed_at`）から読む。完了を戻す（`task-reopen`）ときは列を戻すだけで、行を足さない。
- 始まっていない（`planned`）スプリントの中で完了したタスクは、同じ `batch()` でスプリントから外れ（行を `removed` で閉じ、`sprint_id`、`column_id`、`column_position` を空にする）、スプリントの外の完了になる（「書き込みの単位」の「タスクの完了」）。先のスプリントには完了したタスクが入らない。削除したスプリントを指す未完了のタスク（前の版に戻したときのスプリントの削除で残りうる）も、完了にすると同じく外れる。
- スプリントの終了（`sprint-close`）で、完了したタスク（`completed_at` がある。完了の列にある）の行を `completed`、残りを `carried_over` で閉じ、どちらの `ended_at` も終了の日時にする。持ち越し先がスプリントなら、持ち越すタスクの新しい行を足す（`added_at` は終了の日時）。
- 積載量では `outcome = 'carried_over'` の行を数えない。持ち越したタスクは最後に入ったスプリントでだけ数える。
- 入れる（`sprint-task-add`）と外す（`sprint-task-remove`）は、どちらもメンバー（`member`、書き込み）。入れられるのは、そのワークスペースのバックログ（`tray = 'backlog'`）の、未完了の、削除していないタスクで、入れる先は削除していない `planned` か `active` のスプリント。終了した（`closed`）スプリントへは入れられず、終了したスプリントからは外せない（409 の `conflict`、`details.reason` は `closed`。終了したスプリントの中身は変えない）。完了したタスクは外せない（409 の `conflict`、`details.reason` は `completed`。外したいときは先に完了を戻す）。理由の一覧は `src/shared/operations/sprint/sprint.ts` の `sprintTaskConflictReasons`。
- 入れたタスクは、削除していない列のうち先頭（`ORDER BY is_done, position, id` の最初）の列の、そのスプリントでの末尾の `column_position` に置く。まとめて入れるときは、送った順に並べる（`generateNKeysBetween`）。別のスプリントに入っているタスクは、前の行を `removed` で閉じて移す。ただし終了した（削除していない `closed` の）スプリントに入っているタスクは移さず、入れられないもの（`unavailable`）に数え、その行も閉じない（終了したスプリントの中身は変えない）。削除したスプリントを指すタスクは移せる。同じスプリントに既に入っているタスクは、何も書かずに飛ばす。同じ列の同じ `column_position` の行（同時に入れたもの）は `id` の順に並ぶ。
- まとめて入れる（入力はタスクの ID の配列。1回 200 件まで。ストーリーをまとめて入れる画面は、配下の未完了のタスクを送る）ときは、入れられるものだけを入れ、入れた件数（`added`）と、飛ばした件数を理由ごとに返す（`skipped`。`completed` は完了したもの、`unavailable` はそれ以外の入れられないもの（削除した、無い、別のワークスペースや別の組織、バックログにない、終了したスプリントに入っている。あるかどうかを漏らさないよう区別しない）、`already` は同じスプリントに既に入っていたもの）。ダイアログを開いてから送るまでに他の人が1件を完了にしただけで、全体が失敗しないようにするため。1件も入らず、既に入っていたものも無ければ、1件のときと同じエラーにする（終了したスプリントは 409 の `closed`、スプリントが無いか別の組織なら 404、入れられないタスクがあれば 404、完了したタスクだけなら 409 の `completed`）。
- 変更の履歴は、タスクごとに `entity_type = 'task'`、`action = 'update'`、`{"sprint": [前, 後]}` で残す。値は `{id, name}` か null で、`name` は書くときのスプリントの名前（読んだ値ではなく、書く文の中で `sprints` を結んで引く。`db/json-list.ts` の `sprintLogRefSql`）、名前が空なら期間（`YYYY-MM-DD〜YYYY-MM-DD`）。入れる、外す、移す、スプリントの削除で戻る、始まっていないスプリントの中の完了で外れるときに残す。タスクの削除では残さない（削除の行が残る）。
- スプリントを削除したら、入っていた行を `removed` で閉じ、タスクの `sprint_id`、`column_id`、`column_position` を空にする（「書き込みの単位」の「スプリントの削除」）。
- タスクを削除したら（エピックとストーリーの配下ごとの削除を含む）、入っていた行を `removed` で閉じ、タスクの `sprint_id`、`column_id`、`column_position` を空にする。取り込んだタスクをアーカイブへ移すときも同じ。

### ガントチャートの読み取り

`gantt-view` は、ワークスペースのメンバーがバックログの行とスプリントを期間で読む操作（#1742）。終了したワークスペースも読める。入力は `workspace_id`、`from`、`to`、任意の `include_undated`。日付は `YYYY-MM-DD` で、両端を含めて 1〜366 日まで。別の組織のワークスペースは存在しない場合と同じ 404 になる。

- `epics`、親のない `stories`、親のない `tasks` を返す。エピックの下に `stories`、ストーリーの下に `tasks` があり、各階層は `position`、`id` の順。完了した行も対象にし、削除済みの行とその配下、受信箱とアーカイブのタスクは対象外。行には `id`、`title`、`completed_at`、表示する期日 `due_on`、`period` を付ける。タスクには担当 `assignee`（`{ id, name }` か null）と `sprint_id` も付ける。
- 有効な区分がある行には `category`（`{ id, name }`）を付ける。ストーリーとタスクは親から区分を引き継ぐ。区分は同じワークスペースの削除していないものを同じ `batch()` で読み、画面の絞り込みとグループ化に使う。
- `period` の `start` と `end` は `{ on, source }` か null。各端で自分の日付（`own`）を優先する。タスクの期日は Banmen の期日を優先し、空なら取り込み元の期限を使う。取り込み元の期限もタスクに設定されている期日として `own` を付ける。タスクの空の端は、同じワークスペースの削除していないスプリントの開始日・最終日（`sprint`）で補う。ストーリーとエピックの空の端は、配下の行の最も早い開始・最も遅い終了（`descendants`）で補う。エピックではストーリー自身の日付と配下のタスクの日付を集める。ストーリーの期間より外にあるタスクの日付も使う。集約には表示期間外の行も使い、片方だけの日付はその端の集約に使う。
- 片方だけの日付がある行はその日の点。開始と終了が前後しても各端の値と由来を残し、重なりの判定には早い日から遅い日までを使う。期間に重なる行と、その行までの祖先を返す。どちらの端も決まらない行は、表示期間によらず `undated_count` に数える。日付のないエピック、ストーリー、タスクが対象で、完了した行も数える。`include_undated` が真なら日付のない行のうち新しく作った1,000件（`created_at`、`id` の降順で選ぶ）と祖先を木に含める。ワークスペースが開いていれば、表示期間外も含む親の選択肢 `parent_choices` と、各行の左表からの削除可否 `can_delete`、期間外も含めた直前の兄弟 `previous_id` を返す。
- `sprints` は期間に重なる削除していないスプリント（終了済みを含む）で、`start_on`、`id` の順。`today` はワークスペースのタイムゾーンでの今日、`week_start` は週の始まり（0 が日曜）。ワークスペースの設定、木の3階層とスプリントを、確認済みのワークスペースで絞って 1 回の `batch()` で読む。
- `holidays` は `from` から `to` までの両端を含む組織の休日（`{ holiday_on, name }`、名前は null の場合もある）。同じ `batch()` で確認済みの組織の `organization_holidays` から日付順に読む。ワークスペースの休日は保存機能の導入後に扱う。

- `dependencies` は、応答の木に両方のタスクが入っている前後関係（`{ prerequisite_task_id, task_id }`）。木の読み取りと一緒にワークスペースに関係があるかを確認し、ある場合だけ、期間と日付なしの上限を適用した後の先行タスク ID を1万件ずつ渡し、D1 の索引で絞る。待つ側も同じ木にある組だけを Worker で返す。行の折りたたみと絞り込みは、読み取った木に対して画面で行う。

取り込み元の期限を表示するとき、`gantt-view` は書き込みの照合用にタスク自身の期日 `own_due_on`（null）も返す。バードラッグとその取り消しには `task-update`、`story-update`、`epic-update` を使う。実際に保存されていた日付と `expected.completed_at: null` を渡す。この指定では、送り直す日付が今の値と同じでも元の日付を照合し、すでに完了しているか、指定した日付が先に変わっていたら断る。保存できたときは既存の変更の履歴に残る。

`pnpm bench:backlog --gantt` で、休日の読み取りを足す前に計測した（2026-11-30、Codex Cloud のローカル D1）。各ワークスペースにエピック 50 件、ストーリー 1,000 件、タスク 50,000 件を入れ、5 日間のタスクを 1 年に分散させた。温めの 2 回の後に、各条件で 10 回の API 往復を計測した。応答は UTF-8 の非圧縮サイズ。

| タスクの内訳 | 表示期間 | 中央値 | 最大 | 応答 |
| --- | --- | --- | --- | --- |
| 完了 45,000、未完了 5,000 | 1 か月 | 380 ms | 410 ms | 1,660 KiB |
| 完了 45,000、未完了 5,000 | 1 年 | 556 ms | 585 ms | 15,658 KiB |
| 未完了 50,000 | 1 か月 | 385 ms | 438 ms | 1,568 KiB |
| 未完了 50,000 | 1 年 | 533 ms | 621 ms | 14,692 KiB |

左表の編集用の指定も、日付を持たないタスク5万件、エピック50件、ストーリー1,000件の2つのワークスペースで計測した（2026-12-01 JST、同じ形の使い捨て D1、温め2回、各5回）。最新1,000件と祖先を返すと、応答は約0.6 MB、中央値は379〜387 msだった。上限なしの比較では14.3〜15.3 MB、中央値は541〜1,011 msだった。大きさはUTF-8の非圧縮サイズで、時間はAPIの往復を表す。同じ形は `node scripts/backlog-bench.ts --prepare-only <一時ディレクトリ>` で作れる。日付の集約、全件数、親と兄弟の判定には引き続きワークスペースの全行を読む。

前後関係を足す前の1か月の読み取りは、バックログの木と同じ目安の 500 ms に収まった。1 年の測定では 5 万件すべてを返すため、応答が約 14〜15 MiB になる。木の日付の補完は表示期間外の行も使うため、既存のワークスペース索引で対象の行をすべて読む。指定期間に当たった行には件数の上限を設けない。

両端を D1 で絞った試作の計測（2026-12-01 JST、Codex Cloud の使い捨て D1、温め2回、各5回）では、上と同じ形の5万タスクを ID の連番順に並べて各タスクを次のタスクに結び、各ワークスペースに関係49,999件を入れた。1か月の応答の中央値は705〜985 ms、最大は1,594 ms、非圧縮サイズは2,233〜2,325 KiB。1年の中央値は1,560〜2,083 ms、最大は2,365 ms、非圧縮サイズは21,688〜22,655 KiB。1か月は目安の500 msを超えたため、先行側だけを D1 で引いて通信で渡す ID の重複と問い合わせの照合を減らした。 同じデータを使い、温め2回の後に各3回測り直したところ、1か月の中央値は418〜638 ms、最大642 ms、1年の中央値は955〜1,135 ms、最大1,243 ms。サイズは同じで、全期間の応答には関係49,999件が含まれた。

### 自分のガントの読み取り

`my-gantt` は、指定の組織で本人が今所属する、終了していないワークスペースのバックログから、本人が担当するタスクを読む。管理者も所属を条件にする。入力は `from` と `to`（両端を含めて 1〜366 日）。

- `workspaces` は名前、ID の順で、配下の `tasks` は `position`、ID の順。未完了はすべて、完了は計画の期間が表示期間と重なるものを返す。タスクの期間と表示する期日は `gantt-view` と同じルールで決める。削除したタスクや、所属を外れたワークスペースは対象外。
- `undated_count` は両端の日付が決まらない未完了の件数、`has_tasks` は期間外の完了分も含めて本人の担当があるかどうか。`holidays` は表示期間の組織の休日。今日と週の始まりは画面で決める。

未完了は表示期間を送っても予定を探せるよう全件返す。完了と未完了は `UNION ALL` の別の読み取りにして、担当者と削除・完了状態の索引に乗せる。SQLite 3.53.1 のメモリ DB で同じ索引と問い合わせを使い、3ワークスペース、全50,000件（本人の未完了4,000件、完了1,000件）で確認した。両方の枝が `tasks_assignee_user` の3列を使い、返した4,050件の取得は中央値 7.97 ms、p95 12.15 ms（温め2回、計60回）。D1 からの転送とブラウザの描画は測っていない。

### kind_conversions

階層をまたぐ種類の変更の対応を記録する。`story` は `stories` の3種類（ストーリー・バグ・タスク）、`task` は `tasks` のサブタスクを指す。同じ階層の変更は `stories.issue_type` を更新する。階層をまたぐ変換履歴の `converted_to` と `converted_from` で `kind = story` の場合、バグ・タスクには `issue_type` を添える。ストーリーの場合は省略する。

種類の変更（タスク、ストーリー、エピックを、ほかの種類に変える）の、元と先の対応。元の行は論理削除で残り、先の行は作り直した新しい行になる（ID と URL が変わる）。元の ID から先を引くために、1回の変更につき1行を書く。行は消さない。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | PK | UUIDv7 |
| workspace_id | TEXT | NOT NULL、FK workspaces | |
| from_kind | TEXT | NOT NULL | CHECK で `epic`、`story`、`task`。元の種類。`task-convert`、`story-convert`、`epic-convert` がそれぞれ `task`、`story`、`epic` を書く |
| from_id | TEXT | NOT NULL | 元の行の ID。`from_kind` の表の行を指すが、種類ごとに違う表なので外部キーにしない |
| to_kind | TEXT | NOT NULL | CHECK で `epic`、`story`、`task`。先の種類。`from_kind` と違う（`CHECK`） |
| to_id | TEXT | NOT NULL | 先の行の ID（外部キーにしない） |
| converted_by | TEXT | NOT NULL、FK users | 変えた人 |
| converted_at | TEXT | NOT NULL | 変えた日時（`strftime` で往復できる形の CHECK。ほかの `_at` と同じ） |

- 作ったのは `migrations/0049_add_kind_conversions.sql`（#1647）。組織の中の表で、ほかのワークスペースの中の表と同じく `workspace_id` を持ち、読む文も書く文もワークスペースで絞る。組織を消すときは `workspace_id` で消す（`scripts/purge-organization-sql.ts`）。
- 一意: `(workspace_id, from_kind, from_id)`。1つの元が変えられるのは1度だけで、同時に2回変えても、2つ目の行は入らない（行き先も1つだけできる。書き込みの単位は下の「種類の変更」）。この索引が `workspace_id` への外部キーの検査も兼ねる。
- 索引: `(workspace_id, to_kind, to_id)`（先から元を引く。読む文はワークスペースでも絞る。今の操作は元から先だけを引き、この索引を使う読み取りは画面のタスクで足す）、`(converted_by)`（外部キーの検査）。
- 広げる変更（表を足す）。前の版のコードはこの表を読み書きしない。コードだけを前の版に戻すと、前の版の `task-restore` は種類を変えたタスクを戻せてしまう（元と先で二重になる）。`task-convert` を含む版を本番に出した後は、戻すときにこの点を人が確かめる（`docs/operations.md` の「戻し方」）。
- 読む使い道は3つ。`task-restore` が、元として残っているタスクを 409（`converted`）で断る。`task-detail`、`story-get`、`epic-get`、`epic-detail` と、3つの変える操作が、変えた元の項目の 404 に、先の種類と ID（`details.converted_to`）を添える（変える操作の再送）。同時に届いて負けた側の 409（`changed`）にも同じ `converted_to` を添える。読む文はどれもワークスペースで絞るので、別のワークスペースの人には載らない。

### work_logs

作業ログ（実績時間。#1931 で足した。#1930）。課題（ストーリー・バグ・タスクの `stories` の行か、サブタスクの `tasks` の行のどちらか一方）に、作業した人が作業した日ごとに時間を足す。組織の中の表で、ほかのワークスペースの中の表と同じく `workspace_id` を持ち、読み書きする文はどれも `workspace_id` で絞り、ワークスペースは組織で確かめる。記録と読む操作、画面はストーリー #1936 で作る。積載量の計算に使うのは #66。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | PK | |
| workspace_id | TEXT | NOT NULL、FK workspaces | |
| story_id | TEXT | FK stories | ストーリー・バグ・タスク。`task_id` とどちらか一方 |
| task_id | TEXT | FK tasks | サブタスク。`story_id` とどちらか一方 |
| user_id | TEXT | NOT NULL、FK users | 作業した人 |
| worked_on | TEXT | NOT NULL、`CHECK (worked_on IS date(worked_on))` | 作業した日 |
| minutes | INTEGER | NOT NULL、`CHECK (typeof(minutes) = 'integer' AND minutes BETWEEN 1 AND 1440)` | 作業した時間（分）。1日の分を超えない |
| note | TEXT | `CHECK (length(note) <= 100000)` | メモ。字数の決まりは書く操作（#1936）で決め、列の CHECK は保険 |
| created_at、updated_at | TEXT | NOT NULL | |

- `CHECK ((story_id IS NULL) <> (task_id IS NULL))`。課題のどちらか一方だけを指す。
- 索引（課題ごとの実績と外部キーの検査）: `(story_id, worked_on) WHERE story_id IS NOT NULL`、`(task_id, worked_on) WHERE task_id IS NOT NULL`。
- 索引（人ごと・ワークスペースごとの実績と外部キーの検査）: `(user_id, worked_on)`、`(workspace_id, worked_on)`。
- 実績時間は保存せず、読むたびにこの表の `minutes` を足す（「決まりごと」の集計）。
- 解約した組織のデータを消すとき（`scripts/purge-organization-sql.ts`）は、`workspace_id` で絞って、`stories`、`tasks`、`users` より前に消す。
- 課題と作業した人が同じワークスペースと組織の行であることは、DB では止めない。書く操作（#1936）が書く文の条件で確かめ、別の組織の ID は 404 にする。
- 同じ人が同じ日に同じ課題へ複数の行を持てる（一意は置かない）。1日の合計の上限を設けるかと、画面で受ける見積もり時間の範囲は、書く操作（#1936）で決める。

## Wiki

組織の Wiki とワークスペースの Wiki の2つを、ページの表と版の表の1組で持つ。決まりは `requirements.md` の「機能」の「Wiki」。Wiki ごとに表を分けない（マイグレーションと処理が2倍になり、得るものが無い）。

### wiki_pages

Wiki のページ。組織の Wiki とワークスペースの Wiki で共有する。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | PK | URL に使う、変わらない番号 |
| organization_id | TEXT | FK organizations | 組織の Wiki のページだけ入る。作ったあとは変えない |
| workspace_id | TEXT | FK workspaces | ワークスペースの Wiki のページだけ入る。作ったあとは変えない |
| parent_id | TEXT | FK wiki_pages | 親のページ。空ならその Wiki の最上段 |
| title | TEXT | NOT NULL、`CHECK (length(title) BETWEEN 1 AND 100)` | 題。前後の空白を除いた値で、決め方は下の「題」 |
| version | INTEGER | NOT NULL、`CHECK (version >= 1)` | 今の版の番号。作ったときは 1 で、保存のたびに 1 ずつ増える。同時に直したときの検査に使う |
| position | TEXT | NOT NULL | 兄弟の中での並び（`fractional-indexing`。決まりごとの「手で並べ替える並び」） |
| created_by | TEXT | NOT NULL、FK users | 作った人。消せる人の判定に使う |
| updated_by | TEXT | NOT NULL、FK users | 最後に保存した人。作った人から始まる。並べ替えと親の移動では変えない |
| created_at、updated_at | TEXT | NOT NULL | `updated_at` は保存（作成を含む）でだけ書き、並べ替え、親の移動、削除、削除による子の持ち上げでは変えない |
| deleted_at | TEXT | | |
| deleted_by | TEXT | FK users | 消した人 |
| body_md | TEXT | NOT NULL、`CHECK (length(body_md) <= 100000)` | Markdown。frontmatter を含む保存した全文。空文字は許す。大きな列なので `CREATE TABLE` の最後に置く（木の読み取りなど、本文を要らない文が、本文の領域まで読まずに済む） |

- 制約: `CHECK ((organization_id IS NULL) <> (workspace_id IS NULL))`（どちらか一方だけ）、`CHECK ((deleted_at IS NULL) = (deleted_by IS NULL))`、`CHECK (parent_id IS NULL OR parent_id <> id)`。
- 親は、同じ Wiki（組織の Wiki なら同じ `organization_id`、ワークスペースの Wiki なら同じ `workspace_id`）の、削除していないページ。外部キーでは表せないので、書く文の条件（`EXISTS`）で守る。
- 深さは 10 段まで（最上段が 1 段目）。`depth` の列は持たない。持つと、部分木を移すたびに配下の全行を書き直すことになるため。作るときと移すときに、祖先と部分木の高さを `WITH RECURSIVE`（10 段で打ち切る）でたどり、循環と 11 段目を書く文の `WHERE` で断る（下の「書き込みの単位」）。
- 題は列に持つ。書く操作が、本文の frontmatter（先頭の `---` で囲んだ YAML）に、前後の空白を除いて 1〜100 字の文字列の `title` があればそれを題にし、無ければ入力の題（画面は題の欄の値、アップロードはファイル名から `.md` を除いた値）を使う。`title` が空白だけ、数、101 字以上のときは題に使わず、入力の題に落とす（保存を断らない）。frontmatter の `title` を使うときは入力の題を読まない。YAML が読めない本文は、frontmatter が無いものとして入力の題を使い、保存は断らない。使う入力の題が、前後の空白を除いた後で 1〜100 字に収まらなければ 400（`invalid_input`）。字数はコードポイントで数える（SQLite の `length()` と同じ。JS の `.length` の UTF-16 の数とは違う）。
- 題と本文の NUL（U+0000）は、書く前に 400（`invalid_input`）で断る。SQLite の `length()` は NUL で数えるのをやめて、`CHECK` を素通りしたり落ちたりするため（`api_tokens.name` と同じ）。`CHECK` の字数の上限は、この入口の検査の最後の守り。
- frontmatter の YAML は、安全なスキーマ（core）だけで読み、タグによる型の指定とコードの実行を許さない。エイリアスの展開と入れ子の深さ、読む長さに上限を置き、超えたら「読めない」扱いにする（保存は断らない）。解釈は Worker と画面が同じ関数で行い（`src/shared`）、表は本文から画面が組む（列には持たない）。
- 兄弟は `(parent_id, position, id)` の順に並べる（親が空なら、その Wiki の最上段）。新しいページは兄弟の末尾の値を取る。同時に作ると同じ値になりうるので、読むときは `position, id` の順で並べる。
- 索引:
  - `wiki_pages_organization_tree`: `(organization_id, parent_id, position) WHERE organization_id IS NOT NULL AND deleted_at IS NULL`。組織の Wiki の木（全ページの読み取り）と兄弟の並び
  - `wiki_pages_workspace_tree`: `(workspace_id, parent_id, position) WHERE workspace_id IS NOT NULL AND deleted_at IS NULL`。ワークスペースの Wiki の同じ読み取り
  - `(parent_id) WHERE parent_id IS NOT NULL`: 外部キーの検査と、消すページの子を引く
  - `(created_by)`、`(updated_by)`、`(deleted_by) WHERE deleted_by IS NOT NULL`: 外部キーの検査
  - `(organization_id) WHERE organization_id IS NOT NULL`、`(workspace_id) WHERE workspace_id IS NOT NULL`: 外部キーの検査（組織のデータを消すとき、`organizations` と `workspaces` の行を消す文が、子の表を全件読まないため）。木の索引は削除した行を含まず、条件も `IS NOT NULL` だけではないので、検査に使えない。ほかの組織の中の表の同じ索引は #406 で足す。
- 読み書きは必ず Wiki の範囲で絞る。組織の Wiki の操作は `organization_id` で、ワークスペースの Wiki の操作は、組織を確かめたワークスペースの `workspace_id` で絞る。ページの ID だけでは引かない。別のワークスペース、別の組織のページ、もう一方の Wiki のページの ID は、存在しないときと同じ 404 にする。祖先をたどる `WITH RECURSIVE`、最上段の兄弟を引く文（`parent_id IS NULL`。親が空の行は全組織にあるので、範囲が無いと全組織の最上段を読む）、消すページの子を持ち上げる文と、その末尾の値を決める文も、いつも Wiki の範囲（`organization_id` か `workspace_id`）で絞る。親の指定がある書く文（`page-create`、`page-move`、`upload`）には、別の Wiki の親、別のワークスペースの親、別の組織の親が 404 になることを確かめるテストを、文ごとに置く。
- 検索は `instr(lower(title), lower(語))` と `instr(lower(body_md), lower(語))` で、語ごとに題か本文のどちらかに含まれるかを `AND` でつなぐ（`backlog-tree` の題の検索と同じ。`LIKE` と FTS5 は使わない）。検索の範囲は開いている1つの Wiki の中だけで、2つの Wiki をまたがない。語が複数のときは、各語が題か本文のどちらかに当たればよく（語ごとに場所が違ってもよい）、1つでも題に当たる語があるページは、一致した場所を「題」、そうでなければ「本文」として返す。5 万件のタスクで `instr` が足りたので FTS5 は足さない。本文は最大 10 万字なので、ページが多い Wiki では全件の `instr` が遅くなりうる。測定結果と限界は下に記す（#757）。D1 の書き出しが仮想表を扱えない点も避けられる。検索は前後の空白を除いて1〜100字・1〜5語。本文の小文字化は、平坦化を防ぐ `LIMIT -1` を置いたサブクエリでページごとに1回だけ行い、語ごとの重複計算を避ける。全文走査の繰り返しにはアカウントと操作ごとに1分30回までの制限を付ける。検索前に同じSQL文の `budget` で、そのWikiの生きているページを最大5,001件まで数え、題と本文のUTF-8バイト数を `octet_length(列)` で読む。SQLiteのレコードヘッダーの長さを使うので本文自体を読まない。5,000ページまたは32MiBを超えたら `CASE` で本文検索を実行せず、操作は409の `wiki_search_limit` を返す。予算の判定と検索が同じスナップショットなので、別の保存・作成が入っても古い予算を使わない。空白だけや上限超過は 400 で断る。全語が題に当たるページを先にし、続いて `updated_at DESC, id ASC` で最大50件を返す。全半角と Unicode の正規化（NFC/NFD）はそろえない。
- 消すのは論理削除（`deleted_at`、`deleted_by`）。消したページの子は、消したページの親の下へ上げる（`parent_id` と `position` を書き換え、親の下の兄弟の末尾に元の並びで置く。`tailPosition`。`updated_at` は書かない）。消したページの版（`wiki_page_revisions`）は残す。戻す画面は初版に持たない。
- Wiki の操作は `change_logs` に書かない。版の表と、ページの `created_by` と `deleted_by` で足りる。組織の Wiki の行は `workspace_id` が空になり、組織の変更の履歴（`workspace_id` が空の行を出す）に混ざるため。
- 組織のデータを消す手順（`docs/operations.md` の「解約した組織のデータを消す」、`scripts/purge-organization-sql.ts`）に、この2表を足す。ページの行は、`organization_id` が組織のものを消す文と、`workspace_id` が組織のワークスペースのものを消す文の2文に分ける（`OR` で1文にすると、索引が使えずに全件を読む）。版の行は `page_id` からページを通して消し、これも組織の Wiki のページ、ワークスペースの Wiki のページの2文に分ける。順は、版の2文、ページの2文で、どれも `workspaces` と `users` より前に並べる（新しい範囲が要る）。`wiki_pages` は自分の表を指す（`parent_id`）が、1文で組織の行をまとめて消すので、文の終わりの検査に当たらない。実装は、表を作るストーリー（#750）で行う。

- 容量（2026-11-03、人の判断）: 組織の添付容量 `attachment_quota_bytes` に、添付の `size_bytes` と、Wiki の最新行・各版の `length(CAST(title AS BLOB)) + length(CAST(body_md AS BLOB))` を合算する。最新行と今の版は保存先が2つなので両方を数える。組織の Wiki と全ワークスペースの Wiki、論理削除後30日の保持分も合計する。ページ数自体は無制限。作成・保存・添付の書く文に、同じ時点の合計と書き込み後の増分が、読んだ組織の上限以内である条件を入れる。共通の組織設定は組織の道具から別に読み、組織内の表と結合・batchしない。上限の同時変更は読んだ設定で終わりうる。
- 削除後の保持（2026-11-03、人の判断）: `deleted_at` から30日間は最新本文と版を保持するが、すべての通常の読み取りから隠す。期限後の定期処理は、版を少量ずつ消してから本文を空にする。親への参照を壊さないようページの削除記録は残す。題のプレースホルダーなどの小さな削除記録は引き続き容量に数える。失敗後も次の定期処理で続けられる。
- 運用者による復元は保持期限内の対象ページだけ。子ページは現在の場所に残す。元の親が同じ Wiki の削除していないページで深さの上限以内なら元の親に、そうでなければ最上段へ戻す。利用者向けの復元操作は追加しない。

#### Wiki の検索の測定

- 検索の測定（#757、2026-11-03、走査上限を入れる前）。`pnpm exec node scripts/wiki-search-bench.ts` は使い捨てのローカルD1に全マイグレーションとseedを入れ、実際の検索APIを管理者として呼ぶ。本文は日本語で、末尾に「共通語 手順 本文 末尾 検索対象」を置き、題の1%にも「検索対象 手順」を置く。削除済みの行・過去版は測る形に含めない。各読み方で1回温めて9回測り、APIの往復（認証、D1、応答の生成を含む）の中央値と最大を記録した。測定前の目安は中央値500ms以下・最大2秒以下。本文の走査対象は1つのWikiで300MBまで、1回の応答が5秒を超えたら測定を打ち切り、データを増やさない。

  | Wiki・形 | 1語（全ページに当たる） | 当たらない語 | 5語（全ページに当たる） |
  | --- | --- | --- | --- |
  | ワークスペース・5,000ページ×2,000字（本文30MB） | 250 / 935 ms | 141 / 213 ms | 491 / 554 ms |
  | 組織・5,000ページ×2,000字（本文30MB） | 175 / 285 ms | 113 / 211 ms | 398 / 428 ms |
  | ワークスペース・1,000ページ×10万字（本文300MB） | 1,004 / 1,508 ms | 606 / 732 ms | 5秒で打ち切り |

  数字は中央値 / 最大。クラウドの開発環境でローカルD1を測った数で、本番D1の性能を保証しない。5,000ページ×2,000字は目安に収まったが、長い本文が大量にあるWikiでは目安を超える。10万字の5語検索は温める呼び出しの時点で打ち切られ、中央値を出していない。打ち切り条件に従い、組織の1,000ページ×10万字はこの時点では未測定。結果50件の制限と回数制限だけでは走査量を制限できないため、この測定に基づき5,000ページ・32MiBの走査予算も追加した。上限超過時は語を減らしても検索せず、木から開く。本文は小文字化をページごとにまとめて計算するが、各語の `instr` は全本文を走査しうる。FTS5は今回の対象外で追加しない。実利用で長い本文が増えた場合は、この測定を基準に再測定し、FTS等の索引方式を別の変更で判断する。本文を返さず一致箇所だけを返すため、抜粋の `substr` は使わない。

- 走査上限を入れた後の再測定（同日、同じスクリプト・形・温め1回と9回の測定）。5,000ページ×2,000字は予算内で200、1,000ページ×10万字は本文を走査せず409になった。

  | Wiki・形 | 1語 | 当たらない語 | 5語 |
  | --- | --- | --- | --- |
  | ワークスペース・5,000×2,000字（200） | 160 / 185 ms | 140 / 198 ms | 459 / 551 ms |
  | 組織・5,000×2,000字（200） | 158 / 186 ms | 94 / 112 ms | 454 / 863 ms |
  | ワークスペース・1,000×10万字（409） | 37 / 61 ms | 48 / 121 ms | 22 / 32 ms |
  | 組織・1,000×10万字（409） | 34 / 49 ms | 32 / 35 ms | 30 / 38 ms |

  数字はAPI往復の中央値 / 最大。巨大なWikiでも予算の確認では本文を読まないので、5語を走査して5秒を超えた形を最大121msで断れた。これは上限超過を断る速さであり、巨大なWikiを検索できることを示す数ではない。

- ASCII本文を32MiBに近づけた追加測定（同日、`pnpm exec node scripts/wiki-search-bench.ts --ascii`）。5,000ページ×6,680字、題を含めて約31.9MiBで、5語 `alpha beta gamma delta epsilon` をすべて本文末尾に置いた。1回温めて9回のAPI往復の中央値 / 最大は次のとおり。

  | Wiki | 1語（末尾の epsilon） | 当たらない語 | 5語すべて末尾 |
  | --- | --- | --- | --- |
  | ワークスペース | 171 / 220 ms | 151 / 243 ms | 496 / 694 ms |
  | 組織 | 176 / 472 ms | 156 / 213 ms | 447 / 593 ms |

  この形も中央値500ms・最大2秒の目安内だったため、走査量の上限は32MiBを維持する。回数の枠は既存の操作ごとの仕組みで、2種類を合わせるとアカウントごとに1分60回までになりうる。単発の計算を無制限にはせず、上の行数・バイトの予算で制限する。実運用の負荷保証ではなく、負荷分布が変われば再測定する。テストではD1の読み取り行数も記録し、上限超過時には予算の5,001行までしか読まないことを確認する。本文検索を省く `CASE` を壊すと15,003行、予算の打ち切りを壊すと10,001行を読み、どちらも回帰テストが失敗した。

### wiki_page_revisions

ページの版。保存ごとに1つ足す。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| page_id | TEXT | PK、FK wiki_pages | |
| version | INTEGER | PK、`CHECK (version >= 1)` | 版の番号。ページの `version` と同じ数え方。消した版の番号は戻らない |
| title | TEXT | NOT NULL、`CHECK (length(title) BETWEEN 1 AND 100)` | その版の題 |
| body_md | TEXT | NOT NULL、`CHECK (length(body_md) <= 100000)` | その版の本文 |
| saved_by | TEXT | NOT NULL、FK users | 保存した人 |
| saved_at | TEXT | NOT NULL | 保存した日時 |

- 組織の中の表で、`organization_id` も `workspace_id` も、ID も持たない（`task_field_values` と同じ）。読む文も書く文も、ページを同じ Wiki の、削除していない行として確かめてから触る。ページの `deleted_at` が入ったら、版も存在しないものとして扱う（404）。
- 今の版の行も持つ。ページの `title` と `body_md` は、今の版（`wiki_pages.version` と同じ番号の行）の写しで、読み取りと検索を1つの表で済ませるために持つ。
- 版は、作るときに 1 版目を、保存のたびに 1 つを足す。足した後の番号が 101 以上なら、同じ `batch()` で `version <= 足した番号 - 100` の行を消す。残るのは新しい 100 版まで。
- 索引: 主キーの `(page_id, version)` が、版の一覧（新しい順）、1つの版の読み取り、ページへの外部キーの検査を引く。`(saved_by)` は外部キーの検査。
- 前の版に戻すときは、その版の題と本文で普通に保存する（新しい版になる。戻す専用の操作は持たない）。
- 版の一覧は 100 件までなので、ページ分けしない。差分は返さない。

実装済みの履歴操作: `org-wiki-revisions` と `workspace-wiki-revisions` は題、版番号、保存者、保存日時を最新順に返す。ページを読む操作の `revision` に残っている版番号を指定すると、その版の題と本文を返す。範囲外・削除済みのページと残っていない版は、存在しない場合と同じ404。復元は専用操作を設けず、ページを開いた時点の `read_version` と過去版の題・本文を既存の保存操作へ送る。競合時は上書きせず、過去版の表示を残す。

#### 操作

操作は、組織の Wiki の `org-wiki-*`（権限 `organization`）と、ワークスペースの Wiki の `workspace-wiki-*`（権限 `member`、`workspace: true`）の2系統にして、処理は共有する。`define.ts` が1つの操作に組織とワークスペースの両方の権限を持たせられないため。下の名前は `org-wiki-` と `workspace-wiki-` の後ろに付く部分。計画上の名前を残し、実装で名前や入出力を決めたものは併記する。未実装の返り値は後続のストーリーで追加する。

| 操作 | 種類 | 中身 |
| --- | --- | --- |
| `page-list` | 読み取り | その Wiki の削除していないページの `id`、`title`、`parent_id`、`position`、`updated_at` を、本文を載せずに1回で全部返す。ページ数に上限が無いので、応答に打ち切りの印は持たせない。ページ数と応答の大きさを測り、分けて読む形か上限を決めるのは #750 と #757 の宿題とする（測らずに、決めた数で切らない）。閉じたワークスペースでも読める |
| `page-get`（実装名 `page`） | 読み取り | `page_id` と任意の `revision`（1以上の整数）。`id`、`parent_id`、`position`、`title`、`body_md`、`version`、`created_by`（作った人のユーザー ID）、`created_at`、`updated_at` を返す。版を指定した場合はその版の題・本文・番号・保存日時になり、親と並び、作った人のユーザー ID は現在のページの値。無い、削除済み、別の Wiki のページと残っていない版は404。未実装: 作った人と最後に保存した人の表示情報（`{ id, name }`。組織で絞った `users` から読む）、祖先の `{ id, title }`（最上段から親まで）、呼んだ人が消せるか。これらの返り値は後続のストーリーで追加する |
| `page-create` | 書き込み | `parent_id`（空なら最上段）、`title`、`body_md`。作るページは兄弟の末尾に置く。親が無い、別の Wiki の親、削除した親は 404。深さが 10 段を超えるなら 409（`conflict`、`details.reason` が `too_deep`）。閉じたワークスペースは 409（`workspace_closed`）。回数の上限あり |
| `page-update` | 書き込み | `page_id`、`title`、`body_md`、`read_version`（読んだときの `version`）。今の版が `read_version` と同じときだけ書き、違えば 409（`conflict`、`details.reason` が `changed`）。画面は書いていた題と本文を残し、今の版を読み直して見比べてもらう。回数の上限あり |
| `page-move` | 書き込み | `page_id`、`parent_id`（空なら最上段）、`after_page_id`（空なら先頭、ID ならその直後、省くと末尾）。書き方は `task-move` と同じ（条件つきの `UPDATE`、同じ値の続きの振り直し）。自分の子孫の下は 409（`conflict`、`cycle`）、11 段目ができるなら 409（`conflict`、`too_deep`）、別の Wiki の親は 404。`version` と版は動かさない |
| `page-delete`（実装名 `delete`。`org-wiki-delete` / `workspace-wiki-delete`） | 書き込み | `page_id` と任意の nullable `read_parent_id`（ワークスペースの Wiki は `workspace_id` も必須）。`read_parent_id` は省略なら要求時の親を使い、`null` なら最上段、ID ならその親の下にあることを確かめる。今の親と違えば 409（`conflict`、`details.reason` が `changed`）。作った人とリーダーと管理者だけが消せる（組織の Wiki は作った人と管理者）。それ以外は 403（`forbidden`）。無い、削除済み、別の Wiki のページは権限の判定より先に 404。閉じたワークスペースは 409（`workspace_closed`）。子は消したページの親の下へ上がり、`{ page_id }` を返す。書く時点で親が変わるなどの競合も 409（`conflict`、`details.reason` が `changed`）。先に別の要求が削除した場合は 404 |
| `revision-list`（実装名 `revisions`） | 読み取り | `page_id`。そのページの版を新しい順に100件まで返す。各版の `version`、`title`、`saved_by`、`saved_by_name`、`saved_at`。本文は返さない |
| `revision-get`（`page` の `revision` に統合） | 読み取り | 特定の版の題と本文は `page_id` と `revision` を付けた `page` で読む。保存者と保存日時は一覧から得る。残っていない版は404 |
| `search` | 読み取り | `query`。題と本文で、その Wiki の中だけを探す（上の検索の決まり）。一致したページの `id`、`title`、一致した場所（`title` か `body`。上の検索の決まり）を返す。本文は返さない。最大50件、全語が題に当たるもの、更新日時の降順、IDの昇順。空白だけ・100字超・6語以上は400 |
| `upload` | 書き込み | `parent_id`（空なら最上段）、`files`（`file_name` と `body_md` の組を 20 件まで）。1ファイルを1つの新しいページ（と 1 版目）にする。ダウンロードは専用の操作を持たず、`page-get` の応答から画面が .md を組み立てる（frontmatter に `title` が無ければ題を足す）。次のどれか1件でもあれば、何も作らずに全体を 400（`invalid_input`）で断る（サーバー側の検査）: 決まる題が前後の空白を除いて 1〜100 字に収まらない、本文が 10 万字を超える、本文に NUL がある、`file_name` が `.md` で終わらない、`file_name` が長すぎる（255 字を超える。コードポイントで数える）、本文が UTF-8 でない、ファイルが 21 件以上か 0 件。どのファイルが、なぜ断られたかを `details` に返す。画面は、足せない行を先に外させてから送る。回数の上限あり（1 回の `upload` は、ファイル数ぶん数える。20 件なら 20 回分） |

- 閉じたワークスペースの Wiki は、読む操作は通し、書く操作は 409（`workspace_closed`）で断る（コメントと同じ）。存在（404）を権限（403）より先に決める。
- 書く操作は、閉じていないワークスペースの条件を、書く文の `EXISTS` に入れる（ワークスペースの Wiki だけ。組織の Wiki には閉じる単位が無い）。
- 回数の上限は、`page-create`、`page-update`、`upload` に、アカウントごと、操作ごとに 10 分に 30 回（コメントと同じ。`rate_limits` の節）。`upload` は、1 回でファイル数ぶん（最大 20 回分）を数える（入力を検証した後に重み N で数える。`rate_limits` の節）。効くのは、同じページへの保存の繰り返しと、一度に作るページの量を抑えること。版を 100 残すので、1ページは最悪で約 40MB（100 版 × 10 万字 × 4 バイト）になる。
- ページ数の上限は置かない。Wiki の合計容量は、最新行・過去版・削除後30日の保持分を含め、添付容量に算入する（上の「容量」。2026-11-03、人の判断）。回数の上限とは別に、作成・保存の文で組織の容量上限を守る。
- 書き方は「書き込みの単位」の「Wiki のページの作成」から「Wiki のページの削除」。

## 記録

### completions

タスクの完了の記録。振り返りと請求に使う。#1931 で、ストーリーか親のないサブタスクのどちらか一方を指す形にした（#1930）。ストーリーの完了を記録するのは #1933 から。ストーリーの下のサブタスクの完了も行を残す（完了を戻すときの列 `previous_column_id` と、レビュー依頼の周回 `review_request_cycles` の結び付きに使う）が、`points` は空にする。ベロシティの文（完了の記録のポイントの合計）は変えずに、ストーリーと親のないサブタスクの分だけを数える。ストーリーの行は `points` がストーリーのポイント、`assignee_user_id` と `previous_column_id` が空、`sprint_id` はストーリーが進行中のスプリントに入っていればそのスプリント、`category_id` はエピックの区分、無ければストーリーの区分、`billing_month` はその区分が月ごとに計上するときだけ。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | PK | |
| workspace_id | TEXT | NOT NULL、FK workspaces | |
| task_id | TEXT | FK tasks | サブタスク（ストーリーの下のものは `points` が空）。`story_id` とどちらか一方 |
| completed_at | TEXT | NOT NULL | リーダーが直せる |
| completed_by | TEXT | NOT NULL、FK users | |
| points | INTEGER | | 完了した時点のストーリーか親のないサブタスクのポイント。ストーリーの下のサブタスクは空。リーダーが直せる |
| assignee_user_id | TEXT | FK users | 完了した時点の担当 |
| sprint_id | TEXT | FK sprints | 完了したときに進行中（`active`）だったスプリント。スプリントの外で完了したら空。始まっていないスプリントの中で完了したタスクは、スプリントから外れるので空。始まっていないスプリントの中のストーリーの配下は、スプリントに残っても記録は空（#1932） |
| category_id | TEXT | FK categories | 完了した時点の区分（引き継いだもの） |
| billing_month | TEXT | | 計上月。月ごとに計上する区分のときだけ入る。リーダーが直せる |
| created_at、updated_at | TEXT | NOT NULL | |
| previous_column_id | TEXT | FK board_columns | 進行中のスプリントの中で完了したときに、完了の前にいた列。スプリントの外の完了では空。完了を戻す（`task-reopen`）ときにこの列の末尾へ戻す（空か、削除されているか、完了の列なら先頭の完了でない列） |
| story_id | TEXT | FK stories | ストーリー（#1931 で足した）。`task_id` とどちらか一方 |

- `CHECK ((task_id IS NULL) <> (story_id IS NULL))`。タスクかストーリーのどちらか一方だけを指す。
- 索引: `(workspace_id, completed_at)`、`(workspace_id, billing_month)`、`(sprint_id)`、`(task_id) WHERE task_id IS NOT NULL`。
- 索引（外部キーの検査）: `(story_id) WHERE story_id IS NOT NULL`（`completions_story`）。
- 索引（外部キーの検査）: `(completed_by)`、`(assignee_user_id) WHERE assignee_user_id IS NOT NULL`、`(previous_column_id) WHERE previous_column_id IS NOT NULL`。
- 索引（外部キーの検査）: `(category_id) WHERE category_id IS NOT NULL`。
- `previous_column_id` は `migrations/0008_add_sprint_entries.sql`（#238）で足した。足す前の行は空。
- スプリントの集計（ベロシティ、ボス戦）は `sprint_id` で数える。始まる前に終えた仕事で、ベロシティが膨らまない。ベロシティの数え方は `sprints` の `plan-summary`。
- #1933 の前にストーリーの下のサブタスクに振った `tasks.points` と、その完了の記録の `points` は、マイグレーションで書き換えずに残す（`d1-migration` が行の書き換えを表の作り直しなどに限るため。過去の月と請求の根拠も動かさない）。画面と集計は配下のサブタスクの `tasks.points` を数えない（計画の棒、ボードの見出しと列、未見積もり）。配下に残った値は `task-update` で空にだけできる。ベロシティは記録の `points` の合計のままなので、#1933 の前に配下を完了にしたスプリントで、#1933 の後にストーリーも完了にすると、そのスプリントでは両方を数える
- 完了の記録の一覧（`completion-list`）は、タスクとストーリーの両方の行を返し、行ごとに `kind`（`task` か `story`）と題（タスクかストーリーの題）を付ける。件数とポイントの集計（区分ごとを含む）にはストーリーの行も足す。ストーリーの下のサブタスクの行は `points` が空なので、件数にだけ足す（#1933）。
- 未完了に戻したら行を消す。完了を戻す（`task-reopen`）は、そのタスクの行のうち `completed_at` が `tasks.completed_at` と同じ行を消す（「書き込みの単位」の「完了を戻す（`task-reopen`）の文と条件」）。ただし、レビュー依頼が再依頼されて未完了に戻るときは消さない。このため1つのタスクに複数の行がありうる。

### favorites

本人だけのお気に入り。`migrations/0024_add_favorites.sql` で足す組織の中の表。組織は `user_id` の `users.organization_id` で絞る。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | NOT NULL、PK | UUIDv7 |
| user_id | TEXT | NOT NULL、FK users | 印を付けた本人 |
| workspace_id | TEXT | FK workspaces | 対象から写す。組織の Wiki のページだけ空 |
| task_id | TEXT | FK tasks | |
| story_id | TEXT | FK stories | |
| epic_id | TEXT | FK epics | |
| wiki_page_id | TEXT | FK wiki_pages | |
| created_at | TEXT | NOT NULL、UTC の ISO 8601 の CHECK | 印を付けた日時 |

- 対象の4列はちょうど1つだけ入る CHECK を付ける。タスク、ストーリー、エピックには `workspace_id` が必要。Wiki の組織・ワークスペースと対象の所属が一致することは、操作が組織で絞って確かめる。
- 部分一意索引: `(user_id, task_id)`、`(user_id, story_id)`、`(user_id, epic_id)`、`(user_id, wiki_page_id)`（それぞれ対象の列が空でない行だけ）。同じ人の同じ対象は1行。
- 一覧の索引: `(user_id, created_at)`。`user_id` の外部キーの検査にも使う。外部キーの検査用に、`workspace_id` と対象の4列にも、それぞれその列が空でない行の索引を付ける。
- `favorite-set` は、そのとき読める対象に本人の印を付け外しする。付ける要求の再送は成功し、行と日時は変えない。閉じたワークスペースでも読める対象は付けられる。外すときは物理削除し、本人の既存の印なら対象が削除済み・所属外・閉じた場合も外せる。読めず本人の印もない対象は、外す要求でも 404 にする。`change_logs` に残さない。
- 付ける要求を再送する時点で対象が削除済み・所属外になっていれば、印が保存済みでも 404 にする。登録済みであることより、再送時点の閲覧権限と対象の存在を優先する。保存済みの印はそのまま残す。
- 上限は組織内の本人ごとに20行。非表示の印も数え、21行目は 409 の `favorite_limit`（`details: { used, limit }`）で断る。
- `favorite-list` の `favorites` はメニュー用の可視一覧、`marks` は今読める対象の本人の印（種類と ID）を返す。`marks` は閉じたワークスペースの対象も含むが、削除済み・所属外の対象の ID は返さない。読めない印を管理する操作は追加しない。そのため20行すべてが非表示なら一覧が空でも追加は断られ、対象の ID が分からない場合はこの2操作だけでは枠を空けられない。非表示の印を整理する導線は、親ストーリー [#1085](https://github.com/banmen-dev/app/issues/1085) を追跡先として別途検討する。
- `favorite-list` の `favorites` は本人の行だけを付けた新しい順で返す。削除した対象、所属外のワークスペースの対象（管理者を除く）、閉じたワークスペースの対象はメニュー用の `favorites` に返さない。印は残し、削除の取り消し、所属し直し、開き直しで戻る。取り込みの受信箱・アーカイブにあるタスクも対象にできる。
- 並びは `created_at DESC, id DESC`。同じミリ秒の登録は ID で順を固定し、そのミリ秒内の実際の登録順までは保証しない。
- 解約した組織の物理削除では、`users.organization_id` で絞って、Wiki のページとほかの対象、ワークスペース、ユーザーより先に消す。
- Wiki の保持期限後の掃除はページ行を墓標として残すため、印は消さない。将来ページ行を物理削除する処理を足す場合は、同じ `batch()` でそのページの `favorites` を先に消す。外部キーに `ON DELETE` は付けない。

### notifications

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | PK | |
| user_id | TEXT | NOT NULL、論理参照 users | 受け取る人 |
| workspace_id | TEXT | 論理参照 workspaces | |
| kind | TEXT | NOT NULL、列挙の CHECK | `source_done`、`source_reopened`、`source_missing`、`connection_failed`、`credential_expiring`、`comment`、`assigned`、`party_assigned`、`reward_changed`、`thanked`、`attachment_quota_warning` |
| task_id | TEXT | 論理参照 tasks | |
| epic_id | TEXT | 論理参照 epics | |
| connection_id | TEXT | 論理参照 connections | |
| actor_user_id | TEXT | 論理参照 users | 知らせのもとになった操作をした人 |
| payload_json | TEXT | NOT NULL、既定 `'{}'` | 文面に差し込む値 |
| read_at | TEXT | | |
| created_at | TEXT | NOT NULL | |

- 索引: `(user_id, created_at)`、`(user_id) WHERE read_at IS NULL`。`(user_id, created_at)` は本人による参照にも使う。
- 索引: `(actor_user_id) WHERE actor_user_id IS NOT NULL`。行為者による参照。
- 索引: `(read_at) WHERE read_at IS NOT NULL`。既読90日超の掃除。
- 既読にしてから90日たった通知は定期処理で消す。未読は消さない。
- `kind` の `party_assigned`、`reward_changed`、`thanked` は、討伐隊、クリア報酬、感謝の機能を外した（#1431〜#1435）ので、コードからは書かない。CHECK から外すには表の作り直しが要るので、0048 では残した。
- #740 の初期導入では、上表の参照列は論理参照であり、物理的な外部キー制約は付けない。旧版の解約時の物理削除を追加した子行が妨げず、コードだけ戻せるようにするため。通知の作成・読み取り・既読化は、受取人の組織と本人で絞る。解約の削除 SQL と、指名し直し・Google の待つ行の統合は、ユーザーを消す前に同じ batch で通知も消す。物理 FK の導入は、旧版の削除経路を使わない版が出た後の別の変更として判断する。
- `insertNotifications` は、受取人 ID と通知 ID の組をまとめて挿入する文を返す。出来事を書く文と同じ組織 DB の `batch()` に足す。出来事の書き込みが条件付きなら、成立を確かめる条件を渡す。挿入時に受取人が同じ組織で有効かを確かめ、通知 ID が既にあれば追加しない。容量警告の受取人は管理者に限る。ワークスペースを渡したときは同じ組織にあり削除されていないことを確かめる。参照先の選択と、出来事ごとの配信対象の決定は呼び出し元が行う。
- 一覧の `payload` は種類ごとに返す。`attachment_quota_warning` は使用量と上限、`credential_expiring` は分かるときに期限の `expires_on`（`YYYY-MM-DD`）、他の種類は空のオブジェクト。画面では種類ごとの文面を出す。対象の課題を閲覧できるときは `issue` にワークスペース、種類、ID、題、課題 ID を返し、題から詳細を開ける。課題の種類が変わったときは変換先をたどる。
- 容量警告は `kind = attachment_quota_warning`、`payload_json = {"used_bytes": 合計, "quota_bytes": 上限}`。`workspace_id` と対象・行為者の列は空。共通 DB で `attachment_quota_warned_at` と `attachment_quota_warning_pending_at` を条件付き更新で確保し、組織 DB の有効な管理者へ冪等に書き、配信待ちを空に戻す。固定された開発用時計でも再超過の周期を区別するため、周期の日時は現在時刻と前回の警告日時＋1ミリ秒の大きい方にする。通知 ID は周期の時刻を持つ UUIDv7 で、組織・受取人・周期から決定的に作り、並行処理と再試行で同じ通知を増やさない。既送で配信待ちのない周期は書き直さないため、90日後の掃除の後にも再作成しない。80%ちょうどでは通知も周期のリセットも行わない。
- 添付の追加・削除と Wiki の作成・保存・アップロード後は `attachment_quota_check_pending_at` を登録し、容量の集計・配信は応答を待たせず `defer` で続ける。同じ isolate 内の同じ組織で保存後の集計が重なる場合は実行中の印だけを共有し、後続リクエストは元リクエストの Promise を待たない。追加の保存への追随は1回までにする。元の文脈が中断して印が残っても、開始から30秒を超えた印は次の保存で置き換える。その後の変更待ちは世代CASで残し、cronへ回す。容量値・権限はキャッシュせず、isolate 間の合流や連続した要求の回数上限は保証しない。容量拒否後の印だけの登録は、すでに変更待ちなら共通行も世代も更新しない。通知処理の失敗で元の保存を失敗にはしない。共通 DB の印の初回登録に失敗すると defer で1回登録から再試行するが、共通 DB だけの障害でも2回とも登録できない場合や、保存後から印の登録までに isolate の破棄・タイムアウト等で中断した場合は、その保存の通知は以後の操作まで再検知されない。印の登録成功後は、毎分の定期処理で、通知済み・配信待ち・確認待ちのいずれかの印を持つ組織だけの再試行と80%未満への復帰を確かめる。印がすべて空で80%未満なら共通 DB を更新しない。1回10組織・1組織5バッチ（1バッチ50人を1文、容量警告の処理単体は最大242文）までに制限し、配信済みの人を除いた続きは次回に回す。通知済みだけの組織も同じ巡回に含むので、毎分起動しても各組織の再試行は一巡に要する分だけ遅れる（対象N件で約ceil(N/10)分、末尾の空巡回でさらに1分の場合がある）。時間予算や失敗でさらに遅れる。既読90日の掃除は別のカーソルで全組織を10件ずつ回り、容量は読まない。停止した組織を配信対象にしない。配信の各 batch 直前にも共通 DB の停止状態・上限・周期を照合し、変わっていたら中止する。ただし共通 DB の照合と組織 DB の挿入は別トランザクションで、その間の競合まで原子的には防がない。
- `notification-list`（組織のメンバー）は本人宛てを `(created_at DESC, id DESC)` のカーソルで50件読み、`unread_only` と未読総数を持つ。`notification-unread-count` は組織の枠向けに本人宛ての未読総数だけを返す。`notification-read` は本人宛てだけの既読日時を空のときだけ書き、日時と保存後の未読総数を返す。すでに既読なら元の日時を返す。他人・別組織・存在しない ID は同じ404。
- `notification-read-all` は一括既読の更新時点にある、その組織の本人宛ての未読すべてに同じ既読日時を書く。一覧を開いた後に届いた通知も含む。更新と件数の取得を同じトランザクションで行い、応答は既読日時とその時点の未読総数（0件）を返す。既読済みの日時は保持する。

- R2 の内部オブジェクト `system/attachment-quota-warning-cursor` は容量確認の続き、`system/notification-cleanup-cursor` は既読通知の掃除の続きの組織 ID を持つ。最大64バイトだけ読み、末尾で空に戻す。添付ファイルの容量に数えず、組織を消すときにも消さない。

### change_logs

変更の履歴。タスク、ストーリー、エピックの属性の変更と、権限、配分、接続、完了の記録の修正、削除を1つの表に残す。

| 列 | 型 | 制約 | 説明 |
| --- | --- | --- | --- |
| id | TEXT | PK | |
| organization_id | TEXT | NOT NULL、FK organizations | |
| workspace_id | TEXT | FK workspaces | 組織の変更（組織の作成、停止、再開、管理者の指名、ユーザーの無効化、組織の設定の変更、上限の変更）では空 |
| actor_user_id | TEXT | FK users | 操作した利用者（組織の管理者が契約を変えたとき（`organization-plan-change`）は、その管理者）。空なら同期などの定期処理か運用者の操作（`operator` も空なら定期処理。お試しの期限切れによる組織の停止は、`operator` も空で書き、画面は「システム」の操作として出す）。Stripe の webhook が契約へ反映した変更（#1902）も、`operator` と `billing_account_id` も空で書く（組織の変更の履歴は、した人が空の契約の変更の行を「Stripe」として出す） |
| operator | TEXT | | 運用者の操作（組織の作成、停止、再開、管理者の指名し直し、上限の変更、契約の変更）のときの運用者のログインの ID（`github:12345`、`google:<sub>` の形） |
| billing_account_id | TEXT | 論理参照 accounts（外部キーは張らない） | 請求管理者の操作（担当組織の契約の変更、`billing-plan-change`）のときの請求管理者のアカウントの ID。請求専用の人は組織の `users` に行を持たないので `actor_user_id` と `operator` は空にする。組織の変更の履歴は、した人を「請求管理者」とだけ返し、この値も名前も返さない（マイグレーション `0057_add_change_log_billing_account.sql`）。Stripe の反映の行はこの列も空にする（#1902） |
| entity_type | TEXT | NOT NULL | `task`、`story`、`epic`、`comment`、`sprint`、`membership`、`invitation`、`allocation`、`connection`、`completion`、`user`、`workspace`、`organization`、`category`、`repository`、`detail_field`、`delegatee`、`task_template` など |
| entity_id | TEXT | NOT NULL | |
| action | TEXT | NOT NULL | `create`、`update`、`delete`、`restore`（タスクの削除の取り消し）、`complete`、`reopen`、`archive`、`close` など |
| changes_json | TEXT | NOT NULL、既定 `'{}'` | `{"列名": [前, 後]}`。人や列は ID と、そのときの表示名を並べて残す |
| created_at | TEXT | NOT NULL | |

- 雛形で作ったストーリーとタスクの作成の履歴には、雛形の ID とその時点の名前を `changes_json` の `template` に `[null, { id, name }]` で残す。雛形を編集・削除した後も読める。
- 索引: `(entity_type, entity_id, created_at)`、`(organization_id, created_at)`、`(workspace_id, created_at)`。
- 索引: `(workspace_id, created_at, id) WHERE entity_type IN ('task', 'story', 'epic') AND action <> 'delete'`（`change_logs_recent_activity`、`migrations/0037_add_recent_activity_indexes.sql`、#1262）。`recent-activity` が、ワークスペースの変更の履歴を新しい順に引く。`change_logs_workspace` は `id` を持たず、種類を後から捨てるので、権限、配分、接続、コメントの編集などの行が続くと、21件を集めるまで長く読む。部分索引は出す行の種類だけを持つ。既存の索引は消さない（`task-history` などは `change_logs_entity` などを使い続ける）。条件は `recent-activity` の文と同じ式を文字のまま書く（`recentChangeRowFilter`）。
- 続けて直した分のまとめ: タスクの変更（`task-update`）、ストーリーの変更（`story-update`）、エピックの変更（`epic-update`）だけは、自動保存で行が増えて読めなくなるのを防ぐため、同じ人が、同じタスク（ストーリー、エピック）の最新の履歴の行（`action = 'update'`）を最初に書いた時刻（行 ID の UUIDv7 の時刻。まとめても延びない）から5分以内に、同じ1つの欄（タスクは `title`、`points`、`due_on`、`link_url`、`body_md`。ストーリーは `title`、`acceptance_criteria_md`、`body_md`、`due_on`、`link_url`。エピックは `title`、`body_md`、`due_on`、`link_url`。区分などのほかの欄はまとめない）だけをもう一度直すと、行を足さずにその行の「後」の値と `created_at` を書き換える。「前」の値は最初の行のまま残す。したがってまとめた行の `created_at` は最後に直した時刻で、最初に書いた時刻は ID にだけ残る（履歴は `created_at`、`id` の降順で、まとめる行は常にそのタスク（ストーリー、エピック）の最新の行なので、ページ送りでは行が重ならず抜けもしない。表示済みの行の中身が、読み直すまで古いままになるだけ）。別の人、5分を超えた、別の欄、2つ以上の欄、添付つき、元の値へ戻す変更（まとめると「前」と「後」が同じになる。A→B→A→B…と行き来する入力は、毎回新しい行になる）、時計が最初に書いた時刻や最新の行の `created_at` より戻っている、最新の行の `created_at` が日時として読めない、行 ID が UUIDv7 でない（seed、取り込み、古い行。先頭48ビットを時刻と読めない）、間に別の履歴の行が挟まった（最新の行でない。書く文の条件にも「より新しい行が無い」を入れる）ときは、新しい行を足す。列と索引は足さない。書き方は「書き込みの単位」の「タスクの変更」と「ストーリーの変更」と「エピックの変更」。まとめる判定、書き始める前の値（`expected`）の照合、主文の条件、履歴の文は、3 つの操作で同じ処理を使う（`src/server/operations/change-log-merge.ts`。欄の一覧と、値を比べる前に揃える決まり、`entity_type` だけが操作ごとに違う）。窓の長さやまとめない条件を変えるときは、そこ 1 か所を直す。
- 索引: `(organization_id, created_at, id) WHERE workspace_id IS NULL OR (entity_type = 'workspace' AND action IN ('create', 'close', 'reopen'))`（`change_logs_organization_history`、`migrations/0005_add_change_logs_organization_history_index.sql`、#193）。組織の変更の履歴（下）に出す行だけを持つ部分索引。
- 索引: `(actor_user_id) WHERE actor_user_id IS NOT NULL`。外部キーの検査。
- 討伐隊と感謝の操作が書いた過去の行（`changes_json` の `party_member`、`thanks` の欄）は、0048 で表（`epic_party_members`、`thanks`）を消した後も残す。`task-history` は、この2つを知らない欄として扱い、値を返さずに欄の名前だけを返す（画面は「そのほかの欄を直した」と出す）。
- タスク、ストーリー、エピックの履歴はメンバー全員が、それ以外はリーダーと管理者が見られる。見られる範囲は `entity_type` で決める。
- タスクの作成（`task-create`、`action = 'create'`）では、本文があるときだけ `changes_json` に `{"body_md": [null, 本文]}` も残す。期日があるときだけ `{"due_on": [null, 日付]}`、開始日があるときだけ `{"start_on": [null, 日付]}` も残す（期日と開始日の値は `task-history` の応答にもそのまま返す）。本文の値は `task-history` の応答には含めず、欄の名前だけを返す。
- タスクの履歴は `task-history`（`member`、読み取り）で読む。`entity_type = 'task'`、`entity_id`、`organization_id`、`workspace_id` で絞り、新しい順（`created_at` の降順、同じなら `id` の降順）に1回 50 件まで返す。`created_at` が同じ行（同じミリ秒の書き込み）の並びは `id`（UUIDv7 の時刻より後ろは乱数）で決まり、操作の順とは限らない。51 件目まで読み、続きがあれば `next`（`{ created_at, id }`）を返し、次は `before` に渡して `created_at < :c OR (created_at = :c AND id < :id)` で読む。索引は `change_logs_entity` でそのタスクの行（`entity_type`、`entity_id`）を引き、続きの条件はその中で絞る（1件のタスクの履歴は多くても数百行。`created_at` の範囲を書き足すと、SQLite が `change_logs_organization` か `change_logs_workspace` を選び、組織やワークスペースの全履歴を読むため）。閉じたワークスペースでも読める。無いタスク、削除したタスク（`docs/requirements.md` の「削除」のとおり画面から隠す。削除の行は、リーダーと管理者が見る変更の履歴の画面で出す）、別のワークスペース、別の組織のタスクは 404。返すのは、行ごとの `action`、`created_at`、変えた人（`actor`。組織で絞った `users` の今の名前の `{ id, name }` か、`actor_user_id` が空なら `null`。`actor_user_id` があっても組織で絞った `users` に行が無ければ、壊れた行として `null`）、変えた欄（`changes`。`changes_json` に保存した順の `{ field, before, after }`）と、時刻を出すワークスペースの `timezone`。値は `null`、文字列、数、`{ id, name }`（人、区分、リポジトリ、スプリント、親。親のストーリーの `{ id, title }` も `{ id, name }` にそろえる）で返す。外した感謝の過去の行（`thanks`）は知らない欄として値を返さない。人や親の名前は `changes_json` に残したそのときの名前。本文（`body_md`）は長いので、値を返さず欄の名前だけを返す（`before` と `after` は `null`。読む文が `json_set` で `[null, null]` に置き換えてから読むので、全文を Worker へ運ばない）。人、区分、親の値は、ID があれば、名前が空か読めない（親のタイトルが `null` など）ときも落とさず `{ id, name: '' }` にする（画面は「不明」と出す）。欄ごとに決まった形に合わない値は `null` にし、知らない欄も落とさず欄の名前だけを返す。オブジェクトでない `changes_json` は変更なしとして扱う。
- 組織の変更の履歴（`organization-history`、管理者だけ。組織の管理の画面の「変更の履歴」）:
  - 依頼先の名簿の追加、名前の変更、削除も含む。追加と変更は記録の `name` の後の値を使って名前付きで出し、削除は「依頼先を削除しました」と出す。名簿の現在値へ結び直さない。区分の削除と同じく削除時は `deleted_at` だけを記録し、名前を履歴へ重複して保存しない。改名は記録の新しい名前で対象を示し、削除は名前なしの固定文にする。名前自体は論理削除した名簿に残す。
  - 出す行は、組織で絞った `workspace_id` が空の行（組織の作成、停止、再開、停止の理由の切り替え、上限の変更、契約の変更、管理者の指名と指名し直し、Google の招待の URL から結んだ記録のうち `users` のもの、依頼先の名簿の追加・名前変更・削除）と、`entity_type = 'workspace'` で `action` が `create`、`close`、`reopen` の行。所属、招待、タスクなど、ワークスペースの中の行は出さない。
  - 並びは `created_at` の新しい順で、同じ日時は `id` の大きい順。50件ずつ返し、51件目を読めたら、50件目の `created_at` と `id` を続きのカーソル（`next`）にする。次は入力の `before` にそのカーソルを渡し、`created_at <= :c AND (created_at < :c OR id < :id)` で続きを読む（重なりも抜けも無い）。期間で消さない表なので、カーソルをたどれば全部を読める。
  - 索引は部分索引 `change_logs_organization_history` を、組織の等号と `created_at` の範囲で使い、`created_at` と `id` の並べ替えも索引の順で済ませる。履歴の大半はワークスペースの中の行（タスクなど）なので、`(organization_id, created_at)` で引くと、組織の変更が少ない組織では、出さない行を読み飛ばし続けて組織の行のほとんどを読む。部分索引は出す行だけを持つので、読むのは返す51行までになる。SQLite は、問い合わせの条件が索引の条件と同じ式だと示せたときだけ部分索引を使い、束縛の値（`?`）の入った式からは示せないので、問い合わせは出す行の条件を索引と同じ式で、値を文字のまま書く（`src/server/db/organization-history-filter.ts`）。条件を変えるときは、索引を作り直すマイグレーションと一緒に変える。
  - した人は、`actor_user_id` があれば `users` の今の名前（`login_subject` の無い、Google の招待でログインを待つ行は名前がメールアドレスなので、名前を返さない）、無くて `operator` があれば「運用者」とだけ返し（`operator` の値は返さない）、`billing_account_id` があれば「請求管理者」、どれも空なら自動の処理（ただし契約の変更として読める行は、Stripe の webhook が書いたものなので「Stripe」。応答の `actor` は `{ kind: 'stripe' }`）。
  - 内容は `entity_type` と `action`（と `changes_json` の列）の組ごとに決めた種類で返し、`changes_json` はそのまま返さない。種類と返す値: 組織の作成（そのときの名前）、停止（消す予定日。一時的な停止は空）、再開、停止の理由の切り替え（切り替えた後の消す予定日）、組織の設定の変更（`organization` の `update` で `theme` か `vocabulary` の列。どちらも今は書かず、組織の既定のテーマと言葉づかいを選べた頃に書いた行を出す）、管理者の指名（`user` の `create` で `is_admin` が 1 になったもの、と `update` で `is_admin` が 0 から 1 になったもの。名前は記録のそのときの名前で、ログインを待つ行の仮の名前と、メールアドレスに見える名前（`@` を含む）は使わず `users` の今の名前にし、ログインを待つ行ならまだ分からないので空）、前の指名の取り消し（運用者の記録（`operator` が空でなく `actor_user_id` が空）の `user` の `delete` で、`is_admin` が 1 から空になったもの。運用者が管理者を指名し直したときに消した、まだログインしていない前の指名。行は消えているので、名前は記録の前の値で、ログインを待つ行の仮の名前と `@` を含む名前は空。人がした `user` の `delete` は「その他」）、Google の招待で指名した人のログイン（本人（`actor_user_id` が `entity_id` と同じ）が空の `login_subject` を埋めた記録）、既にいる人へのまとめ（本人の記録で、列が `is_admin`（1 へ）と `disabled_at`（空へ）の2つだけのもの。別の管理者が有効に戻して管理者にした記録は「その他」）、管理者の解除（`is_admin` が 1 から 0）、ユーザーの無効化と有効化（`disabled_at` が空から日時、日時から空）、ワークスペースの作成（そのときの名前）、終了と再開（`workspaces` の今の名前）。どれにも当たらない組は「その他」で、値を持たない。人とワークスペースの名前は、同じ文で `users` と `workspaces` を組織で絞って結んで引く（別の組織の行を指せば空）。ログインの ID、`account_id`、メールアドレスは返さない。
  - 組織の設定の変更は、前は `organization-settings-update` が `organization` の `update`（`{"theme": [前, 後]}`）で書いた。組織の既定のテーマを無くし、操作も消したので、今は書かない。取り込み元の応答の保存設定は共通 DB の組織の行と消去予定を同じトランザクションで更新する。設定と消去予定を同じ書き込みに収めるため、別の DB への `change_logs` の書き込みはこの操作に含めない。
  - 人数と添付ファイルの上限の変更は、`organization-quota-update` が `organization` の `update`（`member_limit`、`attachment_quota_bytes`、`attachment_quota_warned_at` のうち変わった列）で書く。履歴 API は既存のログからも、`member_limit` と `attachment_quota_bytes` のうち前後で値が異なる整数の組を取り出し、`organization_quota_changed` として変わった上限だけを `[前, 後]` で返す。容量はバイトで返す。通知日時は応答に含めない。契約と追加容量の変更はそれぞれの種類を使う。
  - 契約の変更は、`organization-plan-update`（運用者）と `organization-plan-change`（組織の管理者）と `billing-plan-change`（請求管理者）と、Stripe の webhook（#1902。した人が空）が `organization` の `update` で書き、`changes_json` には、契約の条件が変わったときに `plan` と `billing_interval` の組を入れる（片方だけが変わっても組で残す）。履歴はこの組を `organization_plan_changed`（`from` は前の契約で、未契約なら null。`to` は変えた後の契約。どちらも `{ plan, billing_interval }` に、記録があるときは `custom_member_limit` と `custom_attachment_quota_bytes` を添える。古い履歴は個別値なしのまま扱う）にし、「プランをチーム・月払いからビジネス・年払いに変更しました」「プランをチーム・月払いにしました」と出す（した人は「運用者」か、変えた管理者か、「請求管理者」か、した人が空の行の「Stripe」。した人が空の行が契約の変更として読めるときだけ「Stripe」とし、停止などの定期処理の行は「自動の処理」のまま。Stripe が上限だけを揃えた行は、上限の変更として読めず「その他」で「自動の処理」と出る）。同じ契約で上限を揃えたときは上限の前後を記録し、`organization_quota_changed` で出す。上限だけの行は、運用者、利用者、請求管理者のどれか1つの操作のときだけ上限の変更とし、定期処理の行と、2つ以上を持つ行は `other` にする。プランか周期が記録された行で組がそろわない、知らない値がある、前の片方だけが空のいずれかなら `other` にする。
  - 管理者の指名と解除は `user-admin-update` が `{"is_admin": [前, 後]}` で、ユーザーの無効化は `user-disable` が `{"disabled_at": [null, 日時]}`（管理者なら同じ記録に `"is_admin": [1, 0]` も）で、有効化は `user-enable` が `{"disabled_at": [前の日時, null]}` で書く（どれも `user` の `update`、`workspace_id` は空、した人は操作した管理者）。管理者の無効化の記録は `is_admin` と `disabled_at` の両方を持つが、`is_admin` が 1 から 0、`disabled_at` が空から日時のものは無効化と読む（既にいる人へのまとめは、`is_admin` が 1 へ、`disabled_at` が空へで、本人の記録のものだけ）。形が合わない記録は「その他」として出る。
- コメントは、編集（`action = 'update'`）と削除（`action = 'delete'`）だけを `entity_type = 'comment'`、`entity_id` はコメントの ID で書く。作成は `comments` の行そのものが記録なので書かない。`actor_user_id` は直した人か消した人で、`changes_json` は `{"task_id": [<タスクの ID>, <同じ値>], "author": [{"id", "name"}, <同じ値>]}`（どのタスクの、誰が書いたコメントかだけ。コメントの行のこの2つは変わらないので、`{"列名": [前, 後]}` の形のまま前と後に同じ値を入れる。名前は書いた人のそのときの名前）。本文（前の本文も後の本文も）は入れない。消した後に中身がどこにも残らないようにするため。タスクの履歴（`task-history`）は `entity_type = 'task'` だけを読むので、コメントの行は出さない。
- コメントの変更の履歴（`entity_type = 'comment'`）は、`recent-activity`（メンバー全員が見られる範囲だけを出す）も出さない。今はどの画面も読まない。リーダーと管理者が見る変更の履歴の画面を作るときに拾う。
- 同期による取り込み元の属性の書き換えは残さない。量が多く、取り込み元で見られるため。
- 期間で消さず、残し続ける。容量が気になったら、手順書のエクスポート（`wrangler d1 export`）で退避する。

## 書き込みの単位

D1 は対話的なトランザクションを持たない。まとめて書く操作は D1 の `batch()` で1回に送る。`batch()` の中の文は1つのトランザクションとして全部が通るか全部が戻る。主な操作と、1回のバッチで書くもの。

| 操作 | 書くもの |
| --- | --- |
| 課題 ID の接頭辞を設定 | `workspace-issue-prefix-set` が同じ組織の開いているワークスペースを、接頭辞が空かつ同じ組織で重複しないときだけ更新する。同じ文のトリガーが `epics`、`stories`、`tasks` を作成順に採番し、次の番号を進める。直後に、更新できたときだけ `change_logs` を書く。同じ値の再送は成功。初回採番と接頭辞は途中で失敗するとまとめて戻る。1アカウントにつき10分に30回まで |
| 課題の新規作成と ID の応答 | 課題の挿入で、同じトランザクション内のトリガーが `workspaces.issue_number_next` と課題の `issue_number` を書く。`epic-create`、`story-create`、`task-create` は履歴を書いた後に番号を読む文を同じ `batch()` に含め、作成結果に課題 ID を返す |
| 雛形の管理 | 雛形と項目・値、変更の履歴を1回の `batch()` で書く。編集・削除は、同じワークスペースの雛形が読んだ版のままという条件を項目・値・履歴の各文で共用する。所有する雛形の版を進める文（削除なら雛形を消す文）は最後に置く。最終文の変更件数が0なら競合として返し、配下も履歴も書かない。件数が1なら成功とする。書き込み時の制約違反は無視せずバッチ全体を取り消す。最大50項目・500値の保存を、1文ごとのバインド数など D1 の上限内で検証する |
| 雛形の適用 | `stories`（新規の場合）、`tasks`、`task_field_values`、`notifications`、`change_logs` を1回の `batch()` で書く。雛形の版、作成先の状態、担当の所属、参照先の有効性を同じトランザクション内で確認し、プレビューとの差が結果に影響する場合は全件を作らず再確認を返す。全件の条件を組にして各書き込みで共用し、条件不成立による0件更新を作成成功として返さない。最大50件で決まった欄の値が最大500件になる。D1 の上限内に収まるよう複数行を1文にまとめ、最大件数の組で検証する。確定の試行ごとに識別子を発行し、ワークスペースと操作した人の組の中で一意にする。作成結果への参照を同じバッチで記録し、通信失敗後に同じ確定を再送したらその結果を返す。意図的にもう一度適用するときは新しい識別子を使う。記録を置く表と保持期間は適用 API の実装で決める。適用済みの行がある DB で由来を見ない旧コードに戻すと、由来の扱いが変わりうる。適用 API を出すときは、戻し先も由来の判定を持つ版にする手順を用意する。条件不成立や途中の失敗で、ストーリー・タスク・履歴・通知の一部が残らないようにする |
| お気に入りの付け外し | `favorites` だけを1回の `batch()` で書く。追加は本人・組織・対象の可視性と20行未満を条件にした `INSERT ... SELECT` にし、重複は追加しない。上限の検査も書く文で行い、同時の要求でも20行を超えない。削除は本人と組織で絞る。`change_logs` は書かない |
| タスクの完了 | `tasks`、`completions`、`review_request_cycles`（レビュー依頼の現在回への完了参照）、`change_logs`、`notifications`。`sprint_entries` は書かない（進行中のスプリントの中の完了でも行は開いたまま。終了で閉じる）。ただし始まっていないスプリント（と削除したスプリント）の中の完了だけは、同じ `batch()` でスプリントから外す（`sprint_entries` を `removed` で閉じ、`change_logs` に `{"sprint": [前, null]}`）。文と条件は下の「タスクの完了（`task-complete`）の文と条件」 |
| タスクの作成 | `tasks`（任意の `body_md` を含む）、`change_logs`（本文がある場合の履歴は `change_logs` の節）。`tasks` の文は `INSERT ... SELECT ... WHERE EXISTS`（閉じていないワークスペース。担当を指すときは、そのワークスペースに今所属している、無効でなく `login_subject` のある人。親を指すときは、同じワークスペースの削除していない、完了していないストーリー・バグ・タスク）にし、`change_logs`（担当と親も残す）は作った行があるときだけ入れる。何も入らなければ、閉じていれば 409（`workspace_closed`）、親が完了していれば 409（`conflict`）、そうでなければ 404。入れ先のスプリントと列（`sprint`）を指すときは、同じ `batch()` で `tasks` の `INSERT` に `sprint_id`、`column_id`、`column_position`（その列の中の末尾）を含め、入れ先の条件（削除していない `planned` か `active` のスプリントと、同じワークスペースの削除していない完了でない列）を `WHERE EXISTS` に足す。`change_logs` の `create` に `sprint`（`[null, {id, name}]`）を残し、最後に `sprint_entries` の入った行を足す（作った行があるときだけ）。入れ先が断られたら（終了したスプリントは 409（`conflict`、理由は `closed`）、完了の列は 409（理由は `done_column`）、無いスプリントや列と別のワークスペースや別の組織のものは 404）タスクも作られない |
| タスクの変更 | `tasks`、`change_logs`。ストーリーの変更と同じ書き方: 先に読んだ今の値と違う欄だけを `UPDATE` の `SET` に入れ（送られない欄は触らない）、条件は `id`、`workspace_id`、`deleted_at IS NULL`、閉じていないワークスペースと、書く欄ごとの `<列> IS :読んだ値`。`change_logs`（`entity_type = 'task'`、`action = 'update'`、変わった列だけの `{"列": [前, 後]}`）は、直前の `UPDATE` が行を変えたときだけ入れる（`INSERT ... SELECT ... WHERE changes() > 0`。下の「直前の文に結ぶ」）。欄は `title`、`points`、`due_on`、`start_on`、`link_url`、`body_md`、`category_id`、`repository_id` で、担当（下の「タスクの担当の変更」）は変えない。区分とリポジトリは、同じワークスペースの削除していないものだけで（書く文の条件にも `EXISTS` を入れる。無ければ 404）、履歴は `{"category": [前, 後]}`、`{"repository": [前, 後]}`（値は `{id, name}` か null）。区分は親のないタスクだけが持ち、親のあるタスクへ送ると読んだ時点で 409（`conflict`、理由は `has_parent`）、書く文は `story_id IS NULL` も条件にする（読んでから書くまでに親の下へ移されたら、次の周の読み直しで 409）。断る変更は読んだ時点で 409（`conflict`）にする: 完了したタスク（`completed_at IS NOT NULL`）のポイント（スプリントの集計が `completions.points` を使うため。同じ値を送るだけなら断らない）と、取り込んだタスク（`is_imported = 1`）のタイトルとリンク。ポイントを書く文は `completed_at IS NULL` も条件にし、読んでから書くまでに完了にされたら止める（次の周の読み直しで 409）。何も入らなければ、閉じていれば 409（`workspace_closed`）、タスクが無ければ 404、どちらでもなければ（別の要求が先に同じ欄を変えた）読み直して差を作り直し、やり直す（3 回まで。超えたら 409 の `conflict`）。変える欄も添付も無い要求は何も書かず、閉じたワークスペースは 409 にする。`attachment_ids` があれば主文に未添付の件数条件を足し、履歴に `attachments` を含め、履歴の後に付ける文を同じ `batch()` に足す。本文が同じでも添付だけを保存する。断る順は下の「添付を含む保存」に従う。書き始める前の値（`expected`。`title`、`points`、`due_on`、`link_url`、`body_md` の欄ごとで任意。引き出しの自動保存が添える）は、書く欄（今の値と違うもの）のうち添えられた欄が読んだ今の値と違えば、何も書かず 409（`conflict`、`details` は `{"reason": "stale", "current": {欄: 今の値}}`）で断る（閉じたワークスペースは `workspace_closed` が先）。送った値が今の値と同じ欄と、書かない欄は見ない。添えない呼び出し（CLI、MCP）は今のまま後の保存が勝つ。履歴は、同じ人が最新の履歴の行を最初に書いた時刻（行 ID の UUIDv7）から5分以内に同じ1つの欄だけを直すとき、`INSERT` の代わりにその行の `changes_json`（「前」は最初のまま、「後」は今回の値）と `created_at` を `UPDATE` で書き換える（`change_logs` の節の「続けて直した分のまとめ」）。まとめる行は読んだ時点で決め、主文の条件に「その行が読んだ `changes_json` のまま」を足すので、読んでから書くまでに別の要求がその行を変えていたら、主文が通らず読み直してやり直す（`previousStatementChanged` は主文の直後の履歴の文（`INSERT` か `UPDATE`）に結ぶ） ガントで `expected.completed_at: null` を渡す場合は下の「ガントの日付の照合」も適用する。 |
| タスクの担当の変更 | `tasks`（`assignee_user_id`、`today_on`、`updated_at`）、`change_logs`。`task-assign` が、読んだ担当と違う担当（か `NULL`）を送られたときだけ書く。`tasks` の文は `assignee_user_id` を書き、同じ文で `today_on` を `NULL` にする。条件は `id`、`workspace_id`、`deleted_at IS NULL`、`completed_at IS NULL`、`assignee_user_id IS :読んだ担当`、`today_on IS :読んだ値`、閉じていないワークスペースと、新しい担当を指すときは、その人がそのワークスペースに今所属していて、無効でなく `login_subject` があること（`EXISTS`）。`change_logs`（`entity_type = 'task'`、`action = 'update'`、`{"assignee": [前, 後]}`。前と後は `{"id", "name"}`（そのときの名前）か `null`。`today_on` が入っていたら `"today_on": [前の日付, null]` も）は、直前の `UPDATE` が行を変えたときだけ入れる。読んだ時点で、タスクが無ければ 404、同じ担当なら何も書かない（閉じたワークスペースは 409 の `workspace_closed`）、完了していれば 409（`conflict`）、新しい担当が今所属していなければ 404。何も入らなければ、閉じていれば 409（`workspace_closed`）、タスクが無いか新しい担当が所属を外れていれば 404、どちらでもなければ（別の要求が先に担当か今日やるの印を変えた、完了にした）読み直してやり直す（3 回まで。超えたら 409 の `conflict`）。 |
| タスクの依頼先の付け外し | `task-delegate` が `tasks.delegatee_id` と、担当が空で依頼先を付ける場合は担当を本人にする変更を1つの `UPDATE` で書き、`change_logs` を同じ `batch()` に続ける。条件は組織で確かめたワークスペース、タスク ID、読んだ依頼先と担当のまま、`tray = 'backlog'`、未削除、未完了、閉じていないワークスペース。付けるときは同じ組織の削除していない名簿の行の `EXISTS` も条件にする。自動担当にする本人も、今そのワークスペースに所属し、無効でなくログインの ID を持つことを読む文と書く文で確かめる（所属しない管理者は404）。今日やるの印は保持する。担当の更新と履歴の文は `task-assign` と関数を共有する。競合では3回まで読み直し、超えたら 409（`conflict`）。履歴は依頼先と、担当を変えた場合の担当の前後を記録する |
| 依頼先の名簿の削除 | `delegatees.deleted_at` と `updated_at`、対象の未完了タスクごとの `change_logs`（`{"delegatee": [{id, name}, null]}`）、対象タスクの `delegatee_id` を空にする文、名簿自身の削除の `change_logs` を1回の `batch()` で書く。タスクは `workspaces.organization_id` を経由して組織で絞り、閉じたワークスペースと削除済みのタスクも含める。履歴は戻す文より前に置き、自分の名簿の削除が通ったときだけ対象とする。完了済みのタスクは参照を残す |
| タスクの今日やるの印 | `tasks`（`today_on`、`updated_at`）、`change_logs`。`task-today-mark` が、読んだ状態と違う状態（付いていないタスクに付ける、付いているタスクを外す）を送られたときだけ書く。`tasks` の文は `today_on` を、付けるときはワークスペースのタイムゾーンの今日（`workspaces.timezone` を組織で絞って読み、`todayIn`）、外すときは `NULL` にする。条件は `id`、`workspace_id`、`tray = 'backlog'`、`deleted_at IS NULL`、`completed_at IS NULL`、`assignee_user_id = :呼んだ人`、`today_on IS :読んだ値`、閉じていないワークスペース（`EXISTS`）。読む文も同じく `tray = 'backlog'` と `deleted_at IS NULL` で絞る。`change_logs`（`entity_type = 'task'`、`action = 'update'`、`{"today_on": [前, 後]}`）は、直前の `UPDATE` が行を変えたときだけ入れる。読んだ時点で、バックログのタスクでなければ（無い、別の組織、別のワークスペース、削除済み、受信箱とアーカイブのタスク）404（`task-complete`、`task-reopen` と同じ）、閉じたワークスペースは（すでにその状態でも）409 の `workspace_closed`、担当が呼んだ人でなければ 409 の `conflict`（`details.reason` は `not_assignee`。担当のいないタスクを含む）、完了していれば 409 の `conflict`（`reason` は `completed`。付け外しとも断る）、すでにその状態なら何も書かず今の値を返す（付いている印の付け直しで日付を今日に書き換えない）。何も入らなければ、閉じていれば 409 の `workspace_closed`、どちらでもなければ（別の要求が先に担当か印を変えた、完了にした、消した）読み直してやり直す（3 回まで。超えたら 409 の `conflict`）。同時に同じ操作を送ると、先に通った 1 つだけが `UPDATE` を通し、履歴も 1 つになる。出力は `task_id` と書いた後の `today_on` |
| 決まった欄の値 | `task_field_values`、`change_logs`。`task-field-set` が、読んだ値（`read_md`。行が無ければ null）と違う値か、新しい `attachment_ids` を送られたときに書く。値の文は 1 つで、`read_md` が null なら `INSERT ... SELECT ... WHERE NOT EXISTS (その行)`、値があって空にするなら `DELETE ... WHERE value_md = :読んだ値`、値があって直すなら `UPDATE ... SET value_md、updated_by、updated_at ... WHERE value_md = :読んだ値`。どれも、閉じていないワークスペース（`EXISTS`）、削除していないタスク（同じワークスペース）、削除していない欄（同じワークスペース）の `EXISTS` も条件にする。`change_logs`（`entity_type = 'task'`、`action = 'update'`、`{"field": [前, 後]}`。前後は欄の `{id, name}` か null。値の全文は入れない）は、欄の行（`detail_fields`、ワークスペースで絞る）から `INSERT ... SELECT` で組み、直前の文が行を変えたときだけ入れる（`WHERE changes() > 0`）。何も書けなければ（登録した本人でなければ、その前に 403 で断り、印は書かない）、閉じていれば 409 の `workspace_closed`、タスクか欄が無ければ 404、どちらでもなければ（別の要求が先に同じ欄を直した）409 の `conflict`（`details.reason` は `changed`）。読んだ値と書く値が同じで添付も無ければ文を送らない。同時に同じ欄へ書くと、先に通った 1 つだけが書き、履歴も 1 つになる。添付ありでは主文に未添付の件数条件を足し、履歴の後に付ける文を同じ `batch()` に足す。値が同じなら履歴は `attachments` だけにし、`field` は残さない。`tasks` の行は通常触らないが、値の行が無いまま添付だけを足す場合は `tasks.updated_at` の更新を主文にして、欄の行を作らずに付ける。断る順は下の「添付を含む保存」に従う |
| 決まった欄の定義 | `detail_fields`、`change_logs`。作成は `INSERT ... SELECT ... WHERE EXISTS`（閉じていないワークスペース）`AND NOT EXISTS`（同じ名前）`AND (削除していない欄の数) < 10`、名前の変更は `UPDATE ... WHERE name = :読んだ名前 AND NOT EXISTS (同じ名前)`、並べ替えは `position` の `UPDATE`（並べ替えは履歴を残さない）、削除は `deleted_at` の `UPDATE`。履歴（`entity_type = 'detail_field'`）は直前の文が行を変えたときだけ入れる。値の行は触らない。区分とリポジトリの定義と同じ書き方（`categories` の項） |
| 受信箱からバックログへ | `tasks`（`tray`、`position`、`updated_at`、リポジトリを選んだ行は `repository_id`）、`change_logs`。`inbox-to-backlog` が、選んだ全件（上限100。重複は 400）を読み、このワークスペースに無い（別の組織・別のワークスペース・削除済み）タスクが1件でもあれば 404、受信箱（`tray = 'inbox'`）に無いタスクが混じれば何も書かず 409 の `conflict`（`reason` は `not_in_inbox`）にする。書く文はどれも「選んだ全件が受信箱にある（件数が選んだ数と等しい）」「閉じていないワークスペース」を条件に持ち、移す2文は加えて「リポジトリを振る行が、振った後の値になっている」を条件に持つ（リポジトリの `UPDATE` が競合で0行になったとき、選んだリポジトリが付かないまま移さない）。リポジトリの `UPDATE` と履歴は行ごとに個別に通り、移す2文が止まったときも、先に通った行のリポジトリは付いたまま残る（利用者はやり直せる。受信箱の行は動かない）、ID の一覧は `json_each` の1つの値で渡す（D1 の bind の上限 100 に当たらない）。順は、リポジトリを選んだ行ごとの `UPDATE`（`repository_id IS :読んだ値`、同じワークスペースの削除していないリポジトリ）と履歴（`{"repository": [前, 後]}`）、移す履歴（`{"tray": ["inbox", "backlog"]}`）の `INSERT ... SELECT`、`tray = 'backlog'` に替える `UPDATE ... FROM`（親、スプリント、列は空。`position` は親のないバックログの末尾から、届いた日時（`created_at`、`id`）の古い順に `tailPosition` で振る）。移した行の数が選んだ数と違えば（読んでから書くまでに別の要求が動かした）、閉じていれば 409 の `workspace_closed`、そうでなければ 409 の `conflict`。読み取りの `inbox-list` は、受信箱のタスクを `task_sources` と `connections` に結んで新しい順に200件まで返し（`total` も同じ結合で数える）、削除していない接続の数と最後に成功した日時（`connections.last_success_at` の最大）、選べるリポジトリを添える |
| タスクのアーカイブ | `tasks`（`tray`、`story_id`、`sprint_id`、`column_id`、`column_position`、`position`、`updated_at`）、`sprint_entries`（スプリントに入っていれば、その行を `removed` で閉じる）、`change_logs`。`task-archive` が、選んだ取り込んだタスク（上限100。重複は 400）を、受信箱、バックログ、スプリントのどこからでもアーカイブの末尾へ移す。ポイント、期日、詳細、コメントは変えない（今日やるの印は、受信箱へ戻すときに外す）。このワークスペースに無い（別の組織・別のワークスペース・削除済み）タスクが1件でもあれば 404、手で作ったタスク（`is_imported = 0`）が混じれば何も書かず 409 の `conflict`（`reason` は `not_imported`）、アーカイブ済みが混じれば 409（`already_archived`）、完了したタスク（`completed_at` あり）が混じれば 409（`completed`。完了の記録と、終了したスプリントの内訳を保つため、完了したタスクはアーカイブしない。取り込み元で完了した印だけのタスクは対象）、閉じたワークスペースは 409 の `workspace_closed`。書く文は、読んだ全件が読んだときのまま（`updated_at` が読んだ値と同じ）で、削除されておらず、取り込んだタスクで、受信箱かバックログにある（件数が選んだ数と等しい）、閉じていないワークスペースを条件に持つ。読んでから書くまでに誰かが動かしたタスクが混じれば、何も書かず 409 の `conflict`（`reason` なし。画面は読み直す）。順は、履歴（`action = 'update'`。`{"tray": [前, "archive"]}` に、外した親 `{"story": [{id, title}, null]}` とスプリント `{"sprint": [{id, name}, null]}` を添える（題と名前は書く時点の値を SQL の中で引く）。`tree-delete` がアーカイブへ移す履歴と同じ形）、`sprint_entries` を閉じる文、タスクをアーカイブの末尾へ移す文（親、スプリント、列を空にし、`position` は `position`、`id` の順に末尾へ振る）。 |
| アーカイブから受信箱へ | `tasks`（`tray`、`position`、`updated_at`）、`change_logs`。`archive-to-inbox` が、選んだアーカイブのタスク（上限100。重複は 400）を受信箱へ戻す（`position` は受信箱の末尾に振るが、一覧の並びは届いた日時で決まるので、下の `last_received_at` で先頭に出す）。ポイント、期日、詳細、コメントは残っている。404、400、409（理由は `not_in_archive`。手で作ったタスクは `tasks` の CHECK でアーカイブに入れないので、戻す対象にならない）、競合の扱いは `task-archive` と同じ。履歴は `{"tray": ["archive", "inbox"]}`で、完了の印を外すときは `completed_at`、`completed_by` の変更も添える（`task-reopen` と同じ形）。受信箱の一覧は届いた日時の新しい順なので、`task_sources.last_received_at` を戻した日時にして先頭に出す（`position` は受信箱の中の順には効かない）。`today_on` は、完了していないタスクも含めて空にして戻す（アーカイブしている間に古くなった印を、受信箱からバックログへ入れ直した後の今日やることに出さない）。完了したままアーカイブへ移ったタスク（エピックやストーリーのまとめて削除で移ったもの）は、さらに `completed_at`、`completed_by` を空にして戻す（`completions` の記録は残す。レビューの再依頼で受信箱へ戻すときと同じ）。 |
| タスクの前後関係の付け外し | `task_dependencies` の挿入・削除と、両側の `change_logs` を1回の `batch()` で書く。詳しくは [task_dependencies](#task_dependencies)。 |
| タスクの削除 | `tasks`（`deleted_at` と `updated_at`。スプリントに入っていれば `sprint_id`、`column_id`、`column_position` も空にする）、`change_logs`（`action = 'delete'`、`{"deleted_at": [null, <日時>]}`）、`sprint_entries`（入っていれば、その行を `removed` で閉じる。`tasks` の文でこの要求が削除した（`deleted_at` が自分の時刻）ことを条件にし、履歴の後ろに置く）。論理削除なので、`completions` は残す。バックログの木のストーリーごとの合計（削除していないタスクだけ）からは外れる。削除できるのは、手で作ったタスクの作った人（`tasks.created_by`）とリーダー（管理者を含む）で、権限が無ければ 403（`forbidden`）。取り込んだタスクは、権限があっても 409（`conflict`）で削除できず（アーカイブで外す。`docs/requirements.md` の「削除」）、`task-detail` の `can_delete` も偽にする。タスクが無ければ（別の組織、別のワークスペース、削除済みを含む）権限より先に 404。`tasks` の文の条件は `id`、`workspace_id`、`deleted_at IS NULL`、閉じていないワークスペースで、`change_logs` は直前の `UPDATE` が行を変えたときだけ入れる。何も入らなければ、閉じていれば 409（`workspace_closed`）、そうでなければ 404（別の要求が先に削除した） |
| サブタスクの種類の変更 | `tasks`（元を論理削除。`deleted_at`、`updated_at`、`today_on` を空に）、`stories` か `epics`（先の行を作る）、`kind_conversions`（元と先の対応を1行）、`favorites`（元を指す行を先へ付け替える。`task_id` を空にして `story_id` か `epic_id` を書く）、`change_logs`（元に `entity_type = 'task'`、`action = 'delete'`、`{"deleted_at": [null, <日時>], "converted_to": [null, {id, kind, title}]}`。先に `entity_type = 'story'` か `'epic'`、`action = 'create'`、作成と同じ形の欄（開始日があれば `start_on` も）に `{"converted_from": [null, {id, kind, title}]}` を足す）を1回の `batch()` で書く。操作は `task-convert`（`member`）で、入力は `workspace_id`、`task_id`、`kind`（`story`、`bug`、`issue_task`、`epic`）、応答は `{task_id, kind, id}`。変えられるのは作った人（`tasks.created_by`）とリーダー（管理者を含む）で、ほかは 403（`forbidden`）。判定の順序は、タスクが無ければ（別の組織、別のワークスペース、削除済みを含む）404（種類を変えた元なら `details.converted_to` に先の種類と ID を添える。変えた後の再送が先の ID を引けるように）、権限が無ければ 403、変えられない理由があれば 409。引き継ぐのは題、本文、期日、開始日、リンク、作った人（`created_by`。エピックでは依頼主 `requester_user_id` も同じ人）、区分（エピック、ストーリー、タスク自身の順に最初に入っている値で、削除された区分は引き継がない）。ストーリーをエピックの下に置くときは、親のあるストーリーは区分を持たないので `category_id` は空にする（区分は親から引き継ぐ）。引き継がないのは、ポイント、担当、依頼先、リポジトリ、今日やるの印。位置は、ストーリーなら元の親のストーリーが入っていた（削除されていない）エピックの下（親なしなら親のないストーリー）の末尾、エピックなら最上段の末尾（`generateKeyBetween`）。断る理由（409 の `conflict`、`details.reason`、`taskConvertConflictReasons`）は、`completed`（完了している）、`imported`（取り込んだタスク）、`in_sprint`（スプリントに入っている）、`has_comments`（削除していないコメントがある）、`has_attachments`（添付がある）、`has_field_values`（削除していない決まった欄に値がある。削除した欄の値は数えず、元の行に残り先へ運ばれない）、`has_dependencies`（前後の関係がある）、`parent_completed`（ストーリーにするとき、置く先のエピックが完了している）、`changed`（読んでから書くまでに別の要求が変えた）。閉じたワークスペースは 409 の `workspace_closed`。過去の変更の履歴、通知、過去のスプリントの記録は元の ID に残す（お気に入りだけを付け替える）。先の行を作る文、対応、お気に入り、履歴は、直前の文が行を変えたとき（先の行と対応は `changes()`、後ろの3つは元から先を引ける対応の行があること）だけ書く。元を論理削除する文の条件は、`id`、`workspace_id`、`deleted_at` が空、`completed_at` が空、`is_imported = 0`、`sprint_id` が空、題、本文、期日、開始日、リンク、作った人、区分、親のストーリーが読んだ値、読んだとおりの親のストーリー（同じエピックの下、同じ区分。削除されていれば削除されたまま）と親のエピック（同じ区分。ストーリーにするときは完了していない）、引き継ぐ区分が削除されていないこと、コメント、添付、決まった欄の値、前後の関係が無いこと、閉じていないワークスペース。同時に同じタスクを変えると、先に通った1つだけが元を論理削除でき、後の要求は 0 行になり先の行も対応も書かれず、読み直して 409（`changed`）を返す（対応の一意が最後の安全策）。変えたタスクの `task-restore` は 409（`converted`）で断り（`restoreBlockOf` は削除と親の完了だけを見るので、対応を別に読み、書く文の条件にも「対応が無い」を入れる）、`task-detail` の 404 には先の種類と ID（`details.converted_to`）を添える |
| ストーリー・バグ・タスクとエピックの階層をまたぐ種類の変更 | `stories`（`story-convert`）か `epics`（`epic-convert`）の元を論理削除（`deleted_at`、`updated_at`）、`tasks`、`stories`、`epics` のどれか（先の行を作る）、`kind_conversions`、`favorites`、`change_logs` を、タスクの種類の変更と同じ並びで1回の `batch()` に書く（元の履歴は `entity_type` が元の種類の `delete`、先の履歴は先の種類の `create`。どちらも `converted_to`、`converted_from` を添える）。操作は `story-convert`（入力は `workspace_id`、`story_id`、`kind`（階層をまたぐ場合は `task` か `epic`）、任意の `expected_issue_type`。応答は `{story_id, kind, id}`）と `epic-convert`（入力は `workspace_id`、`epic_id`、`kind`＝`story`、`bug`、`issue_task`、`task`。応答は `{epic_id, kind, id}`）で、どちらも `member`。権限、404 の決め方、同時に2回変えたときの扱い、お気に入り、履歴は `task-convert` と同じ（変えられるのは作った人とリーダー（管理者を含む）で、ほかは 403）。引き継ぐのは題、本文、期日、開始日、リンク、作った人、区分（ストーリーはエピックから引き継いでいた値。エピックは自身の値。削除された区分は引き継がない）。エピックにするときの依頼主は作った人（`epic-create` と同じ）。先のタスクは `tray = 'backlog'`、親なし、手で作った（`is_imported = 0`）、未着手で、担当、ポイント、スプリント、今日やるの印は空。ストーリーの `acceptance_criteria_md` は、先の本文（`body_md`）の末尾に `## 受け入れ基準` の見出しと空行をはさんで写す（本文が空なら見出しから始める）。位置は、先の並び（親のないタスク、親のないストーリー、エピック）の削除していない最後の直後で、ストーリーとエピックは最上段に置く。断る理由（409 の `conflict`、`details.reason`）は、ストーリーが `completed`（完了している）、`has_children`（削除していないタスクがある。完了したものも数える）、`parent_completed`（親のエピックが完了している。行き先によらず断る）、`too_long`（受け入れ条件を写した本文が `STORY_TEXT_MAX_LENGTH` を超える）、`changed`（読んでから書くまでに別の要求が変えた）、エピックが `completed`（クリア済み）、`has_children`（削除していないストーリーがある。完了したものも数える）、`changed`。判定の順序は、元が無ければ（種類を変えた元なら `details.converted_to` つきで）404、権限が無ければ 403、断る理由があれば 409。元を論理削除する文の条件は、`id`、`workspace_id`、`deleted_at` と `completed_at` が空、題、受け入れ条件、本文、期日、開始日、リンク、作った人、区分、親のエピックが読んだ値、読んだとおりの親のエピック（ストーリーのとき。完了しておらず、同じ区分。削除されていれば削除されたまま）、配下が無いこと（削除していないタスクかストーリーが1件も無い）、引き継ぐ区分が削除されていないこと、閉じていないワークスペース。読んでから書くまでに配下が付くと元の文が0行になり、先の行も対応も書かれず、読み直して理由（`has_children` など）を返す。変えたストーリーとエピックの `story-get`、`epic-get`、`epic-detail` は 404 のまま、`details.converted_to` に先の種類と ID を添える |
| ストーリー・バグ・タスク間の種類の変更 | `story-convert` の行き先に `story`、`bug`、`issue_task` のいずれかを渡す。元と先が同じ行で、`stories.issue_type` と `updated_at` を更新し、作り直しの対応やお気に入りの付け替えは発生しない。元がストーリーで受け入れ条件があれば `body_md` 末尾へ移し、`acceptance_criteria_md` を空にする。1回の `batch()` で実際に更新できた場合だけ `change_logs` に `entity_type = story`、`action = update`、`{"issue_type": [前, 後]}`（受け入れ条件を移した場合は該当する欄の差も）を記録する。`expected_issue_type` を渡すと想定した種類から変わっている場合に `changed` で断る。既に先の種類なら同じ ID を返す。完了済み（`completed`）、配下あり（`has_children`）、親が完了済み（`parent_completed`）、移した本文が上限超過（`too_long`）の場合は断る。書く文は読んだ `issue_type` とも照合する。最近の更新は前後の種類を `issue_type_change` に返す。 |
| タスクの削除の取り消し | `tasks`（`deleted_at` を空にし、`updated_at`。下の外す参照も）、`change_logs`（`action = 'restore'`、`{"deleted_at": [<削除した日時>, null]}` に、外した参照を `assignee`、`category`、`repository`（`[{id, name}, null]`、`task-update` と同じ形）、`story`（`[{id, title}, null]`、`task-move`、`tree-delete` と同じ形）と `today_on` の `[前, null]` で足す）。操作は `task-restore`（`member`）。並びの位置（`position`）は削除で変えていないので、そのまま元の場所に戻る。親のストーリーも残るが、親が削除されていれば親なし（`story_id` を空）で戻し、`position` は親なしのバックログの末尾に振り直す（ストーリーを戻す操作が無く、断ると二度と戻せないため）。削除の間に今は有効でなくなった担当（所属を外れた、無効にされた。`task-assign` の `activeMemberName` と同じ判定で、読む文も書く文の `EXISTS` も同じ定義）は、担当と `today_on` を空にし（完了したタスクの担当は、退会が完了していないタスクだけを外す決まりに合わせて替えない）、削除された区分とリポジトリは `category_id`、`repository_id` を空にして戻す（退会と無効化、区分とリポジトリの削除は、削除していないタスクだけを外すため）。スプリントには戻らない（削除で入っていた行を `removed` で閉じて `sprint_id`、`column_id`、`column_position` を空にしているため。戻したタスクはバックログにあり、入れ直すのは `sprint-task-add`）。戻せるのは、今の削除（`tasks.deleted_at` と同じ時刻の `change_logs` の `delete`。前に消して戻した分の履歴では見ない）を書いた人と、作った人（`tasks.created_by`）とリーダー（管理者を含む）で、ほかは 403（`forbidden`）。期限は設けない（画面の口は削除のトーストの間だけだが、API は削除済みなら戻せる）。判定の順序は、タスクが無ければ（別の組織、別のワークスペースを含む）404、削除していなければ 409 の `not_deleted`（権限より先。戻した後の再送が 403 にならないように）、権限が無ければ 403、そのほかの 409。409 の `conflict` は `details.reason` に理由を載せる（`not_deleted`。続けて戻した後の要求を含む、`parent_completed`＝完了していないタスクを完了したストーリーの下へ戻す、`changed`＝読んでから書くまでに変わった）。閉じたワークスペースは 409 の `workspace_closed`。応答は `{task_id, cleared}` で、`cleared` は外した参照（`story`、`assignee`、`category`、`repository`。外さなければ空）で、画面が元のとおりには戻らなかったことを知らせるのに使う。`tasks` の文の条件は `id`、`workspace_id`、`deleted_at`、`story_id`、`assignee_user_id`、`category_id`、`repository_id` が読んだ値、残す担当・区分・リポジトリが今も有効なこと、外す担当がまだ有効でないこと、閉じていないワークスペース、親の条件（親なし、または読んだとおりの親。削除されていた親は削除されたまま、生きていた親は生きていて、完了しているならタスクも完了している）で、`change_logs` は直前の `UPDATE` が行を変えたときだけ入れる。何も入らなければ、読み直して理由を返す |
| ストーリーの作成 | `stories`、`change_logs` を同じ `batch()` で書く。作る文は `INSERT ... SELECT ... WHERE EXISTS`（閉じていないワークスペース、親を指した場合は削除していない未完了のエピック、区分を指した場合は削除していない区分、直前の行を指した場合は、その行から振り直し先までの並びが読んだときと同じ）。位置の計算と同じ値の振り直しは移動と同じ。履歴と振り直しは作った行があるときだけ書く。書けなければ、閉じていれば 409（`workspace_closed`）、親が完了していれば 409（`conflict`、理由は `parent_completed`）、親・区分・直前の行が無ければ 404（直前の行が別の親に移って、指定した並びから外れた場合も含む）、直前の行から振り直し先までの並びが変わっていれば 409（`conflict`、理由は `changed`）。振り直しの上限を超えたときは 409（`conflict`、理由は `ties`）。サーバー内で再試行しない |
| ストーリーの変更 | `stories`、`change_logs`。先に読んだ今の値と違う欄だけを `UPDATE` の `SET` に入れる（送られない欄は触らない）。条件は `id`、`workspace_id`、`deleted_at IS NULL`、閉じていないワークスペースと、書く欄ごとの `<列> IS :読んだ値`（読んでから書くまでに別の要求が同じ欄を変えていたら、更新は通らない。履歴の「前」がずれるのと、同じ値の指定の取りこぼしを防ぐ）。`change_logs` は、直前の `UPDATE` が行を変えたときだけ入れる（`INSERT ... SELECT ... WHERE changes() > 0`。下の「直前の文に結ぶ」。タスクの変更、エピックの変更と同じ）。何も入らなければ、閉じていれば 409（`workspace_closed`）、ストーリーが無ければ 404、どちらでもなければ（別の要求が先に同じ欄を変えた）読み直して差を作り直し、やり直す（3 回まで。超えたら 409 の `conflict`）。読み直して書くものが無くなれば、何も書かずに今の値を返す。変える欄が無い要求も、閉じたワークスペースは 409 にする。書き始める前の値（`expected`。`title`、`acceptance_criteria_md`、`body_md`、`due_on`、`start_on`、`link_url` の欄ごとで任意。引き出しの自動保存が添える）は、書く欄（今の値と違うもの）のうち添えられた欄が読んだ今の値と違えば、何も書かず 409（`conflict`、`details` は `{"reason": "stale", "current": {欄: 今の値}}`）で断る（閉じたワークスペースは `workspace_closed` が先。タスクの変更と同じ）。添えない呼び出し（CLI、MCP）は今のまま後の保存が勝つ。履歴は、同じ人が最新の履歴の行を最初に書いた時刻（行 ID の UUIDv7）から5分以内に同じ1つの欄だけを直すとき、`INSERT` の代わりにその行を `UPDATE` で書き換える（`change_logs` の節の「続けて直した分のまとめ」）。まとめる行は読んだ時点で決め、主文の条件に「その行が読んだ `changes_json` のまま、かつ、より新しい行が無い」を入れる ガントで `expected.completed_at: null` を渡す場合は下の「ガントの日付の照合」も適用する。 |
| タスクの移動 | `tasks`（移す行と、同じ値の続きの振り直し）、`change_logs`（親が変わったときだけ）。移す行の文は条件つきの `UPDATE`（読んだときの親のまま、閉じていないワークスペース、移す先の親が今もある、直前の行が読んだ値の位置にある）。振り直し（40 行まで）と `change_logs` は、移す行の更新が通ったことを条件にする。何も変わらなければ、閉じていれば 409（`workspace_closed`）、無ければ 404、そうでなければ理由つきの 409（`conflict`）。決まりは `tasks` の「並べ替えと親の移動」 |
| ストーリーの移動 | `stories`（移す行と、同じ値の続きの振り直し）、`change_logs`（親が変わったときだけ）。形はタスクの移動と同じで、親はエピック。移動の条件に使う位置は直前の行の値。作成時は直前の行から振り直し先までの並びを照合する |
| ストーリーの完了 | `stories`、`change_logs`、`completions`。先に、ストーリー（親のエピックの完了）と配下の未完了のタスクの件数、呼んだ人の名前、ワークスペースのタイムゾーンを1回の `batch()` で読む。完了の記録は `UPDATE` の後に `INSERT ... SELECT`（`stories` から、エピックと区分と進行中のスプリントを外部結合して値を取る）で、直前の `UPDATE` が行を変えたときだけ入れ、`change_logs` はその記録の行があるときだけ入れる。`stories` の文は条件つきの `UPDATE`（`id`、`workspace_id`、`deleted_at IS NULL`、`completed_at IS NULL`、閉じていないワークスペース、`NOT EXISTS (配下の削除していない未完了のバックログのタスク)`、`NOT EXISTS (今の親の、削除していない、完了したエピック)`）。何も変わらなければ、閉じていれば 409（`workspace_closed`）、そうでなければ読み直して、無ければ 404、完了していれば 409（`completed`）、親のエピックが完了していれば 409（`parent_completed`）、未完了のタスクがあれば 409（`open_tasks`）、どれでもなければ読み直してやり直す（3 回まで。超えたら 409 の `changed`） |
| ストーリーの完了の取り消し | `stories`、`change_logs`、`completions`。先に、ストーリー（完了した日時と完了にした人の名前、親のエピックの完了、入っているスプリントとその状態）を読む。`stories` の文は条件つきの `UPDATE`（`completed_at = 読んだ値`、読んだときの親のまま、読んだときの `sprint_id` のまま、終了か削除したスプリントに入っていない、閉じていないワークスペース、親がエピックならそのエピックが完了していない）。`change_logs` の後に、ストーリーが今回取り消されたとき（`completed_at IS NULL` で `updated_at` が今回の時刻）だけ完了の記録を `DELETE` する。終了したスプリントに入っていれば 409（`sprint_closed`）。`change_logs` は直前の `UPDATE` が行を変えたときだけ入れる。何も変わらなければ、閉じていれば 409（`workspace_closed`）、無ければ 404、完了していなければ 409（`not_completed`）、親が完了していれば 409（`parent_completed`）、どれでもなければ 409（`changed`） |
| エピックの作成 | `epics`、`change_logs`。作成、直前の行と区分の条件、同じ値の振り直し、履歴はストーリーの作成と同じ。エピックは同じワークスペースの中で並べ、親の条件は使わない |
| エピックの移動 | `epics`（移す行と、同じ値の続きの振り直し）。形はストーリーの移動と同じで、親が無いので `change_logs` は書かない。並べるのは削除していないエピック（完了を含む） |
| エピックの変更 | `epics`、`change_logs`。ストーリーの変更と同じ書き方（変える欄ごとの `<列> IS :読んだ値`、通らなければ読み直してやり直す。3 回まで）。`change_logs` は、直前の `UPDATE` が行を変えたときだけ入れる（下の「直前の文に結ぶ」）。書き始める前の値（`expected`）と履歴のまとめも、ストーリーの変更と同じ（`expected` の欄は `title`、`body_md`、`due_on`、`start_on`、`link_url`。まとめる行は読んだ時点で決め、主文の条件に「その行が読んだ `changes_json` のまま、かつ、より新しい行が無い」を入れ、`INSERT` の代わりにその行を `UPDATE` で書き換える） ガントで `expected.completed_at: null` を渡す場合は下の「ガントの日付の照合」も適用する。 |
| エピックとストーリーの削除 | 根の `epics` か `stories`（`deleted_at`、`updated_at`）と、配下の `stories`、`tasks`、`change_logs`（決まりは `epics` の「削除」）。先に根を読み（作った人。無ければ 404、権限が無ければ 403）、リーダーと管理者でない人の `delete` なら他の人の作った配下を探し（あれば 403 の `others_children`）、書く文を子の数によらない決まった数（エピックの `keep` は4文、`delete` は9文、ストーリーの `keep` は4文、`delete` は7文）で1回の `batch()` に並べる。どの文も同じ前提（組織の閉じていないワークスペースで、根が削除されていない。リーダーと管理者でない人の `delete` なら、さらに他の人の作った配下が無い）を、1行を返す副問い合わせの `EXISTS` で条件に持つ。`UPDATE ... FROM` の文は、書く表の側も `workspace_id` で絞る。配下のタスクは `story_id` を先頭に持つ索引で引く。エピックの配下は `FROM stories CROSS JOIN tasks` で、`workspace_id` と `epic_id` で絞ったストーリーからタスクを引く（`INNER JOIN` や `story_id IN (...)` では、SQLite が `tasks_workspace_tray` でワークスペースの全タスクを走査する計画を選ぶ。`test/tree-delete.test.ts` が実行計画で確かめる）。並びは、子の履歴、子の書き込み、根の `UPDATE`、根の履歴の順。子の行ごとの履歴は表ごとに1つの `INSERT ... SELECT` で入れ（ID は SQL の中で UUIDv7 の形に作る。区分とリポジトリの削除と同じ）、子を書き換える前に置く（書き換えた後は配下の条件に当たらなくなる）。根の `UPDATE` を子の文より前に置くと、後ろの文は根が削除されていることを条件にするしかなく、止めた時計（`DEV_NOW`）では先の要求の削除と自分の削除を見分けられないので、最後に置く。1つのトランザクションの中で条件は変わらないので、子の文が書けば根の `UPDATE` も通り、根の `UPDATE` が通らなければ子の文も何も書いていない。根の履歴は直前の `UPDATE` に結ぶ（下の「直前の文に結ぶ」）。`keep` は、子の履歴と、子を親なしにする `UPDATE ... FROM`（子ごとの写す区分と末尾の位置を、窓関数 `row_number()` で元の並びの順番を振った副問い合わせで作る）。`delete` は、配下のタスク（手で作ったものと取り込んだもの）のスプリントに入っている行を `removed` で閉じる `UPDATE`、手で作ったタスクの削除の履歴、取り込んだタスクのアーカイブの履歴、取り込んだタスクをアーカイブの末尾へ移す `UPDATE ... FROM`、手で作ったタスクの論理削除（スプリント、列、列の中の位置も空にする）、（エピックなら）ストーリーの削除の履歴と論理削除。タスクの文は配下のストーリーで絞るので、ストーリーの文より前に置く。根の `UPDATE` が行を変えなければ読み直して、閉じていれば 409（`workspace_closed`）、根が無ければ 404（読んでから書くまでに別の要求が先に削除した）、`children: 'keep'` でクリア済みの根に削除していない配下のストーリーがあれば 409（`epic_finished`。書く文の根の条件にも入れる）、他の人の作った配下が移されてきていれば 403（`others_children`）。配下の件数に上限は置かない。文の数は決まっていても1文が書く行は配下の数に比例し、木の想定（1ワークスペースに数百件）の範囲では1回の `batch()` で書ける。数万件の配下を1回で消すと D1 の1回の実行の時間の上限に当たりうるが、`batch()` ごと戻るので木は壊れない（その規模を扱うときに上限か分け方を決める）。取り込んだタスクをアーカイブへ移すときは `sprint_id`、`column_id`、`column_position` を空にし、入っている行（`ended_at IS NULL`）は最初の文で閉じる（`sprint` の変更の履歴は残さない。削除とアーカイブの履歴が残る） |
| スプリントの作成 | `sprints`、`workspaces`（次の番号）、`change_logs`（`action = 'create'`、`{"name": [null, …], "start_on": [null, …], "end_on": [null, …]}`。名前が空なら `name` を入れない）。`sprints` の文は `INSERT ... SELECT ... WHERE EXISTS (閉じていないワークスペース) AND NOT EXISTS (期間の重なるスプリント) AND 次の番号 < 最大安全整数` にし、直後の `workspaces` の番号加算は INSERT が行を入れたときだけ（`changes() > 0`）行い、その直後の `change_logs` は番号加算が行を変えたときだけ入れる（下の「直前の文に結ぶ」）。何も入らなければ、閉じていれば 409（`workspace_closed`）、重なるスプリントがあれば 409（`conflict`、`overlap`）、それ以外でもワークスペースが存在すれば 409（`conflict`。番号上限で拒否した後に設定が直った場合も含む）、消えていれば 404 |
| スプリントの変更 | `sprints`、`change_logs`。エピックの変更と同じ書き方で、変える列は、`planned` では `name`、`start_on`、`end_on`、`active` では `name` と `goal`（長さだけを送ると、今の開始日から最終日を決め直す。開始日だけを送ると、今の長さのまま最終日もずらす）。条件は `id`、`workspace_id`、`deleted_at IS NULL`、`status = :読んだ状態`、閉じていないワークスペースと、書く列ごとの `<列> IS :読んだ値`、期間を変えるときは `start_on` と `end_on` の両方の `IS :読んだ値`（片側だけを書くときも。最終日と重なりの検査を読んだ期間から決めるため）と `NOT EXISTS (期間の重なるほかのスプリント)`。`change_logs`（変わった列だけの `{"列": [前, 後]}`）は直前の `UPDATE` が行を変えたときだけ入れる。何も変わらなければ、閉じていれば 409（`workspace_closed`）、無ければ 404、終了したか進行中に期間を送れば 409（`conflict`、`started`）、始まっていないものにゴールを送れば 409（`conflict`、`not_active`）、重なれば 409（`conflict`、`overlap`）、どれでもなければ読み直してやり直す（3 回まで。超えたら 409 の `conflict`） |
| スプリントの削除 | `sprints`（`deleted_at` と `updated_at`）、`change_logs`（`action = 'delete'`、`{"deleted_at": [null, <日時>]}`）、入っていたタスクをバックログへ戻す3文。条件は `id`、`workspace_id`、`deleted_at IS NULL`、`status = 'planned'`、閉じていないワークスペースで、`change_logs` は直前の `UPDATE` が行を変えたときだけ入れる。戻す3文は、子の数によらない決まった数の文で、どれもこの要求がスプリントを削除した（`sprints.deleted_at` が自分の時刻）ことを条件にする: 1. 入っていた削除していないタスクごとの `change_logs`（`entity_type = 'task'`、`action = 'update'`、`{"sprint": [前, null]}`。前の名前は書くときの今の名前を `sprints` から引く）を `INSERT ... SELECT` の1文で（ID は SQL の中で作る）、2. `sprint_entries` の入っている行（`workspace_id` とスプリントで絞る）を `removed` で閉じる、3. タスクの `sprint_id`、`column_id`、`column_position` を空にする。履歴を先に置く（戻した後は、入っていた条件に当たらなくなるため） |
| スプリントへ入れる | ストーリーを含むとき（#1932）は `stories`（`sprint_id`）と配下の `tasks` も同じ `batch()` で書く（`sprint_entries` の節）。`change_logs`、`sprint_entries`（前の行を閉じる `UPDATE` と、入った行の `INSERT`）、`tasks`（`sprint_id`、`column_id`、`column_position`、`updated_at`）。操作は `sprint-task-add`（メンバー）。先にスプリント、送られたタスク、先頭の列、列ごとのスプリントでの末尾、取り込んだタスクの取り込み元の状態に対応する列（`connection_status_mappings`。削除していない、完了でない列だけ）を1回の `batch()` で読む。置く列は、対応があればその列、無ければ先頭の列で、末尾はその列ごとに数える。読んだ結果から、入れられるタスクと飛ばす理由を分ける（決まりは `sprint_entries` の節）。書く文は送られたタスクの数によらない4文で、送られたタスクの ID は JSON の配列1つで渡す（`json_each`。bind は1つ）。どの文も同じ前提（閉じていないワークスペース、入れる先が削除していない `planned` か `active`、置く列（先頭の列と対応先の列）が今も削除されていない。対応先は完了でないまま）と、タスクごとの条件（そのワークスペースの、バックログの、未完了の、削除していない、このスプリントに入っていない、終了した（削除していない）スプリントに入っていない）を持つ。1. タスクごとの `change_logs`（`{"sprint": [前, 後]}`。前は今入っているスプリント、後は入れる先を結び、どちらも書くときの今の名前を SQL の中で作る）、2. 入っている行（別のスプリントのもの。`workspace_id` で絞り、終了したスプリントの行は閉じない）を `removed` で閉じる、3. 入った行を足す（ID は SQL の中で作る）、4. タスクを書く（列の中の位置は、タスクごとの値を JSON の組の一覧から引く）。1〜3 はタスクを書き換えないので、4 まで同じタスクに当たる。4 が書いた件数が入れた件数で、読んだ時点で入れられるとしたタスクより少なければ（読んでから書くまでに、別の要求が完了にした、削除した、同じスプリントへ入れた、またはスプリントか列かワークスペースが変わった）、入れられなかったタスクを読み直して理由ごとに数え直す。1件も入らなければ、閉じていれば 409（`workspace_closed`）、スプリントが無ければ 404、終了していれば 409（`closed`）、スプリントもタスクも入れられるまま（読んだ先頭の列が書く前に消えたなど）なら読み直してやり直し（3 回まで。超えたら 409 の `conflict`）、そうでなければ数え直した理由で 1件のときと同じエラー |
| スプリントから外す | ストーリーを含むとき（#1932）は `stories`（`sprint_id`）と配下の `tasks` も同じ `batch()` で書く（`sprint_entries` の節）。`tasks`（`sprint_id`、`column_id`、`column_position` を空にし、`updated_at`）、`change_logs`（`{"sprint": [前, null]}`）、`sprint_entries`（入っている行を `removed` で閉じる）。操作は `sprint-task-remove`（メンバー）。先にスプリントとタスク（そのスプリントに入っている削除していないもの）を読み、無ければ 404、スプリントが終了していれば 409（`closed`）、完了していれば 409（`completed`）。`tasks` の文の条件は `id`、`workspace_id`、`sprint_id = :スプリント`、`completed_at IS NULL`、`deleted_at IS NULL`、閉じていないワークスペース、スプリントが削除していない `planned` か `active`。`change_logs`（スプリントの名前は書くときの今の名前を `sprints` から引く）は直前の `UPDATE` が行を変えたときだけ入れ、`sprint_entries`（`workspace_id` で絞る）はこの要求がタスクを書いた（`updated_at` が自分の時刻で `sprint_id` が空）ことを条件にする。何も変わらなければ、読み直して同じ順で理由を返し、どれでもなければ 409（`conflict`） |
| 区分とリポジトリの作成と変更 | `categories` か `repositories`、`change_logs`。作成は `INSERT ... SELECT ... WHERE`（閉じていない、同じ名前が無い、数が 50 未満）、変更は読んだ値のままで同じ名前が無いことを条件にした `UPDATE`。`change_logs` は直前の文が行を変えたときだけ入れる。並べ替えは `tasks` の移動と同じ文で、`change_logs` を書かない |
| 区分とリポジトリの削除 | `categories` か `repositories`（`deleted_at`、`updated_at`）、`change_logs`（定義の `delete` と、振っていた行ごとの `update`）、振っていた `epics`、`stories`、`tasks` の `category_id` か `tasks` の `repository_id` を空にする `UPDATE`。振っていた行の履歴と戻す文は、表ごとに1文（`INSERT ... SELECT` と `UPDATE`）で、どちらも自分の削除が通った（`deleted_at` が自分の時刻）ことと、今振っている削除していない行であることを条件にし、履歴を先に置く。削除の文の条件は、閉じていないことと削除していないこと。`completions` は変えない |
| 完了を戻す | `tasks`（`completed_at`、`completed_by` を空にし、依頼先が削除済みなら `delegatee_id` も空にする。進行中のスプリントの中で完了したタスクは `column_id`、`column_position` も戻す）、`change_logs`（`action = 'reopen'`）、`completions` の削除。`sprint_entries` は書かない。操作は `task-reopen`（メンバー）。文と条件は下の「完了を戻す（`task-reopen`）の文と条件」 |
| スプリントの開始 | `sprints`（`status = 'active'`、`goal`、`started_at`、`started_by`、`updated_at`）、`change_logs`（`entity_type = 'sprint'`、`action = 'update'`、`{"status": ["planned", "active"], "goal": [null, …]}`。ゴールを書かなければ `goal` を入れない）。操作は `sprint-start`（リーダー。管理者を含む）で、入力は `workspace_id`、`sprint_id`、`goal`（任意）。先に `planned` のスプリントを読み、無ければ 404、`active` か `closed` なら 409（`conflict`、理由は `started`）。先にワークスペースのタイムゾーンでの今日を求め（`sprint-list` の初期値と同じ求め方）、最終日が今日より前なら 409（`ended`）で断る。`sprints` の文の条件は `id`、`workspace_id`、`deleted_at IS NULL`、`status = 'planned'`、`end_on >= :今日`（読んだ今日の値を渡すので、判定と書き込みで今日がずれない）、閉じていないワークスペース、そのワークスペースに進行中（`status = 'active' AND deleted_at IS NULL`）のスプリントが無いこと（`NOT EXISTS`）。D1 は書き込みを1つずつ流すので、2つの画面から別のスプリントを同時に始めても、後の文は先に始まった行を見て何も書かず、一意の索引 `sprints_active` が最後の砦になる。`change_logs` は直前の `UPDATE` が行を変えたときだけ入れる。何も変わらなければ、閉じていれば 409（`workspace_closed`）、読み直して無ければ 404、`planned` でなければ 409（`started`）、最終日が今日より前なら 409（`ended`）、進行中が既にあれば 409（`active_exists`）、どれでもなければ 409（`conflict`）。入っているタスクの列と位置は変えない（入れたときの先頭の列のまま） |
| カードの列の移動 | `tasks`（`column_id`、`column_position`、`updated_at`。移す行と、同じ値の続きの振り直し）、`change_logs`（列が変わったときだけ）。操作は `task-column-move`（メンバー）で、入力は `workspace_id`、`task_id`、`column_id`（移す先。今の列でもよい）、`after_task_id`（移す先の列の中で直前に置くカード。`null` は先頭、省くと末尾）。位置はサーバーが移す先の列の隣のカード（同じスプリントの、その列の削除していないタスクから移す行を除いたもの）から決める（`tasks` の「並べ替えと親の移動」と同じ決まりで、`column_position` に当てる。同じ値の行は 40 行まで振り直し、超えれば 409 の `ties`）。断るもの。タスクが無い、スプリントに入っていない、移す先の列が無い、直前のカードが移す先の列に無い（別の組織、別のワークスペースを含む）ときは 404、直前が自分自身なら 400（`invalid_input`）、完了の列へは 409（`conflict`、理由は `done_column`。完了にするのは `task-complete`）、完了したタスクは 409（`task_completed`）、スプリントが進行中でなければ 409（`not_active`）、閉じたワークスペースは 409（`workspace_closed`）。移す行の文は条件つきの `UPDATE`（読んだときのスプリントと列のまま、未完了、スプリントが進行中のまま、閉じていないワークスペース、移す先の列が今も完了でない列として在る、直前のカードが読んだ値の位置にある）。書く文は、振り直し、移す行の更新、履歴の順に並べる。振り直しと移す行の更新は同じ「移せる状態」の条件（上の `UPDATE` の条件を `EXISTS` にしたもの）を持つので、断られた要求は振り直しも書かない。時刻や位置の一致では、同じミリ秒に同じ先へ移す別の要求と区別できないため、自分の更新かどうかを時刻で決めない。履歴は列が変わったときだけ `{"column": [{id, name}, {id, name}]}` を残し、直前の `UPDATE` が行を変えたときだけ入れる（`previousStatementChanged`）。列の中の並べ替えは残さない（`task-move` と同じ）。何も変わらなければ、閉じていれば 409（`workspace_closed`）、読み直して上の順で理由を返す。同じ移動の要求が2回届いた（二重送信、再送）ときは、先の要求が通った後に2つ目の更新が列の条件で何も書かない。読み直したカードが既に移す先の列にいて、求められた位置（`after_task_id` が指すカードの直後、`null` なら先頭、省けば末尾）に収まっていれば、何も書かず履歴も足さずに成功として返す。どれでもなければ 409（`changed`）。先頭（`null`）と末尾（省略）へ移すときは、読んだ端のカードがまだ端にいることを条件にしない。2人が同じ列の同じ端へ同時に移すと2枚が同じ値になり、並びは移した順でなく `id` の順になるが、行は壊れず、次に間へ入れるときに振り直す。端に隣が無いので確かめる相手が無く、その数ミリ秒の競合で並びが1つ入れ替わるだけのため、断らずに受け入れる。位置を決める隣のカードと直前の確かめでは、削除した列を指す未完了のカード（列の削除で移し損ねたもの）は先頭の完了でない列に数える（スプリントの画面の読み取りと同じ。列の削除（`column-delete`）はカードを移してから消し、書く文の条件で移し損ねを止めるので、ふつうは無い。終了したスプリントの行は削除した列を指したまま残るが、スプリントの画面は進行中のものだけを読む。見失わないための備え） |
| スプリントの延長 | 1回の `batch()` で `sprints` と `change_logs` を書く。最初の `UPDATE` は進行中の `end_on`、`extended_days`（加算）、`updated_at`。条件は `status = 'active'`、`deleted_at IS NULL`、`end_on IS :読んだ値`、`extended_days IS :読んだ値`、閉じていないワークスペース。読んだ値は、入力の `end_on` と一致したことを確かめた行の値。全押し出し対象が削除していない `planned` のままで開始日と最終日が読んだ値のままであることも最初の文で検査する。全対象の更新後の期間がほかの削除していないスプリント（終了したものと押し出さないものを含む。自分を除く）と重ならない `NOT EXISTS` を持つ。同じバッチで動かす行は更新後の期間で比較する。この重なりの検査は全対象の全組み合わせを見る重い式なので、最初の `UPDATE` だけに置く。後ろの `UPDATE` は直前の文に結ばれ、同じ `batch()` の中は別の要求に割り込まれないため、最初の文が通れば重ならない。対象の一覧は JSON で渡し、bind 数を一定にする。JSON の1行は `id`、`status`、`start_on`、`end_on`、`extended_days`、`next_start_on`、`next_end_on` だけにする。各 UPDATE の後に変更の履歴（`entity_type = 'sprint'`、延長は `{"end_on": [前, 後], "extended_days": [前, 後]}`、押し出しは `{"start_on": [前, 後], "end_on": [前, 後]}`）を置き、直前の文が行を書いたときだけ次の文が通る（`changes()`）。押し出す UPDATE は状態と読んだ期間を条件にし、直前の文に結んで `start_on`、`end_on`、`updated_at` を書く。最初の文で全条件を確かめるため、一部だけ書かれない。失敗後は読み直して `workspace_closed`、404、`not_active`、`changed`（進行中の最終日が入力の `end_on` と違う）、`overlap` を判定し、どれでもなければ同じ最終日から再計算して再試行する（3回まで。超えれば `changed`） |
| スプリントの終了 | ストーリーを含むとき（#1932）は `stories`（`sprint_id`）と配下の `tasks` も同じ `batch()` で書く（`sprint_entries` の節）。`sprints`（`status = 'closed'`、`closed_at`、`closed_by`、`is_goal_achieved`、`updated_at`）、`change_logs`、`sprint_entries`（入っている行を閉じる `UPDATE` と、持ち越し先がスプリントなら新しい行の `INSERT`）、持ち越すタスクの `tasks`（`sprint_id`、`column_id`、`column_position`、`updated_at`）。操作は `sprint-close`（リーダー。管理者を含む）で、入力は `workspace_id`、`sprint_id`、`carry_sprint_id`、`is_goal_achieved`、出力は `{ sprint_id, carried_count, carry_to }`（`carry_to` は持ち越し先の `{ id, name, start_on, end_on }`、バックログは `null`）。先に1回の `batch()` で、スプリント、入っている削除していない未完了のタスクの ID（終えるスプリントでの並びの順。列の順（`board_columns` を結んで `ORDER BY is_done, position, id`）、`column_position`、`id`）、持ち越し先のスプリント、先頭の列、ワークスペースのタイムゾーン、持ち越し先の先頭の列の末尾の `column_position` を読む（末尾の位置も同じ `batch()` で読むので、1往復で済む。読んでから書くまでに別の要求が同じ列の末尾へ入れると位置が重なるが、重なった行は `id` の順に並び、次に間へ入れるときに振り直す）。スプリントが無ければ 404、`active` でなければ 409（`conflict`、`not_active`）、ゴールの有無と `is_goal_achieved` が合わなければ 400（`invalid_input`）、持ち越し先が無ければ 404、`planned` でないか、`start_on <= 終えるスプリントの end_on` か、`end_on <` ワークスペースの今日（最終日を過ぎたスプリントは `sprint-start` が始められない）なら 409（`carry_target`）で断る。書く文は持ち越すタスクの数によらない決まった数（バックログへなら5文、スプリントへなら新しい行を足す1文を加えた6文）で、持ち越すタスクの ID の一覧と、持ち越し先に置く位置（ID と位置の組の一覧）は JSON の配列1つで渡す（`json_each`。bind は1つなので、1文の bind の上限（100）にも `batch()` の大きさにも当たらず、分けない。JSON は1件100バイトほど。手元の miniflare の D1 で測ると、未完了のタスク 253 件を先のスプリントへ持ち越すのに 0.5 秒ほど、バックログへ戻すのに 0.03 秒ほど、1003 件で 1.2 秒ほどと 0.03 秒ほどで、件数にほぼ比例する（`test/sprint-close.test.ts` が 250 件で件数、並び、行、履歴を確かめる）。本番の D1 では測っていない）。1. `sprints` の `UPDATE`。条件は `id`、`workspace_id`、`deleted_at IS NULL`、`status = 'active'`、`goal IS :読んだゴール`、`end_on = :読んだ最終日`（延長で最終日が動いたら、持ち越し先の判定を読み直す）、閉じていないワークスペース、未完了のタスクの集合が読んだものと同じこと（読んだ以外の未完了のタスクが無く、読んだものが全部ある）、持ち越し先が削除されていない `planned` のままで、終えるスプリントの最終日より後に始まり、最終日が読んだ今日以降であること（今日は読んだ値を渡すので、判定と書き込みでずれない）、持ち越し先の列が削除されていないこと。2. スプリントの `change_logs`（`entity_type = 'sprint'`、`action = 'update'`、`{"status": ["active", "closed"], "is_goal_achieved": [null, 真偽]}`。ゴールが無ければ `status` だけ）は、直前の `UPDATE` が行を変えたときだけ入れる（下の「直前の文に結ぶ」）。3 以降は、この履歴の行（この要求だけの `id`）があることを自分の条件にする。止めた時計（`DEV_NOW`）では、先に終えた要求と自分の終了を時刻や値で見分けられず、負けた要求の文も通ってしまうため。3. 持ち越すタスクごとの `change_logs`（`entity_type = 'task'`、`{"sprint": [前, 後]}`。バックログへなら後は `null`。スプリントの名前は書くときの今の名前を `sprints` から引く）。4. 入っている行（`workspace_id` とスプリントで絞る）を、完了したタスク（`completed_at` がある）は `completed`、それ以外は `carried_over` で閉じる（`ended_at` は終了の日時）。5. 持ち越し先がスプリントなら、持ち越すタスクの新しい行を足す（`added_at` は終了の日時、`added_by` は終えた人）。6. 持ち越すタスクの `tasks` を書く（持ち越し先がスプリントなら、[ID, 位置] の組の JSON を `json_each` で行にした副問い合わせを `UPDATE ... FROM` で `tasks.id` に結ぶ。位置を相関副問い合わせで行ごとに引くと件数の2乗に比例して遅くなるため、書くのは `sprint_id`、先頭の列、位置。バックログなら三つとも空にする普通の `UPDATE`）。3〜5 はタスクを書き換えないので、6 まで同じタスクに当たり、履歴を先に置く（書き換えた後は条件に当たらなくなるため）。持ち越すタスクは、終えるスプリントでの並びの順に、持ち越し先の先頭の列の末尾へ並べる（`generateNKeysBetween`）。完了したタスクは `sprint_id`、列、位置を変えず、終えたスプリントの完了の列に残る。1 が行を変えなければ、閉じていれば 409（`workspace_closed`）、そうでなければ読み直して（上の順で 404、`not_active`、`carry_target` を返す）、どれでもなければ（未完了のタスクが入った、外れた、完了した。持ち越し先の先頭の列が消えた）やり直す（3回まで。超えたら 409 の `conflict`、理由は `changed`）。返す `carried_count` は6の件数 |
| 列の作成、名前と上限の変更、並べ替え | `board_columns`、`change_logs`（作成と名前の変更だけ。上限の変更は残さない。`entity_type = 'workspace'`、`action = 'update'`、`{"column": [null, {id, name}]}` と `{"column": [{id, name: 前}, {id, name: 後}]}`。並べ替えは残さない）。操作は `column-create`、`column-update`、`column-move`（どれもリーダー。管理者を含む）。条件と理由は `board_columns` の節。作成は `INSERT ... SELECT ... WHERE`（閉じていないワークスペース、同じ名前の削除していない完了以外の列が無い、削除していない完了以外の列が 12 未満）、名前の変更は `UPDATE`（`is_done = 0`、読んだ名前のまま、同じ名前が無い、閉じていないワークスペース）、上限の変更は `wip_limit` だけを書く `UPDATE`（`is_done = 0`、閉じていないワークスペース。名前を一緒に変えるときは名前の変更の条件も付く）、並べ替えは `categories` と同じ（直前の列が今も読んだ位置にあることを条件にした `UPDATE` と、同じ値の振り直し）。履歴は直前の文が行を変えたときだけ入れる。何も変わらなければ、閉じていれば 409（`workspace_closed`）、読み直して無ければ 404 を返す。残りは操作で分ける。作成は同じ名前があれば 409（`duplicate_name`）、数が上限なら 409（`limit`）、どれでもなければやり直さず 409（`changed`）。並べ替えは直前の列が読んだ位置から動いていれば、やり直さず 409（`changed`。同じ値が多すぎれば `ties`）。名前の変更は同じ名前があれば 409（`duplicate_name`）、どれでもなければ読み直してやり直す（3回まで。超えれば `changed`）。応答の `column` の `task_count` は、書いた後に `column-list` と同じ集計で読み直した値（`column-update` は `name` と `wip_limit` も書いた後の行を読み直して返す） |
| 列の削除 | `board_columns`（`deleted_at`、`updated_at`）、`change_logs`（ワークスペースの1行と、移したタスクごとの行）、`tasks`（`column_id`、`column_position`、`updated_at`）。操作は `column-delete`（リーダー。管理者を含む）で、入力は `workspace_id`、`column_id`、`target_column_id`（移すタスクがあるときだけ要る）、出力は `{ column_id, moved_count }`。先に1回の `batch()` で、削除する列、ほかの完了以外の列の有無、移し先の列、移すタスク（進行中と先のスプリントの未完了。列の中の順）、移し先の列のスプリントごとの末尾の `column_position` を読み、`assertDeletable` で 404、`done_column`、`last_column`、`target_invalid`、`target_required` を決める。書く文は移すタスクの数によらない決まった数（最大4文）で、移すタスクの ID の一覧と、移し先に置く位置（ID と位置の組。スプリントごとに末尾から `generateNKeysBetween` で振る）は JSON の配列で渡す（`json_each`。`sprint-close` と同じ）。1. `board_columns` の `UPDATE`。条件は `id`、`workspace_id`、`deleted_at IS NULL`、`is_done = 0`、読んだ `name`、閉じていないワークスペース、ほかに削除していない完了以外の列がある（同時に2つ消して完了以外が0になるのを止める。D1 は書き込みを1つずつ流すので、後の文は先の削除を見て何も書かない）、移し先が今も削除していない完了以外の列である、読んだ以外の移すタスクがこの列に残っていない（読んだ後に入ったタスクを置き去りにしない）。2. ワークスペースの `change_logs`（`{"column": [{id, name}, null], "target_column": [null, {id, name}]}`。移すタスクが無ければ、移し先を送っても `target_column` を入れない）は、直前の `UPDATE` が行を変えたときだけ入れる。3 以降は、この履歴の行（この要求だけの `id`）があることを条件にする（止めた時計 `DEV_NOW` でも、先に削除した要求と見分けられるように。`sprint-close` と同じ）。3. 移すタスクごとの `change_logs`（`{"column": [{id, name}, {id, name}]}`。名前は書くときの今の名前を `board_columns` から引く）。4. 移すタスクを書く（`UPDATE ... FROM` で `tasks.id` に結ぶ。条件は今も削除した列にいる未完了のタスクで、タスクの `sprint_id` が読んだ値のままであり、そのスプリントが削除されておらず `planned` か `active` であること。読んだ後に終了したスプリントのカードや、別のスプリントへ移ったカードは書かない。JSON は [ID, 位置] の組と [ID, スプリントの ID] の組の2つで、3 の履歴にも同じ条件を持たせる）。3 は 4 より前に置く（書き換えた後は条件に当たらなくなるため）。移すタスクが無ければ 3 と 4 は書かない。1 が行を変えなければ、閉じていれば 409（`workspace_closed`）、読み直して上の順で理由を返し、どれでもなければ（読んだ後に列かタスクが変わった）やり直す（3回まで。超えれば 409 の `changed`）。終了したスプリントのカードと、完了したタスクは書かない |
| エピックのクリアとその取り消し | `epics`（`completed_at`、`completed_by`、`updated_at`）、`change_logs`（`complete`、`reopen`）。操作は `epic-complete`、`epic-reopen`（依頼主とリーダー。管理者を含む）。条件と順序は `epics` の「エピックのクリアと取り消し」 |
| ロールの付け替え | `memberships`（`role`）、`change_logs`（`entity_type = 'membership'`、`entity_id` は所属の ID、`action = 'update'`、`{"role": [前, 後]}`）。操作は `membership-role-update`（リーダー。管理者は所属していなくても通る）で、入力は `workspace_id`、`user_id`（`member-list` の各行の `id`）、`role`。相手は `member-list` に出る人（そのワークスペースに今所属し、無効でなく、`login_subject` がある）だけで、それ以外（別の組織の ID を含む）は 404。同じロールなら何も書かずに今の値を返す。`memberships` の文の条件は所属の ID、`workspace_id`、`user_id`、`left_at IS NULL`、`role = :読んだロール`、相手が一覧に出る人であること、閉じていないワークスペース、呼んだ人が今も権限を持つこと（`EXISTS (同じ組織の無効でない管理者。users.is_admin = 1 AND disabled_at IS NULL) OR EXISTS (このワークスペースの今のリーダー。memberships.left_at IS NULL AND role = 'leader')`。登録の関数が確かめた権限は読み取りの時点の値なので、読んでから書くまでに外された人の要求を書く文で止める）で、`change_logs` は直前の文が行を変えたときだけ入れる（下の「直前の文に結ぶ」）。何も変わらなければ、閉じていれば 409（`workspace_closed`）、読み直して所属が無ければ 404、呼んだ人がもう権限を持たなければ 403（`forbidden`）、そうでなければ 409（`conflict`）。自分を一般に戻すことも、リーダーが0人になる付け替えも止めない（リーダーのいないワークスペースでは管理者が任命する） |
| メンバーの離脱 | `memberships`（`left_on`、`left_at`）、所属の `change_logs`、担当を外すタスクごとの `change_logs`、担当を外す `tasks`（`assignee_user_id`、`today_on`、`updated_at`）、止める接続の `change_logs` と `connections`（`status`、`stopped_reason`、`updated_at`）と、他人を外して、その人が組織の管理者でなく、同じ組織の今の所属が0になる場合だけ `users.credentials_not_before`（今までの線とこの要求の時刻の遅い方）を1回の `batch()` で書き、所属が終わったときだけ。入れる組織を失っても、セッションと `api_tokens` は消さない。操作は `membership-leave`（一般）で、入力は `workspace_id`、`user_id`。相手は `member-list` に出る人だけで、それ以外（別の組織の ID、もう抜けた人を含む。所属していない管理者が自分を指したときも）は 404。自分なら誰でも抜けられ、他人を外せるのはそのワークスペースのリーダーと管理者だけで、一般のメンバーは 403（`forbidden`）。1. `memberships` は所属の ID、`workspace_id`、`user_id`、`left_at IS NULL`、閉じていないワークスペースと、他人を外すときは呼んだ人が今も権限を持つこと（ロールの付け替えと同じ `EXISTS`。自分が抜けるときは見ない）を条件に、`left_on`（ワークスペースのタイムゾーンの今日）と `left_at` を書く。2. 所属の `change_logs`（`entity_type = 'membership'`、`action = 'delete'`、`{"user": [{"id", "name"}, null], "role": [前のロール, null]}`。所属の作成の対で、人のそのときの名前とロールは終えた行から取る）は、1 が行を変えたときだけ入れる。3. 担当を外すタスクの `change_logs` は、タスクの担当の変更と同じ形（`{"assignee": [{"id", "name"}, null]}`、`today_on` が入っていれば `"today_on": [日付, null]` も）を、`INSERT ... SELECT` の1文で、そのワークスペースの未完了で削除していない、その人が担当のタスクのすべてに書く（ID は行ごとに SQL の中で作る）。4. `tasks` は 3 と同じタスクの担当と今日やるの印を空にする。3 と 4 は「この要求で所属が終わった（その所属の行の `left_at` がこの要求の時刻）」を条件にし、履歴を先に置く。2 の `memberships` は所属の ID とワークスペースで絞る。1 が書けなければ、閉じていれば 409（`workspace_closed`）、読み直して所属が無ければ 404（先に抜けた。二重の離脱）、他人を外す人がもう権限を持たなければ 403（`forbidden`）、そうでなければ 404。完了したタスク、`completions` は変えない。リーダーが0人になる離脱も止めない。エピックの依頼主は変えない（討伐隊の後始末は #1434 で外した）。7. `user_avatars` の削除（`user_avatars` の「組織に入れなくなったとき」。この要求で所属が終わり、その人が管理者でなく、閉じたワークスペースを含めて同じ組織の今の所属が0になるときだけ、その人の行を `RETURNING object_key` で消す。変更の履歴は書かない）を最後に置き、書いた後に返ったキーの R2 のファイルを消す（失敗は件数だけをログに出し、離脱は成功にする）。自分で抜けるときも、他人を外すときも当てる。5. 抜けた人のそのワークスペースの接続の `change_logs`（`entity_type = 'connection'`、`action = 'update'`、`{"status": [前, "stopped"], "stopped_reason": [null, "member_left"]}`）と 6. `connections`（`status = 'stopped'`、`stopped_reason = 'member_left'`、`updated_at`）を、3 と 4 と同じく「この要求で所属が終わった」を条件に、7 の前に置く。対象は削除していない、止まっていない（`active` か `error`）接続で、既に止まった接続の理由は書き換えない。認証情報は消さない（消すのはユーザーの無効化）。履歴を先に置き、件数によらず文の数は決まっている（#1546） |
| 管理者の指名と解除 | `users`（`is_admin`、`updated_at`）、`change_logs`（`entity_type = 'user'`、`action = 'update'`、`workspace_id` は空、`{"is_admin": [前, 後]}`）を1回の `batch()` で書く。操作は `user-admin-update`（管理者）で、入力は `user_id`、`is_admin`。相手は同じ組織の `login_subject` のある行だけで、それ以外（別の組織の ID、Google の指名でログインを待つ行）は 404。同じ値なら何も書かずに今の値を返す。無効の人の指名は 409（`conflict`、`details.reason` は `disabled`）。管理者は組織の人数（`organizations` の「人数」）に数えるので、指名の前に招待と同じ関数（`seatHoldersOf`、`readSeats`）で人数を数え、相手がまだ数えられておらず（その人の `personKey` が集合に無い）、人数が `member_limit` 以上なら 409（`conflict`、`details.reason` は `member_limit`）。所属しているか、数えられる承諾待ちの招待を持つ人は、上限でも指名できる。人数は招待と同じく書く文の条件に入れない（数えてから書くまでの間に同時に指名か招待をして超えたときは、そのまま認める。超えるのは同時に送った数まで）。解除は上限を見ない。1. `users` は ID、組織、`login_subject IS NOT NULL`、読んだ `is_admin` のままであること、指名なら `disabled_at IS NULL`、解除なら「同じ組織に、ほかに無効でなく `login_subject` のある管理者がいる」`EXISTS`、呼んだ人が今も無効でない管理者である `EXISTS` を条件にする。2. 記録は 1 が行を変えたときだけ入れる。1 が書けなければ読み直し、相手が無ければ 404、解除で相手がまだ管理者で、ほかに管理者がいなければ 409（`last_admin`。呼んだ人も解除されていても、こちらを先に見る。2人が同時にお互いを解除したときの後の要求は呼んだ人の `EXISTS` で、それぞれ自分を解除したときの後の要求はほかの管理者の `EXISTS` で止まり、どちらもこれになる）、呼んだ人がもう管理者でなければ 403（`forbidden`）、相手が既に送った値なら今の値を返し、そうでなければ 409（`conflict`）。自分の解除は、最後の管理者でなければできる。解除では、3. `user_avatars` の削除（2 の記録の直後に置き、2 が行を変えたとき（この要求で解除した。`previousStatementChanged`）で、その人に閉じたワークスペースを含めて同じ組織の今の所属が無いときだけ、その人の行を `RETURNING object_key` で消す。組織に入れなくなるため。`user_avatars` の「組織に入れなくなったとき」）も同じ `batch()` に入れ、書いた後に R2 のファイルを消す（失敗は件数だけをログに出し、解除は成功にする）。指名し直しても画像は戻さない |
| ユーザーの無効化 | `users`（`disabled_at`、`credentials_not_before` を今までの線とこの要求の時刻の遅い方に、管理者なら `is_admin = 0`、`updated_at`）、ユーザーの `change_logs`、承諾待ちの招待の取り消しの `change_logs` と `invitations`（`status`、`responded_at`）、所属の終わりの `change_logs`、担当を外すタスクごとの `change_logs`、担当を外す `tasks`（`assignee_user_id`、`today_on`、`updated_at`）、`memberships`（`left_on`、`left_at`）、止める接続の `change_logs` と `connections`（`status`、`stopped_reason`、認証情報の3列、`sync_state_json`、`reconcile_state_json`、`updated_at`）を1回の `batch()` で書き。入れる組織を失っても、セッションと `api_tokens` は消さない。操作は `user-disable`（管理者）で、入力は `user_id`。相手は管理者の指名と同じく同じ組織の `login_subject` のある行だけで、ほかは 404。自分は 409（`conflict`、`details.reason` は `self`）。無効の人なら何も書かずに今の値を返す。1. `users` は ID、組織、`login_subject IS NOT NULL`、`disabled_at IS NULL`、読んだ `is_admin` のまま、自分でないこと、管理者なら「ほかに無効でなく `login_subject` のある管理者がいる」`EXISTS`、呼んだ人が今も無効でない管理者である `EXISTS` を条件にする。2. ユーザーの記録（`{"disabled_at": [null, 日時]}`、管理者なら `"is_admin": [1, 0]` も。`workspace_id` は空）は 1 が行を変えたときだけ入れる。3. 招待の取り消しの記録（招待の取り消しと同じ `{"status": ["pending", "revoked"]}`、`workspace_id` は招待のワークスペース）と 4. `invitations` は、組織のすべてのワークスペースの、その人の `login_provider` と `login_subject` への承諾待ちの招待。5. 所属の終わりの記録（メンバーの離脱と同じ形）、6. 担当を外すタスクの記録（メンバーの離脱と同じ形）、7. `tasks`（未完了で削除していない、その人が担当のタスク）、8. `memberships`（今の所属）は、閉じたものも含めた組織のすべてのワークスペースに当てる（読み取り専用は利用者の操作の決まりで、管理者の無効化は組織の操作として書く）。3〜8 は「この要求で無効になった（`users.disabled_at` がこの要求の時刻）」を条件にし、記録は変える文より前に置く。行の ID は SQL の中で作り、件数によらず文の数は決まっている。離脱日（`left_on`）はワークスペースのタイムゾーンの今日で、SQLite はタイムゾーンを扱えないので、先に今の所属のワークスペースのタイムゾーンを読み、ワークスペースの ID ごとの日付を1つの JSON の値で文に渡す（読んだ後に足された所属は UTC の今日。参加日より前にはしない）。1 が書けなければ読み直し、相手が無ければ 404、相手が管理者で、ほかに管理者がいなければ 409（`last_admin`）、呼んだ人がもう管理者でなければ 403（`forbidden`）、相手が既に無効なら今の値を返し、そうでなければ 409（`conflict`）。完了したタスク、`completions` は変えない。離脱と同じく、リーダーが0人になる無効化も止めない。閉じたワークスペースでも最後のリーダーを外すので、開き直すとリーダーのいないワークスペースになり、管理者が新しいリーダーを任命する（組織の管理の画面の「リーダーがいない」の印）。エピックの依頼主は変えない（討伐隊の後始末は #1434 で外した）。11. `user_avatars` の削除（その人の行。3〜8 と同じく「この要求で無効になった」を条件にし、`RETURNING object_key` で消した行のキーを返す。変更の履歴は書かない）も同じ `batch()` に入れる。書いた後に、返ったキーの R2 のファイルを消す（失敗は件数だけをログに出し、無効にする操作は成功にする。消せなかったファイルはどの行からも指されずに残り、組織を消す手順で接頭辞ごと消える）。有効に戻しても画像は戻さない。9. その人の接続の `change_logs`（`entity_type = 'connection'`、`action = 'update'`。止めた接続は `{"status": [前, "stopped"], "stopped_reason": [null, "user_disabled"]}`、認証情報を消した接続は `"credential_removed": [null, true]` も。値は入れない）と 10. `connections`（止まっていなければ `status = 'stopped'`、`stopped_reason = 'user_disabled'`。既に止まった接続の理由は書き換えない。認証情報の3列を空に、同期と照合の続きの位置を `{}` に、`updated_at`）を、3〜8 と同じく「この要求で無効になった」を条件に、11 の前に置く。対象は組織のすべてのワークスペース（閉じたもの、論理削除したものも。PAT を DB に残さないため）の、その人の削除していない接続のうち、止まっていないか認証情報の残るもの。有効に戻しても接続は再開せず、認証情報も戻らない（#1546） |
| ユーザーの有効化 | 認証の線 `credentials_not_before` は残す。`users`（`disabled_at` を空に、`updated_at`）、`change_logs`（`{"disabled_at": [前の日時, null]}`、`workspace_id` は空）、無効にする前に作った招待の取り消しの `change_logs` と `invitations` を1回の `batch()` で書く。招待の2文は、無効化の 3 と 4 と同じ形で、その人の `login_provider` と `login_subject` への承諾待ちの招待のうち `created_at` が読んだ `disabled_at` より前のものに当て、「この要求で有効に戻した（`updated_at` がこの要求の時刻で `disabled_at` が空）」を条件にする（`users` の節の限界も参照）。操作は `user-enable`（管理者）で、入力は `user_id`。相手は管理者の指名と同じで、有効な人なら何も書かずに今の値を返す。その次に、書く前に人数の上限を見る（`organizations` の「人数」）。無効にした日時以後に招待し直した承諾待ちの招待（開いたワークスペース）があって新しく数えられる人 `adding` が 1 で、今の人数に足すと `member_limit` を超えるときは、何も書かずに 409（`member_limit_reached`、`details` は `{ used, limit, adding }`。無効の間に作った招待は残す）。`adding` が 0 の有効化は通す。人数は書く文の条件に入れない。`users` の条件は ID、組織、`login_subject IS NOT NULL`、読んだ `disabled_at` のまま、呼んだ人が今も無効でない管理者である `EXISTS`。記録は直前の文が行を変えたときだけ入れる。所属と管理者の指名は戻さない（入るには招待し直すか、指名し直す）。書けなければ読み直し、相手が無ければ 404、呼んだ人がもう管理者でなければ 403、既に有効なら今の値を返し、そうでなければ 409（`conflict`） |
| プロフィール画像を上げる | R2 に新しいキーで書いてから、`user_avatars` の UPSERT 1文を1回の `batch()` で送る（操作は `me-avatar-upload`、入力は空で本文が画像）。文は、その人が組織にいて無効でないことと、読んだ前のキー（前の行が無ければ行が無いこと）を条件にする。書けなければ（0行）新しいキーを消して 409（`conflict`）、書けたら前のキーを消す（失敗は件数だけをログに出す）。`batch()` の応答が失われたときは行を引き直して書けたかを決める（「user_avatars」の上げる流れ）。回数はアカウントごとに10分に20回まで（組織をまたいで同じ枠） |
| プロフィール画像を外す | `user_avatars` の自分の行を `RETURNING object_key` で消す1文を `batch()` で送り、返ったキーの R2 のファイルを消す（失敗は件数だけをログに出す）。操作は `me-avatar-delete`。画像が無くても 200 |
| 取り込み（1件） | `tasks`（結ばれたリポジトリがあれば `repository_id` も）、`task_sources`、`review_request_cycles`、`task_source_payloads`。同期の仕組み（`src/server/import/sync.ts`、#924）は、取り込み元から取った頁ごとに、頁の新しい項目（未完了のものだけ）の `tasks` と `task_sources` の組を同じ `batch()` で書く（設定が有効なときは応答も同じ組に入れる）。追加・更新（応答の保存を含む）の文は、書く時点の接続の `scope_mode` と `connection_scopes` で入れ物を照合する。接続 ID、範囲の種類、入れ物の ID で一覧を引き、対象を挙げる接続は一覧にある入れ物だけ、除外を挙げる接続は一覧にない入れ物だけを書く。発見の走査は応答の入れ物で、取り込み済みの項目を不変の ID で取る段と照合は取得に使った保存済みの入れ物で判定する。発見の走査は開始時の範囲で頁の取得を続けることがある。頁や応答がいつ届いても、書く時点で範囲から外れていれば項目を追加・更新しない。不変の ID で取得するとき、対象を挙げる接続でも除外を挙げる接続でも、取得に使った保存済みの入れ物が書く時点で範囲内なら、移動先が範囲外でも更新する。応答が多い頁は2 MiBを目安に分け、同じ項目の更新・挿入の組は同じ `batch()` に入れる。既にある項目（Issue と PR）は、頁の項目ごとに、取り込み元が持つ属性だけを更新する文（`tasks` のタイトルと、`task_sources` の `source_url`、`source_status`、`source_due_on`、`is_source_done`、`source_updated_at`、`last_seen_at`）を同じ `batch()` の先頭に並べる（取り込み元の実装が完了した項目を返したときの完了の印の付与と、開き直された項目の印の取り外しもここ。GitHub の取得口は、閉じた Issue を `status` を `closed`、閉じた PR をマージ済みなら `merged`、されずに閉じたなら `closed` にして、どれも `isDone` を真で返す。Issue の一覧は `state=all` で、差分の起点（`since`）、1頁の件数、担当の絞り込みは変えない。取り込んでいない閉じた項目は、新しく取り込まない）。列、スプリント、親、ポイント、期日、担当、リポジトリ、完了は書かず、変更の履歴（`change_logs`）も書かない。どちらの文も、同じ項目の行があり、その `source_updated_at` が取り込み元の更新日時以前であること（古い頁で新しい値を戻さない）と、接続が削除されておらず止まっていないこと、ワークスペースが閉じていないこと、認証情報が読んだときのままであること、登録者が今もワークスペースにいて無効でないこと、タスクが取り込んだもので削除されていないことを条件に持つ。タイトルの文は、値が変わるときだけ `tasks.updated_at` を進める。`task_sources` の文は、値（更新日時、URL、状態、期限、完了の印）がどれか変わるときだけ書き、`last_seen_at` もそのとき進める（変わらない項目を同期のたびに書き直さない）。`tasks` の文は項目の一意のキーで `task_sources` の1行に絞ってから引く。他の接続が取り込んだ行も、同じワークスペースの同じ項目なら更新する（行は一意のキーでワークスペースに1つ）。`source_key` と `source_container_name` は更新しない（取り込み元での移動や名前の変更の追跡は別のタスク）。レビュー依頼は対象にしない（下の個別照合が持つ）。`tasks` は受信箱（`tray = 'inbox'`、`is_imported = 1`、担当は接続の登録者、`created_by` は空、並びは受信箱の末尾）に入れ、タイトルは手で入れるタイトルと同じ整え方（見えない文字を除き、200字で切る）にする。`tasks` の文は「接続が削除されておらず止まっていない」「ワークスペースが閉じていない」「書く時点で入れ物が範囲内にある」「同じ項目の `task_sources` が無い」を、`task_sources` の文は「そのタスクの行がある」を条件に持つので、二度押しや並行した同期でも二重に入らず、片方だけの行もできない。発見の走査を終えた後、残りの予算で、取り込み済みで完了の印が付いていない Issue と PR（この接続が取り込んだもので、入れ物が今の範囲の中のもの。範囲から外したリポジトリの項目は取りに行かない）を、`task_id` の順に1件ずつ不変の ID（保存した入れ物のリポジトリ ID と番号で引き、応答の ID が `source_id` と同じものだけを使う）で取りに行き、上と同じ更新の文を当てる（担当が外れた項目と、範囲の外へ移した項目の同期。#1543）。取得の呼び出しと実通信は発見の走査と同じ上限に数え、尽きたら `sync_state_json` の `known` から再開する。取れない項目は何も書かずに次へ進み（「取り込み元で見つからない」の印は #914）、接続の失敗にしない。取り込み元に無い項目、ID が合わない項目、保存値の形が合わない項目（取得口が `ImportSourceError.gone` を真にして投げる。恒久に取れない印）は、連続の失敗に数えず、数え直しもせずに飛ばす。権限、届かない、制限（`gone` でない `forbidden` と `unavailable`）で3件続けて取れなければ、取り込み元の障害か制限とみなし、最初に取れなかった1件だけを飛ばした位置でその回の段を止める（次の回はその次から取るので、同じ項目で止まり続けない。取れた項目を挟めば数え直す）。発見の走査が予算を使い切っても、この段は1回に最低3項目を取れるよう、頁の上限に3項目ぶん、要求の上限に6要求ぶん（移動を追う1項目は2要求）を足す。この保証は頁と要求の上限だけで、時間の上限と定期処理の期限には及ばない。取得の呼び出しと実通信の上限は、発見の走査では各10回で、この段に入ったときだけ上のとおり足す。完了の印が付いた項目と、範囲から外した項目は追わない（開き直しは #914 の照合が受け持つ）。接続の状態は、頁を取り終えた後の1文で書く。成功は `last_success_at`、`consecutive_failures` を0、エラーの欄を空に、`sync_state_json` に続きの位置（上限の10頁で止めたとき。次の同期はそこから続ける）。認証の失敗（取り込み元が認証情報を受け付けなかった、保存した認証情報が使えない形）は `status = 'stopped'`、`stopped_reason = 'auth_failed'`。ほかの失敗（権限、届かない、応答が想定と違う、認証情報を復号できない、想定外の例外）は `status = 'error'`、`consecutive_failures` を1足し、`last_error_message` は固定の文（取り込み元や例外の文は書かない）、`last_error_at` を書き、止めずに次の同期で再試行する。この文も、接続が削除されておらず止まっていないこと、ワークスペースが閉じていないこと、登録者が今もワークスペースにいて無効でないことを条件にする。範囲が空の接続（対象を挙げるモードで行が無い）は、取り込み元に問い合わせず、接続の行も書かない |
| 取り込み済みの項目の照合（1件。#914） | `task_sources`（確かめられたら `missing_since_at` を空にして `last_seen_at` を進め、恒久的に取れなければ `missing_since_at` を、印が無いときだけ今の日時で付ける）、`connections`（`reconcile_state_json`、終えたとき `last_reconciled_at`）。項目ごとに、確かめられたときは取り込み元が持つ属性の更新（上の「取り込み（1件）」）と印の付け外しを同じ `batch()` に並べ、取れなかったときは印の文だけを `batch()` で書く。接続の位置は別の1文で、1回の同期の照合の終わりに書く。どの文も（位置の文は、タスクの条件を除く）、接続が削除されず止まっていないこと、認証情報が読んだときのままであること、ワークスペースが閉じていないこと、登録者が今もワークスペースにいること、タスクが取り込んだもので削除されていないことを条件に持つ。照合の印も、保存済みの入れ物が書く時点の範囲にある項目だけに書く。印を書けた項目が無ければ、発見の走査の後に取り込み済みの項目を取りに行く段へ進む。タスクは消さず完了にもせず、`change_logs` も書かない。担当者への知らせは別のストーリー |
| レビュー依頼の同期と再開 | 個別照合では、読んだ版を条件にした `task_sources` の更新と、その依頼回に応じた `tasks`、`sprint_entries`、`review_request_cycles` の更新を1回の `batch()` で書く。応答の入れ物 ID は、個別照合に使った範囲の ID と一致するものだけを受け付ける。その入れ物が書く時点の接続の範囲から外れていれば、応答や依頼回の記録を含めて書かない。応答保存が有効な組織では、依頼回・完了の印・取り込み元の更新日時が変わるとき、同じ `batch()` で応答を保存する。続きの段階・対象・カーソルは別の文で `connections.sync_state_json` に保存する。同期1回で取得口の呼び出しと GitHub への実通信をそれぞれ10回までに制限し、候補一覧の取得も数える。403/429 ではその回の通信を止め、失敗したレビューの位置を保持する。target 付き照合が読み直し上限に達したときは、その項目を更新せず、返された `restarts=0` の `pull` カーソルから続ける。個別の不整合や 404/410 では保存済みの項目を保持したまま次へ進み、次の全走査で照合し直す。認証情報が替わったら、カーソル、候補頁、再試行待ちのレビュー、通常項目だけを先に走査する状態を含め、保存した続きの位置をすべて破棄する。照合対象や読んだ版が変わった場合は、その対象の履歴カーソルを破棄する。 |
| API トークンの発行と取り消し・発行の確認 | 共通の DB の `api_tokens` と `sessions`（組織の中の表は触らない）。`token-create` は発行元セッションの存在・アカウント・期限と有効件数の上限を同じ文で確かめる `INSERT ... SELECT ... WHERE`（挿入0件ならセッションを読み直し、401 `unauthenticated` と409 `conflict`（`limit`）を区別）と、発行に成功した場合だけ発行セッションの `api_token_seen_at` を進める `UPDATE` を同じ `batch()` で送る。`token-revoke` は呼んだ人の行を読んでから、`token_hash`、`account_id`、`revoked_at IS NULL` で絞る `UPDATE`（`revoked_at`）を `batch()` で送る。`token-notice-seen` は呼び出したセッションだけの確認日時を、最新発行を上限として単調に進める1文を `batch()` で送る |
| 設定からの全失効（`credentials-revoke-all`） | 共通の DB の `sessions` と `api_tokens` だけ（組織の中の表は触らない）を、1回の `batch()` で書く。`sessions` は呼んだアカウントの行のうち `token_hash` が今のセッション以外で、作成日時が今のセッションと同時刻以前の行だけを `DELETE`（期限切れも含む。日時は `julianday` で比較し、今のセッションの作成日時は同じ文の中で読む。削除対象の読めない作成日時は最古として扱う）、`api_tokens` は呼んだアカウントの `revoked_at IS NULL` の行の `revoked_at` を今で `UPDATE`（期限切れも含み、取り消し済みの行は書き直さない）。2文とも、今のセッションの行（`token_hash` と `account_id` が一致）が `sessions` に残っていることを `EXISTS` で条件にする。同じアカウントの同時刻に作られた2つのセッションが同時に実行すると、書き込みが先に通った側が後の側のセッションを消し、後の側の2文は何も書かない（両方のセッションが消えることはない。どちらが先に通るかは選べず、本人の認証が通った後でも、盗まれた Cookie の書き込みが先に通れば本人のセッションが消え、本人はログインし直してもう一度実行する）。作成日時が異なる場合、古い側は新しい側を消せないため、新しい側は古い側の実行後でも全失効で古い側を締め出せる。新しい盗難セッションも残るという制約がある。ログアウトや期限切れで今のセッションの行が先に消えていたときも、何も書かない。応答の件数は2文の `RETURNING expires_at` の行のうち、期限内（`expires_at` が実行の時刻より後）の行の数。期限切れの行も消す・取り消すが、もう使えなかったので数えない。何も書かなかった実行と、期限切れの行しか無かった実行は 200 で `revoked_sessions` も `revoked_tokens` も 0。今のセッションと、ほかのアカウントの行は触らない |
| 組織の作成（運用者） | 共通の DB の `organizations`、続けて組織の DB の最初の管理者の `users` と `change_logs` の2行（組織の作成と管理者の指名） |
| 組織の作成（会員。`create-my-organization`） | 先にアカウントの最も早いログイン（`account_logins` を `created_at`、`login_provider`、`login_subject` の順に並べた先頭）を読み、無ければ組織を書かずに 500 で止める。次に共通の DB の `organizations` を `INSERT … SELECT … WHERE NOT EXISTS` の1文で書く。条件は、ベータの間（`SELF_SERVICE_TRIAL_DAYS` が null）は同じアカウントが作った `kind = 'team'` の組織が無いこと（停止中も数える）、正式の後は同じアカウントが作った `trial_ends_on` が空でない組織が無いこと。`created_by_operator` は `'self-service'`、`created_by_account_id` は呼んだアカウント、`trial_ends_on` はベータの間は空、正式の後は作った日の UTC の日付の30日後。`changes = 0` ならベータの間は `team_limit`、正式の後は `trial_limit`（どちらも 409）、`slug` の UNIQUE に当たれば `slug` の行を読み直して `slug_taken`（409）。続けて組織の DB の `users`（作った人。`is_admin = 1`、`name` は最も早いログインの `login_name`、`account_id` は呼んだアカウント）と `change_logs`（組織の作成。操作した人は作った人の `users`、`operator` は空）を1回の `batch()` で書く |
| 自分用の組織の作成（会員。`create-personal-organization`） | 入力は slug だけ（形と予約した名前は `create-my-organization` と同じ）。先にアカウントの最も早いログインを読み、次に共通の DB の `organizations` を `INSERT … SELECT … WHERE NOT EXISTS` の1文で書く。条件は、同じアカウントが作った `kind = 'personal'` の組織が無いこと。`kind` は `personal`、`name` は固定の「自分用」、`member_limit` は 1、`attachment_quota_bytes` は 1073741824、`trial_ends_on` は空、`created_by_operator` は `'self-service'`、`created_by_account_id` は呼んだアカウント。`changes = 0` なら `personal_limit`（409）、UNIQUE（`slug` か `organizations_personal_owner`）に当たれば `slug` の行を読み直し、自分の行なら成功、ほかの行なら `slug_taken`（409）、行が無く本人の自分用があれば `personal_limit`（409）。続けて組織の DB の `users` と `change_logs`（`changes_json` は `slug`、`name` に加えて `kind: [null, 'personal']`）を、`create-my-organization` と同じに1回の `batch()` で書き、失敗したら同じ補償で行を戻す。お試し中の組織の上限（`trial_limit`）の検査には数えない |
| 自分のテーマの変更 | 組織の DB の `users`（`theme`、`updated_at`）だけを、1つの `UPDATE` の `batch()` で書く。操作は `me-theme-update`（権限は `organization`。組織の管理者と、ワークスペースに今所属する人）で、入力は `theme`（3つのテーマのどれか。`null` は取らない）、出力は書いた後の `{ theme }`。入力に人の ID を取らず、呼んだ人の行（`id` は入るときに確かめた `actor.userId`）を `organization_id` で絞って書くので、ほかの人の行と別の組織の同じアカウントの行は触れない。選んだ瞬間に送る値なので、見ていた前の値は取らず、最後に書いた値が残る（競合の 409 は無い）。マイプロフィールなので `change_logs` は書かない（組織の変更の履歴の画面にも出ない） |
| 組織の停止、再開、停止の理由の切り替え | 共通の DB の `organizations`（`suspended_at`、`purge_on`、`updated_at`）、続けて組織の DB の `change_logs` の1行。`organizations` の `UPDATE` は今の状態を条件にする（停止は `suspended_at IS NULL`、再開は読んだ `suspended_at` と同じ、理由の切り替えは停止中で、読んだ `purge_on` と同じ）。再開と理由の切り替えには、消す予定日を過ぎていないこと（`purge_on IS NULL OR (purge_on >= <今日の UTC の日付> AND purge_on >= date('now'))`。束縛値の日付は `now()` から作り、開発用の時計で境目を確かめられるようにする。D1 の `date('now')` も見るのは、Worker と D1 の時計が UTC の 0 時をまたいでずれても、消す SQL のガードが真の組織を必ず外すため。`src/server/db/purge-due.ts`）も条件に足す。読んだ時点で過ぎていれば書く前に 409 の `purge_due` で断る。条件に外れたら（`changes` が 0）、組織を読み直し、停止中で `purge_on` が今日（UTC。Worker の日付か D1 の `date('now')` のどちらか）より前なら 409 の `purge_due`（読んだ後に日付が変わったとき）、そうでなければ 409 の `conflict` で、どちらも `change_logs` は書かない。理由の切り替えは `suspended_at` を変えず、解約にすると `purge_on` を切り替えた日の UTC の日付の30日後に、一時的な停止にすると空にする。今と同じ理由（`purge_on` が空かどうかで決まる）への切り替えも 409。`change_logs` は `entity_type` が `organization`、`entity_id` が組織の ID、`workspace_id` と `actor_user_id` が空、`operator` が運用者のログインの ID。`action` と `changes_json` は、停止が `suspend` と `{"suspended_at": [前, 後], "purge_on": [前, 後]}`、再開が `resume` と同じ形、理由の切り替えが `update` と `{"purge_on": [前, 後]}`。停止と理由の切り替えの `UPDATE` は `suspension_cause` を `operator` にし、再開の `UPDATE` は `suspension_cause` を NULL に戻す（#1907。履歴の `changes_json` には入れない。運用者が止めた停止は自動で再開しない）。再開の `UPDATE` は `suspended_at`、`purge_on` を空にするのと同じ文で `trial_ends_on` も空にする（お試しを終え、以後の定期処理の対象から外す。履歴の `changes_json` には入れない）。409 で断るとき、停止、理由の切り替えでは `trial_ends_on` を変えない。`change_logs` の書き込みに失敗しても、`organizations` の状態を正として成功を返す（ログには操作、`action`、組織の ID、`changes_json` と同じ前後の値、操作の日時、例外の名前だけを出し、欠けた行は運用者がログから手で補う） |
| お試しの期限切れによる停止（定期処理） | 共通の DB の `organizations`（`suspended_at`、`updated_at`）、続けて組織の DB の `change_logs` の1行。毎時 0 分の定期処理（cron の式 `0 * * * *`。`src/server/scheduled/suspend-expired-trials.ts`）が、基準の日時（`scheduledTime`）の UTC の日付を今日として、`organizations` を `UPDATE … RETURNING` の1文（`suspendExpiredTrials`）で書く。条件は `suspended_at IS NULL`、`trial_ends_on IS NOT NULL`、`trial_ends_on < <今日>`（期限の当日までは止めない）。`suspended_at` と `updated_at` を基準の日時の ISO にし、`suspension_cause` を `trial` にし（#1907）、`purge_on` は変えない（一時的な停止で、空のまま）。運用者が先に止めた組織（一時的な停止も解約も）は `suspended_at IS NULL` で外れ、運用者が作った組織は `trial_ends_on` が空で外れる。返った組織（`id` と止める前の `trial_ends_on`）ごとに、組織の DB の `change_logs` を別の `batch()` で1行書く（`appendScheduledChangeLog`。共通の表と混ぜない）。`entity_type` が `organization`、`entity_id` が組織の ID、`workspace_id`、`actor_user_id`、`operator` が空、`action` が `suspend`、`changes_json` が `{"suspended_at": [null, 日時], "purge_on": [null, null]}`。1文なので2回続けて起きても同じ組織を二重に止めない。`change_logs` の書き込みが失敗しても、`organizations` の停止を正とし、例外は投げずに、ほかの組織の履歴を続ける（ログには `level`、`code`（`internal`）、`job`、`reason`、組織の ID、`changes`、日時、例外の名前だけを出し、欠けた行はこのログから手で補う）。止めた件数だけを info のログに出す |
| 人数と添付ファイルの上限の変更（運用者） | 共通の DB の `organizations`（`member_limit`、`attachment_quota_bytes`、上げたときの `attachment_quota_warned_at`、`updated_at`）、続けて組織の DB の `change_logs` の1行。操作は `organization-quota-update`（運用者）で、入力は `slug`、`member_limit`（1〜10,000 の整数）、`attachment_quota_bytes`（1 以上、100 TB（100 × 1024⁴ バイト）以下の整数）と、画面が見ていた前の値 `expected: { member_limit, attachment_quota_bytes }`（同じ範囲）。0 以下と範囲の外は 400（`invalid_input`）。応答は `slug`、`member_limit`、`attachment_quota_bytes` だけ。上限の段階（小さい組織 15 人・30 GB、標準 50 人・100 GB。1 GB = 1024³ バイト）は画面だけが知る共通の定数（`quotaTiers`）で、サーバーは値だけを受ける。無い slug は 404。契約のある組織は 409 の `conflict`（`details` は `{ reason: 'plan_managed' }`）で、`UPDATE` も契約の行が無いことを条件にする（読んだ後に別の運用者が契約を付けていれば 409）。停止中の組織も変えられ、人数を今の人数より小さくしてもよい（今いる人は残り、招待と管理者への指名だけが止まる）。今の値が送った値と同じなら（`expected` が違っても）何も書かず、履歴も残さずに今の値を返す。それ以外で今の値が `expected` と違えば（ダイアログを開いた後に別の運用者が変えた）409 の `conflict`。`UPDATE` は `expected` の `member_limit` と `attachment_quota_bytes` のままであることを条件にし、外れたら（`changes` が 0）409 の `conflict` で、`change_logs` は書かない。添付ファイルの上限を上げたときだけ `attachment_quota_warned_at` を空に戻し（読んだ値のままであること（空なら `IS NULL`）も条件にし、外れたら 409。履歴の前の値と実際に消した値をそろえるため）、下げたときは触らない。上げたときは `attachment_quota_warning_pending_at` も空に戻す。`change_logs` は停止と同じく `entity_type` が `organization`、`action` が `update`、`operator` が運用者のログインの ID で、`changes_json` は変わった列だけの `{"member_limit": [前, 後], "attachment_quota_bytes": [前, 後], "attachment_quota_warned_at": [前, null]}`（通知の日時は、空でなかった値を空に戻したときだけ入れる）。書き込みに失敗しても成功を返す扱いは停止と同じ |
| 契約の変更（運用者） | 書く処理は組織の管理者の変更と共通（`src/server/operations/organization-plan-write.ts`）。共通の DB の `organization_contracts` の1行と `organizations`（`member_limit`、`attachment_quota_bytes`、`trial_ends_on`、上げたときの `attachment_quota_warned_at` と `attachment_quota_warning_pending_at`、`updated_at`）を1回の `batch()`（どちらも共通の表）、続けて組織の DB の `change_logs` の1行。操作は `organization-plan-update`（運用者）で、入力は `slug`、`plan`（`small`、`team`、`business`、`pro`、`custom`）、個別のときだけ必須の `custom_member_limit` と `custom_attachment_quota_bytes`（通常プランでは省略か NULL）、`billing_interval`（`monthly` か `yearly`）と、画面が見ていた前の契約 `expected: { plan, billing_interval, extra_10gb_units, extra_50gb_units, custom_member_limit, custom_attachment_quota_bytes } \| null`（未契約なら null）。ほかの値は 400（`invalid_input`）。応答は `slug`、`contract`（`{ plan, billing_interval, extra_10gb_units, extra_50gb_units, custom_member_limit, custom_attachment_quota_bytes }`）、`member_limit`、`attachment_quota_bytes`、`trial_ends_on`。無い slug は 404、自分用の組織は 409 の `conflict`（`details` は `{ reason: 'personal_organization' }`）。解約で消す予定日を過ぎた組織（Worker の `now()` の UTC の日付か、D1 の `date('now')` のどちらかで `purge_on` が今日より前）は、消している途中で契約の行を足さないよう 409 の `purge_due`（境目は再開と同じ）。今の契約が送った値と同じで、人数と添付容量の上限が契約から決まる値と一致するなら（`expected` が違っても）何も書かず、履歴も残さずに今の値を返す。同じ契約を保存しても、上限がずれていれば契約から決まる値に揃える。それ以外で今の契約が `expected` と違えば（確認を開いた後に別の運用者が変えた）409 の `conflict`。契約の行は、未契約なら足し（同じ組織の行が先にあれば何も足さない）、契約があれば読んだプラン、支払いの周期、追加容量の口数、個別の人数と標準容量のままであることを条件に書き換える。どちらも、組織の `member_limit` と `attachment_quota_bytes` が読んだ値のままで、停止していないか消す予定日を過ぎていない（`purgeNotDue`）ことを条件にする（`organizations` と同じ共通の DB なので条件にできる）。読んだ後に別の運用者が上限を値で変えていれば書かない（履歴の前の値と、通知の日時を戻すかの判断を読んだ値で決めるため）。読んだ後に日付が変わっても、消している途中の組織には行を足さない。追加容量の口数は変えない。`organizations` の `UPDATE` は、同じ `batch()` が書いた契約の行（プラン、支払いの周期、`updated_at` がこの値）があり、`kind` が `team` のときだけ書く。契約が書けなかった（`changes` が 0）ら 409 の `conflict` で、上限もお試しの期限も変わらず、`change_logs` も書かない。上限は契約から決まる値（`organization_contracts` の節）で、お試しの期限は空にする（有料のプランにしたらお試しを終える。停止は解かない）。添付ファイルの上限を上げたときだけ容量の通知の日時を空に戻す（上限の変更と違い、通知の日時が読んだ値のままであることは条件にしない。条件にすると、契約だけが書けて上限が古いまま残りうるため。履歴の前の値は読んだ値）。停止中の組織も書ける。人数を今の人数より小さくしてもよい（今いる人は残り、招待と管理者への指名だけが止まる）。`change_logs` は上限の変更と同じく `entity_type` が `organization`、`action` が `update` で、`changes_json` は `{"plan": [前, 後], "billing_interval": [前, 後]}`（未契約の前の値は null）に、変わった列（`member_limit`、`attachment_quota_bytes`、`trial_ends_on`、空でなかった `attachment_quota_warned_at`）の前後の値を足したもの。同じ契約で上限を揃えたときは、変わった列の前後の値を記録し、履歴に上限の前後を表示する。書き込みに失敗しても成功を返す扱いは停止と同じ |
| 契約の変更（組織の管理者） | 運用者の契約の変更と同じ規則で、共通の DB の `organization_contracts` と `organizations` を1回の `batch()`（組織の道具 `changeOrganizationPlan` が書く）、続けて組織の DB の `change_logs` の1行。操作は `organization-plan-change`（`permission: 'admin'`）で、入力は `plan`（`small`、`team`、`business`、`pro`。個別とパーソナルは 400）、`billing_interval`、`expected`（運用者と同じ形。未契約なら null）。応答は `contract`、`member_limit`、`attachment_quota_bytes`。組織は URL の slug で決まり、自分用の組織は 409 の `conflict`（`details` は `{ reason: 'personal_organization' }`）、個別の契約の組織は 409 の `conflict`（`details` は `{ reason: 'custom_contract' }`）。入った後に停止された組織は、入口と同じ 403 の `organization_suspended`（運用者と違い、停止中は変えない）。今と同じ契約は何も書かず、`expected` が今と違えば 409 の `conflict`、上限、お試しの期限、追加容量の口数、容量の通知の日時の扱いは運用者の契約の変更と同じ。`change_logs` は `actor_user_id` が変えた管理者、`operator` は空で、`entity_type`、`action`、`changes_json` の形は運用者の契約の変更と同じ（組織の変更の履歴には、管理者の操作としてプランの変更が出る）。書き込みに失敗しても成功を返し、組織の ID、前後の値、日時、例外の名前だけをログに残す（2026-12-03 に人が決めた。#1884）。請求のフラグ（`STRIPE_BILLING_ENABLED`）がオンの間は、停止中と個別の契約の確認の後で、書かずに 409 の `conflict`（`details` は `{ reason: 'checkout_required' }`）で断る（画面は Checkout に回す。#1902） |
| Checkout の作成（組織の管理者、請求管理者） | 書かない（Stripe の `POST /v1/checkout/sessions` を呼び、移る先の URL だけを返す。契約も上限も支払いが済むまで変えない）。操作は `organization-checkout-start`（`permission: 'admin'`。組織の中の操作なので API トークンでも呼べる）と `billing-checkout-start`（Cookie のセッションだけ）で、入力は `plan`（スモール、チーム、ビジネス、プロ。その Price の対応が無ければ 503）と `billing_interval`（請求管理者は `slug` も）、応答は `{ url }`（`https://checkout.stripe.com/` で始まる値だけ。それ以外と Stripe の失敗は 503 の `unavailable`）。どちらもアカウントごとに 10 分に 10 回。請求のフラグがオフなら 404 の `not_found`。読んで断る順: 担当外、承諾待ち、解除済み、無い組織は 404、停止中は 403 の `organization_suspended`（ただし、請求管理者は、買い直して自動で再開できる停止、つまり `suspension_cause` が `trial` か `billing` で `purge_on` が空の停止なら作れる。運用者の停止、理由の無い停止、消す予定日のある停止は 403。組織の管理者は停止中の組織に入れないので変わらない。#1907）、自分用は 409（`personal_organization`）、個別の契約は 409（`custom_contract`）、サブスクリプションを持つ組織は 409（`subscription_exists`。解約で記録が空になった組織は当たらない）。送るのは `mode=subscription`、`line_items[0][price]`（`STRIPE_PRICES`）、`quantity=1`、`allowed_payment_method_types[0]=card`（後払いの方法を出さない。API の版 `2026-09-30.endive` 以降は `payment_method_types` を断る）、`expires_at`（分の頭から1時間）、`client_reference_id`・`subscription_data[metadata][organization_id]`・`metadata[organization_id]`（組織の ID）、結ばれた顧客があれば `customer`、`success_url` と `cancel_url`（組織の管理者は `<公開 URL>/<slug>/admin?checkout=success` か `cancel`、請求管理者は `<公開 URL>/auth/billing?checkout=…`）、`Idempotency-Key`（`checkout:<組織の ID>:<plan>:<interval>:<admin か billing>:<結ばれた顧客の ID か new>:<UTC の分>`。Stripe は同じキーで違う引数を断るので、引数を変える値をキーに入れる）。ログは組織の ID、status、type、code、Stripe が断った引数名の `param`（英数字と `_`、`[`、`]`、`.` だけの 100 文字以内のときだけ。それ以外は null。Stripe の文言は出さない。#1923）だけ |
| カスタマーポータルの作成（組織の管理者、請求管理者） | 書かない（Stripe の `POST /v1/billing_portal/sessions` を呼び、移る先の URL だけを返す。契約も顧客の対応も変えない。変えたプランと解約は、webhook が契約と停止へ反映する）。操作は `organization-portal-start`（`permission: 'admin'`。入力は空）と `billing-portal-start`（Cookie のセッションだけ。入力は `slug`）で、応答は `{ url }`（`https://billing.stripe.com/` で始まる値だけ。それ以外と Stripe の失敗は 503 の `unavailable`）。どちらもアカウントごとに 10 分に 10 回。`Stripe-Version` と `Idempotency-Key` は付けない。読んで断る順: 請求の Checkout が使えない（`stripeCheckoutEnabled` が偽）か、組織の管理者で `STRIPE_PORTAL_ADMIN_CONFIGURATION` が `bpc_` の形でないときは 404 の `not_found`、担当外、承諾待ち、解除済み、無い組織、入った組織でない slug は 404、`stripe_customers` に顧客が無いときは 409 の `conflict`（`details.reason` が `no_customer`）、組織の管理者でサブスクリプションの記録が無いときは 409（`no_subscription`）。停止中の組織でも請求管理者は作れる（停止の状態は見ない）。送るのは `customer`（結ばれた顧客）、`return_url`（請求管理者は `<公開 URL>/auth/billing`、組織の管理者は `<公開 URL>/<slug>/admin`。公開 URL は `PUBLIC_ORIGIN` の origin で、入力から受け取らない）、組織の管理者だけ `configuration`（`STRIPE_PORTAL_ADMIN_CONFIGURATION`）。共通の表の読み取りだけで、書き込みの `batch()` は無い。ログは `source: "stripe_portal"`、組織の ID、status、type、code、`param`（Checkout の作成と同じ形の検査。#1923）だけ（#1903） |
| 契約への反映（Stripe の webhook） | 受け口 `POST /api/billing/stripe/webhook` が、`checkout.session.completed`、`customer.subscription.created`、`customer.subscription.updated`、`customer.subscription.deleted`（解約。下に別に書く）を `src/server/billing/stripe-handlers.ts` で処理する（`createApp` の既定と `src/server/index.ts` が載せる）。`STRIPE_SECRET_KEY` が `sk_live_`（か `rk_live_`）なら `livemode` が真のイベントだけ、それ以外は真でないイベントだけを処理し、合わなければ何もしない。`checkout.session.completed` は、`mode` が `subscription` で `client_reference_id`（UUID の形）の組織があり、`metadata.organization_id` が同じ組織のときだけ、顧客を結び（`linkStripeCustomer`）、サブスクリプションの ID を記録する（空のときだけ）。契約は書かない。サブスクリプションのイベントは、`metadata.organization_id` の組織に顧客を結び（結ばれた顧客が `customer` と違えば何もしない）、サブスクリプションの ID を記録し（空のときだけ。記録した ID と違うサブスクリプションは反映しない）、`status` が `active` か `trialing` のときだけ（ほかの status は順序の印だけを進める）、`items.data[0].price.id` を `STRIPE_PRICES` から逆に引いてプランと周期を決め、`writeOrganizationPlan` の書き手 `{ kind: 'stripe' }` で書く。書く規則は組織の管理者の契約の変更と同じ（上限は契約から決まる値、お試しを終える、追加容量の口数は残す）。違いは、`expected` を見ない（支払いが済んだ今の契約で上書きする）、停止中の組織は自動で再開できる停止（`suspension_cause` が `trial` か `billing` で `purge_on` が空）だけ書き、ほかの停止は書かずに保留にする、個別の契約・自分用の組織は書かずにログへ出す、順序の印（`subscription_event_at`）の条件付きの UPDATE を同じ `batch()` の先頭に置く、の4つ。自動で再開できる停止の組織に書くときは、同じ `batch()` で契約と一緒に `organizations` の `suspended_at` と `suspension_cause` を空にして再開する（契約が今と同じでも再開し、書かずに返す道に入らない）。契約の文の条件に「読んだ `suspended_at` のまま、`suspension_cause IN ('trial', 'billing')`、`purge_on IS NULL`」を置き、読んだ後に運用者が理由を変えたり予定日を付けたりしたら書かずに保留にする（403 の `organization_suspended` を処理が保留に直す）。読み直して、停止が解けているか、今も自動で再開できる停止（停止の日時だけが変わった）なら、保留にせず投げて Stripe に再送させる。書いたときだけ、組織の DB の `change_logs` に別の `batch()` で、契約の変更の1行（`action` は `update`。変わった列があるとき）と、再開したときの1行（契約の変更の行より 1ms 後の日時。同じミリ秒だと履歴の並びが毎回入れ替わりうるため。`action` は `resume`、`changes_json` は `{"suspended_at": [前, null], "purge_on": [null, null], "suspension_cause": [前, null]}`）（`appendStripeChangeLog`。`actor_user_id`、`operator`、`billing_account_id` が空。`changes_json` は運用者の契約の変更と同じ形。`eslint.config.db-entry.js` で import 元を `stripe-handlers.ts` に限る）。履歴を書けなくても投げず、組織の ID、イベントの ID、前後の値、日時、例外の名前だけをログに残す。顧客の ID の形が崩れている、組織が無い、status が対象外、古いイベントは、組織の ID とイベントの ID と結果だけをログに出して 200 で返す（再送しても直らない）。記録が空のままで、イベントが順序の印以前のもの（解約で記録を空にした後に遅れて届いた、終わったサブスクリプションのイベント）は、ログ `ignored_stale` で処理を終える。運用者が直せば反映できるもの（キーが無い、Price を引けない、自動で再開しない停止、顧客かサブスクリプションが別に結ばれている）は保留にし（`stripe_events.is_handled = 0`）、直した後の再送で処理し直す（`docs/operations.md` の「Stripe」）。投げるのは D1 の一時的な失敗や同時の変更の 409 など、再送で直りうるときだけ |
| 解約による停止（Stripe の webhook。#1907） | `customer.subscription.deleted`（サブスクリプションが終わった時点で届く。カスタマーポータルの「期間の終わりに解約」も、ダッシュボードの即時の解約も、支払いの失敗が続いたときの解約の設定も同じ）で、支払い済みの期間の終わりに組織を一時的に止める（お試しの期限切れと同じ停止。人の決定、2026-12-04）。`cancel_at_period_end` が真の `updated`（解約の予約）と、`past_due`・`unpaid` の `updated` では止めない（支払いの失敗が続いたときは Stripe の設定で `deleted` にする。`docs/operations.md` の「Stripe」）。`livemode`、組織（`metadata.organization_id`）、顧客（`customer`）、サブスクリプションの ID（`object.id`）、`created` の形の確かめ方は契約への反映と同じ（キーが無ければ保留、形が崩れていれば処理を終える）。書く前に `stripe_customers` を `SELECT` で読み、組織に結ばれた顧客が `customer` でない、結ばれていない（ログ `not_linked`）、記録したサブスクリプションの ID が `object.id` と違う（2つ目の購入の返金、買い直した後に届いた前の解約、記録が空。ログ `other_subscription`）ときは、何も書かず処理を終える（保留にしない。解約のイベントで顧客を結ばない）。合えば、共通の DB の1回の `batch()`（`endStripeSubscription`）で、(1) `stripe_customers` の、組織、顧客、サブスクリプションの ID が合う行を `stripe_subscription_id = NULL`、`subscription_event_at` を「今の値とこのイベントの `created` の新しい方」（解約のイベントが印より古くても記録は空にする）、`updated_at` にし、(2) 直前の文が当たったときだけ（`previousStatementChanged`）、`organizations` の `suspended_at IS NULL`、`kind = 'team'`、個別の契約（`organization_contracts.plan = 'custom'`）でない行を、`suspended_at` と `updated_at` を処理した日時、`suspension_cause` を `billing` にして止める（`purge_on` は空のまま）。契約の行は消さない（止めた後も前のプランが見える）。(2) が当たったとき（止めたとき）だけ、組織の DB の `change_logs` に別の `batch()` で1行（`appendStripeChangeLog`。`action` は `suspend`、`changes_json` は `{"suspended_at": [null, 日時], "purge_on": [null, null], "suspension_cause": [null, "billing"]}`、`actor_user_id`、`operator`、`billing_account_id` は空）。履歴を書けなくても投げず、契約への反映と同じログ（`history_failed`）を出す。運用者が先に止めた組織（理由が `operator`、NULL、消す予定日のある停止）、個別の契約、自分用の組織は、記録を空にするだけで止めず、履歴も書かない（ログ `subscription_ended`）。止めたらログ `suspended`。支払いが一度も済まずに終わったサブスクリプション（`object.status` が `incomplete_expired`）は (1) だけを書き、止めない（ログ `subscription_expired`。お試しの途中の組織を止めないため）。同じイベントの再送は受け口が飛ばす。記録が空になった後に、同じサブスクリプションの `deleted` が別のイベントの ID で届いても、ID が合わないので何もしない。止めた組織が買い直す流れは「契約への反映」（自動で再開できる停止は、契約と一緒に再開する）。組織の変更の履歴の画面は、した人が空で、`suspension_cause` が `billing` へ変わった `suspend` の行と、`billing` か `trial` から空へ変わった `resume` の行を、した人「Stripe」として出す（理由が `operator` の再開、理由の列が無い行、`trial` への停止は「自動の処理」のまま） |
| 契約の変更（請求管理者） | 組織の管理者の契約の変更と同じ規則（`organization-plan-write.ts` の `writeOrganizationPlan`）で、共通の DB の `organization_contracts` と `organizations` を1回の `batch()` で書く（`billing-plan-change`。Cookie のセッションだけ）。共通の DB で slug の組織を、このアカウントが承諾済み（active）の担当である条件で読み（担当外、承諾待ち、解除済み、存在しない組織は 404）、停止中は 403 の `organization_suspended`、個別の契約は 409 の `custom_contract`、自分用は 409 の `personal_organization`。書く文にも承諾済みの担当であることと停止していないことを条件に置き、読んだ後に解除されていれば 404、停止されていれば 403 にする。書いたときだけ、組織の DB の `change_logs` に別の `batch()` で、`billing_account_id` に請求管理者のアカウントの ID を入れ、`actor_user_id` と `operator` を空にして残す（`appendBillingChangeLog`。`eslint.config.db-entry.js` で import 元を `src/server/operations/account.ts` に限る）。履歴を書けなくても成功として返し、組織の ID、前後の値、日時、例外の名前だけをログに残す。請求のフラグがオンの間は、組織の管理者の変更と同じく 409 の `checkout_required` で断る（#1902）。運用者の契約の変更（`organization-plan-update`）は、フラグがオンでも書ける（個別の契約のため） |
| 追加容量の変更（運用者） | `organization-storage-update` は `slug`、`billing_interval`、`extra_10gb_units`、`extra_50gb_units`、現在の契約全体か null の `expected` を受ける。各口数は0〜100の整数。共通の DB の契約と `organizations.attachment_quota_bytes`、増加時の容量通知日時を1回の `batch()` で書き、続けて組織の DB に運用者の履歴を残す。契約と上限の読んだ値を条件にし、同時の変更は409。今の値と同じ要求は何も書かない。未契約のチーム用は409の `conflict`（理由 `plan_required`）、自分用は `personal` の契約を作り、0口に戻しても行を残す。`expected` は契約を照合する。未契約の自分用で、確認を開いた後から操作が組織を読み取る前までに値で上限を変えられた場合は、その変更を検出しない。読み取り後の上限変更は書き込み条件で断る。初回契約は常に標準の1GBと口数から容量を決めるため、運用者は同じ組織の値による上限変更と初回契約を並行しない。チーム用は現在の支払い周期と異なる入力を409で断り、周期を変えるときはプラン変更を使う。自分用の初回は前の周期を未契約（null）として履歴に残す。人数の上限、お試しの期限、停止は変えない。消す予定日を過ぎた組織は409の `purge_due`。履歴には前後の口数、周期、容量を含め、履歴の失敗で変更の成功を取り消さない。容量を減らしても既存のファイルは消さない |
| 管理者の指名し直し（運用者） | 共通の DB の `organizations` を slug で読み（無ければ 404）、停止中で `purge_on` が今日（Worker の `now()` の UTC の日付か、D1 の `date('now')` のどちらか）より前なら、GitHub に問い合わせる前、招待の URL を作る前に 409 の `purge_due` で断る（消している途中で組織の中に行を足さないため。境目は組織の再開と同じ）。自分用（`kind = 'personal'`）の組織は、同じ位置で（`purge_due` の判定の後）409 の `personal_organization` で断る（2人目の管理者を足さないため）。書くのは組織の DB で `organizations` と同じ `batch()` に混ぜられないので、書く文の条件にはできず、読んでから組織の DB に書くまでの間に日付が変わる窓は塞げない（その窓で書かれた行は、消す手順を流し直せば消える）。続けて、GitHub は `account_logins` を引いた後に、組織の DB の `users` と `change_logs` を1回の `batch()` で書く（共通の表と混ぜない。書く関数は `reassignOrganizationAdmin`）。先に、指名する人の行と前の指名（`account_id` が空の行）を1つの文で読む。書く文は、指名（新しい行は組織の作成と同じ `users` と `change_logs` の2行。既にいる人は、読んだ `is_admin` と `disabled_at` を条件にした `UPDATE`（`is_admin = 1`、`disabled_at` を空）と、変えた列ごとの `change_logs` の `user` の `update`（`{"disabled_at": [前, null]}` と `{"is_admin": [0, 1]}` を別の行に。履歴の「有効化」と「管理者の指名」に当たる）。既にいる行がアカウントに結ばれておらず、指名する人が既にアカウントを持つときは、同じ `UPDATE` で `account_id` も埋める（条件に読んだ `account_id` の空も入れる。結ぶことは記録に残さない。ログインの結び直しと同じ）。既に有効な管理者で結ぶアカウントも無ければ書かない）と、前の指名の `change_logs` の `user` の `delete` を `INSERT ... SELECT` で消す行ごとに作り（`{"is_admin": [1, null], "name": [名前, null], "login_provider": [手段, null], "login_subject": [ID, null]}`。Google の待つ行は名前を仮の名前にし、`login_subject`、メールアドレス、秘密のハッシュ、期限を入れない）、その後に `DELETE` する。続けて、所属を持つ前の指名の印を外す2つの文（管理者の解除の記録の `INSERT ... SELECT` と `is_admin = 0` の `UPDATE`。下の「前の指名の記録と `DELETE` は、ワークスペースの所属…」）を置き、前の指名を取り消す文は4つになる。4つの文の条件は共通で、読んだ ID には絞らず、書く時点の行に当てる: 組織、`account_id IS NULL`、指名する人の行でない、指名する人の行が次の状態であること（`EXISTS`）。新しい行を入れるときと既に有効な管理者のときは、4つの文を指名の文の後ろに置き、指名する人がこの組織の有効な管理者であること。既にいる人を `UPDATE` するときは、4つの文を `UPDATE` の前に置き（順は消す記録、`DELETE`、解除の記録、印を外す `UPDATE`、指名の `UPDATE`、指名する人の記録）、指名する人の行が読んだ `is_admin`、`disabled_at`、`account_id` のままであること（`UPDATE` と同じ述語）。同じトランザクションで `UPDATE` の前に同じ述語を評価するので、`UPDATE` が条件に外れるときは（その人が別の経路で有効な管理者になっていても）前の指名も記録も書かない。時刻や書いた値の一致で自分の書き込みかを見分けない（止めた時計や同じミリ秒の別の書き込みで一致するため）。読んでから書くまでに別の指名し直しが入れた、まだログインしていない指名も消え、読んだ後に結ばれた行（`account_id` が埋まった行）は消えない。どの `change_logs` も `operator` に運用者のログインの ID を入れ、`actor_user_id` と `workspace_id` は空。既にいる人の `UPDATE` が条件に外れたとき（前の指名も消えない）、既に有効な管理者と読んだ人が同じ `batch()` の後ろの読み取りで有効な管理者でなくなっていたとき、新しい行が一意に当たったとき（`batch()` ごと戻る。指名する人の行を読み直して見分ける）は 409（`conflict`）。新しい行を入れる `batch()` が例外で終わっても、読み直して自分が採番した行があれば、書き込みは済んで応答だけが失われたので成功として返す（消した前の指名の数は分からない）。`batch()` の例外を読み直して 409 にするのは新しい行を入れるときだけで、既にいる人の経路の例外（D1 の一時的な失敗、外部キーの失敗など）はそのまま投げる（500 としてログに残る）。前の指名の記録と `DELETE` は、ワークスペースの所属（`memberships` を組織で絞った `workspaces` と結んで見る）を持つ行に当てない。所属を持つ前の指名は、`DELETE` の後ろで、同じ条件に所属を持つことと `is_admin = 1` を足した `INSERT ... SELECT` で `change_logs`（`user` の `update`、`{"is_admin": [1, 0]}`、`operator` あり。履歴の「管理者の解除」）を作り、続けて `UPDATE`（`is_admin = 0`、`updated_at`）で管理者の印を外す（所属を持つ行はリーダーの候補で `login_subject` があるので、Google で待つ行は含まれない）。`removed` は消した行の数で、印を外した行は数えない。GitHub でアカウントが無いと読んだ人は、書いた後に `account_logins` を引き直して結ぶ（組織の作成と同じ）。並行した2回の指名し直しでは、後に書いた要求が、先の要求の指名を前の指名として消す（先の要求が返した Google の招待の URL も使えなくなる）。取り消しの記録と新しい指名の記録は同じ日時なので、組織の変更の履歴での前後は `id` で決まり、入れ替わって見えうる |
| 接続の登録 | `connections`（`status = 'active'`、`scope_mode = 'include'`、`settings_json = '{}'`、暗号化した認証情報 `credential_ciphertext`、`credential_key_version`、`credential_last4`）、`change_logs`（`entity_type = 'connection'`、`action = 'create'`、`{"name": [null, 名前], "provider": [null, 種類]}`。認証情報は入れない）を1回の `batch()` で書く。操作は `connection-create`（`member`）。取り込み元の型が形を検査し（合わなければ取り込み元に問い合わせず 400）、取り込み元で確かめてから（受け付けなければ 400、届かなければ 503）暗号化する。認証情報は接続の ID に結んで暗号化する。`connections` の文は閉じていないワークスペースと、登録する人が今もそのワークスペースの無効でないメンバーか無効でない管理者であること（`connection-update` と同じ。PAT を確かめている間に抜けたか無効にされた人の接続を作らない。#1546）を条件にし、書けなければ閉じていれば 409（`workspace_closed`）、権限を失っていれば 403（`forbidden`）、そうでなければ 409（`conflict`）。1人が1つのワークスペースに持てる接続（削除していないもの）は20件までで、超えると 409（`conflict`、`details.reason` は `connection_limit`）。`connections` の挿入文の条件にする。個人の PAT と組織の PAT のように同じ名前の接続を持つことは止めない。範囲（`connection_scopes`）は書かず、登録した直後は対象なし。応答は `credential_last4` までで、認証情報と暗号文は返さない |
| 接続の編集 | `change_logs`（`entity_type = 'connection'`、`action = 'update'`。表示名の変更と認証情報を更新した印。再開したときは状態と停止の理由の前後も）、`connections`（表示名、`updated_at`、認証情報の更新と再開で変える列は「[connections](#connections)」）を1回の `batch()` で書く。操作は `connection-update`（`member`）。履歴を入れる文で、削除していない本人の接続、閉じていないワークスペース、本人の現在の所属または管理者の権限を確かめる。履歴が入ったときだけ接続の行を更新する。`auth_failed`、`member_left`、`user_disabled` からの再開は、履歴を入れる文と接続を更新する文の中で、同じ条件（停止の理由と本人の現在の所属）を確かめたときだけ行う（管理者の権限だけでは戻さない）。再開した更新の履歴には `status` と `stopped_reason` の前後も残る。同じ表示名を認証情報なしで保存したときは `updated_at` と変更項目が空の履歴を記録する。 |
| 接続の停止 | `change_logs`（`entity_type = 'connection'`、`action = 'update'`、`{"status": [前, "stopped"], "stopped_reason": [前, 理由]}`）、`connections`（`status`、`stopped_reason`、`updated_at`）を1回の `batch()` で書く。操作は `connection-stop`（`member`。本人、リーダー、管理者）。履歴の文の条件は、削除していない、止まっていない（または本人が認証情報で再開できる理由で止まっている）、閉じていないワークスペースの接続で、書く時点でも本人（今のメンバーか管理者）か、そのワークスペースのリーダーか管理者であること。更新の文は履歴が入ったときだけ動く。何も入らなければ、閉じていれば 409、`owner`、`leader`、`workspace_closed` で止まっていれば今の接続をそのまま返し、再開できる理由のまま止まっていれば（権限を失ったため書けなかった）403、消えていれば 404、権限を失っていれば 403。 |
| 接続の削除 | `change_logs`（`action = 'delete'`、`{"name": [名前, null]}`。認証情報があったときは `"credential_removed": [null, true]` も。認証情報の値は入れない）、`connections`（`deleted_at`、`updated_at`、認証情報の3列、`sync_state_json`、`reconcile_state_json`、`last_success_at` を消す）を1回の `batch()` で書く。操作は `connection-delete`（`member`。本人、リーダー、管理者）。条件は停止と同じで、止まっているかは問わない。取り込み済みのタスクと `task_sources`、範囲は残す。 |
| 接続の範囲の保存 | `connections`（`scope_mode = 'include'`、`updated_at`。登録した本人の削除していない接続で、閉じていないワークスペースで、止まっているなら `auth_failed` の理由で、本人が今のメンバーであることを条件にする）、`change_logs`（`entity_type = 'connection'`、`action = 'update'`、`{"scopes_count": [前, 後]}`。接続の更新が行を変えたときだけ）、`connection_scopes`（接続の行を全部消し、選んだ範囲を1件ずつ入れる。履歴の行があるときだけ動く）を1回の `batch()` で書く。操作は `connection-scopes-save`（`member`）。範囲が変わるので、同じ文で `last_success_at` を空にし、`sync_state_json` を `{}` に戻し、`ignore_source_due_generation` を 1 進める（次の同期は差分でなく全部を読む。同期の途中で保存しても、同期の終わりの書き込みが世代の違いでこの印を上書きしない。除外で持つ接続は毎回全部を読む）。入力は取り込み元の ID の一覧（重なりも数えて 200 件まで。保存では重なりを1件にまとめる。空なら取り込み元に問い合わせず、範囲を空にする）で、名前は保存した認証情報を復号して取り込み元に問い合わせた候補から引く。候補に無い ID は 400。登録した本人でなければ 403、別のワークスペース・別の組織・削除済みの接続は 404。止めた接続（持ち主が去った、本人かリーダーが止めた。候補を取っている間に止まったものを含む）は、範囲を空にする保存も含めて 409 の `connection_stopped`（`auth_failed` は断らない）。`connection-scope-candidates`（`member`、読み取り）は書かない |
| 接続の対応の保存 | `connections`（`ignore_source_due`、`updated_at`。登録した本人の削除していない接続で、閉じていないワークスペースで、選んだ列がすべて今も削除していない完了でない列であることを条件にする）、`change_logs`（`entity_type = 'connection'`、`action = 'update'`、`{"status_mappings_count": [前, 後], "ignore_source_due": [前, 後]}`。接続の更新が行を変えたときだけ）、`connection_status_mappings`（接続の行を全部消し、選んだ対応を1件ずつ入れる。履歴の行があるときだけ動く）、期限を無視するときは `task_sources`（その接続の `source_due_on` を空にする。履歴の行があるときだけ動く）を1回の `batch()` で書く。操作は `connection-mapping-save`（`member`）。取り込み元には問い合わせない。登録した本人でなければ 403、別のワークスペース・別の組織・削除済みの接続は 404。持ち主が去って止めた接続は 409 の `connection_stopped`（範囲の保存と同じ）。更新の文は読んだ `ignore_source_due` のままであることも条件にする。値を変える保存は `ignore_source_due_generation` を 1 進める（値を変えない保存では進めない。範囲の保存も同じ世代を進める。「接続の範囲の保存」の行）。同期は終わるときに（成功、続き、認証の失敗、エラーのすべて）、読んだ世代が今の世代と違えば `last_success_at` と `sync_state_json` を空にして、次の同期が全部を読むようにする。無視をやめる保存も同じ文で `last_success_at` を空にし、`sync_state_json` を `{}` に戻す。応答の `source_statuses` は、保存済みの対応の状態名を先に残し、残りの枠（50件まで）に取り込んだ状態名を入れる。空と100字を超える状態名は出さない |
| 今すぐ同期 | 操作は `connection-sync`（`member`、登録した本人だけ）。まず `connections.last_manual_sync_at` を、本人の削除していない接続で、止まっておらず、閉じていないワークスペースで、`last_manual_sync_at` が空か5分以上前のときだけ今の日時に書く1文で受け付ける（同時に押しても書けるのは1回で、書けた呼び出しだけが同期を走らせる）。書けなければ、閉じていれば 409 の `workspace_closed`、接続が無ければ 404、止まっていれば 409（`details.reason` は `connection_stopped`）、それ以外は 429 の `rate_limited`。受け付けたら押した場で同期の仕組み（`syncConnection`）を呼び、書く表と1頁ごとの `batch()` は「取り込み（1件）」の行に従う。取り込み元に問い合わせなかった結果（範囲が空の `no_scope`、止まっている、接続が見つからない）では、書いた印が自分のもののままでワークスペースが閉じていなければ前の値に戻し、枠を使い切らせない。取り込み元に問い合わせた結果（`error` を含む）は枠を使い切る。同期の最中にワークスペースが閉じられると、同期は接続の行を書かずに終わり、印も戻さずに 409 の `workspace_closed` を返す。応答は 200 で、`result`（`success`、`no_scope`、`auth_failed`、`error`）、今回届いた件数 `imported`、上限で止めた `more`、読み直した接続を返す。PAT が失効していれば（`auth_failed`）接続は止まり、`stopped_reason` と `last_error_message` が接続に残る。アカウントと操作ごとの回数の上限（`rateLimit`）も付ける。 |
| ワークスペースの作成 | `workspaces`、`workspace_point_rates`（作った月、4）、`board_columns`（4行。完了の列は末尾）、`detail_fields`（1行）、最初のリーダーの `memberships`、`change_logs`（ワークスペースと所属の2行）。どの文も `INSERT ... SELECT ... WHERE EXISTS`（最初のリーダーが同じ組織にいて、無効でなく、`login_subject` があり、管理者か、いずれかのワークスペースに今所属している。かつ、作る人が同じ組織の、無効でない管理者）にし、全部入るか何も入らないかにする。何も入らなければ 404。自分用の組織（`organizations.kind` が `personal`）は、さらに個数の上限（`WORKSPACE_LIMITS`、3 個。利用中だけを数える）を見る。書く前に、同じ組織の利用中の `workspaces` の数（`closed_at IS NULL`）を読み、上限以上なら何も書かずに 409（`workspace_limit_reached`、`details` は `{ used, limit }`）で断る。確かめは書く文の条件にも入れる: 上限のある組織の全部の `INSERT` の `WHERE` に「この組織の、新しいワークスペースの ID 以外の利用中の `workspaces` の数 < 上限」を足す（先頭の `workspaces` の行が入った後の文も同じ数を見るので、新しい行は数から除く）。D1 の `batch()` は1つのトランザクションなので、同時の作成でも上限を超えない。先頭の文が何も入らなかったときは数を読み直し、上限以上なら 409（`workspace_limit_reached`）、そうでなければ 404。チーム用（上限が `null`）は数えず、条件も足さない。開き直し（`workspace-reopen`）も利用中の個数を増やすので、下の条件で守る |
| ポイントの換算比率の設定 | `workspace-point-rate-set` は `workspace_point_rates` の対象月と `change_logs` の更新履歴を1回の `batch()` で書く。対象が削除されておらず利用中で、タイムゾーンと対象月の比率が読んだ値のままで、D1 が書く時点が適用開始前であることを条件にする。履歴は直前の文が比率を書いたときだけ残す。書けなければ終了状態と適用開始月を確かめ直し、終了済みは 409 の `workspace_closed`、適用開始後は 409 の `conflict`（`point_rate_month_started`）、ほかの競合は 409 の `conflict` を返す。 |
| ワークスペースを閉じる | `change_logs`（`entity_type` は `workspace`、`action` は `close`、`changes_json` は `{"closed_at": [null, 閉じた日時]}`）、`workspaces`（`closed_at`、`updated_at`）。この順に書き、どちらの文も同じ条件（ワークスペースが組織のもので `closed_at IS NULL`、かつ呼んだ人が同じ組織の無効でない管理者）を持つ。1回の `batch()` は文を順に流すので、履歴が入るのは `workspaces` が書き換わるときだけ。何も入らなければ、読み直して閉じていれば 409（`workspace_closed`）、そうでなければ 404 |
| ワークスペースを開き直す | 閉じるのと同じ形で、`action` は `reopen`、`changes_json` は `{"closed_at": [前の日時, null]}`、`workspaces` の条件は `closed_at = 前の日時`（読んだ値）。何も入らなければ、読み直して `closed_at` が読んだ値と違えば 409（`conflict`）、同じなら個数を読み直し、上限以上なら 409（`workspace_limit_reached`、`details` は `{ used, limit }`）、そうでなければ 404。開いているワークスペースには、書く前に 409（`conflict`）。その次に、書く前に人数の上限を見る（`organizations` の「人数」）。新しく数えられる人 `adding` が 1 以上で、今の人数に足すと `member_limit` を超えるときは、何も書かずに 409（`member_limit_reached`、`details` は `{ used, limit, adding }`）。`adding` が 0 なら人数の検査は通す。人数は書く文の条件に入れない。その後、自分用は利用中の個数を読み、上限以上なら何も書かず 409（`workspace_limit_reached`、`details` は `{ used, limit }`）。履歴の INSERT と状態の UPDATE の両方に「同じ組織の利用中（`closed_at IS NULL`）の個数 < 上限」を条件として入れる。履歴を先に書くので両文は同じ個数を見て、全部通るか何も書かない。D1 の書き込みは直列なので、作成同士、再開同士、作成と再開の同時要求でも利用中は3個を超えない。チーム用は個数を数えず、条件も足さない |
| ワークスペースを削除する | `workspace-delete`（組織の管理者）。`change_logs`（組織の履歴として `workspace_id` は空、`entity_type = workspace`、`entity_id` は対象 ID、`action = delete`、`changes_json` に削除日時と名前）を先に、`workspaces`（`deleted_at`、`updated_at`）を後に同じ `batch()` で書く。両方で組織・対象 ID・有効な管理者・未削除・終了済み・確認名の一致を確かめる。対象を読めなければ 404。利用中や名前の不一致は 409 の `conflict`（`details.reason` はそれぞれ `workspace_not_closed` と `workspace_name_mismatch`）。再開側も未削除を条件とする |
| スプリントの命名ルールと次の番号の変更 | `workspaces`、`change_logs`。操作は `workspace-sprint-naming-update`（リーダー、管理者を含む）。ルールと次の番号を読み、同じ値なら閉じていないことを確かめて何も書かず返す。異なれば `id`、`organization_id`、`closed_at IS NULL` と、読んだルール・番号が今も同じことを UPDATE の条件にする。直後の履歴 INSERT は `changes() > 0` のときだけ、変わった欄の前後を残す。書けなければ閉じた状態を調べ、開いていれば読み直して3回まで試す。超えたら409 `conflict`。番号の加算とも競合を検出する。リーダー・管理者かどうかは入るときに確かめた値で決まり、書く文では再認可しないため、入った後にリーダーを外されたり無効にされたりした人の要求は1回だけ通りうる |
| 完成の定義の変更 | `workspaces`（`definition_of_done_md`、`updated_at`）、`change_logs`（`entity_type` は `workspace`、`action` は `update`、`changes_json` は `{"definition_of_done_md_length": [前の字数, 後の字数]}`。字数はコードポイントで数え、空は 0。全文（10 万字まで）を前後で積むと共有の D1 が膨らむので、本文は残さない）。操作は `workspace-dod-update`（リーダー。管理者を含む）で、入力は `definition_of_done_md` の文字列。本文（`body_md`）と同じ整え方（改行を `\n` にそろえ、前後の空行と末尾の空白を落とす）をし、空白だけなら `NULL` にする。10 万字（コードポイント）を超えるか見えない文字を含めば 400。先に今の値を読み、同じなら何も書かない。違えば、`workspaces` の文の条件を `id`、`organization_id`、`closed_at IS NULL`、`definition_of_done_md IS :読んだ値` にし、`change_logs` は直前の文が行を変えたときだけ入れる（下の「直前の文に結ぶ」）。何も入らなければ、閉じていれば 409（`workspace_closed`）、そうでなければ（別の要求が先に変えた）読み直してやり直す（3 回まで。超えたら 409 の `conflict`）。返すのは書いた後の `{ definition_of_done_md }`。リーダーか管理者かは入るときに確かめた値で決め、書く文の条件には入れないので、入ってから書くまでの間にリーダーを外されたり無効にされたりした人の要求は、1回だけ通りうる。アカウントごとに 10 分に 30 回まで（超えたら 429 の `rate_limited`。10 万字の本文を書く操作なので、回数で抑える）。`workspace` の操作は、空の文字列が入っていても `null` にそろえて返す |
| 招待（GitHub） | `invitations`（`login_name` は GitHub のユーザー名）、`change_logs`（`entity_type = 'invitation'`、`action = 'create'`、`{"login_provider": [null, …], "login_subject": [null, …], "login_name": [null, …], "role": [null, …]}`）。書く前に、ユーザー名を解決し直して画面が確かめた ID と違えば 409（`invitee_changed`）、そのワークスペースに今所属している無効でない人なら 409（`already_member`）、同じワークスペースに同じ `(login_provider, login_subject)` の承諾待ちの招待があれば 409（`already_invited`）、人数（`organizations` の「人数」）が `member_limit` 以上で、招待する人がまだ数えられていなければ 409（`member_limit_reached`）。無効にされた人であることでは断らない（人数には数えないので、上限では新しい人と同じく `member_limit_reached` になる）。`invitations` の文は `INSERT ... SELECT ... WHERE`（閉じていないワークスペース、所属していない、承諾待ちの招待が無い）にし、`change_logs` は直前の文が行を入れたときだけ入れる（下の「直前の文に結ぶ」）。何も入らなければ、読み直して閉じていれば 409（`workspace_closed`）、所属か招待があればその 409、どちらでもなければ 404。人数は書く文の条件に入れない（同時に招待して超えたときは、そのまま認める。超えるのは同時に送った招待の数まで） |
| 招待（Google） | 取り消しの `change_logs`（`action = 'update'`、`{"status": ["pending", "revoked"]}`、取り消す招待ごとに1行。行の ID は SQL の中で作る）、`invitations`（取り消す招待の `status = 'revoked'`、`responded_at`）、新しい `invitations`、作成の `change_logs`（`entity_type = 'invitation'`、`action = 'create'`、`{"login_provider": [null, "google"], "login_name": [null, "Google の招待（ログイン待ち）"], "role": [null, …]}`）を1回の `batch()` で書く。作成の記録には、メールアドレス、`login_subject`、秘密、ハッシュ、期限を入れない（待つ指名の記録と同じ）。書く前に、メールアドレスを `normalizeEmail` でそろえ（そろえられなければ 400 の `invalid_input`、`details` の `code` は `email_invalid`）、人数が `member_limit` 以上で、招待する人（`(google, login_email)`）がまだ数えられていなければ 409（`member_limit_reached`）。同じアドレスの期限内の承諾待ちの招待があれば数えられているので、上限でも招待し直せる（期限切れなら断る）。人数は書く文の条件に入れない（GitHub の招待と同じく、同時に招待して超えたときはそのまま認める。超えるのは同時に送った招待の数まで）。限界: 判定はメールアドレスの形（`(google, login_email)`）だけで見るので、招待の URL から結び終えた人（`sub` の形で数えられている）を同じアドレスで別のワークスペースへ招待すると、上限では新しい人として断る（メールアドレスから `sub` を引けないため。画面は Google を選んでいるときの上限の枠にこのことを添える）。所属（`already_member`）と承諾待ち（`already_invited`）の検査はしない（「`invitations`」の節）。取り消しの2文は、読んだ ID でなく、書く時点の同じワークスペースの、`login_provider = 'google'`、`login_subject IS NULL`、同じ `login_email`、`status = 'pending'` の招待に当てる（同時に招待し直しても、新しい招待が一意の索引に当たらない）。`status = 'pending' AND login_subject IS NULL` は束縛せず文字のまま書き（`pendingEmailInvitationRowFilter`）、部分索引 `invitations_pending_email` で引く（`test/schema.test.ts` が実行計画を確かめる）。取り消しの2文と新しい招待の `INSERT ... SELECT ... WHERE` は、どれも閉じていないワークスペースを条件にし、作成の記録は直前の文が行を入れたときだけ入れる（下の「直前の文に結ぶ」）。何も入らなければ、読み直して閉じていれば 409（`workspace_closed`）、そうでなければ 404。秘密と招待の URL（`<公開 URL のオリジン>/invite#<秘密>`。組織の道具の `inviteUrl` で作る）は応答の本文にだけ入れる。Google のログインの資格情報が未設定でも断らない |
| 招待の取り消し | `invitations`（`status = 'revoked'`、`responded_at`）、`change_logs`（`action = 'update'`、`{"status": ["pending", "revoked"]}`）。招待はワークスペースで絞って読み、無ければ（別のワークスペース、別の組織を含む）404、承諾待ちでなければ 409（`conflict`）。`invitations` の文の条件は `id`、`workspace_id`、`status = 'pending'`、閉じていないワークスペースで、`change_logs` は直前の文が行を変えたときだけ入れる。何も入らなければ、閉じていれば 409（`workspace_closed`）、そうでなければ 409（`conflict`） |
| 招待の承諾 | `users`（行が無い人だけ）、`memberships`、`invitations`（`status = 'accepted'`、`responded_at`）、`change_logs` の2行。書く前に、招待を組織のワークスペースで絞って読み、無いか呼んだ人のログインに当たらなければ 404、同じ組織に招待のログインか呼んだ人のアカウントの無効にされた `users` の行があれば 404（組織に入るときの確かめは、`users` の行がある人には招待のログインの無効な行を見ないため）、承諾待ちでなければ 409（`conflict`）、閉じていれば 409（`workspace_closed`）、その人がそのワークスペースに今所属していれば 409（`already_member`）。どの文も「招待が ID で一致し、`status = 'pending'`、ワークスペースが同じ組織で閉じていない、招待の `(login_provider, login_subject)` が呼んだ人のログイン、同じ組織に同じログインか同じアカウントの無効にされた `users` の行が無い」を `EXISTS` で持つ。1. `users` は、呼んだ人がこの組織に `users` の行を持たないときだけ、同じ組織に同じログインの行も同じアカウントの行も無ければ `INSERT ... SELECT ... WHERE` で入れる（`account_id` は呼んだ人のアカウント、名前はそのログインの手段の側の名前、`is_admin` は 0）。行があればそのまま使うので、前に抜けた人は同じ `users` の ID で戻る。2. `memberships` は `INSERT ... SELECT` で `invitations` からロールを取り、`user_id` は同じ組織の `users` をログインの手段と ID で引き直すサブクエリ（`users` の行がある人はその行）、`joined_on` はワークスペースのタイムゾーンの今日。条件にさらに「その人がそのワークスペースに今所属していない」。3. `invitations` は ID、`status = 'pending'` と、2 の所属の行（この要求の ID）があることを条件にする。4. `change_logs` は、招待の更新（`entity_type = 'invitation'`、`action = 'update'`、`{"status": ["pending", "accepted"]}`。3 の直後に置き、下の「直前の文に結ぶ」）と、所属の作成（`entity_type = 'membership'`、`action = 'create'`、`{"user": [null, {"id", "name"}], "role": [null, …]}`。この要求の所属の行があることが条件で、人とロールはその行から取る）。どちらも `actor_user_id` は所属した人。人数の上限は見ない（承諾待ちの招待は人数に数えている）。3 が書けなければ、読み直して同じ順で理由を返し、どれでもなければ 409（`conflict`） |
| 招待の辞退 | `invitations`（`status = 'declined'`、`responded_at`）、`change_logs`（`action = 'update'`、`{"status": ["pending", "declined"]}`、`actor_user_id` は呼んだ人の `users` の行で、招待だけの人は空）。招待を組織のワークスペースで絞って読み、無いか呼んだ人のログインに当たらなければ（別の人、別の組織の招待を含む）404、承諾待ちでなければ 409（`conflict`）。閉じたワークスペースへの招待も辞退できる。`invitations` の文の条件は ID、`status = 'pending'`、招待のログイン、組織のワークスペースで、`change_logs` は直前の文が行を変えたときだけ入れる。何も入らなければ、読み直して無ければ 404、そうでなければ 409（`conflict`） |
| 組織の休日の登録 | `organization_holidays`。1文の束縛は100個までなので、20行ずつの `INSERT ... ON CONFLICT DO NOTHING RETURNING holiday_on` に分け、全部を1回の `batch()` で送る。返った行の数が登録した日数で、残りは登録済み。`change_logs` は書かない |
| 組織の休日の削除 | `organization_holidays`（組織と日付で絞る1行）。消えた行が無ければ 404。`change_logs` は書かない |
| Google の招待の URL から結ぶ | 組織の DB の `users` か `invitations`、`change_logs`（「メールアドレスで待つ指名と招待」の 6）、続けて共通の DB の `accounts` と `account_logins` |
| 初めてのログイン | 共通の DB の `accounts` と `account_logins`、続けて組織の DB の `users.account_id`（指名で待っていた行に結ぶ）、続けて共通の DB の `sessions`。2回目以降は `account_logins` と `accounts.last_login_at` の書き直し、`users.account_id` を結び直す書き込み、`sessions` の順 |
| 添付ファイルを上げる | `attachment-upload`。入力は `X-Operation-Input` の URL エンコードした JSON。認証、同意、組織、権限、トークンの範囲の後、入力（400）→ `Content-Length`（400 / 413）→ ワークスペース（404 / 403 / 409）の順で本文を読む前に断る。先頭64バイトで種類を判定し、`FixedLengthStream` を通して R2 の `<organization_id>/<workspace_id>/<id>` に書き、続けて組織の入口の `batch()` で付く先のない `attachments` を入れる。応答は `{ id, file_name, content_type, size_bytes, created_at }`。入力、判定、失敗したときの削除の詳細は `attachments` の節 |
| 書いている途中で上げた添付を付ける | タスク、ストーリー、エピック、コメントの作成と変更の `batch()` の最後に、`attachments`（付く先の列、`attached_at`）の `UPDATE` を足す。別の `batch()` に分けない。保存の主な文は、渡した ID がすべて付けられることを件数で条件にし、付ける文は付く先の行が書けたことを条件にする。ID は1回20件まで。断る順と定期処理との競合は `attachments` の節 |
| 付く先のない添付を消す（定期処理） | 毎時0分に、停止していない組織ごとに、`attachments` の `DELETE`（その組織のワークスペースで絞り、`workspace_id IN (SELECT id FROM workspaces WHERE organization_id = :組織)`、`id IN (SELECT ... LIMIT 50)` と `attached_at IS NULL` を条件にし、`RETURNING object_key`）、続けて返したキーのうち組織の ID で始まるものを R2 からまとめて消す。50件に届いたら繰り返し、1組織20回まで、定期処理の開始から20秒まで。形は `attachments` の節 |
| 添付ファイルを消す | `attachment-delete`（入力は `workspace_id`、`task_id`、`attachment_id`）。タスクに確定した `attachments` だけが対象で、上げた本人とリーダー（管理者を含む）だけに許可する。閉じたワークスペースでは書かない。DELETE の条件でも組織・ワークスペース・削除していないタスク・現在の所属と権限・正規の R2 キーを確かめ、実際に削除したときだけ同じ batch で `change_logs`（`entity_type = task`、`entity_id = タスクのID`、`action = update`、`attachments: [[{id}], null]`）を残す。続けて実際に消したキーだけを R2 から消す。R2 失敗は件数だけログに出し、D1 の削除成功を返す。通常の write 操作として API トークン・CLI・MCP からも同じ権限で呼べる |
| コメントの作成 | `comments`。`comment-create` が `INSERT ... SELECT ... WHERE EXISTS (そのワークスペースの削除していないタスク) AND EXISTS (閉じていないワークスペース)` の1文で入れ、`change_logs` は書かない（行そのものが記録）。`attachment_ids` があれば主文に未添付の件数条件を足し、直後に付ける文を同じ `batch()` に足す。何も入らなければ、閉じていれば 409（`workspace_closed`）、そうでなければ404。添付ありの断る順は下の「添付を含む保存」に従う |
| コメントの編集 | `comments`（`body_md`、`edited_at`）、`change_logs`（`entity_type = 'comment'`、`action = 'update'`。形は `change_logs` の節）。先にコメントを読み（ワークスペースで絞り、削除していないタスクのコメントだけ。無ければ 404）、書いた本人でなければ 403（`forbidden`）、消えていれば 409（`conflict`、`deleted`）、整えた本文が今と同じで添付も無ければ何も書かない。`attachment_ids` があれば主文に未添付の件数条件を足し、履歴に `attachments` を含め、履歴の後に付ける文を同じ `batch()` に足す。添付だけの保存でも `edited_at` を更新する。断る順は下の「添付を含む保存」に従う。`comments` の文の条件は `id`、`workspace_id`、`author_user_id = :呼んだ人`、`deleted_at IS NULL`、`EXISTS (削除していないタスク)`、閉じていないワークスペースで、`change_logs` は直前の `UPDATE` が行を変えたときだけ入れる（下の「直前の文に結ぶ」）。何も変わらなければ、存在を先に決め、読み直してコメントかタスクが無ければ（読んでから書くまでにタスクが削除された）404、閉じていれば 409（`workspace_closed`）、消されていれば 409（`conflict`、`deleted`。読んでから書くまでにリーダーが消した）。先に読んだ時点でも、無いコメントは閉じたワークスペースでも 404 で、あるコメントへの書き込みだけが `workspace_closed` になる（同じ本文の更新も、閉じていれば `workspace_closed`） |
| コメントの削除 | `comments`（`body_md` を空文字、`deleted_at`、`deleted_by`）、`change_logs`（`entity_type = 'comment'`、`action = 'delete'`。形は `change_logs` の節）。編集と同じく、先に読んで、無ければ 404、書いた本人でもリーダー（管理者を含む）でもなければ 403、消えていれば 409（`conflict`、`deleted`）。`comments` の文の条件は `id`、`workspace_id`、`deleted_at IS NULL`、`EXISTS (削除していないタスク)`、閉じていないワークスペースで、`change_logs` は直前の `UPDATE` が行を変えたときだけ入れる。何も変わらなければ、編集と同じ順で理由を返す（先に別の要求が消していれば 409 の `deleted` で、履歴は1行だけ）。コメントの添付ファイル（#68）が入ったら、そのコメントの `attachments` の削除をこの `batch()` に足し、続けて R2 のファイルを消す |
| Wiki のページの作成 | `wiki_pages`、`wiki_page_revisions`。`page-create` が、ページの `INSERT ... SELECT ... WHERE` と、1 版目の `INSERT ... SELECT`（今入れたページの行から写す。ページが入ったときだけ入る）を1回の `batch()` で送る。ページの文の条件は、ワークスペースの Wiki なら閉じていないワークスペース（`EXISTS`）、親を指すなら、同じ Wiki の削除していないページで、その深さが 9 段以下であること（祖先を `WITH RECURSIVE` で 10 段まで数える）。`version` は 1、`position` は先に読んだ兄弟の末尾の値の後ろ（`generateKeyBetween`）、`created_by` と `updated_by` は呼んだ人。題は本文の frontmatter の `title`、無ければ入力の題（`wiki_pages` の節の「題」。題と本文の NUL と字数は、書く前の入口で 400 にする）。`change_logs` は書かない。何も入らなければ、閉じていれば 409（`workspace_closed`）、親が無ければ 404、そうでなければ（深さ）409（`conflict`、`too_deep`） |
| Wiki のページの保存 | `wiki_pages`、`wiki_page_revisions`。`page-update` が、条件つきの `UPDATE`（`title`、`body_md`、`version = version + 1`、`updated_by`、`updated_at`）と、新しい版の `INSERT ... SELECT`、101 版目以上なら古い版の `DELETE` を1回の `batch()` で送る。`UPDATE` の条件は `id`、Wiki の範囲（`organization_id` か `workspace_id`）、`deleted_at IS NULL`、`version = :read_version`、閉じていないワークスペース（ワークスペースの Wiki）。版の `INSERT ... SELECT` は、そのページの `version` が `:read_version + 1` で `updated_by` と `updated_at` が自分の書いた値（直前の `UPDATE` が通ったこと。「直前の文に結ぶ」）のときだけ入れ、`ON CONFLICT DO NOTHING` を付ける（同じ人が同じミリ秒に並行して保存し、どちらの `UPDATE` も同じ値に見えるとき、主キー `(page_id, version)` の衝突で `batch()` ごと落とさない。落ちずに入らなかった側は、次の「何も変わらなければ」の読み直しに流れ、版が違えば 409 の `changed` になる）。`DELETE` は `page_id = :id AND version <= :read_version + 1 - 100` を、同じ条件で後ろに置く。題と本文が今と同じなら何も書かず、今の版を返す。何も変わらなければ、読み直して、ページが無ければ 404、閉じていれば 409（`workspace_closed`）、版が違えば 409（`conflict`、`changed`）。同じ版を読んだ2人が同時に保存すると、先に通った1人だけが書き、後の人は 409 になる。前の版に戻すのも、この操作（その版の題と本文を送る）。`change_logs` は書かない |
| Wiki のページの移動 | `wiki_pages`（移す行と、同じ値の続きの振り直し）。形は `task-move` と同じで、移す行の文は条件つきの `UPDATE`（読んだときの親のまま、閉じていないワークスペース、移す先の親が同じ Wiki の削除していないページで今もある、直前の行が読んだ値の位置にある）、振り直し（40 行まで）は移す行の更新が通ったことを条件にする。さらに、移す先の親が移すページ自身か子孫でないこと（循環）と、移す先の親までの深さ + 移すページの部分木の高さが 10 段以下であること（11 段目の禁止）を、`WITH RECURSIVE`（どちらも 10 段で打ち切る）の `NOT EXISTS` と数の比較で条件に入れる。`version`、`updated_at`、`updated_by` と版は動かさず、`change_logs` は書かない。何も変わらなければ、閉じていれば 409（`workspace_closed`）、ページか親か直前の行が無ければ 404、移す先が子孫なら 409（`conflict`、`cycle`）、深くなるなら 409（`conflict`、`too_deep`）、そうでなければ 409（`conflict`、`changed`） |
| Wiki のページの削除 | `wiki_pages`（消すページの `deleted_at`、`deleted_by`、と子の `parent_id`、`position`。どちらも `updated_at` は書かない）。`org-wiki-delete` と `workspace-wiki-delete` が、先に読んだページ（作った人と親。無ければ 404）と、呼んだ人が作った人か、リーダー（管理者を含む。組織の Wiki は管理者）かを見て、そうでなければ 403（`forbidden`）。画面は表示中の親を `read_parent_id` に添え、今の親と違えば書く前に 409（`conflict`、`changed`）で断る。`read_parent_id` は省略でき、CLI などで省略したときは要求時の親を使う。書く文は2つを1回の `batch()` で送る。1つ目は消すページの条件つきの `UPDATE`（`id`、Wiki の範囲、`deleted_at IS NULL`、`created_by` と `parent_id` が読んだ値、閉じていないワークスペース、親が同じ Wiki の削除していないページで今もあること）。2つ目は、1つ目がこの要求で通った（直前の `changes() > 0` と、`deleted_by` と `deleted_at` が自分の書いた値）ことを条件に、`parent_id = :消すページ` の削除していない子を、消すページの親の下へ上げる `UPDATE`（`position` は、移す先の兄弟の最後の値の後ろに、元の並びの順番を桁をそろえた10進数で足す。式は `tailPosition`。「決まりごと」の「手で並べ替える並び」）。子の並びと移動先の末尾は書く時点で集めるため、読んでから増えた子も取り残さない。`wiki_page_revisions` は触らない。何も変わらなければ、読み直してページが無ければ（先に別の要求が消した）404、閉じていれば 409（`workspace_closed`）、親が変わったなどの競合は 409（`conflict`、`changed`）。`change_logs` は書かない |
| Wiki の .md のアップロード | `org-wiki-upload`、`workspace-wiki-upload`。`wiki_pages` と `wiki_page_revisions` に、ページと1版目の2文を最大20件分、1回の `batch()` で送る。題・本文・ファイル名を全件検証してから書く。並びは同じ Wiki の親の下の末尾へ入力順に `generateNKeysBetween` で割り当てる。先頭ページの `INSERT ... SELECT ... WHERE` で、閉じていない範囲、同じ Wiki の親が存在して深さ9段以下であること、組織の使用量＋全ファイルの題と本文のUTF-8バイト数×2（最新と1版目）が容量上限以下であることを検査する。残りのページは、この要求の先頭ページが同じ範囲に入ったことも条件にする。版は直前のページの INSERT が入ったときだけ書く。batch内には他の要求が割り込まないため、容量不足や親の消失で一部だけ入らない。途中のSQLエラーは全体が戻る。0件なら親・閉鎖・深さを再確認して404/409を返す。不正な入力は書き込む前に全体を400で断る |

ガントの日付の照合: `expected.completed_at: null` を渡す更新では、更新後の日付がすでに今の値と同じ場合も、渡した元の日付（`start_on`、`due_on`）を読む段階で照合する。完了済みは 409 の `conflict`（`details.reason: completed`）、指定した元の日付と異なるときは `stale` で断る。書く文にも `completed_at IS NULL` を加え、指定した元の日付があれば開始日と期日が読んだままであることを条件に加える。

添付を含む保存（`task-update`、`task-field-set`、`comment-create`、`comment-update`）: 20件以内・重複なしを入力で検査する。保存先の存在・権限・状態を従来どおり確かめた後、同じワークスペースで呼んだ人の未添付であることを確かめる。無いID・別のワークスペースや組織のID・他人の未添付は404、既に付いたIDは409（`attachment_attached`）とし、混在時は404を先に返す。主文の件数条件と、主文またはその成功時だけ入る履歴の直後の付ける文で、本文と添付をすべて保存するか、どちらも保存しない。競合で主文が0件なら保存先と添付を読み直して同じ順で断る。詳細は `attachments` の「全部か何もしないか」「断り方」。


先に読んだ値で判定してから書く操作（最後の管理者、完了の可否など）は、書く文の `WHERE` に同じ条件を入れ、影響した行の数で競合を見つける。

直前の文に結ぶ: 履歴の `INSERT ... SELECT` は、直前の `UPDATE` が行を変えたことを `WHERE changes() > 0` で条件にする（`src/server/db/previous-statement.ts` の `previousStatementChanged`）。D1 の `batch()` は全部の文を1つの接続の1つのトランザクションで順に流すので、`changes()` は直前の文の件数になる（テストで確かめている）。履歴の行や時刻の一致で「自分の更新か」を見分けると、止めた時計（`DEV_NOW`）や同じ値を書く要求では、負けた要求も一致して履歴を二重に書く。この条件は直前の文だけを見るので、変える文の直後に置く。スプリントの作成では `sprints` の INSERT → `workspaces` の番号加算 UPDATE → `change_logs` の INSERT の順に置き、後ろの2文はそれぞれ直前の文の `changes() > 0` に結ぶ。タスクの変更と削除、コメントの編集と削除、招待と取り消し、ロールの付け替えと離脱、管理者の指名と解除、ユーザーの無効化と有効化、エピックの変更、エピックとストーリーの削除（根の履歴）、ストーリーの完了と取り消し、タスクの完了を戻す、スプリントの作成と変更と削除と終了、スプリントから外す、完成の定義の変更、スプリントの命名ルールと次の番号の変更が使う（ストーリーの変更は、まだ時刻と値の一致で見ている）。タスクの完了を戻すでは、さらに後ろの文（依頼回の参照の解除と完了の記録の削除）が、その履歴の行（この要求だけの `id`）があることを自分の条件にする。スプリントの終了も、スプリントの履歴の行を、持ち越しの文すべての条件にする。

タスクの完了（`task-complete`）の文と条件。ポイント、担当、区分、作った人は先に読まず、`INSERT ... SELECT` で `tasks` の行から取る。読むのは、計上月を決めるワークスペースのタイムゾーンと、変更の履歴に残す完了にした人の名前だけ。`batch()` は件数 0 の文があっても後ろの文を書くので、後ろの文は先の文が通ったことを自分の条件に持つ。完了の対象は、バックログのタスク（親のないタスクと、ストーリーの下のタスク）で、スプリントに入っているものも含む。対象でないタスク（受信箱やアーカイブのタスク）は、何も書かず 404 にする。

先に、タスクの今のスプリントと列、スプリントの状態を読み（削除していないバックログのタスク。無ければ、閉じていれば 409 の `workspace_closed`、そうでなければ 404。完了していれば 409 の `conflict`）、置き場所で書くものを決める。

- スプリントの外（`sprint_id` が空）: 下の 1〜3
- 進行中（`active`）のスプリントの中: 1 で完了の列（ワークスペースに1つ）の、そのスプリントでの末尾へ移す（`column_id`、`column_position`。完了の列に既にいれば位置は変えない）。2 の `completions.sprint_id` はそのスプリント、`previous_column_id` は完了の前にいた列。`sprint_entries` は書かない
- 始まっていない（`planned`）スプリントの中と、削除したスプリントを指すタスク（前の版に戻したときのスプリントの削除で残りうる）: 1 の前に 0 で入っている行を閉じ、1 で `sprint_id`、`column_id`、`column_position` を空にし、スプリントの外の完了として記録する（2 の `sprint_id` と `previous_column_id` は空）。続けて 4 を書く
- 終了したスプリントに残った未完了のタスク（終了で持ち越すので、ふつうは無い）は、何も書かず 409（`conflict`）

0. （始まっていないスプリントの中と、削除したスプリントを指すタスクだけ）`sprint_entries`: そのタスクとスプリントの入っている行を `removed` で閉じ、`ended_at` は完了の日時。条件は `workspace_id`、`task_id`、`sprint_id = :読んだスプリント`、`ended_at IS NULL` と、1 と同じ前提（閉じていないワークスペース、読んだスプリントと列のままの未完了のバックログのタスク、スプリントが読んだ状態のまま）。1 はこの要求がその行を閉じた（`ended_at` が自分の時刻）ことを条件にするので、0 が負けたら（入っている行が無い、読んでから書くまでに閉じられた）何も書かない（読み直してやり直し、3 回で 409 の `conflict`）

1. `tasks`: `completed_at`、`completed_by`、`updated_at`（と、置き場所ごとの上の列）を書く。条件は `id = :task AND workspace_id = :ws AND tray = 'backlog' AND completed_at IS NULL AND deleted_at IS NULL AND EXISTS (閉じていないワークスペース)` と、置き場所ごとに、スプリントの外なら `sprint_id IS NULL`、スプリントの中なら `sprint_id = :読んだスプリント AND column_id IS :読んだ列 AND EXISTS (そのスプリントが読んだ状態のまま。削除していない planned か active、削除したスプリントなら削除したまま)`、0 を書いたときは `EXISTS (この要求が閉じた行)`。ワークスペースの条件は、読んでから書くまでの間にワークスペースが閉じた競合を止める。変わった行が0なら、`batch()` の後に読み直して分ける。ワークスペースが閉じていれば 409（`workspace_closed`）、タスクの行が無い（別の組織のタスクと、バックログに無いタスクを含む）なら 404、完了していれば 409（`conflict`）、どれでもなければ（読んでから書くまでにスプリントか列が変わった）読み直してやり直す（3 回まで。超えたら 409 の `conflict`）
2. `completions`: `tasks LEFT JOIN stories LEFT JOIN epics`（どちらも同じワークスペースのものだけ）に、段ごとに同じワークスペースの `categories` を `LEFT JOIN` したもの（エピックの区分 `ec`、ストーリーの区分 `sc`、タスクの区分 `tc`）から入れる。`category_id` は `COALESCE(ec.id, sc.id, tc.id)`。別のワークスペースの区分が結ばれた段は結ばれないので飛ばし、次の段へ下りる（全部だめなら空）。条件は直前の tasks UPDATE が行を変えたこと（`previousStatementChanged`）と `tasks.completed_at = :at AND tasks.completed_by = :me`。並行要求のうち更新が負けたものは何も入らない。固定した開発用時計で再依頼の前後の完了日時が同じでも、依頼回の別の完了記録を残す。`billing_month` は、`category_id` に入れた段の区分が `is_billed_monthly = 1` のときだけ `:at` の月（ワークスペースのタイムゾーン）、ほかは空。`sprint_id` は 1 を書いた後の `tasks.sprint_id`（始まっていないスプリントの中の完了では、1 が空にしている）、`previous_column_id` は進行中のスプリントの中の完了だけ、読んだ列
3. `change_logs`: `EXISTS (SELECT 1 FROM completions WHERE id = :自分の completion_id)` が条件
4. （0 を書いたときだけ）`change_logs`: `action = 'update'`、`{"sprint": [前, null]}`（前の名前は書くときの今の名前を `sprints` から引く）。3 と同じ `EXISTS` が条件


自分の `completion_id` の記録が入ったことを後ろの文の条件にするので、遅れた要求は `completions`、`change_logs` を1行も書かない（`sprint_entries` は 0 と 1 の条件で守る）。

完了を戻す（`task-reopen`）の文と条件。入力は `workspace_id`、`task_id`。出力は `task_id` と、戻した後の `sprint_id` と `column_id`（スプリントの外なら空）。完了の列へ落としたカードを受ける入力（`column_id`）は、ドラッグを足す #245 で足す。

先に1回の `batch()` で、タスク（削除していないバックログのタスク。今のスプリントとその状態、今の列の名前、親のストーリーの完了、完了にした人の名前）、戻す完了の記録（そのタスクの `completions` のうち `completed_at` が `tasks.completed_at` と同じ行。レビュー依頼で現在の依頼回がある場合は、その回の completion_id でも絞る。過去回と同じ日時でも現在の回だけを選ぶ）と完了の前の列（削除していない完了でない列のときだけ）、先頭の完了でない列を読む。読んだ状態で断る（どれも 409 の `conflict` で、`details.reason` は `src/shared/operations/task/task-reopen.ts` の `taskReopenConflictReasons`）。

- タスクが無い（別の組織のタスクと、バックログに無いタスクを含む）: 404
- 完了していない: `not_completed`
- スプリントに入ったまま完了していて、そのスプリントが進行中でない（終了したか削除した）: `sprint_closed`。終了したスプリントの中身は変えない。完了で始まっていないスプリントからは外れるので、始まっていないスプリントの中の完了したタスクはふつう無いが、あれば同じに断る
- 親のストーリーが完了している: `parent_completed`（先にストーリーの完了を取り消す）

戻す列は、タスクが進行中のスプリントにいるときだけ決める。完了の前の列（`previous_column_id`）が削除していない完了でない列ならその列、そうでなければ（空、削除した、完了の列）先頭の完了でない列で、その列のそのスプリントでの末尾（`column_position` の最大の後ろ）に置く。スプリントの外で完了したタスクは列なしのまま。書く文は次の順に並べる。

1. `tasks`: `completed_at` と `completed_by` を空にし、`updated_at` と、スプリントの中なら `column_id`、`column_position` を書く。依頼先が削除済みなら `delegatee_id` も同じ文で空にし、有効な依頼先は残す。条件は `id`、`workspace_id`、`tray = 'backlog'`、`deleted_at IS NULL`、`completed_at = :読んだ完了日時`、`delegatee_id IS :読んだ依頼先`、依頼先がある場合は同じ組織の名簿の `deleted_at` が読んだ値のまま（`EXISTS`）、`sprint_id IS :読んだスプリント`、閉じていないワークスペース、親のストーリーが完了していない（`NOT EXISTS`）、スプリントの中なら読んだスプリントが進行中のまま、戻す列が削除していない完了でない列のまま
2. `change_logs`: `entity_type = 'task'`、`action = 'reopen'`、`{"completed_at": [日時, null], "completed_by": [{id, name}, null], "column": [{id, name}, {id, name}]}`。`column` はスプリントの中だけで、前は今の列（完了の列は名前が空）、後は戻した列。削除済みの依頼先を外したときは `"delegatee": [{id, name}, null]` も同じ履歴に足す。直前の `UPDATE` が行を変えたときだけ入れる（`previousStatementChanged`）
3. `review_request_cycles` の当該 completion_id 参照を NULL に戻し、`completions` の戻す記録を消す。2 の自分の履歴が入ったこと（`EXISTS`。履歴の ID はこの要求だけの値なので、止めた時計でも負けた要求と一致しない）が条件

1 が行を変えなければ、閉じていれば 409（`workspace_closed`）、読み直して上の順で理由を返し、どれでもなければ（読んでから書くまでに、戻してからもう一度完了にされた、戻す列が削除された、など）409（`changed`）。2つの画面から同時に戻すと、後の要求の 1 は完了日時が変わって通らず、記録の削除は1回だけになる（後の要求は `not_completed`）。記録を消すので、止めた時計（`DEV_NOW`）で完了、戻す、同じ時刻にもう一度完了にしても、`task-complete` の 2 の完了の記録は同じ日時の行に当たらずに入る。もう一度戻すと、新しい記録だけを消す。

共通の DB と組織の DB に分けて書く操作は、途中で失敗したときの扱いを決めておく。

- 会員の組織の作成で `users` と `change_logs` の `batch()` が失敗したときは、挿入した `organizations` の行を、`id` と `created_by_account_id` で絞る `DELETE`（`deleteSelfCreatedOrganization`）で戻し、元の失敗を 500 で返す。行が戻るので、お試しの枠も `slug` も空き、同じ入力で作り直せる。外部キーが断る（`users` が実は書かれていた）か `DELETE` 自体が失敗して戻せないときは、組織の ID と例外の名前だけをログに残して元の失敗を返す。残った組織は、運用者が管理者を指名し直して直す（下の運用者の経路と同じ）。ただし自分用の組織では、作成の失敗と補償の失敗が重なって管理者のいない自分用が残っても、運用者の指名し直しは自分用を断るので直せない（既知の限界。そのアカウントの自分用の枠も塞がったままになる）。指名し直しでは直せないが、その組織を「解約」で停止し、消す予定日を過ぎてから行を消せば、枠は空く（手順は `docs/operations.md` の「管理者の指名し直し」）。
- 運用者の組織の作成で `users` が入らなかったときは、管理者のいない組織が残る。運用者の一覧では管理者の状態が `none` になり、画面は「管理者がいない」と出す。運用者が管理者を指名し直して入れる（上の表の管理者の指名し直し）。`change_logs` は `users` と同じ `batch()` で書くので、残らない。
- Google の招待の URL から結んだあと、アカウントが作れなかったときは、`sub` を埋めた行だけが残る。次に Google でログインすれば `sub` で当たり、アカウントの作成に進む。
- ログインで `users.account_id` を結べなかったときは、`accounts` と `account_logins` だけが残る。セッションは作らず、「もう一度ログインしてください」を出す。ログインのたびに、そのログインの ID（手段と手段の中の ID）で `account_id` が空の `users` を結び直す（結んだ行は当たらなくなるので、何度流しても同じ結果）ので、次のログインで結ばれる。組織に入れるかの判定は `users.account_id` で行うので、結ばれるまでその組織には入れない。
- 同じ人の最初のログインが並行したときは、片方の `batch()` が `account_logins` の主キーで落ちて、`accounts` ごと戻る。落ちた側は、もう片方が作った行を読み直して続ける。
- 添付ファイルを上げるときに `attachments` が入らなかったら、書いた R2 のファイルを消す。添付ファイルを消すとき（付く先のない行を定期処理が消すときを含む）に R2 のファイルが消えなかったら、どの行も指さないファイルが残る。消せなかったキーの数だけをログに出す（キーそのものは出さない）。容量の上限には数えず、組織を消すときにまとめて消える。
- メンバーの離脱とユーザーの無効化は `sessions` を消さない。組織に入れるかはリクエストのたびに確かめるので、離脱した組織と無効にされた組織には入れない。

## 要件からの補い

要件定義に書いていないが、テーブルにするために決めたこと。

- 稼働する曜日も、1日の時間と同じく適用開始月付きの履歴で持つ。変えても過去の月の積載量は動かない。
- エピックの完了は、行の `completed_at` と `completed_by` だけで持ち、`completions` には入れない。ストーリーの完了は #1933 から `completions` にも1行入れる（ポイントをストーリーが持つので、ベロシティと完了の記録のタブで数えるため）。
- エピックは Markdown の本文を1つ持つ。経験値は付かない。
- 招待は承諾したときにユーザーの行を作る。
- 既読の通知は90日で消す。変更の履歴は消さない。
- 区分を削除したら、振っていたものは区分なしに戻す。完了の記録は削除した区分を指したまま残す。

### 今日やることの読み取り

`today` は組織の読み取り（`organization`）で、呼んだ本人が今所属する、終了していないワークスペースだけを `memberships` から決めて読む。共通の表と組織の中の表は結合せず、1回の `batch()` に混ぜない。タスクは `tray = 'backlog'`、削除されておらず、本人が担当するものに限り、受信箱とアーカイブのタスク、離脱済みと終了済みのワークスペースは返さない。進行中スプリントのゴールも同じ操作（ワークスペースの名前、ID の順）で返す。件数の上限は設けない（バックログの読み取りと同じく、画面に必要な全件を返す）。

SQL では粗く絞り、区分に入るかの厳密な判定はワークスペースのタイムゾーンで行う。タスクは未完了と完了の2文に分けて読み（スプリントゴールの1文と合わせて、1回の `batch()` に3文）、結果は連結する（`completed_at` の有無で排他なので重複しない）。1文に `completed_at IS NULL OR completed_at >= ...` とまとめると `tasks_assignee_user`（`assignee_user_id, deleted_at, completed_at`）の範囲条件に乗らず、担当した全タスクを走査するため、どちらの文も `completed_at` を単独の条件にして索引で絞る。未完了のタスクは `completed_at IS NULL` で、`today_on`、`due_on`、`sprint_id`、`delegatee_id` のどれかが入っているものだけを読む（依頼先の付いたタスクも担当は自分なので、同じ `tasks_assignee_user` の索引で絞れる）。依頼先は `delegatees` を `delegatee_id` と組織で左結合し、`{ id, name }` か null で返す（名簿から消すと未完了のタスクからは外れるので、削除した行を結ぶのは完了したタスクだけ）。完了したタスクは、`completed_at` が今から 2 日前以後のものだけを読む（タイムゾーンは UTC−12 時間から +14 時間なので、どのワークスペースの今日の始まりも 24 時間より前にはならない）。その後、完了は今日完了したものだけ、未完了は依頼先があるか、印があるか、期日が今週の終わりまで（過ぎたものを含む）か、進行中のスプリントに入っているものだけを返す。行ごとに付ける `today` と `week_start` はワークスペースの値で、`today` はワークスペースごとに 1 回だけ求める。`carry_days` は未完了のタスクについて印の日から今日までの日数を日付の通し番号の差で求める（`src/shared/due.ts` の `daysBetween`）ので、遠い過去の印でも日数に比例して重くならない。完了したタスクの `carry_days` は常に 0 にする（完了したタスクの印は区分に使わない）。各タスクの `reopenable`（今日完了した行に「戻す」を出すか）は、`task-reopen` と同じ判定（`src/server/operations/task-reopen.ts` の `reopenBlockOf`）が `null` のとき真にする。完了していなければ偽。判定に使う、タスク自身の `sprint_id` と、親の `completed_at` は、読む文に `stories` を `story_id` とワークスペースで左結合して足す。同じ結合から、削除されていない親の ID、題、課題タイプを `story`（`{ id, title, issue_type }` または null）として返す（スプリントは削除していないものだけを結ぶので、`sprint_id` があって状態が無ければ削除したスプリントとして、進行中でないと同じに扱う）。ワークスペースが閉じた行は読まないので、閉じたワークスペースの条件は判定に入れない。進行中のスプリントの中で完了した行は、戻す先の列（完了の前の列、無ければ先頭の完了でない列）が1つも無いと、押したときに `task-reopen` が 409 の `changed` で断ることがある（`reopenable` は列の有無を見ない。列の削除は完了でない列を最後の1つまで残すので、ふつうは起きない）。出力には定義にある項目だけを返す。区分への振り分けと並べ替えは画面の `src/lib/today-sections.ts` が行う（依頼先の付いた未完了の行は、印や期日に関わらず「依頼中」に入れ、期日の早い順に並べる）。

### 最近の更新の読み取り（#1262）

`recent-activity` は組織の読み取り（`organization`）で、組織のホームの右の列の「最近の更新」の面が、面が開いたときに自分で読む（ホームの `load` には入れない）。入力は続きの位置（`before`。`{ created_at, id }`。省略は先頭）、出力は `entries` と `next`（続きがあれば次の `before`、無ければ null）。呼んだ本人が今所属する、閉じていないワークスペースの、メンバー全員が見られる更新だけを返す。

- 範囲: まず `memberships`（`left_at IS NULL`）と `workspaces`（`organization_id` が入口の組織、`closed_at IS NULL`）で、所属するワークスペースを、新しく作った順（`workspaces.id` の降順。UUIDv7）に **50 個まで** 引く。51 個以上に所属するときは、古い方の分は面に出ない（上限の境目は `test/recent-activity.test.ts` が 50 個と 51 個で確かめる）。管理者でも所属していないワークスペースは読まない（`today` と同じ範囲）。`users` の行が無い人（`actor.userId` が null）は空を返す。
- 変更: `change_logs` を `organization_id` と `workspace_id` で絞り、`entity_type` が `task`、`story`、`epic` で、`action` が `delete` でない行だけを読む（部分索引 `change_logs_recent_activity` と同じ式）。権限、配分、接続などの行（`entity_type` が上の3つ以外）、コメントの編集と削除の行（`comment`）、削除の行は出さない。変えた欄が「今日やる」の印（`today_on`）の1つだけの `update` の行も出さない（SQL の条件にするので、20 件の数えは崩れない。ほかの欄も一緒に変えた行は出し、欄の名前の一覧には `today_on` も入れる）。対象の題と消したかは、`entity_type` ごとに `tasks`、`stories`、`epics`（同じ `workspace_id`）を結んで引き、対象の行があり、`deleted_at` が空のものだけを出す（消した対象、行が無い対象、別のワークスペースの対象は出さない。押した先が 404 になるため）。内容は `action` で決め（`create`、`update`、`complete`、`reopen`。ほかは `other`）、`update` の行だけ `changes_json` のキー（変えた欄の名前。保存した順）を SQLite の `json_each` で取り出して返す。通常の欄の値（本文を含む）は返さない。種類の変更では `json_extract` で種類の値だけを読み、同階層の `update` は保存した `issue_type` の前後を返す。階層をまたぐ `create` は `converted_from` と作成時の種類から前後を求める。既存の変換記録で `issue_type` が無い `story` はストーリーとして扱う。した人は組織で絞った `users` の今の名前（`task-history` と同じ。空なら `actor` を null）。
- 消した対象の行と、「今日やる」の印だけの行を捨てる分は、索引の範囲の中で行ごとに読んでから捨てるので、上限が無い。消した対象の行や印だけの行が続くと、その分だけ長く読む（読む量は、新しい順に並べた行のうち、捨てる行の数に比例する）。読むのは1ワークスペースにつき、出す行を 21 件集めるまで。文は、所属のワークスペースの数 × 2（変更とコメント）で最大 100 本（所属は 50 個まで）、1回の `batch()` に入れる。D1 の1回の呼び出しの上限（Workers Paid は1回の呼び出しで 1,000 クエリ。無料のプランは 50）の範囲に収まる。無料のプランの上限を超えうる点は、本番が Workers Paid であることを前提にする。出す行だけが続くときの1回の読み取りは、最大で 100 本 × 21 行 = 2,100 行（変更とコメントを合わせた上限）。
- コメント: `comments` を `workspace_id` で絞り、`body_md <> ''`（消していないコメント。部分索引と同じ式）と `deleted_at IS NULL`、結んだ `tasks`（同じ `workspace_id`）が `deleted_at IS NULL` のものだけを読む。`comments` を外側に、`tasks` を主キーで引く順に `CROSS JOIN` で固定する（`INNER JOIN` だと、`ANALYZE` の後にタスクを先に走査し、ワークスペースの全タスクのコメントを集めて並べ替える計画になることがある）。本文は SQLite の `substr(body_md, 1, 400)` で先頭の 400 コードポイントだけを読み（10 万字の本文を運ばない）、Worker が **200 コードポイント以内で、書記素（国旗、結合文字、ZWJ の絵文字の並び）を割らずに**（`Intl.Segmenter`）切る。切ったときは `truncated` を真にする。1つの書記素だけで 200 コードポイントを超えるとき（結合文字が延々と続く）は、コードポイントで切る。Markdown のまま返し、描画は画面がしない。した人は書いた人の今の名前。
- 読み方: ワークスペースごとに、変更の文とコメントの文を1つずつ作り、すべてを1回の `batch()` で送る（どれも組織の中の表だけ。共通の表は読まない）。文ごとに `created_at` と `id` の降順で 21 件（ページの 20 件と、続きがあるかを知る 1 件）まで読み、続きは `created_at <= :c AND (created_at < :c OR (created_at = :c AND id < :id))` で絞る（`<=` を OR の外に足し、2ページ目以降も索引の範囲に付ける）。ワークスペースごとに文を分けるのは、部分索引 `change_logs_recent_activity` と `comments_workspace_created` を1つの範囲で使い、並べ替えを持たずに早く止めるため（1文に `workspace_id IN (...)` でまとめると、所属するワークスペースの全履歴を読んで並べ替える）。Worker が全部を `created_at` と `id` の降順で混ぜ、先頭の 20 件を返す。21 件目以降があれば、20 件目の `{ created_at, id }` を `next` にする。各文の上位 21 件に、混ぜた全体の上位 21 件が必ず入るので、重なりも抜けも無い。`created_at` が同じ行は `id`（UUIDv7 の時刻より後ろは乱数）の降順で、コメントと変更のどちらも同じ並びで切る。文を作る関数は、組織で絞って読んだ所属のワークスペース（`readMemberWorkspaces` の結果）だけを受け取り、入力の ID を直に渡せない。
- 5分以内に続けて直した行のまとめ（「続けて直した分のまとめ」）は、その行の `created_at` を新しくする。読んでいる間に直された行は、読み直すまで出ない（読み込んだ分の重なりと抜けは、まとめた行のぶんだけ起こりうる）。
- 返す1件: `id`、`created_at`、`actor`、`workspace`（ID と名前）、`target`（`kind`、ID、対象の今の題）、`event`（`create`、`update` と欄の名前の一覧、`complete`、`reopen`、`comment` と本文の先頭と `truncated`、`other`）。種類の変更では `create` または `update` に `issue_type_change: [前, 後]` を添え、画面は変更前後の種類を出す。値は `epic`、`story`、`bug`、`task`、`subtask`。作成履歴に元の種類が残っている既存の変換も同じ表示になる。コメントの対象はいつもタスク。画面が行を押したときの行き先は、対象のワークスペースのバックログに `?task=`、`?story=`、`?epic_id=` を付けた URL（引き出しはワークスペースの枠が置く）。
- 日付ごとの見出しと時刻は、画面がブラウザのタイムゾーンで出す（サーバーは日時の UTC のまま返す）。

### 全組織の最近の更新の読み取り（#1308）

`my-recent-activity` は組織の外の読み取り（`login`）で、全組織のダッシュボード（`/`）の右の列の「最近の更新」の面が、面が開いたときに自分で読む。入力と続きの位置は `recent-activity` と同じ（`before` は `{ created_at, id }`）。出力は、組織（slug、名前、種類）を添えた `entries`、`next`、`omitted_organizations`、`failed_organizations`。1つの組織の中で読む文、範囲、出さない行、返す1件の形は「最近の更新の読み取り」と同じで、同じ関数（`readMemberWorkspaces`、`readRecentActivityEntries`）を使う。

- 組織をまたぐのは `cross-organization.ts` の `readAccountTaskOrganizations` だけ（`my-today` と同じ）。入れる組織を `my-today` と同じ順（自分用を先に、残りを名前順）に 10 個まで選び、超えた数を `omitted_organizations` に返す。組織ごとに `enterOrganization` で認可と再認証を通した入口で読む。
- 2段で読む。1段目は、組織ごとに所属する閉じていないワークスペースを、新しく作った順に引く。上限の 50 個は全組織の合計に当て、読んだ組織の順、組織の中は新しく作った順に数え、超えた分は読まない（1回の読み取りの文の数を組織のホームと同じ上限に保つ）。所属はあるのに上限で1つも読めなくなった組織は `omitted_organizations` に足す（組織の中の一部だけを切った分は、組織のホームと同じく数えない）。2段目は、組織ごとに、残ったワークスペースの変更とコメントの文を1回の `batch()` で送る。2段目は1段目の callback が作った読み取りの関数を呼び、入口そのものは関数の外へ返さない。
- 全組織の分を `created_at` と `id` の降順に混ぜ、先頭の 20 件と続きの位置を返す。ID は UUIDv7 で組織をまたいでも一意なので、同じ `created_at` の行が組織をまたいでも、続きのカーソルで重なりも抜けも出ない。
- 1段目か2段目が失敗した組織は `failed_organizations` に返し（1段目の失敗、2段目の失敗の順）、ほかの組織の分は返す。続きのページで失敗した組織も、そのページの答えに入る。その組織の、そのページの境目より古い行は、続きを読み直しても出ない（画面は読めなかった組織として知らせ、組織のホームへのリンクを置く）。ページごとに1段目から読み直すので、ページの間で読めなかった組織が変わると、読むワークスペースの組み合わせも変わりうる。失敗のログは `my-today` と同じく、固定の種類と組織 ID だけを残す（`reportOrganizationReadFailure`）。
- 各行のした人の名前は、その組織での今の名前（ユーザーの名前は組織ごとに持つ）。

### 全組織のワークスペースの読み取り（#1330）

`my-workspaces` は組織の外の読み取り（`login`、入力なし）で、全組織のダッシュボード（`/`）の自分用の面と組織の面が、画面が置かれた後に読む。組織をまたぐのは `readAccountTaskOrganizations` だけで、読む組織、上限、1組織の失敗の扱いは `my-today` と同じ。組織ごとに、`memberships`（`left_at IS NULL`）と `workspaces`（`organization_id` が入口の組織、`closed_at IS NULL`）で、今所属するワークスペースを名前の順（同名は ID の順）に、ID、名前、ロールで返す（組織のホームの `organization` が返す所属と同じ条件で、閉じたものは返さない）。管理者でも、所属していないワークスペースは返さない。組織ごとに、その組織での自分のユーザーの ID（`me_id`）も返す（自分用にワークスペースを作るダイアログが、最初のリーダーの既定に使う）。1組織の所属に件数の上限は付けない（組織のホームの `organization` が返す所属と同じ。自分用は利用中3個まで、チーム用は1人が所属する数で、多くても数十個の見込み。100個を超える人が出たら、件数で切って「ほか N 個」を出す形を考える）。1回の表示で、組織の一覧と、10組織までの組織に入る確かめと所属の読み取りが走る（`my-today`、`my-recent-activity` も同じ数だけ別に走り、最近の更新は「さらに読む」のたびにもう一度走る）。

### 最初にやることの読み取り

`first-steps` は組織の読み取り（`organization`、入力なし）で、今日やることの先頭の「最初にやること」の手順と済みを返す。`today` とは別の操作で、画面が2回呼ぶ。閉じた印は DB に持たず、呼ぶたびに今のデータから決める。

- 使う表は、`memberships`、`workspaces`、`tasks`、`invitations`、`sprints`、`users`、`organization_holidays` で、どれも組織の中の表（「共通の表と組織の中の表」）。共通の表は読まない。ワークスペースと招待は組織の中の表なので、組織の入口だけで引き、どの文も `workspaces.organization_id` か `organization_id` を入口の組織で絞る。結合や1回の `batch()` への混在は起きない。
- 最大3回の `batch()` で読む。ロールを決め、そのロールの必須の手順だけを引き、必須がすべて済んでいれば（面を出さないので）任意の手順の文は流さずに空を返す。必須が済んでいなければ、任意の手順の文も流して全手順の済みを返す（管理者は「ワークスペースを作る」がいつも未完なので、任意の文を必ず流す）。リーダーの必須は「バックログに最初のタスクを入れる」の1つだけなので、2回目でそれだけを引き、済んでいれば空を返す。済んでいなければ、3回目に招待（承諾待ちの招待と、ほかの所属者の2文）とスプリントの文を1回の `batch()` で流す。
  - 1回目（ロール）: 自分の今の所属（`memberships.left_at IS NULL`）の閉じていないワークスペースと役割（名前、ID の順）、組織にワークスペースが1つでもあるか（閉じたものも含む）。
  - ロール: リーダーの所属が1つでもあれば `leader`、なければ所属があれば `member`、所属が無く、管理者で、組織にワークスペースが1つも無ければ `admin`。どれにも当たらない人（ワークスペースがある管理者で所属の無い人、閉じたワークスペースにしか所属しない人）は、ロールが null、手順が空。`users` の行が無い人（`actor.userId` が null）も同じ。
  - 管理者がワークスペースを作って自分をリーダーにすると、ロールがリーダーに替わり、リーダーの手順を出す。
- 手順（`key` の並びは次のとおり。先頭の「なる」「入る」は、そのロールで開いた時点で済みなので、いつも `done` を真で返す）:

  | ロール | 手順 | 必須 | 済みの判定 |
  | --- | --- | --- | --- |
  | 一般 | `joined_workspace` | 必須 | 常に済み |
  | 一般 | `prepare_task` | 必須 | 自分が起票したタスク（`tasks.created_by`）が、この組織に1件でもある。削除したものも数える（起票した事実は変わらないため）。自分が登録した接続（`connections.owner_user_id`）が、この組織のワークスペースに1件でもあるときも済み。削除した接続も数える（登録した事実は変わらないため）。接続の画面（#922）は入ったが、最初にやることからの案内は別の Issue で足す |
  | 一般 | `mark_today` | 任意 | 自分が担当する削除していないタスクに `today_on` が入っている |
  | リーダー | `became_leader` | 必須 | 常に済み |
  | リーダー | `invite_members` | 任意 | 自分がリーダーの閉じていないワークスペースのどれかに、承諾待ち（`pending`）の招待があるか、自分のほかに今所属していて、無効でなく、ログインの手段が決まっている（`users.login_subject` が空でない）人がいる（取り消し、辞退された招待は数えない） |
  | リーダー | `first_backlog_task` | 必須 | 同じワークスペースのどれかに、`tray = 'backlog'` で削除していないタスクがある（受信箱とアーカイブは数えない） |
  | リーダー | `start_sprint` | 任意 | 同じワークスペースのどれかに、削除していない `active` か `closed` のスプリントがある（`planned` は数えない） |
  | 管理者 | `became_admin` | 必須 | 常に済み |
  | 管理者 | `create_workspace` | 必須 | 未完（このロールは組織にワークスペースが無い間だけ。作ればロールが変わり、面は消える） |
  | 管理者 | `invite_by_admin` | 任意 | 自分のほかに、無効でなく、ログインの手段が決まっている（`login_subject` が空でない）`users` の行が組織にある。メールアドレスで待っているだけの指名の行は数えない |
  | 管理者 | `register_holiday` | 任意 | `organization_holidays` に行がある |

- 必須の手順がすべて済んだら、ロールを null、手順を空にして返す（任意の手順が未完でも同じ）。
- 複数のワークスペースのリーダーは、手順の済みをワークスペースをまたいで見る（どれか1つで済んでいれば済み）。各手順の `workspace`（次にやる画面の行き先）は、一般は所属する先頭のワークスペース、リーダーは名前順で先頭のリーダーのワークスペース。管理者の手順は組織の手順なので null。
- 件数の上限は設けない。ロールの読み取りの所属は自分の今の所属だけで、手順の文は、どれも「行が1つあるか」を `LIMIT 1` で引く（`DISTINCT` は使わない）。リーダーのバックログやスプリントの文は、リーダーのワークスペースを起点に結合して最初の1行で止まるので、タスクが5万件あっても全件を読まない。
- 出力は `role`（`member`、`leader`、`admin`、null）と `steps`（`key`、`done`、`optional`、`workspace`（ID と名前、または null））。画面の文言は `src/shared/vocabulary.ts` の辞書にある。


## アカウントのプロフィール（#1021）

共通の表 `account_profiles` を追加する。`account_id` は `accounts.id` を参照する主キー（`ON DELETE` は付けず、物理削除はアプリが子から順に行う）。`name` は表示する名前（前後の空白を除いて1〜100字）、`title` は肩書き（空か100字まで）、`created_at` と `updated_at` はUTCのISO日時。プロフィールはログイン手段の名前と分け、OAuthの再ログインで上書きしない。自分のCookieのセッションからだけ読み書きする。組織の中の表と結合せず、同じbatchにも混ぜない。

プロフィール保存後に自分用の組織を既存の操作で作る。途中で失敗してもプロフィールは残り、作成を再試行できる。再読み込み時は保存済みプロフィールと作成済み自分用を読んで再開する。新しく作る組織の最初の管理者には保存した名前を使う。既存組織のユーザー名は変更しない。

追加のみの広げる変更で、既存行の移し替えはない。旧版はこの表を使わず、新しい表がある状態でも動く。

### 導入時の最初のワークスペース

`onboarding-workspace-prepare` は、開いた自分のリーダー所属があれば再利用する。作る場合は `workspaces` のINSERTに同じ組織のワークスペースがまだ無い条件と現在の管理者の条件を付け、初期行はその要求のワークスペースIDが作られた場合だけ、同じbatchで書く。並行要求の片方が先に作った場合は、その開いたリーダー所属を読み直して同じIDを返す。既存があるが利用できる先が無ければ、閉じたものの復活や別のワークスペースの追加をせず409で断る。

## ゲームの表の削除（#1438）

ゲームの仕組みを外した（#1431〜#1435）ので、使わなくなった表と索引を `migrations/0048_drop_game_tables.sql` で消した。縮める変更で、使わなくなった版を出した後の別のマイグレーションで行った。

- 消した表: `xp_grants`（経験値の明細）、`thanks`（感謝）、`epic_party_members`（討伐隊）。索引は表と一緒に消えた。
- 消した索引: `tasks_created_by_open`。経験値の見込みだけが使っていた。外部キーの検査は `tasks_created_by` で足りる。
- 0048 で残した列: `epics.reward_tier`、`canceled_at`、`canceled_by`（CHECK `completed_at IS NULL OR canceled_at IS NULL` と索引 `epics_canceled_by` も）。0048 の時点では本番の版がまだ `reward_tier`（NOT NULL）を書き、クリアで `canceled_*` に NULL を書いていたので残した。#1676 の PR で、アプリは `reward_tier` も `canceled_*` も書かなくし、`reward_tier` を NULL 可にした（0049）。その版を含む Release が本番に出た後、`migrations/0053_drop_epics_unused_columns.sql` で `epics` を作り直し、3列と CHECK、索引を消した（#1776）。
- API の出力から `epics.canceled_at` を外した。`epic-detail` と `backlog-tree` は返さない（前の版の画面のために `null` で返していたものをやめた）。
- 残したもの: `notifications.kind` の CHECK にある `party_assigned`、`reward_changed`、`thanked`。変えるには `notifications` の作り直しが要り、コードからは書かない。
- 前に書いた `change_logs` の行（`party_member`、`thanks`）は消さない（`change_logs` の節）。
- 組織を消す手順（`scripts/purge-organization-sql.ts`）から、3表の文を外した。
