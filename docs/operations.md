# 運用の手順書

本番を用意し、出し、戻す手順。決めた理由は `docs/development.md` の「CD」と「Cloudflare のアカウントとドメイン」にある。

自動のデプロイは Workers Builds だけが行う。この文書の手で行う操作（用意、手での rollback、DB の復元、解約した組織のデータを消すこと）は人が手元で行い、Claude のセッションは実行しない。

## 用意

### 手元の準備

手で wrangler を動かす操作（D1 を作る、rollback、DB の復元、triggers の当て直し）の前に行う。

1. `pnpm install` を済ませ、リポジトリのルートで実行する。wrangler はルートの `wrangler.jsonc` を読む
   ワークツリーで準備する場合は、[ワークツリーで作業する](development.md#ワークツリーで作業する) に従い、先に pnpm の保存先を確認する。
2. `pnpm exec wrangler login` でログインする
3. `pnpm exec wrangler whoami` で、ucan-lab のアカウント（`71293a3c23974c311b4c82b3f977049b`）を選んでいることを確かめる。複数のアカウントを持っていると、別のアカウントに作ったり戻したりする

### Cloudflare のアカウント

- ucan-lab 用のアカウントは Workers Paid（2026-10-25 にした）。Workers & Pages の「Workers plans」で変える
- `workers.dev` のサブドメインは `ucan-lab`。本番の Worker の名前は `banmen` で、URL は `https://banmen.ucan-lab.workers.dev/`（#1423 で `scrum-guild` から移した。旧 URL は下の「旧 URL の転送」）。本番の D1 は `banmen`、R2 のバケットは `banmen-attachments`（#1518 で `scrum-guild`、`scrum-guild-attachments` から作り直して切り替えた。2026-11-23 はデータを写さずに空で切り替え、旧 D1 と旧バケットは消した。下の「本番の D1 と R2 を banmen に移す」）。Workers & Pages の Account details の Subdomain で変えられるが、変えるとアカウントのすべての Worker の URL が変わるので触らない
- 請求の通知: 予算 $10（自動で作られていたもの）と、使用量の通知（Workers のリクエスト 500万、CPU 時間 1,500万 ms、D1 の書き込み 2,500万行）。届け先はアカウントのメール
- Zero Trust は無料の枠で有効にしてある。チーム名は `ucan-lab`、ログインの手段にワンタイム PIN を足した。使うのは見本の Worker の Access（`docs/development.md` の「見本の Worker」）

### D1

1. ダッシュボードの D1 の「Create Database」か、手元の `wrangler d1 create banmen` で、本番の D1 を作る。置き場所は自動（作った人に近い地域）のまま。今の D1 `banmen` は 2026-11-24 に作った（#1518）
2. D1 の ID を `wrangler.jsonc` の `d1_databases` の `database_id` に入れ、PR で `main` に入れる
3. マイグレーションは手で当てない。次のデプロイが `migrations/` の全部を当てる

### R2

未添付のファイルの掃除（#746）は毎時0分に動く。`cleanup-attachments` のログで、消した行の数（`deleted`）、削除の文の回数（`rounds`）、積み残しがありうるか（`limited`）、全組織を見終えたか（`complete`）を確かめる。R2 の削除が失敗した場合は件数（`count`）だけを記録し、行の無いファイルは下の「解約した組織のデータを消す」で回収する。
掃除の進捗を持つ内部オブジェクト `system/cleanup-attachments-cursor` は顧客の添付ではなく、組織の削除の対象にしない。本文は最後に処理した組織の ID（全走査済みなら空）だけで、無くなった場合は次回先頭から走査し直す。読むことや保存ができないと cron は失敗する。並行した cron が進捗を戻しても、再走査で付く先のある添付を消さない。

取り込み定期同期の `system/sync-imports-cursor` も、組織の容量や削除対象に含めない。巡回の開始時刻と最後に処理した位置を保存し、一巡したら位置を空にする。

添付ファイルの中身を置く本番のバケットは、人がダッシュボードで用意する。R2 binding を含む版のマージはバケットを作った後で、バケットが無いままマージすると Workers Builds のデプロイが失敗する。

本番のバケット `banmen-attachments` は 2026-11-24 に作った（#1518）。作り直すときの手順:

1. Cloudflare のダッシュボードで ucan-lab のアカウントを選び、R2 Object Storage の Overview →「Create bucket」を開く。R2 を有効にしていないアカウントでは、先に有効にする（支払い方法の登録を求められる）
2. バケット名を `banmen-attachments` にし、地域（Location）は自動（Automatic、地域の指定なし）のまま作る（[地域の選び方](https://developers.cloudflare.com/r2/reference/data-location/)）
3. 公開アクセスは有効にしない。Settings の Public Development URL（`r2.dev`）は無効のままにし、Custom Domains もつながない。添付ファイルは Worker が権限を確かめて返す（[公開アクセスの設定](https://developers.cloudflare.com/r2/buckets/public-buckets/)）
4. バケットができたことと名前を確かめてから、`wrangler.jsonc` の `r2_buckets` に binding `ATTACHMENTS` とバケット名 `banmen-attachments` を含む版をマージする。binding はデプロイが設定するので、ダッシュボードで Worker に足す必要はない

人の端末の `pnpm exec wrangler r2 bucket create banmen-attachments` でも作れる。続けて「設定に binding を足すか」を聞かれたら断る（足すと、打ったディレクトリの `wrangler.jsonc` を書き換え、別名の binding が増える）。「手元の dev を本番のバケットにつなぐか」も断る。

ビルド用のトークン（下の「API トークン」）には R2 の権限を足さない。wrangler 4.153.0 と 4.162.0 は、デプロイのときに binding のバケットがあるかを R2 の API で確かめるが、403 で断られたら確かめを飛ばしてデプロイを続ける（`collectPendingResources` が 403 を受け流す）。最初のデプロイか、wrangler を上げた後のデプロイが R2 の権限で落ちたら、`Workers R2 Storage: Read` だけを足し、Edit は足さない（`package.json` は `^4.162.0` なので、版が上がるとこの挙動が変わりうる）。Read を足したトークンは、REST API で全組織の添付ファイルを読める権限として扱う。Edit を持たせると、書き換えと削除までできる。もっとも、トークンは Workers Scripts: Edit を持ち、`ATTACHMENTS` の binding を持つ Worker を上げられるので、R2 の権限を絞っても、乗っ取られた依存への守りは限られる。

手元の `wrangler dev` と vitest の Workers の実行環境は R2 を模擬する。本番のバケットには触らず、手元用のバケットを Cloudflare に作る必要はない。

#### フィードバックの消える期間（ライフサイクルの規則）

フィードバックの画像と `meta.json` は、同じバケットの `feedback/` の下に置き、R2 のライフサイクルの規則で 180 日後に消す（`docs/data-model.md` の「データベースの分け方」）。アプリは消さないので、フィードバックの送信を含む版を出す前に、人が規則を入れる。

1. Cloudflare のダッシュボードで R2 Object Storage → `banmen-attachments` → Settings → Object lifecycle rules →「Add rule」を開く
2. 名前を `feedback-180d`、対象を接頭辞（Prefix）`feedback/` にする。接頭辞を空にしない（空だとバケットのすべて、つまり全組織の添付ファイルとプロフィール画像が消える）
3. 「Delete objects」を、アップロードから 180 日（Age 180 days）にして保存する。ほかの操作（Abort multipart、Storage class の移し替え）は足さない
4. 一覧に `feedback-180d` が接頭辞 `feedback/` で出ることを見る

人の端末の `pnpm exec wrangler r2 bucket lifecycle add banmen-attachments feedback-180d feedback/ --expire-days 180` でも入れられる。対話のある端末で、`-y` を付けずに打つ。接頭辞を省くと「すべての接頭辞に当てるか」の確認が出るので No と答える（対話の無い実行と `-y` では確認無しでバケット全体の規則になる）。入れた後は `pnpm exec wrangler r2 bucket lifecycle list banmen-attachments` で、接頭辞が `feedback/` の規則があり、接頭辞が無くオブジェクトを消す規則が無いことを確かめる（R2 が既定で持つ、途中で止まったマルチパートを片付ける規則は残してよい）。規則は消すまで続き、バケットを作り直したら入れ直す。規則が無くても送信は動くが、画像と URL が消えずに残り、プライバシーポリシーの「消す時期」と食い違う。

### 容量警告と通知の定期処理

毎分の処理は、組織の通知済み・配信待ち・容量確認待ちの印を持つ組織だけを集計し、80%未満への復帰と通知の再試行を行う。保存応答は集計・配信を待たず、印の登録後に集計・配信が失敗したときは `attachment_quota_check_pending_at` または `attachment_quota_warning_pending_at` が残る。通常の `organization` の読み取りでは容量を集計せず、管理画面の節が `include_storage: true` を明示したときだけ読む。

保存後の集計は同じ isolate・組織で実行中なら印を共有し、後続リクエストは元の Promise を待たずに返す。追随は1回まで。開始から30秒を超えた実行中の印は、次の保存で置き換える。旧処理を強制終了しないため、生きていれば置換後の処理と並走しうる。その後の変更待ちはcronへ渡す。容量値・権限はキャッシュせず、isolate 間の合流や連続要求の回数上限は保証しない。添付の事前確認は印がある組織に加え、上限が最大添付サイズ50MiBの5倍以下の組織でも常に行う。80%未満でも1添付が残量を超えうるためで、cronが変更待ちを消した後も本文・R2前に拒否できる。拒否後の印だけの登録は、すでに変更待ちなら共通行・世代を更新しない。

1回の容量確認は10組織、1組織5バッチ（各50人を1文）まで。通知済みだけの組織も80%未満への復帰を調べるため同じ巡回に含む。jobは毎分動くが、各組織の再試行が毎分とは限らず、対象N組織なら通常は約ceil(N/10)分（末尾の空巡回を含む場合はさらに1分）かかる。時間予算・失敗でさらに遅れる。既読90日超の通知の掃除は別に全組織を10件ずつ確認する。停止した組織は対象外。`job: "attachment-quota-warning"` の失敗ログと、`reason: "容量の変更待ちの記録または通知処理に失敗した"` のログを調べ、次の回で印と未配信の人が減ることを確かめる。変更待ちの初回登録が失敗すると defer で1回再試行するが、その登録も失敗した場合や、保存後から印の登録までに isolate の破棄・タイムアウト等で処理が中断した場合は、未登録のままとなる。保存自体は取り消さず、ログの例外名と共通 DB の障害を調べる。本文・受取人・資格情報はログに出さない。

R2 の `system/attachment-quota-warning-cursor` と `system/notification-cleanup-cursor` は各処理の続きの組織 ID を持つ内部オブジェクトで、添付ではない。組織の容量や削除対象には含めない。末尾まで処理すると空に戻り、次の回は先頭から始める。詳細は `docs/data-model.md` の `notifications`。

### Workers Builds の接続

Workers & Pages の「Create application」→「Continue with GitHub」で、リポジトリ `banmen-dev/app` を選び、Project name を `scrum-guild`（`wrangler.jsonc` の `name` と同じ）にして作る。Worker が既にあるときは、その Worker の Settings の Builds でつなぐ。GitHub の Cloudflare のアプリには、このリポジトリと紹介サイトのリポジトリ `banmen-dev/website` だけを許可する。紹介サイトの Worker `scrum-guild-website` の Builds の設定は、`banmen-dev/website` の README の「デプロイ」に書く。

2026-11-03 に個人所有の `ucan-lab/scrum-guild` から Organization の `scrum-guild-dev/app` へ移管した。移管後は、GitHub の新しい Organization で Cloudflare のアプリの許可と、既存の本番・見本の両 Worker の Builds の接続先を確認する。Worker、D1、R2、公開 URL は移管で作り直さない。GitHub のリポジトリの移管だけで Builds の再接続が済んだとは扱わない。Cloudflare 側の GitHub 接続フローから新しい Organization を認可する。GitHub の App のページから直接インストールしただけでは、Cloudflare の接続先として登録されない場合がある。

同日に、Cloudflare Workers and Pages の GitHub App を `scrum-guild-dev/app` の1件だけに許可した。
本番 Worker は旧接続を切り、新しい Organization の接続を保存した。接続するときだけ「Disable builds」を有効にして初回のビルドを起こさず、保存後に通常の有効状態へ戻した。
ビルド・デプロイのコマンド、ルート、既存の API トークン、キャッシュ、プレビュー無効、監視パスを復元して保存し、再読み込みで確認した。
見本の Worker も移管先のリポジトリを参照し、Git 連携のエラーが無いことと、既存のコマンド・監視パス・トークンの選択が維持されていることを確認した。
本番の `/api/health` は `status: ok`、`database: ok`、版 `0ffa585f7e3ea2e1d0d10357227e1dfc3ea85f92` のまま。再接続後の実際のビルドは、次の `main` への反映で確認する。

#1165 で、本番の Worker の Builds のブランチを `main` から `production` に替え、版をコミットの SHA から Release のタグ（`vX.Y.Z`）に替える（下の「出し方」）。`production` を進めるのは Release のワークフローだけ（`docs/development.md` の「リリース」）。替えるときは「Disable builds」を挟み、ブランチ、ビルドのコマンド、build watch paths を下の表の値にしてから有効に戻す。替えるのは、次の2つの Ruleset が入っていることを確かめた後。

- `refs/tags/v*` の作成・更新・削除を管理者に絞る（#1164 の申し送り。Environment `release` が縛るのはジョブの ref だけで、タグを作れる人は Release のワークフローの YAML を差し替えられるため）
- `refs/heads/production` の更新を Release の GitHub App だけに許し（bypass をその App だけにする）、削除と force push を禁じる。Workers Builds は `production` のコミットの中のスクリプト（`scripts/release-version.ts`、`scripts/deploy.ts`）でビルドとデプロイをするので、デプロイのスクリプトのタグの検査は手違いを止める踏み線にすぎず、`production` を直に動かせる人は Release を経ないコードや古い版を本番に出せるため

切り替えは「ダッシュボードの切り替え → #1165 の PR のマージ → `production` を作る → v0.1.0 の publish」の順にする。先にマージすると、`main` を見たままの Workers Builds がタグの無い HEAD でビルドを始め、本番に触らずに失敗するビルドが残るため。

`production` は、最初の1回だけ人が作る。Release のワークフロー（`scripts/release-production.ts`）は、今ある `production` をタグのコミットへ fast-forward するだけで、ブランチを作らない。無いまま publish すると「origin/production を引けない。先に人が production ブランチを作る」で止まり、本番は前の版のまま（2026-11-12 の v0.1.0 の最初の publish がこれで止まった）。

1. 出すタグのコミットの祖先で、`v*` のタグの付いていない `main` のコミットを選ぶ。ふつうはタグのコミットの1つ前（`<タグのコミット>^`）。タグのコミットそのものでは作らない。判定が「production は既に v0.1.0 を指している」で断り、ワークフローが進めないため
2. GitHub の Branches の「New branch」で、名前を `production`、元を選んだコミットにして作る。手元からなら `git push origin <選んだコミット>:refs/heads/production`。`production` の Ruleset が作成も App だけに絞っていて断られたら、作る間だけ管理者を bypass に入れ、作った後に外す
3. 作った push で Workers Builds がビルドを始める。そのコミットにはタグが無いので、ビルドのコマンドが版を決められずに止まり、本番に触らない。失敗したビルドが1件残るが、そのままでよい
4. 既に publish して止まった実行があれば、Actions の Release の実行で「Re-run jobs」を押す。同じ publish のイベントで判定し直し、`production` をタグのコミットへ進める。まだ publish していなければ、下の「出し方」のとおり publish する

| 項目 | 値 |
| --- | --- |
| ブランチ | `production` |
| ビルドのコマンド | `APP_VERSION=$(node scripts/release-version.ts) && export APP_VERSION && pnpm build` |
| デプロイのコマンド | `node scripts/deploy-production.ts` |
| ルートのディレクトリ（Path） | `/`（リポジトリのルート） |
| preview builds（Enable Preview builds） | 無効 |
| build watch paths | Include は `*`。Exclude は空（文書だけの Release でもビルドを走らせ、本番の版をタグに進めるため） |
| API トークン | 下の「API トークン」 |

- Node の版は `.node-version`、pnpm の版は `package.json` の `packageManager` から入る（2026-10-25 に確かめた）
- デプロイのスクリプトは、Workers Builds が入れる `WORKERS_CI=1` が無いか、HEAD を指す `vX.Y.Z` のタグが無いか、`git rev-parse HEAD` でコミットの SHA を取れないと、本番に触らずに止まる。`WORKERS_CI=1` と `git rev-parse HEAD` がデプロイのコマンドで使えることを、2026-10-25 のビルド `ab64e8c1` で確かめた
- 版は `scripts/release-version.ts` が、HEAD を指す `vX.Y.Z` のタグから決める（複数あれば最大の版、形の違うタグは無視）。checkout にタグが無ければ `git fetch --tags origin` で取ってから読み直す。ビルドのコマンドとデプロイのスクリプトが同じ関数を使う。Workers Builds の checkout でタグを読めるか（そのまま読めるか、`fetch` が要るか）は、#1165 の時点で確かめていない（人が決めた）。v0.1.0 の最初のビルドのログで確かめる。どちらでも読めずにビルドが止まったときは、本番は前の版のまま。Builds を「Disable builds」を挟んでブランチ `main`、ビルドのコマンド `APP_VERSION=$(git rev-parse HEAD) && export APP_VERSION && pnpm build` に戻すかを相談する（戻すなら、デプロイのスクリプトも SHA を受ける版に戻す PR が要る）
- 同じコミットを指す `vX.Y.Z` のタグが複数あると、最大の版が本番の版になる。publish したタグより大きいタグ（プレリリースで打ったものを含む）が同じコミットにあると、版がそちらに化けるので、正式な版は前に打ったどのタグより大きい番号で publish する
- Create application で作ると、Cloudflare が Worker を作るときに初期の版を出す。最初のデプロイは「戻し先無し」にならず、この版を戻し先として控える（2026-10-25 は `56208d33`）。初期の版はこのリポジトリのコードではない
- 作った直後に `main` のビルドが1回走る。この初回のビルドは手で動かしたビルドの扱いになる
- ビルドのコマンドは、版を決められなければビルドを始めない。`APP_VERSION=$(...) pnpm build` の1行ではコマンドの失敗が無視され、画面の版が `dev` のまま出るため
- 版に `WORKERS_CI_COMMIT_SHA` は使わない。接続した直後の初回のビルドで、コミットの SHA ではなくブランチ名（`main`）が入っていた

### API トークン

Workers Builds のビルドでは、devDependencies のコードがトークンのある環境で動く。依存が1つ乗っ取られるとトークンが外へ出るので、権限はデプロイに要るものだけにする。

Workers Builds が使えるのは、Builds が自分で作ったトークンだけ。「My Profile」で自分で作ったユーザーのトークンも、「Account API tokens」で作ったアカウントのトークンも、Builds の「API token」の選択肢に出なかった（2026-10-25、2026-10-23）。Builds は値を持っていないトークンを使えないため。権限は、Builds が作ったトークンを編集して絞る。

本番のトークンは `scrum-guild build token`（接続のときに Builds が作った）。2026-10-25 に次の5つへ絞り、デプロイ（rollback の戻し先を控える、版を上げる、煙のテスト）が通ることを Retry build で確かめた。

| 範囲 | 権限 |
| --- | --- |
| Account（ucan-lab のアカウントだけ） | Workers Scripts: Edit、D1: Edit、Account Settings: Read |
| User | User Details: Read、Memberships: Read |

- 紹介サイトの Worker `scrum-guild-website` は、このトークンを使わず、専用の `scrum-guild-website build token` を使う。権限は Workers Scripts: Edit、Account Settings: Read、User Details: Read、Memberships: Read の4つで、D1 の権限を持たない。2026-11-07 に Retry build でデプロイが通ることを確かめた。Workers Scripts: Edit はアカウントの全 Worker に効くので、紹介サイトの依存が乗っ取られると、本番の Worker のコードは差し替えられる
- 作られたときは、Workers AI、Queues、Containers、Secrets Store、R2、KV、AI Gateway などの編集と、全アカウントの全ゾーンの Email Routing Rules、Workers Routes、SSL and Certificates の編集まで、30 の権限を持っていた
- マイグレーション（`d1 time-travel info`、`d1 migrations apply`）は D1: Edit で動く見込みで、最初のマイグレーションのデプロイで確かめる
- 機能を足して権限が要るようになったら（Queues など）、そのときに足す。R2 の添付ファイルは権限を足さずにデプロイする見込みで、扱いは上の「R2」

権限を変える手順:

1. 右上のユーザーのメニューの「My Profile」→「API Tokens」で、`scrum-guild build token` の「⋯」→「Edit」を開く
2. 権限を足すか外し、「Continue to summary」→「Update token」で保存する。トークンの値は変わらないので、Builds の設定は触らない
3. Worker の「Deployments」で最新のビルドの「Retry build」を押し、デプロイが通ることを確かめる。権限が足りないときの止まり方は、本番に触る前の失敗

編集の画面では、名前の出ない権限の行（`Select...` と出る）がある。本番のトークンの `User` の `Select...` の行は Memberships: Read なので消さない。行の中身は「View summary」で確かめる。

### シークレット

Worker のシークレットは、ダッシュボードの Worker の Settings → Variables and Secrets か `wrangler secret put` で入れる。ダッシュボードでは Type を `Secret` にする。`Variable` で入れると、Workers Builds の次のデプロイで、`wrangler.jsonc` の `vars` に無い名前として消える。`CONNECTION_CREDENTIAL_KEYS` が消えると `/api/health` は 503 になる。他のシークレットは health では検査せず、運用者がいない状態になるか、GitHub のログインが「いまログインを受け付けられません」になる。気づいたら `Secret` として入れ直す。どちらで入れても、保存するとその場で新しい版が本番に出る。Workers Builds を通らないため煙のテストと自動の切り戻しは走らない。鍵を直した後は `/api/health` を読み、HTTP 200 と `status: "ok"`、`database: "ok"`、`credentialKeys: "ok"` を確かめる。値は git に入れず、手元の開発用の値は、本体の作業コピーで `.dev.vars.example` を `.dev.vars` に写して入れる。ワークツリーの `.dev.vars` は本体へのリンクなので、そこで写すと本体の値を上書きする（`docs/development.md` の「ワークツリーで作業する」）。

| 名前 | 中身 |
| --- | --- |
| `OPERATOR_LOGIN_IDS` | 運用者のログインの ID の一覧。`github:<数字>` か `google:<数字>` を、空白を含めずカンマで区切る（例 `github:12345,google:67890`）。GitHub の数字はユーザー ID（ユーザー名ではない。`gh api user --jq .id` で分かる）、Google の数字は `sub`（調べ方は下の「運用者の Google の `sub` の調べ方」） |
| `GITHUB_CLIENT_ID` | GitHub のログインの OAuth App のクライアント ID（下の「GitHub OAuth App」） |
| `GITHUB_CLIENT_SECRET` | 同じ OAuth App のクライアントシークレット |
| `GOOGLE_CLIENT_ID` | Google のログインの OAuth クライアントのクライアント ID（下の「Google の OAuth クライアント」） |
| `GOOGLE_CLIENT_SECRET` | 同じ OAuth クライアントのクライアントシークレット |
| `CONNECTION_CREDENTIAL_KEYS` | 接続の認証情報を暗号化する鍵（下の「接続の認証情報の鍵」） |
| `FEEDBACK_GITHUB_APP_ID` | フィードバックを起票する GitHub App の App ID（下の「フィードバックの GitHub App」） |
| `FEEDBACK_GITHUB_PRIVATE_KEY` | 同じ App の秘密鍵を PKCS#8 の PEM に直したもの（改行を含めた全体） |
| `FEEDBACK_GITHUB_INSTALLATION_ID` | 同じ App を banmen-dev/app に入れたときのインストールの ID |
| `STRIPE_SECRET_KEY` | Stripe の API のキー（下の「Stripe」）。請求を始めるまで入れない。テストモードのキー（`sk_test_`）だけを手元とプレビューに入れる |
| `STRIPE_WEBHOOK_SECRET` | Stripe の webhook の署名のシークレット（`whsec_`。下の「Stripe」） |

`GITHUB_CLIENT_ID` と `GITHUB_CLIENT_SECRET` の決まり。

- どちらかが未設定か空だと、ログインの画面の GitHub のボタンは「いまログインを受け付けられません」に戻る。API は動き続け、`/api/health` は 200 のまま。Workers Logs にはログインの開始のログ（`route: "auth"`、`step: "start"`、`outcome: "unavailable"`）が出る
- 初めてのデプロイの前に、本番の OAuth App を作ってシークレットに入れる。入れずに出しても、ほかの機能は動くが、誰もログインできない
- クライアントシークレットを入れ替えるときは、OAuth App で新しいシークレットを作ってシークレットを書き換え、動くことを確かめてから古いシークレットを OAuth App で消す。書き換えの間は、ログインの途中の人が1度失敗することがある

`GOOGLE_CLIENT_ID` と `GOOGLE_CLIENT_SECRET` も同じ決まり。どちらかが未設定か空だと、ログインの画面の Google のボタンだけが「いまログインを受け付けられません」に戻り、GitHub のログインは動き続ける。Workers Logs にはログインの開始のログ（`provider: "google"`、`step: "start"`、`outcome: "unavailable"`）が出る。

`OPERATOR_LOGIN_IDS` の決まり。

- 空の項目、形に合わない項目、前後の空白、大文字の手段名が1つでもあると、`/api/health` を含むすべての API が 500 の `internal` を返す。運用者でない人に運用者の権限を渡さないよう、一覧を部分的に読まずに止める。ログ（Workers Logs）に項目の位置（`invalidPositions`）だけが出て、値は出ない
- 未設定は「運用者がいない」として扱う。設定してあって空の文字列にすると、500 になる
- 最初の運用者は、初めてログインする前に自分の ID をこの一覧に入れる（形と調べ方は上の表）。組織も招待も無い本番では、運用者でない人は GitHub の認可を通っても `/login?error=denied` に戻る（Workers Logs には `step: "callback"`、`outcome: "denied"` が出る）。アカウントを持たない人は、ログインの画面のボタンからは同じ `denied` に戻る（会員登録の画面 `/signup` からなら、アカウントを作ってログインできる）。すでにアカウントがある会員は、一覧が未設定のままでも自分の組織を作って入れる（運用者の画面と、運用者が作る組織の管理者の指名は使えない）
- シークレットを入れるか変えたら、すぐに `https://banmen.ucan-lab.workers.dev/api/health` を開き、200 で版が返ることを確かめる。500 なら、直前の変更を直す
- 運用者を外したら、一覧を変えた版より前の版へ rollback しない。rollback はシークレットも戻し先の版の値に戻すので、外した運用者が戻る（下の「戻るもの、戻らないもの」）
- 運用者を外しても、その人のアカウントとセッションは消えない。入れる組織が無ければ、ログインでき、組織の選択の画面に「入れる組織がありません」が出るだけで、運用の画面には入れなくなる

### GitHub OAuth App

ログインは共通の1つの GitHub OAuth App で行う（`docs/development.md` の「GitHub のログインと取り込み」）。本番用と開発用を別に作る。スコープは `read:user` だけで、アプリがログインのたびに求める。OAuth App の側に設定する項目ではない。

1. GitHub の Settings → Developer settings → OAuth Apps → New OAuth App を開く。本番は運用者の GitHub アカウントか、組織の下に作る
2. 値を入れる。Device Flow は有効にしない。Expire user access tokens は既定のままでよい（アプリはトークンを読んだ直後に取り消す）

   | 項目 | 本番 | 開発用 |
   | --- | --- | --- |
   | Application name | Banmen | Banmen (dev) |
   | Homepage URL | `https://banmen.ucan-lab.workers.dev` | `http://localhost:5173` |
   | Redirect URI | `https://banmen.ucan-lab.workers.dev/api/auth/github/callback` | `http://localhost:5173/api/auth/github/callback` |

3. 作った OAuth App の「Client ID」を控え、「Generate a new client secret」で作ったシークレットを控える。シークレットは作った直後にしか見えない
4. 本番は `wrangler secret put GITHUB_CLIENT_ID` と `wrangler secret put GITHUB_CLIENT_SECRET`（か、ダッシュボードの Worker の Settings → Variables and Secrets）で入れる。開発用は、本体の作業コピーで `.dev.vars.example` を `.dev.vars` に写して `GITHUB_CLIENT_ID` と `GITHUB_CLIENT_SECRET` に入れる（ワークツリーの `.dev.vars` は本体へのリンクなので、直すのは本体の側。`docs/development.md` の「ワークツリーで作業する」）。本番で初めて入れるときは `OPERATOR_LOGIN_IDS` にも自分の ID を入れ、入れないと次の手順のログインは `/login?error=denied` で終わる（上の「シークレット」の `OPERATOR_LOGIN_IDS` の決まり）
5. 入れたら、本番は `https://banmen.ucan-lab.workers.dev/api/health` を開き、200 が返ることを確かめる。ログインの画面から GitHub のボタンを押し、GitHub の同意画面に戻り先の URL の不一致（`redirect_uri` の誤り）が出ないことを見る

決まり。

- 戻り先の URL は、アプリが開始のときに渡す `redirect_uri`（`PUBLIC_ORIGIN` に `/api/auth/github/callback` を足した値）と、OAuth App に登録した Redirect URI のどれかが合う必要がある。独自ドメインへ移すときは、OAuth App の Homepage URL と Redirect URI も直す（上の「ドメインへ移す」）
- 開発用の戻り先は、`pnpm dev` の画面の URL（`http://localhost:5173`。ワークツリーのポートは名前からずれるので、本物のログインはワークツリーの `.dev-port-offset` に 0 を書いて確かめる。`docs/development.md` の「ポート」）。`DEV_PORT_OFFSET` で明示してポートをずらして確かめるときは、OAuth App の「Add redirect URI」で、そのポートの戻り先（例 `http://localhost:5183/api/auth/github/callback`）を足す（10個まで登録できる）
- 開発用の OAuth App で確かめるのは、本物のログインとログアウトだけ。e2e は seed のセッションの Cookie で通し、OAuth App の値を渡さない（`docs/development.md` の「開発とテストでのログイン」）
- シークレットは git、ログ、Issue、PR に書かない。漏れたと分かったら、OAuth App でシークレットを作り直して入れ替える

### フィードバックの GitHub App

画面のフィードバック（`docs/requirements.md` の「機能」の「フィードバック」）は、GitHub App のインストールのトークンで banmen-dev/app に Issue を立てる。ログインの OAuth App とは別に作る。個人のトークン（PAT）は使わない。PAT で立てた Issue は作者が身内になり、開発のセッションが利用者の文を身内の指示として読みうるため（`docs/development.md` の「Issue の運用」の `feedback`）。

1. GitHub の banmen-dev の Settings → Developer settings → GitHub Apps → New GitHub App を開く（Organization の下に作る。個人のアカウントの下に作らない）
2. 値を入れる

   | 項目 | 値 |
   | --- | --- |
   | GitHub App name | Banmen Feedback |
   | Homepage URL | `https://banmen.ucan-lab.workers.dev` |
   | 「Identifying and authorizing users」の redirect URI（「Add redirect URI」で足す欄）、「Post installation」の Setup URL | 空（redirect URI は足さない） |
   | Webhook | Active を外す（受けない） |
   | Repository permissions | Issues: Read and write だけ。Metadata: Read-only は GitHub が必ず付ける。ほかは No access |
   | Organization permissions、Account permissions | すべて No access |
   | Where can this GitHub App be installed? | Only on this account |

3. 作った App の「App ID」を控える（Client ID ではない）
4. App の設定の左のメニュー「Credentials」→「Key pairs」のタブ →「New key」で鍵（`.pem`）を落とす（URL は `https://github.com/organizations/banmen-dev/settings/apps/<App のスラッグ>/key_pairs`）。クラウドに同期されない場所に置く。GitHub が出す鍵は PKCS#1（`-----BEGIN RSA PRIVATE KEY-----`）で、Workers の Web Crypto は読めないので、次の手順 6 で PKCS#8 に直しながら入れる。直した鍵をファイルに書かない

5. App の Install App → banmen-dev の「Install」を開き、「Only select repositories」で banmen-dev/app だけを選ぶ。入れた後の URL `https://github.com/organizations/banmen-dev/settings/installations/<数字>` の数字がインストールの ID
6. 本番は `wrangler secret put FEEDBACK_GITHUB_APP_ID` と `wrangler secret put FEEDBACK_GITHUB_INSTALLATION_ID` で入れ、鍵は PKCS#8 に直したものを中間のファイルを作らずに流し込む。入れた後に、落とした `.pem` を消す

   ```bash
   ( key="$(openssl pkcs8 -topk8 -nocrypt -in banmen-feedback.<日付>.private-key.pem)" && [ -n "$key" ] && printf '%s\n' "$key" | pnpm exec wrangler secret put FEEDBACK_GITHUB_PRIVATE_KEY )
   ```

   変換が失敗するか空のときは流し込まない（パイプで直につなぐと、`openssl` が失敗しても `wrangler` が空の値で上書きする）。括弧のサブシェルで、鍵を端末のセッションの変数に残さない。ダッシュボードの一覧は値が空でも名前を出すので、入れたかの確かめにならない。入れた後の確かめは、下の「送信を含む版を出す前に」の手順 3 で実際に送れることだけ。上のコマンドで入れる（ダッシュボードで入れると、平文の鍵が画面とクリップボードを通る）。やむを得ずダッシュボード（Worker の Settings → Variables and Secrets、Type は `Secret`）で入れるときは、`openssl pkcs8 -topk8 -nocrypt -in <落とした.pem>` を端末に出し（ファイルに書かない）、先頭が `-----BEGIN PRIVATE KEY-----` の改行を含めた全体を貼る
7. GitHub の banmen-dev/app に `feedback` のラベルがあることを確かめる（`gh api repos/banmen-dev/app/labels/feedback`。2026-11-24 に作った）。無いときの GitHub の振る舞い（作るか、黙って落とすか）に頼らないよう、ラベルは先に作っておき、消さない

決まり。

- 3つのどれかが未設定か空だと（鍵が PKCS#8 の PEM でない、GitHub が出したままの PKCS#1 のとき、改行が文字の `\n` のまま1行で入ったときも同じ）、フィードバックの送信は断る。ほかの機能は動き、`/api/health` は 200 のまま。Workers Logs には `reason` が「フィードバックの GitHub App の設定が使えない」の行が出て、`problems` に、使えないシークレットの名前と理由（無い、文字列でない、前後に空白か改行がある、10進の数字だけでない、PKCS#1、暗号化された鍵、改行が文字の `\n` のまま、PKCS#8 の PEM でない）が並ぶ。値は出ない
- 送ると「受け付けられませんでした」と出るときは、その時刻の Workers Logs の行で原因の候補を絞る

  | ログの行 | まず疑うもの |
  | --- | --- |
  | 「フィードバックの GitHub App の設定が使えない」 | `problems` に名前の挙がったシークレット。手順 6 で入れ直す |
  | 「フィードバックの GitHub App の鍵を読めなかった」「JWT に署名できなかった」 | `FEEDBACK_GITHUB_PRIVATE_KEY` の中身（囲みは PKCS#8 でも、本文が鍵でない）。手順 6 で入れ直す |
  | 「GitHub のトークンの API が 401 を返した」 | App ID と鍵の組。App の側で鍵を消したときも同じ |
  | 「GitHub のトークンの API が 404 を返した」か「422 を返した」 | インストールの ID、App が banmen-dev/app に入っているか（手順 5） |
  | 「GitHub の Issue の API が 403 を返した」か「404 を返した」 | App の権限（Issues: Read and write）。403 は GitHub のレート制限でも出る |
  | 「GitHub のトークンの API に届かなかった」「GitHub の Issue の API に届かなかった」 | Worker から GitHub への通信。続くなら GitHub の障害を見る |
  | `reason` が「フィードバックの R2 に置けなかった」 | R2 のバケット `banmen-attachments` の binding と障害 |
- 開発用とプレビューには入れない。手元の確かめは GitHub への通信を模擬する（プレビューの決まり「外部連携の本番の秘密は入れない」と同じ）
- 鍵を入れ替えるときは、App で新しい鍵を作り、PKCS#8 に直して `FEEDBACK_GITHUB_PRIVATE_KEY` を書き換え、送信が動くことを確かめてから古い鍵を App で消す
- 鍵は git、ログ、Issue、PR に書かない。漏れたと分かったら、App で鍵を消して作り直す。漏れた鍵でできるのは、Issue を立てることだけではない。Issues の書き込みは、banmen-dev/app のすべての Issue とコメントの題と本文の書き換え、閉じる、ラベル（PR の `needs-human` を含む）の付け外しに及ぶ。セッションは Issue とコメントの信頼を作者で決めるので、身内の Issue の本文を書き換えると、開発のセッションに指示を仕込める。漏れていた疑いがあれば、鍵を作り直した後に、その間に App の bot が行ったことを洗い出し、戻す。見るのは、ラベルそのものの削除と改名（`needs-human` を消すか改名すると、人が読むはずの PR が人に聞かずにマージされうる。ラベルの削除は PR ごとの timeline に出ないことがあるので、ラベルの一覧に `needs-human`、`feedback`、`status:` で始まるもの、`ai-review` が今の名前であるかを見て、開いている PR の `label` のジョブを走らせ直して `needs-human` を付け直す）、Issue と PR のアサイン、マイルストーン、ロック、Issue と PR の題と本文、Issue と PR の会話のコメント（AI レビューのまとめを含む）の編集の履歴、timeline の `renamed`、`labeled`、`unlabeled`（特に PR の `needs-human` と `ai-review`）、`closed`、`reopened`、サブ Issue と依存関係の付け外し。コメントと Issue の削除は timeline に残らないので、banmen-dev の Organization の audit log（Settings → Audit log、`actor:` に App の bot）も見る
- App の権限を足さない。足すと、漏れたときに書けるものが増え、インストールの承認も要る
- 画像、URL、アカウントの ID は R2 の `feedback/` に置き、上の「R2」のライフサイクルの規則で消す。公開の Issue には載せない
- 運用者は、Issue の本文の閲覧の口のリンク（`<公開の URL>/operator/feedback/<ID>`）を、運用者のアカウントでログインして開き、文、URL、アカウントの ID、画像を見る。元の大きさで見るときは画像をダウンロードする。画像は開くだけで運用者のブラウザが復号するので、運用者はブラウザを最新に保つ（docs/requirements.md の「フィードバック」）。180 日で消えた分は画面が「見つからない」と出す。画面が開けないときの代わりに、Cloudflare のダッシュボードの R2 Object Storage → `banmen-attachments` → `feedback/<ID>/` で `meta.json` と画像を見られる。`banmen-attachments` に公開のアクセス（r2.dev、カスタムドメイン）を付けない（公開の Issue の ID から `feedback/<ID>/meta.json` が読めてしまうため）
- 荒らしの Issue（全体の枠を使って同じ文を並べたものなど）は、運用者が banmen-dev/app で「Close as not planned」で閉じる。続くときは、`meta.json` のアカウントの ID を見て、そのアカウントのセッションを消す手段を別の Issue で決める
- 利用者から公開の Issue を消す求めがあったら、運用者が banmen-dev/app の Issue を削除する（Issue の削除はリポジトリの管理者だけができる）

#### 送信を含む版を出す前に

1. 上の手順 1〜7 で App とシークレットを用意し、上の「R2」の `feedback-180d` の規則を入れる
2. 文だけの送信を追加した #1553 で、公開する情報と IP の保持期間をプライバシーポリシーに反映し、`PRIVACY_VERSION` と seed の同意の版を上げた。画像とメタ情報の保存は #1614 で、保管の範囲と期間を `privacy.md` に反映し、「規約を改めるとき」に従って版を上げた（版は同じ日では前の版と区別できないので、前の版の 2026-11-27 の翌日の 2026-11-28 にした。出す日が決まったら、`privacy.md` の末尾、`versions.ts`、`seed/data.sql` の 3 か所を同じ値にそろえる）
3. 出した後に、自分のアカウントで1件送り、Issue の作者が App の bot（`user.type` が `Bot`、`author_association` が身内でない）であること、Issue の題、本文（文の囲い、フィードバックの ID、閲覧の口のリンクが1本だけあること、完全な URL とアカウントの ID が無いこと）、`feedback` のラベル、R2 の `feedback/<ID>/` の画像と `meta.json` を見る。見た Issue は閉じて削除する

文だけのフィードバックを追加した版と、画像と URL の保管を追加した版（2026-11-28）を戻すときは、改定後のプライバシーポリシーに同意済みの人に再同意が必要になる。対象の利用者への連絡と CLI の再同意の扱いは「[規約への同意の門を出す前に](#規約への同意の門を出す前に)」の手順に従う。起票済みの Issue は、必要に応じて運用者が個別に扱う。

プライバシーポリシーの文面は #1614 で `src/lib/legal/privacy.md`（第1・3・4・6条）に反映済みで、正本は `privacy.md` だけにする。文面を改めるときは `privacy.md` を直し、「[規約を改めるとき](#規約を改めるとき)」に従って版を上げる。

### Google の OAuth クライアント

ログインは、種類が「ウェブ アプリケーション」の OAuth クライアント1つで行う（`docs/development.md` の「Google のログイン」）。本番用と開発用は別の Google Cloud プロジェクトに作る。同意画面の公開の状態が違い、開発用を「テスト」のままにしておくため。スコープは `openid`、`email`、`profile` だけで、機密のスコープを使わないので Google の審査は要らない。

1. Google Cloud コンソールでプロジェクトを作る（本番は `Banmen`、開発用は `Banmen (dev)` など）
2. Google Auth Platform の「ブランディング」で、アプリ名、ユーザーサポートメール、デベロッパーの連絡先を入れる
3. 「対象」で、ユーザーの種類を「外部」にする。公開の状態は、本番は「本番環境」に進める。開発用は「テスト」のままにして、確かめる人の Google アカウントを「テストユーザー」に登録する（「テスト」の間は、登録したテストユーザーしかログインできない）
4. 「データへのアクセス」で、スコープに `openid`、`.../auth/userinfo.email`、`.../auth/userinfo.profile` の3つだけを足す
5. 「クライアント」でクライアントを作る。アプリケーションの種類は「ウェブ アプリケーション」。「承認済みの JavaScript 生成元」は空にし、「承認済みのリダイレクト URI」に次を入れる

   | 項目 | 本番 | 開発用 |
   | --- | --- | --- |
   | 承認済みのリダイレクト URI | `https://banmen.ucan-lab.workers.dev/api/auth/google/callback` | `http://localhost:5173/api/auth/google/callback` |

6. 作ったクライアントの「クライアント ID」と「クライアント シークレット」を控える。クライアントシークレットは作った直後にしか全体が見えない
7. 本番は `wrangler secret put GOOGLE_CLIENT_ID` と `wrangler secret put GOOGLE_CLIENT_SECRET`（か、ダッシュボードの Worker の Settings → Variables and Secrets）で入れる。開発用は `.dev.vars.example` を `.dev.vars` に写して `GOOGLE_CLIENT_ID` と `GOOGLE_CLIENT_SECRET` に入れる。自分の Google でログインを確かめるときは、`OPERATOR_LOGIN_IDS` に `google:<自分の sub>` も足す（次の節）
8. 入れたら、本番は `https://banmen.ucan-lab.workers.dev/api/health` を開き、200 が返ることを確かめる。ログインの画面から Google のボタンを押し、Google の画面に `redirect_uri_mismatch` が出ないことを見る

決まり。

- 戻り先の URL は、アプリが開始のときに渡す `redirect_uri`（`PUBLIC_ORIGIN` に `/api/auth/google/callback` を足した値）と、クライアントに登録した承認済みのリダイレクト URI が完全に合う必要がある。独自ドメインへ移すときは、リダイレクト URI も直す（上の「ドメインへ移す」）
- 開発用の戻り先は、`pnpm dev` の画面の URL（`http://localhost:5173`。ワークツリーのポートは名前からずれるので、本物のログインはワークツリーの `.dev-port-offset` に 0 を書いて確かめる）。`DEV_PORT_OFFSET` で明示してポートをずらして確かめるときは、そのポートの戻り先（例 `http://localhost:5183/api/auth/google/callback`）も承認済みのリダイレクト URI に足す。`pnpm preview` で確かめるときは `http://localhost:8787/api/auth/google/callback` も足す
- Google で指名した組織の招待の URL を失った、または期限が切れたときは、運用の画面の一覧のその組織の「管理者を指名」から指名し直す。新しい招待の URL がダイアログに出て、前の待つ行は消えるので古い URL は使えなくなる。招待の URL は作った直後の画面にだけ出て、DB には SHA-256 のハッシュしか無いので、運用者にも取り出せない
- 開発用のクライアントで確かめるのは、本物のログインとログアウトだけ。e2e は seed のセッションの Cookie で通し、クライアントの値を渡さない（`docs/development.md` の「開発とテストでのログイン」）
- アプリは Google のアクセストークンを使わず、取り消しもしない。Google 側の許可を消すと、その人はログインのたびに同意画面が出直す
- クライアントシークレットは git、ログ、Issue、PR に書かない。漏れたと分かったら、クライアントで新しいシークレットを作って入れ替え、動くことを確かめてから古いシークレットを無効にして消す

### 運用者の Google の `sub` の調べ方

`OPERATOR_LOGIN_IDS` に入れる `google:<sub>` の `sub` は、Google アカウントごとに決まった数字の文字列で、メールアドレスを変えても変わらない。ログインに失敗した画面やログには出ないので、次の手順で調べる。

1. OAuth 2.0 Playground（`https://developers.google.com/oauthplayground/`）を開く
2. Step 1 の入力欄に `openid` と書き、「Authorize APIs」を押す。運用者にする Google アカウントを選んで許可する
3. Step 2 の「Exchange authorization code for tokens」を押す
4. Step 3 の Request URI に `https://openidconnect.googleapis.com/v1/userinfo` を入れ、「Send the request」を押す。Playground がアクセストークンを付けて送る。返る JSON の `sub` が、`google:` の後ろに入れる値

決まり。

- `sub` は数字だけの長い文字列で、数値として扱うと桁が落ちる。表示された文字列をそのまま、`google:` の後ろに入れる（例 `google:118234567890123456789`）
- Step 2 の応答に出るトークンはコピーせず、jwt.io など別のサイトにも貼らない。調べ終えたら Playground のタブを閉じ、要らなければ Google アカウントの「サードパーティ製のアプリとサービス」から Playground への許可を外す
- 断られたログインの `sub` をログや画面に出す機能は作らない。試した人全員の ID を扱うことになるため

### 接続の認証情報の鍵

接続の認証情報（GitHub の PAT、Backlog の API キー）は、AES-GCM（256ビット）で暗号化して DB に保存する（`src/server/crypto/credential.ts`）。鍵はシークレット `CONNECTION_CREDENTIAL_KEYS` に、版を付けた JSON を1行で入れる。

```json
{"1":"<base64 の32バイト>"}
```

- 版は 1 以上の整数（9桁まで。JSON のキーは文字列で書く。DB の `credential_key_version` は INTEGER）。暗号化には最大の版を使い、暗号文には使った版が付く。復号は暗号文の版の鍵を引くので、新旧の鍵を並べて置ける
- 鍵は 32 バイトの乱数を base64 にしたもの。次で JSON を1行で作り、出力全体をシークレットの値に入れる（base64 だけを入れない）

  ```sh
  openssl rand -base64 32 | node -e 'let s=""; process.stdin.on("data", c => s += c); process.stdin.on("end", () => console.log(JSON.stringify({"1":s.trim()})))'
  ```
- 本番は `wrangler secret put CONNECTION_CREDENTIAL_KEYS`（か、ダッシュボードの Worker の Settings → Variables and Secrets で Type を `Secret`）で入れる。`/api/health` は暗号化と同じ規則で鍵の形を検査し、不備があれば HTTP 503 と `credentialKeys: "unavailable"` を返す。正しければ `credentialKeys: "ok"` を返す。鍵の数、版、値は返さない。煙のテストは不備のある版を失敗にして前の版へ戻す。既存の暗号文を復号できるか、公開済みの開発用・テスト用の鍵でないかは検査しない。health の ok は形式の検査結果なので、本番へ入れる前に、開発用・テスト用の値を使っていないことを別に確かめる。開発用は `.dev.vars.example` の値を `.dev.vars` に写す。開発用の値を本番に使わない
- 無いか形が違うと、接続の登録と範囲の候補（範囲の保存時の候補の確認も含む）は 503、`credential_keys_unavailable` で止まる。画面には「サービスの設定に不備があるため、接続を登録したり範囲を扱ったりできません。管理者か運用者に、サービスの設定を確かめるよう伝えてください。」と出す。運用者が鍵の設定を確かめる。鍵も平文も暗号文も、エラーにもログにも出さない
- 暗号文は、`connection-credential:` に接続の ID を続けた文字列を認証データにするので、接続の ID を決めてから暗号化する。別の接続の行へ写しても復号できない
- JSON に同じ版を2回書くと、後ろの鍵が黙って採られ、前の鍵で書いた暗号文が復号できなくなる。鍵を足すときは、必ず新しい版（今の最大より大きい整数）で足し、同じ版を書き換えない
- 鍵は git、ログ、Issue、PR に書かない。失った鍵の暗号文は復号できないので、各自が認証情報を登録し直す。鍵の入れ替えの手順は下の「鍵の入れ替え」

### Stripe

決済は Stripe にまかせ、購入は Stripe Checkout、支払い方法・請求書・解約は Stripe のカスタマーポータル、結果は webhook で契約へ反映する（人の決定、2026-12-03。#1901）。ベータの間は連携の土台（請求のフラグ、Stripe を呼ぶ client、webhook の受け口、顧客とイベントの共通の表）だけを入れ、**請求は止めたまま置く**。正式の開始で有効にする。

- 請求のフラグは `wrangler.jsonc` の vars の `STRIPE_BILLING_ENABLED`（既定 `"false"`）。`"true"` のときだけオンで、空、`"TRUE"`、`"1"`、未設定はすべてオフ。オフの間は Stripe を一切呼ばず（fetch しない）、webhook の受け口 `POST /api/billing/stripe/webhook` は、シークレットも署名も見ずに 404 の `not_found` を返す。**本番はオフのまま置く。フラグを `"true"` に替える版は、正式の開始の Release でだけ出す**（この Issue の Release では替えない）。`wrangler secret put` で `STRIPE_*` を入れても、フラグがオフなら何も起きない
- シークレットは2つ。`wrangler secret put STRIPE_SECRET_KEY` と `wrangler secret put STRIPE_WEBHOOK_SECRET`（か、ダッシュボードの Worker の Settings → Variables and Secrets で Type を `Secret`。`Variable` で入れると Workers Builds の次のデプロイで消える。上の「シークレット」）。値は git、ログ、Issue、PR に書かない。フラグがオンでもシークレットが空か未設定なら、webhook は 503 の `unavailable`、Stripe の client は作らない（呼ばない）。`/api/health` は Stripe を検査しない
- API の版。client は `Stripe-Version` を送らず、Stripe のアカウントの既定の版に従う（`src/server/billing/stripe-client.ts`）。既定の版は、ダッシュボード（Developers → Overview の API version）で上げるまで変わらない。ただし新しく作るアカウント（テストモードのサンドボックスも、これから作るライブモードも）の既定の版は、作った時点の最新の版で、アプリが確かめた版より新しいことがある（#1920 は、既定の版が `2026-09-30.endive` 以降のサンドボックスで、それより前の版が受けていた引数を 400 で断られた）。上げるときは、先にテストモードで上げ、`docs/development.md` の「手元のテストモードで流れを通す」の流れ（Checkout、契約の反映、2つのポータル、ポータルでのプランの変更、解約での停止）を通して、応答とイベントの形が変わっていないかを確かめてから、本番（ライブモード）を上げる。webhook のイベントの形も、登録の Endpoint の API version で決まるので、同じ順で上げる。**アカウントを新しく作ったら（ライブモードを含む）、請求のフラグを `"true"` にする前に、ライブモードの既定の版をダッシュボードで確かめ、テストモードをその版にそろえて同じ流れを通す**（流れはテストモードのキーとテスト用のカードで通す。`sk_live_` は手元に入れない）
- Price の対応は vars の `STRIPE_PRICES`（JSON の文字列）。キーは自分で選べる定額プランと周期の8つ（`small:monthly`、`small:yearly`、`team:monthly`、`team:yearly`、`business:monthly`、`business:yearly`、`pro:monthly`、`pro:yearly`）、値は Stripe の Price の ID（`price_` で始まる）。Price の ID は秘密でないので vars に置く。形が合わないキーは対応なしとして扱い、例外にしない
- 画面がプランの変更を Checkout で行う（`checkout_enabled`）のは、フラグがオンで、`STRIPE_SECRET_KEY` と `STRIPE_WEBHOOK_SECRET` があり、8つの Price が揃うときだけ（`stripeCheckoutEnabled`。署名の鍵が無いと払った結果を受けられないため）。フラグがオンなのにどれかが欠けると、契約の直接の変更は 409 の `checkout_required` で断られ、画面は「今はプランを変えられません」を出す。**フラグを `"true"` にする前に、シークレット2つと8つの Price を入れる**
- **フラグを `"true"` にしてよい条件**: カスタマーポータル（#1903）は入った（下の「カスタマーポータル」）。フラグを `"true"` にする版を出す前に、次を本番（ライブモード）で済ませる。(1) シークレット2つと8つの Price を入れる。(2) ポータルの既定の設定を保存する（下の「カスタマーポータル」）。(3) 組織の管理者に開くなら、プランと支払いの周期の変更、支払い方法の更新を有効にした設定を作り、ID を `STRIPE_PORTAL_ADMIN_CONFIGURATION` に入れる。(4) Stripe の「再試行がすべて失敗したら解約する」を設定する（下の「解約で止まる、買い直しで戻る」）。(5) webhook の Endpoint に4つのイベントを選ぶ。(6) ライブモードの既定の版にそろえたテストモードで、上の「API の版」の流れを通す。解約の反映（サブスクリプションが終わったら組織を止め、買い直しで戻す）は #1907 で入った

webhook の登録（Stripe のダッシュボード → Developers → Webhooks → Add endpoint。本番とテストモードは別に登録する）。

1. Endpoint URL に `https://banmen.ucan-lab.workers.dev/api/billing/stripe/webhook`（独自ドメインへ移した後はそのドメイン。上の「ドメインへ移す」で直す）を入れる
2. 受けるイベントは、次の4つだけを選ぶ（#1902、#1907）: `checkout.session.completed`（Checkout の完了。顧客とサブスクリプションの ID を組織に結ぶ）、`customer.subscription.created` と `customer.subscription.updated`（契約へ反映する。`active` と `trialing` のときだけ）、`customer.subscription.deleted`（解約。サブスクリプションが終わった時点で組織を止める。#1907）。#1907 より前に登録した Endpoint には、`customer.subscription.deleted` を足す（Webhooks → 登録した Endpoint → Update details → Select events）。ほかの type を選んでも、処理を持たない type は記録だけして（`is_handled = 0`）200 を返す。後から処理を足した type は、その ID の再送（Stripe の自動の再送か、ダッシュボードの Resend）で処理する。再送の期限の3日を過ぎた分は届かないので、処理を足す Issue で Stripe の API から読み直す手順を決める
3. 作ると表示される Signing secret（`whsec_`）を `STRIPE_WEBHOOK_SECRET` に入れる。本番のシークレットにはライブモードの登録の値、手元とプレビューにはテストモードの値だけを入れる。取り違えると、署名が合わず 400 になる
4. Stripe のダッシュボードの「Send test webhook」で送り、200 が返ることを確かめる（フラグがオンの環境だけ。オフなら 404 で、受け口が無いのと同じ）

Checkout の戻り先（#1902）。`organization-checkout-start` と `billing-checkout-start` は、Stripe に次の URL を送る。Stripe 側の設定は要らない（URL は Checkout を作るたびにこちらが渡す）。公開 URL は `PUBLIC_ORIGIN`（独自ドメインへ移した後は新しい値になる。上の「ドメインへ移す」）。

| 呼んだ人 | `success_url` | `cancel_url` |
| --- | --- | --- |
| 組織の管理者 | `<PUBLIC_ORIGIN>/<組織の slug>/admin?checkout=success` | `<PUBLIC_ORIGIN>/<組織の slug>/admin?checkout=cancel` |
| 請求管理者 | `<PUBLIC_ORIGIN>/auth/billing?checkout=success` | `<PUBLIC_ORIGIN>/auth/billing?checkout=cancel` |

戻った画面は、`?checkout=` を見てトーストを1回出し、URL から除く。支払いが済んだ直後は webhook が着く前のことがあるので、契約の反映は少し遅れる（トーストでも伝える）。

カスタマーポータル（#1903、#1917。人の決定、2026-12-03、2026-12-04、2026-12-05）。

支払い方法、請求書と領収書、解約、プランと周期の変更は、Stripe のカスタマーポータルで行う（#1903）。画面の「支払いを管理する」（請求の画面）と「プランを変える」（組織の管理のプランの節）が、ポータルのセッションを作り、Stripe の画面へ移す。ポータルで変えたプランと解約は、webhook の `customer.subscription.updated` と `deleted` が契約と停止へ反映する（ポータルのための新しい処理は無い）。

| 呼ぶ人 | 操作 | 開く設定 | 戻り先 |
| --- | --- | --- | --- |
| 承諾済みの請求管理者 | `billing-portal-start` | アカウントの既定の設定（`configuration` を送らない）。支払い方法、請求書、期間の終わりの解約、プランの変更、顧客のメールアドレスの更新 | `<PUBLIC_ORIGIN>/auth/billing` |
| 組織の管理者 | `organization-portal-start` | プランと支払いの周期の変更、支払い方法の更新を有効にした設定（`STRIPE_PORTAL_ADMIN_CONFIGURATION`） | `<PUBLIC_ORIGIN>/<組織の slug>/admin` |

組織の管理者は、プランと支払いの周期を変え、支払い方法を更新できる（人の決定、2026-12-05。#1917）。請求書と領収書の閲覧、解約、顧客の情報の更新は請求管理者が扱う（`docs/business.md`）。

ポータルの設定（Stripe のダッシュボード → Settings → Billing → Customer portal。本番とテストモードは別に作る）。

1. 既定の設定（請求管理者用）。次を有効にして保存する。
   - 支払い方法の更新
   - 請求書の履歴（請求書と領収書の表示）
   - サブスクリプションの解約。解約の時期は「期間の終わり」にする（即時の解約は選ばない）。画面は、解約を期間の終わりで止める前提で書いている
   - サブスクリプションの更新（プランの変更）。対象の商品は、`STRIPE_PRICES` の8つの Price（スモール、チーム、ビジネス、プロの月払いと年払い）を全部入れる。ここに無い Price へは、ポータルから変えられない
   - 顧客の情報の更新のうち、メールアドレス（請求書と通知の送り先）。アプリはアカウントのメールアドレスを持たないので、請求管理者が交代したら、新しい担当者がここで自分のメールアドレスに変える（人の決定、2026-12-04。#1904）。アプリは Stripe の顧客のメールを書き換えない
2. 組織の管理者用の設定。ダッシュボードで「Create configuration」し、支払い方法の更新（Payment methods）とプランの変更（Let customers switch plans）をオンにする。Stripe でプランの変更を有効にするには、支払い方法の更新をオンにする必要がある。対象の商品は、既定の設定と同じ8つの Price。請求書の履歴、解約、顧客の情報の更新はオフにする。保存した設定の ID（`bpc_` で始まる）を、`wrangler.jsonc` の vars の `STRIPE_PORTAL_ADMIN_CONFIGURATION` に入れる（秘密でないので vars に置く）。
   - 空のままか、`bpc_` に英数字が続く形でなければ、組織の管理者の入口は無い（`organization-portal-start` は 404、画面は「プランを変える」を出さず、請求管理者に頼む案内を出す）。請求管理者の入口は影響を受けない
   - 本番とテストモードで ID が違う。本番の vars にはライブモードの ID を入れる。手元でテストモードとつなぐときは、本体の作業コピーの `.dev.vars` に `STRIPE_PORTAL_ADMIN_CONFIGURATION=<テストモードの ID>` を足す（`docs/development.md` の「Stripe のテストモード」）

入口の出し分け（`checkout_enabled` と同じく、フラグがオフなら Stripe を一切呼ばない）。

- 請求管理者（`billing-portal-start`、`billing-organization-summary` の `portal`）: Checkout が使える（`stripeCheckoutEnabled`）ことと、Stripe の顧客が組織に結ばれていること。サブスクリプションの記録が無くても（顧客だけが結ばれた）開ける。停止中の組織でも開ける（請求書を見る、解約で止まった後の支払いの確かめ）。顧客が無い組織は 409 の `conflict`（`details.reason` が `no_customer`。自分用の組織は顧客が結ばれないので同じ）
- 組織の管理者（`organization-portal-start`、`organization-info` の `plan.portal`）: Checkout が使える、`STRIPE_PORTAL_ADMIN_CONFIGURATION` が合う、サブスクリプションの記録がある。顧客が無ければ 409（`no_customer`）、記録が無ければ 409（`no_subscription`。組織の管理者用の入口は、契約済みのプランを変更できる組織に限る）。自分用の組織は 409（`personal_organization`）、個別の契約の組織は 409（`custom_contract`）で、`plan.portal` も偽（ポータルでプランを変えても webhook が契約に反映しないため）。読む間に停止された組織は 403（`organization_suspended`）。請求管理者は、個別の契約の組織でも支払い方法と請求書のためにポータルを開ける。個別の契約にするときは、先に Stripe でサブスクリプションを解約する（上の「契約への反映」）
- サブスクリプションの記録がある組織（`subscribed`）の「プランを変える」は、Checkout を作らない（作っても 409 の `subscription_exists`）。請求管理者の画面は「支払いを管理する」だけを出し、組織の管理者はポータルが開ければ同じ「プランを変える」でポータルへ移り、開けなければ請求管理者に頼む案内を出す
- ポータルの URL は `https://billing.stripe.com/` で始まるものだけを返す。形が違う応答、Stripe の失敗、キーの欠けは 503 の `unavailable`。戻り先は `PUBLIC_ORIGIN` から作り、入力から受け取らない。API トークンでは `billing-portal-start` を呼べない（Cookie のセッションだけ）。`organization-portal-start` は組織の中の操作なので、管理者の書き込みの権限を持つ API トークン（CLI と MCP）からも呼べる（`organization-checkout-start` と同じ。API トークンでも、上の組織の管理者用の設定でプランと支払いの周期の変更、支払い方法の更新ができるポータルを開く）。回数は操作ごとにアカウントあたり10分に10回
- ログは1行の JSON（`source: "stripe_portal"`、`organizationId`、`result`（`stripe_failed`、`invalid_url`）、`status`、`type`、`code`、`param`）。`param` は Stripe が断った引数名で、英数字と `_`、`[`、`]`、`.` だけの 100 文字以内のときだけ出し、それ以外は null。本文、キー、顧客のメール、ポータルの URL は出さない。ポータルが開かないという連絡では、まずこのログの `status`、`code`、`param` を見る（`resource_missing` は結んだ顧客が Stripe に無い、`invalid_request_error` で `param` が `configuration` なら設定の ID がそのモードに無い、など）。Checkout の作成の失敗も、同じ項目を `source: "stripe_checkout"` で出す

契約へ反映する処理の決まり（`src/server/billing/stripe-handlers.ts`）。

- `STRIPE_SECRET_KEY` が `sk_live_`（か制限つきの `rk_live_`）なら、`livemode` が真のイベントだけを処理し、それ以外（`sk_test_` など）は `livemode` が真でないイベントだけを処理する。合わないイベントは何もせずに 200 を返す（記録は受け口がする）。本番にテストモードのイベントを登録しても、契約は変わらない
- 組織は Checkout に持たせた `client_reference_id` と、サブスクリプションの `metadata.organization_id` で決める（UUID の形でない、組織が無いときは何もしない。Checkout の完了の `metadata.organization_id` が `client_reference_id` と違うときも何もしない）。反映するプランと周期は、サブスクリプションの1つ目の項目の Price の ID を `STRIPE_PRICES` から逆に引いて決める。**Stripe に新しい Price を足したら、先に `STRIPE_PRICES` を直して出す**。Price を作り直すときは、古い Price の ID で開いた Checkout（期限は1時間）と既存のサブスクリプションが残るので、古い ID を外すのは、そのサブスクリプションを新しい Price に移した後にする
- 1つの組織に結ぶサブスクリプションは1つ（`stripe_customers.stripe_subscription_id`）。Checkout の完了かサブスクリプションのイベントの、先に届いた方で記録し、記録したものと別のサブスクリプション（同じ組織で2つ目に払ったもの、ダッシュボードで作ったもの）のイベントは反映しない
- 順序は `stripe_customers.subscription_event_at` とイベントの `created` で守る（古いイベントは反映しない。同じ秒は後に届いた方を反映する。`docs/data-model.md` の「stripe_customers・stripe_events」）。`status` が対象外のイベントも、印だけは進める
- 個別の契約の組織と自分用の組織には書かない。サブスクリプションの `status` が `active` と `trialing` 以外（`incomplete`、`past_due`、`unpaid`、`canceled` など）のときは契約を書かず、順序の印だけを進める。`past_due` と `unpaid` の `updated` では組織を止めない（下の「解約で止まる、買い直しで戻る」）
- サブスクリプションを持つ組織の契約は、Stripe が正。運用者が `organization-plan-update` で変えても、次のサブスクリプションのイベント（更新日を過ぎたときなど）で Stripe の Price の契約に戻る。上位のプランを付けるときは、Stripe のダッシュボードでサブスクリプションの Price を替える（個別の契約にするなら、先にサブスクリプションを解約する）
- ログは1行の JSON（`source: "stripe_handler"`、`eventId`、`type`、`result`、`organizationId`）。`result` は `plan_applied`（反映した）、`unchanged`（今と同じ）、`ignored_stale`（古いイベント）、`ignored_livemode`、`ignored_status`、`unknown_price`、`customer_taken`、`organization_linked_elsewhere`、`organization_not_found`、`organization_suspended`、`other_subscription`、`no_secret_key`、`organization_mismatch`、`custom_contract`、`personal_organization`、`history_failed`（契約か停止は書けたが履歴を書けなかった。ログの `changes` で補う）、`resumed`（買い直しで再開した。続けて `plan_applied`）、解約の `suspended`（止めた）、`subscription_ended`（記録を空にしただけで、止めなかった。運用者が先に止めていた組織などで、warn に出る）、`subscription_expired`（支払いが一度も済まずに終わった `incomplete_expired` のサブスクリプション。記録を空にするだけで止めない）、`not_linked`（解約のイベントの顧客が、組織に結ばれていない）など。反映されない組織があるときは、まず Stripe のダッシュボードの Webhooks の配信の履歴で応答を見て、この `result` を探す
- 処理が投げるのは D1 の一時的な失敗など、再送で直りうるときだけ（500 を返して Stripe の再送に任せる）。再送しても直らない入力（形の崩れ、組織が無い、個別の契約、自分用、古いイベント）は投げずに 200 で返し、処理済みにする
- **保留**。運用者が直せば反映できるものは、200 を返し、イベントを記録だけして（`stripe_events.is_handled = 0`）保留にする: `STRIPE_SECRET_KEY` が無い（`no_secret_key`）、Price を引けない（`unknown_price`）、組織が自動で再開しない停止（運用者の停止、理由の無い停止、消す予定日のある停止。`organization_suspended`。解約かお試しの期限切れで止まった組織は、買い直すと再開するので保留にしない）、顧客が別の組織に結ばれている（`customer_taken`）、組織が別の顧客に結ばれている（`organization_linked_elsewhere`）、別のサブスクリプションを記録済み（`other_subscription`）。保留のイベントは、D1 の `SELECT id, type, received_at FROM stripe_events WHERE is_handled = 0 AND type IN ('checkout.session.completed', 'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted')` で見つけ、ログの `result` で理由を見る。設定を直す、組織を再開するなどで原因を除いてから、Stripe のダッシュボードの Events でそのイベントを Resend すると処理し直す（反映したら `is_handled = 1`）。新しいイベントが先に反映されていれば、古い保留は順序の印で飛ばされる。`customer_taken`、`organization_linked_elsewhere`、`other_subscription` は二重の購入のことが多いので、Stripe で余分なサブスクリプションを解約・返金する
- Checkout は支払い方法をカードに限る（`allowed_payment_method_types[0]=card`。Stripe の API の版 `2026-09-30.endive` 以降は、前の `payment_method_types` を 400 で断る）。銀行振込などの後払いの方法は、支払いが済む前に Checkout の完了が届き、払われないままサブスクリプションの ID が残るので出さない。Checkout の期限は1時間（`expires_at`。開いたまま残したタブから後で2つ目を払わないため）

解約で止まる、買い直しで戻る（#1907。人の決定、2026-12-04）。

- 止めるのは `customer.subscription.deleted` を受けた時点。Stripe は、カスタマーポータルの「期間の終わりに解約」でも、ダッシュボードの即時の解約でも、支払いの失敗が続いた解約でも、サブスクリプションが終わった時点で `deleted` を送るので、「支払い済みの期間の終わりに停止」はこれで足りる。`cancel_at_period_end` が真の `updated`（解約の予約）では止めない（契約も変えない）
- 組織は、お試しの期限切れと同じ一時的な停止（`suspended_at` あり、`purge_on` は空、`suspension_cause` は `billing`）になり、停止の履歴が「Stripe」の操作で残る。契約（`organization_contracts`）は消さないので、請求の画面で前のプランが見える。データは消さない（消す予定日は付かない。運用者が解約へ切り替えれば別）。個別の契約と自分用の組織は止めない（記録を空にするだけ）
- **支払いの失敗が続いたときは、Stripe の設定で解約にする**: Stripe のダッシュボード → Settings → Billing → Subscriptions and emails → 「すべての再試行が失敗したら、サブスクリプションを解約する」（Manage failed payments の Retry policy で、再試行の回数と間隔を決め、最後に「Cancel the subscription」を選ぶ）。この設定が、再試行が尽きたときに `deleted` を送る。**フラグを `"true"` にする前に、本番（ライブモード）の設定を確かめる**。`past_due` と `unpaid` の `updated` では止めず、契約も書かず、順序の印だけを進める
- 止まった組織の買い直し: 請求管理者は、請求の画面の「プランを買い直す」から Checkout を作れる（停止中の組織の組織の管理者は入れない）。支払いが済み、webhook の `customer.subscription.created` か `updated`（`active`、`trialing`）が届くと、契約を書くのと同じ `batch()` で自動で再開する（`suspended_at` と `suspension_cause` を空にし、履歴に Stripe の再開を残す。前と同じプランと周期でも再開する）。再開するのは、停止の理由が `billing` か `trial`（お試しの期限切れ）で、消す予定日が無いときだけ。**運用者が止めた組織（`operator`）、理由の無い停止（この版より前から止まっていた行）、消す予定日のある停止は、買っても再開しない**。契約を書かずに保留にする（`organization_suspended`）ので、運用者が再開してから、Stripe のダッシュボードの Events で Resend する。止めた後に運用者が理由を変えたら（解約への切り替えなど）、自動で再開しない理由（`operator`）になる
- 古いイベントで戻さない: 解約で記録（`stripe_subscription_id`）を空にした後に、終わったサブスクリプションのイベント（遅れた `updated`、`created`、`checkout.session.completed`）が届いても、順序の印（`subscription_event_at`）以前なら記録せず、契約も書かない（`ignored_stale`）。印より新しい購入は記録する。買い直した後に、前のサブスクリプションの `deleted` が遅れて届いても、記録した ID と違うので止めない（`other_subscription`）
- 支払いが一度も済まずに終わったサブスクリプション（`deleted` の `status` が `incomplete_expired`）では止めない。記録を空にするだけで、お試しの途中の組織はお試しのまま、請求管理者はもう一度 Checkout を作れる
- 運用者が先に止めていた組織に `deleted` が届くと、記録を空にするだけで停止はそのまま（履歴も書かない。ログは warn の `subscription_ended`）。運用者が後で再開すると、サブスクリプションの無いまま前の有料プランの契約で使える。再開する前に、Stripe のダッシュボードでその顧客のサブスクリプションが続いているかを確かめ、終わっていれば請求管理者に買い直してもらう
- 解約で止まった組織（`billing`）を、自動で再開しない停止にしたいときは、運用者の「停止の理由を変える」で解約か一時的な停止に切り替える（どちらも理由は `operator` になり、買っても自動では再開しない）
- ダッシュボードでサブスクリプションを付け替えるときは、**先に古い方を解約してから新しい方を作る**。逆の順（新しい方を作ってから古い方を解約）だと、新しい方の `created` は古い方を記録している間に届いて保留（`other_subscription`）になり、古い方の `deleted` で組織が止まり、新しい方の `created` を Resend しても順序の印より古いので記録されない（`ignored_stale`）。そうなったら、新しい方のサブスクリプションの metadata を Stripe のダッシュボードで書き換えるなどして新しい `customer.subscription.updated` を送らせる（印より新しいので記録し、契約を書き、再開する）
- 買い直した後に、前のサブスクリプションの `updated` が遅れて届くと、記録した ID と違うので保留（`other_subscription`）になる。終わったサブスクリプションのイベントなので、Stripe で終わっていることを確かめたら、直さずに置いてよい
- 運用者が組織を再開しても、Stripe の側のサブスクリプションは戻らない。再開した組織が払い続けるには、請求管理者が買い直す（運用者の再開は組織を使える状態に戻すだけで、お試しは終わる）

受け口の決まり（`src/server/billing/stripe-webhook.ts`）。

- 署名は `Stripe-Signature`（`t=<UNIX秒>,v1=<hex>`）。`HMAC-SHA256(シークレット, "<t>.<生の本文>")` が `v1` のどれかと一致し、`t` と今の差が300秒以内のときだけ通す。無い、形が崩れている、合わない、古い、未来すぎるときは 400 の `invalid_input`（`details` なし）。本文は256KiBまで（超えたら 413）。Origin とセッションは見ない
- 同じイベントの ID の2回目は、処理を呼ばずに 200。処理が投げたら 500 にして記録せず、Stripe が再送する
- ログは1行の JSON（`source: "stripe_webhook"`、`requestId`、`result`（`handled`、`ignored`、`deferred`（保留）、`duplicate`）、`eventId`、`type`、`organizationId`）だけで、本文、顧客のメール、署名、キーは出さない。Stripe のダッシュボードの Webhooks の配信の履歴で、各イベントの応答の status を見られる。400 が続くときは、シークレットの取り違え（本番とテストモード）と、Worker の時計のずれを疑う

シークレットを入れ替えるときは、Stripe のダッシュボードの Webhooks で「Roll secret」し、猶予の間（Stripe は古いシークレットの署名も一時的に並べて送る。`v1` が複数並ぶ形も受ける）に新しいシークレットを入れる。Stripe のキーが漏れたと分かったら、Stripe のダッシュボードで直ちに roll してから入れ替える。

### ログインのレート制限が見る IP

ログインの開始と戻り先は、リクエストの `CF-Connecting-IP` ごとに数える（`docs/development.md` の「ログインの実装」）。

- Cloudflare のダッシュボードの Network にある Pseudo IPv4 は、有効にしない。「Add header」は `CF-Pseudo-IPv4` を足すだけで済むが、「Overwrite headers」にすると、IPv6 のリクエストの `CF-Connecting-IP` が、アドレスから作った疑似の IPv4 に置き換わる。置き換わった値は、アプリが IPv6 の /64 と /48 に丸める前の別の値になり、枠の数え方が崩れる（IPv6 の利用者が、疑似の IPv4 を共有する別の人と枠を分け合う、あるいは同じ人が /64 を変えて枠を避ける）。変えたときは、ログインの枠の数え方を見直す
- 変更したか確かめる場所は、ダッシュボードの Network の Pseudo IPv4。既定は Off
- `CF-Connecting-IP` が無いリクエスト（手元の開発）と、解釈できない値は、`login:unknown` の1つの枠にまとめて数える。本番で `login:unknown` の行が増えたら、ヘッダーが付いていない経路が無いかを見る
- ログインの開始は、全部の IP を合わせた全体の枠（`login:global`、10分に600回）でも数え、当たったことを知らせる通知は無い。「ログインできない」と言われたら、Workers Logs で `outcome: "too_many_global"` を引く。叩かれているときは、攻撃が止まってから窓の10分の後に開始が通るようになり、続いているあいだは止まったまま。止まるのは運用者を含む全員の新しいログインで、ログイン済みのセッション（使うたびに30日延びる）は使える。止まっている間に枠を避けて入る手段は無い。続くようなら、ダッシュボードの D1 で `rate_limits` の `login:` と `login48:` の行の偏りを見て、WAF のレート制限ルール（ドメインを取った後）を検討する。正規の利用が増えて当たっているときは、`src/server/auth/rate-limit.ts` の値を上げる
- メールアドレスとパスワードのログインは、OAuth と別の枠で、同じ `CF-Connecting-IP` の丸め方で `password:` と `password48:` に数え（10分に30回、/48 は60回）、加えて同じメールアドレスに向けて `password-email:<メールアドレスの SHA-256>` で10分に10回まで数える。アカウントは締め出さないので、当たった人も窓の10分が過ぎれば入れる。ただし、メールアドレスの枠はどの IP からの試みも数えるので、その人のメールアドレスを知る第三者が10分ごとに10回送り続けると、本人は入れないままになる（受け入れ条件どおりの枠の限界。続くようなら、Workers Logs の `too_many` の偏りと送り元の IP を見て、Cloudflare の WAF で止める）。「パスワードでログインできない」と言われたら、Workers Logs で `provider: "password"` の `outcome` を引く（`too_many` なら枠、`invalid_credentials` ならメールアドレスかパスワードの誤り）。ログにメールアドレスは出ないので、どの人の試みかはログから分からない

## 出し方

本番に出すのは、人が Release を publish したときだけ。`main` へのマージは本番に出ない。Claude のセッションは publish しない。

1. 人が Releases の下書き（`docs/development.md` の「リリース」）のノートと版を確かめ、プレリリースにせずに publish する。publish でタグ `vX.Y.Z` ができる
2. Release のワークフローが `production` をタグのコミットへ進める（Actions の Release の実行で見る）。`production` がまだ無ければ止まるので、上の「Workers Builds の接続」の手順で作ってから実行を走らせ直す
3. `production` への push で Workers Builds がビルドし（版はタグの `vX.Y.Z`）、デプロイのコマンドが `scripts/deploy.ts` の手順を動かす。build watch paths の Exclude は空なので、文書だけの Release でもビルドは走る

デプロイのスクリプトの手順は次のとおり。

1. 今 100% で動いている版の ID を、戻し先として控える。Worker が無いか、デプロイが1つも無ければ戻し先無し
2. `migrations/` にファイルがあれば、Time Travel のブックマークをログに出してから、マイグレーションを当てる
3. 版を上げる直前に今の版を取り直し、控えた版と違えば止める（別のビルドの割り込み）
4. `wrangler deploy` で版（`vX.Y.Z`。message は `<vX.Y.Z> <コミットの SHA>`）を上げ、100% に切り替える
5. 煙のテストで、`/api/health` の `version` が `vX.Y.Z` になるまで最大2分待つ。なったら、seed のセッションのトークン（`seed/sessions.ts` にある全部）を本番の `POST /api/logout` に送り、どれも 401 で、本文の code が `unauthenticated` になることを確かめる（5xx、429、届かないときは3回まで繰り返す）
6. ならなければ、または seed のトークンが受け付けられるか確かめられなければ、控えた版へ戻し、ビルドを失敗で終える

ビルドの状態とログは、ダッシュボードの Worker の「Deployments」で見る。ビルドの行の「Build」を開くとログが出る。一覧の状態が Ready なら成功、Failed なら失敗。ログで見るもの:

- `戻し先の版:` の行。失敗したときに戻す先
- `マイグレーションを当てる前の Time Travel のブックマーク:` の行。続く数行の JSON の `bookmark` の値を、DB を戻すときに使う
- `煙のテスト:` の行。何回目、何秒で版が一致したか

続けて publish するときは、前のデプロイが終わってから次を publish する。Workers Builds はビルドを一列に並べず同時に走らせる（2026-10-25 に確かめた）。デプロイの段が重なると、スクリプトは別のビルドを潰さないよう戻さずに止まり、どちらの版が本番に残ったかを人が確かめることになる。ダッシュボードから古いコミットのビルドをやり直すのも、本番のコードを巻き戻すことになるので行わない。

### 規約への同意の門を出す前に

同意の門（`docs/development.md` の「操作の定義」の同意の門）を含む版を出す前に、チームへ次の3点を連絡しておく。

- 画面が同意を求める。今の版の規約に同意していない人には同意の画面（`/consent`）が出て、同意するまで組織の画面にも運用の画面にも入れない
- CLI（`bop`）と MCP も同じ扱いで、本人が同意するまで、その人の API トークンは 403 の `terms_required` になる
- 同意は本人がブラウザで行う操作で、トークンからは行えない。同意が済んだ後は、トークンを作り直さずに使い続けられる

出した後の確かめは、運用者が同意の画面を通ること（人が本番の画面で見る）。

規約の版（`src/lib/legal/versions.ts`）を上げた後に、前の版へ戻す版を出すと、上げた版に同意した人は、最新の同意が今の版と違うので、もう一度同意の画面を通る。上げた版を一度も開かず前の版のままの人には影響しない。連絡は、戻す前に、上げた版に同意した人へ行う。

### 規約を改めるとき

利用規約かプライバシーポリシーを改めて版を上げると、全員が次に開いたときに同意の画面（`/consent`）で同意し直す。前の版に同意した人には、同意の画面が改めたこと、改めた文書の名前と改定日を出す。利用規約とプライバシーポリシーのどちらか一方だけを改めても、全員が同意し直す（同意は2つの文書の版の組に対する1回の記録で、片方の版が変われば組が変わるため）。画面の案内に挙がるのは、前の同意と版が違う文書だけ。

1. 文面（`src/lib/legal/terms.md`、`src/lib/legal/privacy.md`）を直す。末尾の「改定日: YYYY-MM-DD」の行も、改めた日に直す
2. `src/lib/legal/versions.ts` の版（`TERMS_VERSION`、`PRIVACY_VERSION`）を、改めた文書の末尾の「改定日: YYYY-MM-DD」と同じ日に上げる。文面の改定日と版が食い違うと、テスト（`src/lib/legal/documents.test.ts`）が落ちる。`seed/data.sql` の同意の行の版も同じ値に直す（`scripts/seed.test.ts` が照合する。直さないと seed のアカウントが同意の画面に止まり、e2e が落ちる）
3. 出す前に、チームとお試しの組織の人に、次に開いたときに全員が同意の画面を通ることを伝える。連絡の中身は上の「規約への同意の門を出す前に」の3点と同じ（CLI と MCP も、本人がブラウザで同意するまで 403 の `terms_required` になる）
4. 出した後に、運用者が同意し直す画面（前の版に同意した運用者が `/consent` で「改められました」の案内を見て、同意して元の画面に戻ること）を、人が本番の画面で確かめる

版を上げずに文面だけを直したときは、同意し直す人も画面の案内も出ない。版を上げないのは、誤字の修正のように同意し直しを求めない直しだけにする。

### デプロイが失敗で終わったとき

何が起きたかは、ログの最後の行で分かる。本番の今の版は、Deployments の一番上の「Active deployment」か `wrangler deployments status` で見る。スクリプトが `--message "<vX.Y.Z> <SHA>"` を付けるので、版の message が Release の版とコミットの SHA。

| ログの文言 | 本番 | すること |
| --- | --- | --- |
| `Workers Builds の外では動かしません`、`コミットの SHA を取れませんでした` | 触っていない | ビルドの設定（デプロイのコマンド、ビルドのコマンド）を上の表と見比べる |
| `HEAD を指す vX.Y.Z のタグがありません`、`git fetch --tags origin に失敗しました`、`版が Release のタグ（vX.Y.Z）ではありません` | 触っていない | ビルドしたコミットにタグが無い。Builds のブランチが `production` か、`production` を Release のワークフロー以外が進めていないか（Actions の Release の実行とブランチの履歴）を見る。ビルドのコマンドで版を決められなかったときは、ビルドの段で同じ文言で止まる。タグを読めないなら Workers Builds の checkout の扱いを確かめ、相談する |
| `今の版を取れませんでした`、`今の版の JSON を…`、`今の版が 100% で動いていません` | 触っていない | 人がダッシュボードで版を分けていないか、API トークンが失効していないかを見る。版が分かれていれば1つに戻してから、ビルドをやり直す |
| `Time Travel のブックマークを取れませんでした` | 触っていない | D1 の状態とトークンの D1 の権限を見て、ビルドをやり直す |
| `マイグレーションを当てられませんでした` | コードはそのまま。DB は途中まで当たっていることがある | ログの wrangler の出力で、どのマイグレーションで落ちたかを見る。当たった分は `d1_migrations` に記録されるので、直した PR を入れれば次のデプロイが残りを当てる |
| `控えた後に本番の版が変わりました` | 別のビルドが上げた版のまま | 別のビルドが終わるのを待ち、今の版の message の `vX.Y.Z` が最新の Release と同じかを見る。違えば、`production` の先頭でビルドをやり直す |
| `版を上げられませんでした。版は切り替わっていません` | 触っていない | wrangler の出力を見て直し、ビルドをやり直す |
| `本番の版が、上げた版（…）から … に変わっています` | 別のビルドが上げた版のまま | 上の「控えた後に本番の版が変わりました」と同じ |
| `… へ戻しました` | 控えた版に戻った | 下の「戻したあと」に進む |
| `… へ戻せませんでした`、`戻し先が無く、壊れた版が残っています` | 壊れた版のまま | 下の「コードを戻す」で手で戻すか、直した PR を入れて出し直す |
| `煙のテスト: 本番が seed のトークン（…）を受け付けました` | 控えた版へ戻した（戻ったのはコードだけ） | 直ちに下の「seed のセッションが本番に入ったとき」の手順で、本番の `sessions` の seed の行を消す。報告された名前（`admin` など）は全部で、受け付けられなかったトークンの行も、手順で確かめる |
| `煙のテスト: seed のトークン（…）を本番が拒むことを確かめられませんでした`、`… への本番の応答が … でした`、`seed のトークンの確認が例外で終わりました` | 控えた版へ戻した | 本番の `/api/health` と、ログの `seed のトークンの確認:` の行を見る。5xx と 429 と届かないときは3回まで繰り返した後の失敗。直ってからビルドをやり直し、続くなら下の手順で `sessions` を確かめる |

### seed のセッションが本番に入ったとき

この手順は、seed の API トークン（`seed/api-tokens.ts`）が本番に入ったときにも使う。API トークンの確認は `me` で行う。`me` は入れる組織の有無を確かめないので、行が残っていれば seed の組織が本番に無くても 2xx になり、検知できる。念のため、ビルドのログに `本番が seed のトークンを受け付けました` が出なくても、下の手順 3 の `api_tokens` の件数で確かめる。

seed のセッションのトークン（`seed/sessions.ts`）と API トークン（`seed/api-tokens.ts`）は公開された開発用の値で、本番の `sessions` か `api_tokens` に行があれば、誰でも管理者として入れる（API トークンでは運用者の操作は 403 で、運用者にはなれない）。デプロイの煙のテストが、セッションのトークンを Cookie で本番の `POST /api/logout` に、API トークンを `Authorization: Bearer` で本番の `POST /api/me` に送って確かめる（`docs/development.md` の「開発とテストでのログイン」）。`logout` は Cookie のセッションの行があれば（入れる組織が無くても）2xx で通るので、seed の行が残っていれば見つかる。受け付けたトークンがあっても、残りのトークンも全部確かめてから失敗にする。ビルドのログの `本番が seed のトークンを受け付けました: admin（200）、operator（200）` には、受け付けられたトークンの名前（`seed/sessions.ts` のキー）だけを全部並べ、値は出さない。`logout` は受け付けたトークンの行を消す副作用を持つが、確かめた後で、行が残っていないことを下の手順の3で確かめる。スクリプトが前の版へ戻しても、戻るのはコードだけで、DB の行は残る。次の手順は人が手元（上の「手元の準備」）で実行する。Claude のセッションと自動のデプロイは `--remote` の `wrangler d1` を実行しない。

1. 使われた形跡を、ビルドのログの `seed のトークン（…）を受け付けました` と、Workers Logs の `operation: "logout"` と `operation: "me"` や、`accountId` が下の seed のアカウントの ID のログで見る
2. seed のセッションと API トークンの行を消す。アカウントの ID は `seed/sessions.ts` の `accountId`（`019a0000-0000-7000-8000-000000000101` から `…104` の4つ）

   ```bash
   pnpm exec wrangler d1 execute banmen --remote --command "DELETE FROM sessions WHERE account_id IN ('019a0000-0000-7000-8000-000000000101', '019a0000-0000-7000-8000-000000000102', '019a0000-0000-7000-8000-000000000103', '019a0000-0000-7000-8000-000000000104')"
   ```
   ```bash
   pnpm exec wrangler d1 execute banmen --remote --command "DELETE FROM api_tokens WHERE account_id IN ('019a0000-0000-7000-8000-000000000101', '019a0000-0000-7000-8000-000000000102', '019a0000-0000-7000-8000-000000000103', '019a0000-0000-7000-8000-000000000104')"
   ```

3. 行が消えたことと、seed のほかの行（`seed/data.sql`）が本番に残っていないことを確かめる。

   ```bash
   pnpm exec wrangler d1 execute banmen --remote --command "SELECT count(*) AS n FROM sessions WHERE account_id LIKE '019a0000-0000-7000-8000-%'"
   pnpm exec wrangler d1 execute banmen --remote --command "SELECT count(*) AS n FROM api_tokens WHERE account_id LIKE '019a0000-0000-7000-8000-%'"
   pnpm exec wrangler d1 execute banmen --remote --command "SELECT id, slug FROM organizations WHERE id LIKE '019a0000-0000-7000-8000-%'"
   ```

   組織やアカウントなどの seed の行が残っていれば、seed が本番に流れている。`seed/data.sql` の行を手で消す方法と、流れる前の時刻まで Time Travel で戻す方法（下の「DB を戻す」）があり、確実さは後者が上。ただし後者は、その後に書かれた本物のデータも失う。選ぶのは人
4. どうして本番に入ったかを調べる。seed は `wrangler d1 execute --local` だけで流す（`scripts/db-seed.ts`）。`--remote` で流した操作が無かったかを、手元のシェルの履歴と、CI の設定から見る
5. ビルドをやり直し、煙のテストが通ることを確かめる

## プレビュー環境

PR の版は本番を載せていない専用 Cloudflare アカウントの Worker と D1 で確かめる。本番アカウントに既にある Worker、R2、Access の設定はそのままにする。アカウントの設定と初回の確認は人が行う。セッションからデプロイ、リモート D1 の作成・seed、Access や本番の設定変更は行わない。配信と削除の仕組み、ロールの切り替えは `docs/development.md` の「プレビュー」。

### 用意するもの

1. プレビュー専用アカウントの Workers & Pages に `banmen-preview` を作る。本番 `scrum-guild` と見本 `banmen-design` の接続は変えない。初めは Builds を無効にしておく
2. Worker の Settings の Domains & Routes で `workers.dev` と Preview URLs を有効にし、Cloudflare Access を有効にする。Zero Trust のアプリで許可する人のメールアドレスを絞り、さらに Service Auth の方針で、この用途専用のサービストークンを許可する。Worker の通常 URL だけでなく、`pr-374-banmen-preview.<プレビュー用サブドメイン>.workers.dev` などの alias と版の URL、`/api/*` も保護する。Access 無しで開ける URL を残さない。既存の本番に Access を付ける操作ではない
3. 専用アカウントの R2 は有効化しない。共有プレビューでは添付ファイルとプロフィール画像の操作を無効にする。
4. プレビュー Worker に `CONNECTION_CREDENTIAL_KEYS` を Secret として登録する。鍵の書式は上の「シークレット」を参照し、本番とは別の鍵を作る。seed の運用者は生成設定の `OPERATOR_LOGIN_IDS` で指定する。GitHub/Google OAuth、メール、外部連携の本番の秘密は入れない。seed ログインで確かめる
5. `banmen-dev/app` へ2本目の Workers Builds を接続する。初回は Disable builds のまま下の表を保存し、Access の未認証リクエストが拒否されることを確認してから有効に戻す。D1 はスクリプトが作るため手で作らない。番号付き PR の起動は下の専用 Worker に任せる。

| 項目 | 値 |
| --- | --- |
| Worker | `banmen-preview` |
| 本番ブランチ（プレビュー Worker の接続だけ） | `preview-builds-parked`。通常の push が来ないよう GitHub 側で作成・更新を制限する |
| 非本番ブランチの自動ビルド | 無効。起動は Webhook を受けた専用 Worker から Builds API に限定する |
| ビルドのコマンド | `APP_VERSION=$(git rev-parse HEAD) && export APP_VERSION && pnpm build` |
| デプロイのコマンド | `node scripts/deploy-preview.ts`。番号付きのブランチを受け取ったときに版をアップロードする |
| Path | `/` |
| build watch paths | Include `*`、Exclude は空 |
| 同じ Issue のビルド | 専用 Worker が前のビルドの停止を確認してから起動する。手動で起動する場合も前の停止を待つ |
| Builds の環境変数 | 専用アカウントの `CLOUDFLARE_ACCOUNT_ID` と、専用アカウントの workers.dev サブドメイン `CLOUDFLARE_PREVIEW_SUBDOMAIN`（`.workers.dev` を除いた名前）、`VITE_PREVIEW_WITHOUT_ATTACHMENTS=1`。 `WORKERS_CI=1` と `WORKERS_CI_BRANCH` は Builds が渡す |
| API トークン | Resources を専用アカウント1件だけに絞ったユーザートークン。Account: Workers Scripts Edit、D1 Edit、Account Settings Read と、Builds が要する User Details Read、Memberships Read。All accounts と本番アカウントは対象に含めない |

### 番号付き PR から Builds を起動する

GitHub のリポジトリ Webhook と、`wrangler.preview-trigger.jsonc` で別に配信する専用 Worker `banmen-preview-trigger` を使う。Webhook は HMAC で認証され、番号付きの作業ブランチから `main` を指す、同一リポジトリ内の PR だけがビルドを依頼できる。同一リポジトリかは、名前でなくリポジトリ ID（`1425341812`）だけで照合する。GitHub の Organization やリポジトリを改名しても、Webhook、GitHub API の照会、Builds の接続先の照合は変えずに続けられる。照合は Builds の接続に保存された名前を見ないので、改名した後は、プレビュー Worker の Builds の接続先が新しい名前を指していることを Cloudflare のダッシュボードで確かめる（古い名前が残っていれば接続し直す）。ID は `gh api repos/<owner>/<repo> --jq .id` で確かめられ、改名や移管では変わらない。リポジトリを作り直して ID が変わったときは、`src/server/preview-trigger/webhook.ts` の `PREVIEW_REPOSITORY_ID`（掃除の `scripts/deploy-preview.ts` も同じ定数を読む）と、この節と `docs/development.md` の「プレビュー」の ID を直し、起動専用 Worker を再デプロイする。起動先は専用アカウントに限る。本番の Worker や既存の Access と R2 はそのままにする。

1. 共通プレビュー Worker の Builds の自動起動を上の表に揃え、ブランチ固定のデプロイフックがあれば起動元から外す。GitHub の `preview-builds-parked` は Builds の接続にだけ使う。作成後は push しないよう更新を制限する。Builds は有効にし、非本番の自動起動は無効のままにする。
2. Cloudflare の [Builds API](https://developers.cloudflare.com/workers/ci-cd/builds/api-reference/) で、`banmen-preview` の Worker タグと、その接続のトリガー UUID を確認する。起動専用 Worker の変数 `CLOUDFLARE_ACCOUNT_ID`、`CLOUDFLARE_PREVIEW_WORKER_TAG`（Worker タグ）、`CLOUDFLARE_PREVIEW_TRIGGER_ID`（トリガー UUID）に設定する。Cloudflare ダッシュボードで配信用トークンの Resources が専用アカウント1件だけであることを確認し、そのトークンの UUID を `CLOUDFLARE_PREVIEW_BUILD_TOKEN_ID` に設定する。起動側は本番アカウントを拒み、接続先・コマンド・トークンが一致するときだけ Builds を起動する。
3. 起動専用 Worker の Secret `CLOUDFLARE_BUILD_TRIGGER_TOKEN` に、専用アカウント1件の Workers Builds Configuration Edit（Workers CI Write）だけを持つユーザー API トークンを設定する。起動のトークンと Builds がデプロイに使うトークンを分ける。GitHub Actions にどちらのトークンも置かない。
4. 起動専用 Worker の Secret `GITHUB_WEBHOOK_SECRET` と、`banmen-dev/app` の Webhook の Secret に同じ十分に長い乱数を設定する。Content type は `application/json`、イベントは Pull requests、配信先は専用 Worker の HTTPS URL の `/github/webhook`。受信 Worker が GitHub から直接到達できることを確かめる。プレビュー画面にかかる Access の設定は変えない。
5. 架空データ用の番号付き PR で、受付後に対象ブランチとコミット SHA の Builds が1件起き、`WORKERS_CI_BRANCH` が対象ブランチと一致し、`pr-<Issue番号>` が Access の背後に出ることを確認する。PR を更新したときに同じ Issue のビルドが重ならないことも確認する。fork や番号なしの PR は受け付けても Builds は起動しない。

#### Builds のキューを復旧する

Cloudflare が起動を明確に拒否した場合と、GitHub や Builds の状態を一時的に読めない場合は、次のアラームで再試行する。起動の応答を受け取れず受理されたか分からない場合、同じ Issue では次の起動を保留する。

GitHub や Cloudflare の応答を待っている間も、Webhook を受け付けて最新の要求を保存する。同じ Issue のビルドは一つずつ進め、起動の応答を待っている試行には復旧操作を適用しない。

起動専用 Worker の Secret `PREVIEW_RECOVERY_SECRET` に、Webhook の Secret と別の十分に長い乱数を設定する。この値は復旧を担当する運用者だけに渡す。復旧の操作は専用 Worker の HTTPS URL の `/operator/preview-queues/<Issue番号>` へ `Authorization: Bearer <復旧用の値>` を付けて行う。

1. `GET` で起動保留の状態を読む。`attempt` が `null` なら、起動結果の不明による保留は無い。`attempt.sha` と `attempt.attemptedAt`（ミリ秒）を控える。
2. Cloudflare のビルド履歴で、その試行以降に同じブランチと SHA で始まったビルドを照合する。該当する場合は同じ URL に `POST` し、JSON に控えた `sha` と `attemptedAt`、`"resolution": "attach"`、`"buildId": "<Build UUID>"` を渡す。Cloudflare は Webhook から Builds API で起動したビルドを `manual` と記録することがある。専用 Worker は起動元が `api` または `manual` で、トリガー、Worker、ブランチ、SHA、時刻がすべて一致したビルドを採用し、その停止を待ってから次へ進む。
3. Cloudflare 側でその試行が受理されていないことを確認できた場合だけ、`"resolution": "not-started"` を使い、控えた `sha` と `attemptedAt` を添えて `POST` する。キューは待機中の要求を優先し、GitHub の最新 head を確かめ直す。ビルド履歴が読めない場合や受理されたか判断できない場合は保留を続ける。
4. 復旧を受け付けると `204` を返す。`409` の場合は、状態が変わったか指定したビルドが一致していないので、`GET` から確認し直す。

動作を止めるときは GitHub の Webhook を無効にし、開始済みの Builds が止まったことを確認する。

`--preview-alias` の名前は `pr-<Issue番号>`。英字で始まり英数字とハイフンから成る名前とし、Worker 名と合わせた DNS ラベルは63文字以下に制限する。wrangler 4.153.0 のオプションと alias の規則をコードで確認しているが、カスタムの非本番デプロイのコマンドで GitHub の PR に URL が自動表示されるかは、初回の実ビルドで確認する。表示されなければ Builds のログに出る URL、または番号から組み立てた上記の URL を PR の確認に使う。GitHub へデプロイの鍵や Access トークンを登録して補わない。

Builds は PR のコードを実行する。D1 作成に必要な権限はアカウント単位なので、本番を載せない専用アカウントと、そのアカウントにだけ権限を持つ配信用トークンを前提にする。トークンの権限は発行画面で人が確認し、Builds の選択が変わっていないことは UUID で照合する。専用アカウントを用意するまで自動起動は有効にしない。

閉じた PR の D1 は、番号付きのビルドが自分の D1 を作る前に自動で消す（仕組みは `docs/development.md` の「プレビュー」）。掃除の GitHub API は公開リポジトリの認証なし読み取りだけを使う。共有 IP のレート制限（通常60リクエスト/時）などの 403 や、非公開化による 404 は空の PR 一覧とみなさず、何も消さずに掃除を打ち切る。そのとき D1 が 8 個未満ならビルドは警告を出して配信を続け、8 個以上なら D1 を作る前に失敗する。ビルドのログの「閉じた PR の D1 の掃除」の行で、前後の D1 の数、消した D1、打ち切った理由を見る。理由が「開いた PR の一覧にこのビルドの番号がありません」なら、GitHub の一覧が欠けていたか、PR を閉じた直後に走ったビルド。PR が開いていることを確かめてからビルドを再実行する。失敗が続くときは、上限の回復後に失敗した PR のビルドを再実行する。人が `main` を指定してプレビュー専用 Builds を起動しても掃除できるが、`main` も同じく GitHub を読むので、読めるようになってからにする。開いた PR が同時に 8 件を超えると、掃除できても上限に近づく（扱いは別に決める）。非公開化する前にはこの接続の Builds を止め、読み取り専用の認証方法を別途用意してから掃除を再開する。デプロイの鍵を GitHub に置く対応ではない。

サービストークンを Bash の環境変数へ入れるときは、人が端末で次を実行し、各入力欄に値を貼る。値を含むコマンドを履歴に残さず、入力も画面に出さない。値を `.env` や git 管理下のファイルへ保存しない。

```bash
read -r -s -p "Access Client ID: " CF_ACCESS_CLIENT_ID
printf '\n'
read -r -s -p "Access Client Secret: " CF_ACCESS_CLIENT_SECRET
printf '\n'
export CF_ACCESS_CLIENT_ID CF_ACCESS_CLIENT_SECRET
```

### 初回と変更後の確認

1. 本番 `/api/health` の版と、seed セッション・API トークンが本番で 401 になることを控える（上の「seed のセッションが本番に入ったとき」）。番号付きの PR ブランチをビルドし、Builds のログで D1 の作成、全マイグレーション、seed、`versions upload` の成功を見る。特に標準入力を閉じた Builds で `migrations apply --remote` が確認待ちにならないことと、`PRAGMA defer_foreign_keys` から始まる seed SQL を `d1 execute --remote --file` で新規 D1 へ投入できることを確認する（Node／SQLite のテストだけでは実証済みと扱わない）
2. サービストークンも Access のログイン Cookie も無い別のブラウザで、alias の画面と `/api/health` が Access に拒否されることを確認する。版の URL と通常 URL も同じく確認する。通ったら Builds を止め、Access の対象を修正してから続ける
3. 人の端末で Access のトークンの ID と Secret を `CF_ACCESS_CLIENT_ID`、`CF_ACCESS_CLIENT_SECRET` の環境変数に設定し、`CLOUDFLARE_PREVIEW_SUBDOMAIN` に確認済みの専用アカウントのサブドメインを設定してから、`pnpm dev:open --origin https://pr-374-banmen-preview.<プレビュー用サブドメイン>.workers.dev admin /aoba` を実行する。`member /aoba`、`operator /operator` に替えて各画面が出ること、画面と `/api/health` の版が PR のコミットであることを確認する。トークンを git、Issue、PR、スクリーンショット、シェル履歴へ貼らない
4. マイグレーションを含むブランチでも確認し、別番号の D1 が変わらないこと、本番の版と seed の 401 が前のままなことを見る。プレビューのビルド失敗は本番のロールバックを起こさない
5. 番号付きの PR を1つ閉じた後に、別の番号付きの PR を push する。そのビルドのログの「閉じた PR の D1 の掃除」の行に閉じた PR の D1 が出て、D1 の一覧からその D1 だけが消え、開いた PR の D1 と本番が残ることを確認する。手で掃除する入口の `main` のビルドも同じ D1 だけを消す

### 名前を scrum-guild から banmen に移す

2026-11-22 に、プレビューの名前を `docs/naming.md` の「識別子」に合わせて改めた（#1424）。

| 資源 | 前 | 後 |
| --- | --- | --- |
| プレビューの Worker | `scrum-guild-preview` | `banmen-preview` |
| 起動専用の Worker | `scrum-guild-preview-trigger` | `banmen-preview-trigger` |
| D1 | `scrum-guild-pr-<番号>` | `banmen-pr-<番号>` |
| URL | `pr-<番号>-scrum-guild-preview.<サブドメイン>.workers.dev` | `pr-<番号>-banmen-preview.<サブドメイン>.workers.dev` |

コードの名前は `src/shared/preview-cloudflare.ts` の定数だけで決まり、D1 の名前、alias、URL の形はそこから作る。起動専用 Worker の名前は `wrangler.preview-trigger.jsonc` の `name` にも書き、テストが定数と一致するかを確かめる。専用アカウントの資源は人が移す。セッションはデプロイもリモートの D1 の操作もしない。移す順は次のとおり。

1. 名前を変える前に確かめて用意する。専用アカウントの workers.dev のサブドメインが、Builds の環境変数 `CLOUDFLARE_PREVIEW_SUBDOMAIN` と同じであること（名前を変えるのは Worker だけで、サブドメインは変えない）。Zero Trust の Applications で、プレビューのアプリにホスト名を手で入れた対象（`*-scrum-guild-preview.<サブドメイン>.workers.dev` のようなワイルドカードを含む）があれば、`banmen-preview` の同じ形の対象を旧名と並べて先に足す（無ければ足さず、3 と 8 の「1 で足した対象」も飛ばす）。プレビューの D1 には公開された seed のセッション（`seed/sessions.ts`）が入るので、新しいホスト名が Access の外に出る間を作らないため
2. 専用アカウントのダッシュボードで、プレビューの Worker の Settings の General の Name を `banmen-preview` に変える。Builds API で Worker タグとトリガー UUID が起動専用 Worker の `CLOUDFLARE_PREVIEW_WORKER_TAG`、`CLOUDFLARE_PREVIEW_TRIGGER_ID` と同じかを確かめ、変わっていたら変数を直す。名前の変更を拒まれたら、上の「用意するもの」に沿って `banmen-preview` を新しく作り（Access、Preview URLs、Secret の `CONNECTION_CREDENTIAL_KEYS`、Builds の接続と環境変数）、起動専用 Worker の変数に新しい Worker タグとトリガー UUID を入れてから、旧 Worker の Builds を止めて消す
3. すぐに、新しい URL が Access の背後にあることを確かめる。名前を変えた時点で、上げてある版の alias が新しい URL（`pr-<番号>-banmen-preview.<サブドメイン>.workers.dev`）で開けるようになるため。サービストークンも Access のログイン Cookie も無いブラウザで、alias、版の URL、通常の URL、`/api/health` が拒否されることを見る。Access のアプリは URL でなく Worker に付くので名前の変更に付いてくる見込み（見本の Worker の改名と同じ。`docs/development.md` の「見本の Worker」）だが、1 で足した対象も含めて確かめる。拒否されなければ Builds と Webhook を止め、Access を直すまで先に進まない
4. 起動専用の Worker の名前を `banmen-preview-trigger` に変え、続けて GitHub の Webhook の配信先を新しい URL（`https://banmen-preview-trigger.<サブドメイン>.workers.dev/github/webhook`）に直す。Recent Deliveries で `ping` が 2xx になることを確かめ、名前の変更から直すまでに失敗した配信は Redeliver で送り直す。Durable Objects を持つ Worker の名前の変更を拒まれたら、`wrangler.preview-trigger.jsonc` の設定で新しい Worker `banmen-preview-trigger` を配り、上の「番号付き PR から Builds を起動する」の変数を入れる。Secret の `CLOUDFLARE_BUILD_TRIGGER_TOKEN`、`GITHUB_WEBHOOK_SECRET`、`PREVIEW_RECOVERY_SECRET` は後から読み出せないので、3つとも新しい値で発行し直し、`GITHUB_WEBHOOK_SECRET` は GitHub の Webhook の Secret と同時に替える。旧 Worker を消したら、旧ビルド起動用の API トークンを Cloudflare で失効させる。値はチャット、Issue、PR、シェルの履歴に残さない。Durable Object の中身はビルドの待ち行列という一時的な状態なので、持ち越さない
5. 2 から 4 の直後に、#1424 の PR をマージする。Builds は PR のブランチのコードで配り、古いコードは生成する設定の `name` に `scrum-guild-preview` を書く。このため名前を変えた後は、古いコードの配信が失敗するか、つないだ Worker と別の名前に向かう。名前を変えてからマージまでの間は番号付き PR を更新しない。逆に名前を変える前にマージすると、`wrangler.preview-trigger.jsonc` を配ったときに旧名の Worker と別の `banmen-preview-trigger` ができ、変数と Secret が無いまま残る（Secret が無ければ起動専用 Worker は 503 を返し、ビルドは起きない）
6. 開いている番号付き PR に `main` を取り込む（`sync-base`）。取り込んだ head で Builds が走り、新しい名前の D1 と URL に配られる。取り込まない PR は 5 と同じく古い名前で配ろうとするので、プレビューを使う前に取り込む
7. 上の「初回と変更後の確認」の 2 と 3 を、取り込んだ PR の新しい URL でたどる。古い URL が 404 になることも見る（1 で足した旧名の対象を 8 で外すまでは、404 でなく Access の拒否になる）
8. 6 を済ませて新しい名前で配られたのを確かめてから、専用アカウントの D1 の一覧で `scrum-guild-pr-*` を消す。`main` のビルドの掃除は `banmen-pr-*` だけを見るので、旧名の D1 は消さない。1 で旧名と並べて足した Access の対象があれば、旧名の側を外す。この手順では本番のアカウントの D1 と R2 に触らない（本番は後の #1518 で移した。下の「本番の D1 と R2 を banmen に移す」）

この用意と実 URL の確認は、コードのテストだけでは済んだと扱わない。プレビューをやめるときは、この Worker の Builds を無効にしてから、専用 D1、Access の方針とサービストークン、Worker を人が片付ける。本番の接続は変えない。

## 戻し方

### コードを戻す

煙のテストに落ちたときは、スクリプトが自動で戻す。手で戻すのは、煙のテストを通ったが本番で壊れていると分かったときと、自動の rollback が失敗したとき。

Worker の名前を `banmen` に変える前の版（#1423 より前の Release）は、名前も `scrum-guild` に戻す組でない限り選ばない。`PUBLIC_ORIGIN` と Cookie の名前が旧 URL のものに戻り、新しい URL でログインも更新もできなくなる。当日の戻し方と、移した後の注意は下の「本番の URL を banmen に移す」。

D1 とバケットを `banmen`、`banmen-attachments` に切り替える前の版（#1518 より前の Release）は、旧 D1 `scrum-guild` と旧バケットにつながる。旧資源を消した後は選ばない。当日の戻し方は下の「本番の D1 と R2 を banmen に移す」。

ワークスペースの論理削除を使った後は、削除済みワークスペースを除外できる版を戻し先にする。論理削除に対応する版が1つしかないときは、除外の処理を残した修正版を新しい Release として出す。列を残したまま論理削除を実装する前の版を配ると、削除済みのワークスペースや添付が以前の URL から読めるため。初回の公開は2回に分ける。先の Release では `wrangler.jsonc` の `WORKSPACE_DELETE_ENABLED` を `false` のまま公開する。マイグレーションと削除済みを除外する処理は働き、削除 API は 404 を返す。設定画面の操作も出ない。先の Release の稼働を確認してから、別の変更で値を `true` にし、次の Release で削除を有効にする。煙のテストは版が切り替わってから動くため、先に互換のある版を配っておけば、削除を有効にした Release から自動で戻る間もアクセス制限が効く。ループバックへの HTTP の開発環境では有効化済みとして検証できる。

種類の変更（#1647 の `task-convert`。ストーリーとエピックの `story-convert`、`epic-convert` も同じ表を使う）を使った後は、`task-convert` を含む版より前の版へコードだけ戻すと、前の版の `task-restore` が、種類を変えたタスク（削除済みの元）を戻せてしまい、先の項目と二重になる。下の番号の手順に入る前に、戻すと決めた人が次を確かめる。戻すのは Worker 全体なので、組織で絞らず全組織を数える（読み取りだけ）。行があれば、戻した後に元のタスクを戻さないようメンバーに伝える。止める仕組みは、`task-convert` を含む版の `task-restore` の条件だけにある。

```bash
pnpm exec wrangler d1 execute banmen --remote --command "SELECT count(*) AS n FROM kind_conversions"
```

1. ダッシュボードの Worker の Deployments か `wrangler deployments list` で、戻したい版の ID を確かめる。版の message が `<vX.Y.Z> <コミットの SHA>`（#1165 より前の版はコミットの SHA だけ）。シークレットを入れ替えた後なら、入れ替えより前の版は選ばない（下の「戻るもの、戻らないもの」）。Create application が出した初期の版（message が無い）は選ばない
2. 手元（上の「手元の準備」）で `wrangler rollback <版の ID> --message "<理由>"` を実行する。確認が出たら版の ID を見て進める。版の ID は必ず渡す。渡さないと wrangler が履歴から戻し先を選び、意図した版とずれることがある
3. `https://banmen.ucan-lab.workers.dev/api/health` の `version` が戻した版（`vX.Y.Z`）になったことを確かめる
4. D1 も戻す場合は、下の[DB を戻す](#db-を戻す)の手順2へ進む。コードだけを戻した場合は、下の[復旧を確認する](#復旧を確認する)に進む

戻し先が無い（デプロイの無い Worker に出した版が煙のテストに落ちた）ときは、ビルドのログに「戻し先が無く、壊れた版が残っています」と出る。直したコミットを `main` に入れ、次の Release を publish して出し直す。

### レビュー依頼の完了参照を使う版から戻す

レビュー依頼の回にタスクの完了記録を結び付ける版（#1315）では、`review_request_cycles.completion_id` が完了記録を指す。参照を解除しない旧版へコードだけ戻すと、旧 `task-reopen` の完了記録の削除が外部キー制約で拒否される。

1. 戻し先には、現在回の完了を選び、取り消しの同じ batch で依頼回の参照を解除してから完了記録を消す処理を含む版を選ぶ。ほかの変更を revert するときも、この取り消し処理は残す。
2. その処理を含む戻し先が無ければ、旧版へのコードだけの rollback は行わず、取り消し処理を保った修正版を PR から出す。完了参照をまとめて NULL にする方法は、過去回と現在回を区別する情報を失うため使わない。
3. DB 自体を戻す必要があると人が判断した場合だけ、下の「DB を戻す」に従う。完了記録や依頼回の参照を含め、復元先より後の変更が失われるため、影響を確認してから行う。セッションは本番 D1 を操作しない。

煙のテスト失敗時の自動 rollback は、戻し先に参照を解除する処理があるかを確認しない。初めてこの版を出す前に、参照解除に対応した復旧用の版を用意する。自動 rollback が成功した場合も、出してから戻るまでに人が完了したレビュー依頼には参照が残りうるため、次を人が確認する。

1. 戻った版のコミットを確認する。旧 `task-reopen` の版なら、D1 コンソールで対象の組織を確認し、`review_request_cycles` を `tasks`・`workspaces` 経由で組織に絞って、`completion_id IS NOT NULL` の行が残るかを読み取りで調べる。
2. 参照が残っていれば、その完了の取り消しは外部キー制約で失敗する。自動 rollback の成功だけでは復旧完了とせず、上の手順に従って参照を解除する取り消しを含む修正版を出す。完了記録や依頼回の参照を手で消して回避しない。
3. 修正版で現在回の完了を取り消し、再完了できることを確認する。過去回の完了記録と、その記録を指す依頼回の参照が保持されることも確認する。

### GitHub の同期カーソルの形式を戻す

PR 取り込みの段階付きカーソルを保存した接続は、Issue 専用の旧版へコードだけ戻すと、そのカーソルを解釈できず同期が失敗する。DB やタスクを過去へ戻さず、対象接続の続き位置だけを消して全走査から再開する。

1. 対象接続への「今すぐ同期」を行わず、実行中の同期が完了したことを確認する。定期同期を導入した環境では、その接続の定期実行も人が止めてから行う。同期中に続き位置を消すと、進行中の結果が古いカーソルを再保存しうる。
2. コードを旧版へ戻し、Cloudflare ダッシュボードの D1 コンソールで、対象の組織・ワークスペース・接続の ID を確認する。認証情報の列を読んだり変更したりせず、次の文の3つの ID を対象に置き換えて、人が実行する。セッションは本番 D1 を操作しない。

   ```sql
   UPDATE connections SET sync_state_json = '{}'
   WHERE id = '<接続の ID>'
     AND provider = 'github'
     AND deleted_at IS NULL
     AND workspace_id = '<ワークスペースの ID>'
     AND workspace_id IN (
       SELECT id FROM workspaces
       WHERE organization_id = '<組織の ID>'
     );
   ```

3. 更新件数が対象の1件だけであることを確認し、対象接続の「今すぐ同期」で旧版の全走査を再開する。既存タスクは保持する。取り込み済みの項目は一意キーで二重作成を防ぐ。取り込み再開後の最終成功日時とエラーを確認してから定期実行を戻す。

### 戻したあと

rollback も DB の復元も `main`、`production`、タグには触らない。`main` には壊れたコミットが残り、次の Release がそのまま壊れたコードをもう一度出す。自動で戻ったときも同じ。`main` へのマージは本番に出ないので、止めなくてよい。

1. 直す PR か、壊れたコミットを revert する PR を作り、`main` にマージする（2026-10-25 の実地の試しでは #84 を #85 で戻した）。DB も戻したなら、戻した時点より後のマイグレーションのファイルも revert に含める。含めないと、`d1_migrations` も戻っているので、次のデプロイが同じマイグレーションをまた当てる
2. 直しが入るまで、次の Release を publish しない
3. 次の Release（新しい版の番号）を publish する。publish したタグは動かさず、消さない（壊れた版のタグも残す。タグを付け直すと、同じ版の番号が別のコードを指す）
4. デプロイが成功し、`/api/health` の `version` が新しい版になったことを確かめる

### 戻るもの、戻らないもの

rollback で戻るのは、版が持つものすべて。コードと設定の値に加え、シークレットも戻し先の版の値に戻る。漏れた鍵を入れ替えた後に、入れ替えより前の版へ戻すと、漏れた鍵が本番で再び有効になる。運用者の一覧（`OPERATOR_LOGIN_IDS`）から外した人も、外す前の版へ戻すと運用者に戻ってしまう。

組織ごとの認証の線を導入する前のコードへ戻すと、そのコードは `credentials_not_before` と `authenticated_at` を参照せず、記録済みの線による保護も外れる。移行を当てて新版へ切り替えるまでの期間と、rollback で旧版を動かす期間中は、旧コードによる無効化と最後の所属からの除外は新しい線を記録せず、その間に発行した API トークンも発行元セッションの認証日時を記録しない（新しいコードに戻しても NULL はトークンの発行日時へフォールバックする）。これらの期間の発行元認証時刻や失効の線は、自動では復元できない。コードを新版へ戻すだけで遡って保護することはできない。

次のものは戻らない。

- D1 のデータとスキーマ（下の「DB を戻す」）
- cron やルート（triggers）の変更。`wrangler deploy` が版と一緒に反映する。triggers を変えた版を戻すときは、手元（上の「手元の準備」）で戻し先の版のコミットを checkout し、その `wrangler.jsonc` で `wrangler triggers deploy` を実行して当て直す。今の `production` で実行すると、戻したい triggers をもう一度当てるだけになる。`wrangler.jsonc` の triggers は、毎分（`* * * * *`）の期限切れ・保持期限後の行の掃除、取り込み元応答の消去、容量警告の再試行、毎時 0 分（`0 * * * *`）のお試しの期限切れの停止と未添付ファイルの掃除、および取り込みの同期（既定 `*/15 * * * *`）

### 外部キー検査用の索引を適用したあとで旧版を使う

`0040_add_foreign_key_indexes.sql` は、Workers Builds がコードを切り替える前に索引を追加する。rollback でコードを旧版に戻しても索引は残る。検証用 SQLite では、既存の索引統計がない場合と、`tasks_story_open` にだけ統計がある場合の両方で、適用後の旧版がバックログの無絞り込み・担当絞り込み・配下集計のたびに、ストーリーごとにワークスペースのタスクを読み直す計画を再現した。旧版を動かす間は、大きなワークスペースでこれらの読み取りが遅くなることがある。検証用 DB の `tasks_workspace_tray` に統計がある場合の旧版と、新版のコードでは、ストーリー単位の索引検索を確認した（[データモデルの #406](data-model.md#406-の適用と旧版の実行計画)）。

本番 D1 の既存統計は未確認。Release を出す運用者が、適用前に Cloudflare のダッシュボードでタスクを持つ D1 の Console を開き、次の `SELECT` で `sqlite_stat1` の有無を確かめる。

```sql
SELECT name
FROM sqlite_schema
WHERE type = 'table' AND name = 'sqlite_stat1';
```

表が見つかった場合は、`tasks_workspace_tray` の統計に限って読む。

```sql
SELECT idx
FROM sqlite_stat1
WHERE tbl = 'tasks' AND idx = 'tasks_workspace_tray';
```

検証用 SQLite では、ほかのタスク索引に統計があっても、`tasks_workspace_tray` に統計がないと旧版で読み取りが増える場合があった。表や対象の行が無い場合、または読み取り権限のため確認できない場合は、旧版で遅くなる前提で適用と切り替えを判断する。対象の統計があっても、実操作の遅延と失敗を次の手順で確認する。

適用前に、普段使う大きなワークスペースで無絞り込みと担当絞り込みのバックログをそれぞれ複数回開き、`backlog-tree` の応答時間の範囲と失敗を控える。適用から切り替えまでの間と rollback の直後に、同じワークスペースと操作を再確認し、ログ・メトリクスで応答時間と失敗を比べる。同じ条件で2回続けて応答時間が適用前の範囲を超えるか、新たなタイムアウトまたはエラーが1件でも出たら、追加の配信を止めて対象の版と操作を記録する。新版が正常に動くなら旧版に留める時間を短くし、旧版が必要なら原因を解消した版を用意する。DB を適用前に戻すと、その後の書き込みも失われる。

### DB を戻す

マイグレーションは自動では戻さない。戻すかは人が決める。Time Travel で戻せるのは Workers Paid で直近30日まで。それより前に戻す手段（定期の書き出し）はまだ無い。

1. 戻した DB で動く版へ、先にコードを戻す（上の「コードを戻す」）。DB を先に戻すと、その間は新しいスキーマを前提にしたコードが古いスキーマの上で動く
2. 破損前でデータが正常だと確認できる、できるだけ新しい復元時点を選ぶ。マイグレーションが原因なら、そのビルドのログの `マイグレーションを当てる前の Time Travel のブックマーク:` の行から JSON の `bookmark` を取る。時刻を指定して探す場合は、手元で `wrangler d1 time-travel info banmen --timestamp=<時刻>` を使う。時刻はタイムゾーンを含む RFC 3339 形式にする（例 `2026-12-01T03:30:00Z`）。今の D1 `banmen` のブックマークであることを確かめる。現行 D1 を本番で使い始める前の時点や、データを写した場合は流し込みが終わる前の時点は選ばない。旧 D1 `scrum-guild` のブックマークは使えない（下の「本番の D1 と R2 を banmen に移す」）
3. 復元時点以後の全組織の書き込みが失われる。運用者は、影響を確認し、この間に行ったセッションや API トークンの失効、メンバーの除外、組織の停止、パスワードの変更など、復元後にやり直す操作を控える
4. 手元（上の「手元の準備」）で `wrangler d1 time-travel restore banmen --bookmark=<ブックマーク>` を実行する。確認が出たら、DB 名とブックマークが意図したものかを確かめて進める
5. 控えた失効やアクセス制限の操作をやり直し、反映を確認する。下の[復旧を確認する](#復旧を確認する)に進む

マイグレーションは「広げてから縮める」に従うので、コードだけを戻せば足りることが多い。DB まで戻すのは、データを壊したときに限る。

### マイグレーションをまとめ直したとき（DB を作り直す）

「DB を作り直してよい期間」（`docs/development.md`）に、人が決めた Issue で既にあるマイグレーションを書き換えたら、本番の D1 を作り直す。D1 は当てたマイグレーションを名前で `d1_migrations` に記録するので、書き換えたファイルはデプロイしても当たり直さず、本番の表は古い定義のまま残る（`db:migrate:fresh` と CI の migration のジョブは空の D1 に流すので、このずれを見つけない）。

- 今の対象: #1931 で、0001〜0062 の62本を `migrations/0001_create_tables.sql` の1本にまとめ直し、ストーリーをスプリントに入れる形の列と表（`docs/data-model.md` の冒頭）を足した。新しいファイルの名前は前の 0001 と違うので、作り直していない本番の D1 にデプロイが当てようとすると「表が既にある」で失敗し、版は切り替わらない。作り直すのは #1938（#1931）をマージした直後に、人が1回だけ行い、続けて Release を出す（2026-12-06 に人が決めた。エピック #1930 の最後に回すと、その間は急ぎの直しも Release できないため）。以降のストーリーのマイグレーションは足すだけなので、作り直しはこの1回で済む。作り直すまでは Release を publish しても版は切り替わらず、本番は前の版のまま動く
- 前の対象（#256。0001 の `users` と `invitations` の `login_email` の CHECK を広げた）は、この作り直しで本番に届く

1. 作り直す日と、全員がログインし直すこと、取り込み元から入れ直せないもの（完了の記録、手で作ったタスク）が消えることを、チームに知らせる
2. 戻せる時点を控える。`wrangler d1 time-travel info banmen` のブックマークを残す（上の「DB を戻す」）
3. 手元（上の「手元の準備」）で、全部の表と `d1_migrations` を消す。または新しい D1 を作り、`wrangler.jsonc` の `database_id` と `scripts/preview-config.ts` の `PRODUCTION_DATABASE_ID` を PR で替える。表を消すときは、外部キーの子の表から順に消す（D1 は外部キーを検査する）。ビューとトリガーも消す。消してから手順 4 のデプロイが終わるまでは、動いている前の版が表の無い D1 を読んで失敗するので、作り直す日に知らせた時間の中で続けて行う
4. 次の Workers Builds のデプロイが、全部のマイグレーションを当てる。ビルドのログで当たったことを確かめる。当たらずに失敗したら、原因を直して出し直すか、手順 2 のブックマークへ戻す（上の「DB を戻す」）
5. 運用者が組織と最初の管理者を作り直し、チームのデータを入れ直す。共通の表（アカウント、セッション、`stripe_customers`、`stripe_events`）も消えるので、全員がログインし直す。Stripe の課金を有効にしていれば、Stripe 側の顧客とサブスクリプションとの対応も失うので、作り直す前に Stripe で解約するか、作り直した組織に結び直す（ベータの間は `STRIPE_BILLING_ENABLED` がオフで、対応の行は無い想定）。R2 の添付ファイルとプロフィール画像は D1 の行を失って孤児になるので、残す理由が無ければ、組織の接頭辞ごとに消す

手元の D1 も同じく、当て済みのファイルは当たり直さない。`.wrangler/state/v3/d1` を消してから `pnpm db:seed` する。#1931 の後は、消さずに `pnpm db:seed` すると新しい 0001 が既にある表に当たって失敗する。ワークツリーごとの手元の D1 も同じ。PR のプレビューは PR ごとに新しい D1 を作るので、作り直さなくてよい。

### 期限切れの行の掃除

毎分の cron（`* * * * *`）が、`oauth_states`、`sessions`、`rate_limits` の期限を過ぎた行を消す（`src/server/scheduled/`、条件と上限は `docs/data-model.md` の「期限切れの行の掃除」）。掃除の失敗や遅れを知らせる通知は無い。D1 の書き込みの使用量の通知（上の「Cloudflare のアカウント」）が届いたら、Workers Logs で `job: "cleanup-expired"` のログを見る。

- `level: "warn"`: 回数か時間の予算を使い切っても、消すのが追いついていない。`behind` が追いついていない表。1回の warn では動かない。毎分続いたときに、行が増えている原因（攻撃や設定の誤り）を調べる
- `level: "error"`: その表の掃除が失敗した。`table` が表の名前、`error` が例外の種類、`cause` が例外の message を分けた分類名（`network`、`timeout`、`overloaded`、`busy`、`reset`、`storage`、`constraint`、`syntax`、どれにも当たらないものは `unknown`。message そのものは SQL や値が混ざりうるので出さない）、`rounds` がその表で成功した文の回数、`elapsedMs` がその表の掃除を始めてからの経過時間。`network`、`timeout`、`overloaded`、`busy`、`reset` は D1 側の一時的な失敗で、次の回で消えていれば様子を見る。`constraint`、`syntax` は文の不具合なので直す。`storage` は D1 の容量の上限なので、容量を調べる。`unknown` は分類に無い失敗なので、`requestId` と `traceId` から Workers Logs を調べ、分類を足す。cron の失敗にも残る。ほかの表は消えている
- `level: "info"`: 1行以上消した回の件数（`deleted` は表ごとの合計、`rounds` は表ごとに文を送った回数）。掃除が動いていることは、このログが出ることで分かる。行が無い回は何も出ない
- 掃除だけが静かに止まったときは、通知が来ないので気づきにくい

### 取り込みの定期同期

取り込みの定期処理は既定で15分ごとに起動する。1回に10接続・50組織・60秒の予算があるため、全接続を一巡するまでに複数回かかることがある。間隔を変えるときは、`wrangler.jsonc` の `vars.IMPORT_SYNC_CRON` と `triggers.crons` の取り込み用の式を同じ PR で変更する。たとえば30分ごとなら、両方を `*/30 * * * *` にする。毎分や毎時 0 分に合わせる場合は、同じ式を `triggers.crons` に1つだけ置くと、その回で両方の処理が動く。前の回の終了前に次の回が起きると、同じ接続への外部要求が重なることがある。時刻は UTC で判定する。

接続数が多い組織では、後続の組織が同期されるまでに時間がかかる。たとえば1組織に同期対象が1,000件ある場合、毎回10件を処理できても、既定の間隔で後続に進むまでに約25時間かかる。時間の予算が先に尽きる回はさらに時間がかかる。

動作は Workers Logs の `job: "sync-imports"` で確認する。`complete` は巡回を一巡したかを示し、`cursorConflict` は別の実行が先に進捗を保存したため、この実行の保存を見送った回数。`outcomes` は接続の同期を試みた結果ごとの件数を表す。範囲未設定の `include` と、無効・離脱済みの登録者の接続は、候補を選ぶ段階で外れるため `outcomes` に含まれない。この選定は接続の状態を更新しない。

`failures` は予期せぬ失敗の工程ごとの件数を表す。`cursor_read` と `cursor_write` は R2 の進捗の読み書き、`organization_list` は共通 DB の組織一覧、`organization` と `connection` は個別の組織と接続の処理を表す。認証の失敗で停止した接続と再試行するエラーは、接続の一覧で確認できる。

### 取り込み元の応答の定期消去

毎分の cron（`* * * * *`）は、取り込み元の応答を保存しない設定に切り替えた組織の古い応答を消す。消去対象は設定を切り替えたときに記録される。接続が無い組織や、保存を無効にした後に停止した組織も対象になる。件数や時間の上限に達した場合や消去に失敗した場合は、残った分を次の回から再試行する。

動作は Workers Logs の `job: "cleanup-source-payloads"` で確認する。1回に最大8組織を扱い、1組織あたり32行までの削除を最大4回行う。開始から10秒を過ぎたら新たな削除を開始しない。5万行を処理する場合、1組織あたり上限の毎分128行で約6時間半かかる。ほかの組織の待ちや失敗があればさらにかかる。`deleted` は削除行数、`deferred` は消去を続ける組織数、`remaining` は一覧に読んだ未着手の組織数。エラーの `stage` は `list`（一覧の読み取り）、`delete`（組織 DB の削除）、`settle`（共通 DB の予定更新）のいずれか。`cause` は「期限切れの行の掃除」と同じ固定の原因分類。`deleteFailures` と `settleFailures` はその回の失敗件数。

## ドメインへ移す

取ったドメインへ移すときは、次を同じ PR で直す。

- `scripts/deploy.ts` の `PRODUCTION_URL`（煙のテストが叩く URL）
- `wrangler.jsonc` の `vars` の `PUBLIC_ORIGIN`（更新系の API の Origin の検査。新しい URL と一致しない呼び出しは 403 になる。https の URL だけを入れる。http の URL（手元のループバックのホスト以外）を入れると、`/api/health` を含むすべての API が 500 になり、煙のテストで見つかる）
- GitHub OAuth App の Redirect URI（`<新しい URL>/api/auth/github/callback`）と、Google の OAuth クライアントの承認済みのリダイレクト URI（`<新しい URL>/api/auth/google/callback`）を、新しい URL に直す（上の「GitHub OAuth App」と「Google の OAuth クライアント」）。アプリが開始のときに渡す `redirect_uri` は `PUBLIC_ORIGIN` から作るので、登録の URL と完全に合わないと、Google の同意画面が `redirect_uri_mismatch` を出す
- Stripe のダッシュボードの Webhooks の Endpoint URL（テストモードと本番の両方）を `<新しい URL>/api/billing/stripe/webhook` に直す（下の「Stripe」）。古い URL への POST は転送されても Stripe が追わないので、直さないとイベントが届かない
- 運用者が作った招待の URL（`<公開 URL>/invite#<秘密>`）は、古いドメインを指したまま残る。移した後は、まだ結ばれていない指名（運用者の一覧で「指名済み、ログイン待ち」と「期限切れ」）を、新しいドメインで作り直す
- ほかに直すもの（Cookie）は `docs/development.md` の「Cloudflare のアカウントとドメイン」

CLI の `bop` は URL を設定しなければ本番の URL へつなぎ、その URL はバイナリに入っている。上の PR とは別のリポジトリの作業なので、次の順で行う。

1. 公開リポジトリ [banmen-dev/cli](https://github.com/banmen-dev/cli) で、既定の接続先（と README の本番の URL）を新しい URL に直し、新しい版のタグを打って Release を出す
2. app の固定（`package.json` の `@banmen-dev/cli`）をその版に上げる PR を出し、契約テストを通す（`docs/development.md` の「CLI の版を上げる」）
3. `bop` を使う人に、入れ直すか、`bop config set url <新しい URL>` か `BANMEN_URL` で向け直すよう知らせる。入れ直さない人の `bop` は古い既定の URL へ送り続ける

## 本番の URL を banmen に移す

本番の Worker の名前を `scrum-guild` から `banmen` に変え、公開 URL を `https://scrum-guild.ucan-lab.workers.dev` から `https://banmen.ucan-lab.workers.dev` に移す（#1423、親 #1416）。workers.dev の URL は Worker の名前で決まる。名前に縛られるコードは `wrangler.jsonc` の `name` と `vars` の `PUBLIC_ORIGIN`、`scripts/deploy.ts` の `PRODUCTION_URL` で、3つと転送先（`src/legacy-redirect/worker.ts` の `LEGACY_REDIRECT_TARGET`）が揃っていることを `scripts/deploy.test.ts` が確かめる。この手順では D1 と R2 のバケットに触らない（本番の D1 と R2 は、後の #1518 で下の「本番の D1 と R2 を banmen に移す」の手順で移した）。

#1423 の PR は当日まで開けておき、当日にマージする（2026-11-22 に人が決めた）。`main` と本番の Worker の名前が食い違う期間を、当日の数分だけにするため。食い違っている間は次のことが起きる。

- `main` だけ先に `banmen` になると、その間に出した Release で、Workers Builds が名前の食い違いで止まるか、デプロイのスクリプトが `banmen` を無い Worker と見て、別の Worker `banmen` を戻し先無しで作る。その Worker はシークレットを持たないが、本番の D1 と R2 の binding と2つの cron を持つ。デプロイの前にマイグレーションも当たる。手元の `wrangler secret put` と `wrangler rollback` も、無い Worker `banmen` に向かう。別の `banmen` ができてしまったら、cron が本番の D1 に走るので、すぐにダッシュボードで消す（名前が埋まっていると、本番の名前も変えられない）
- 名前だけ先に変えると、前の版が新しい URL で動く。`PUBLIC_ORIGIN` が旧 URL のままなので、更新系の API は Origin の検査で 403 になり、ログインの戻り先は旧 URL（404）に向かう

PR を開けている間に急ぎの直しを本番へ出すときは、直しを先に `main` に入れて、いつもどおり Release を出す。#1423 の PR は `sync-base` で追従させる。その Release には、既に `main` にある #1422（Cookie の名前の変更）が入るので、旧 URL のままでも全員がログインし直す。publish の前にチームへ知らせる。

当日に変わること。

- 全員がログインし直す。旧 URL の Cookie はブラウザが新しい URL へ送らず、Cookie の名前も変わるため（#1422 で `__Host-sg_session` から `__Host-banmen_session` に変えた。#1422 は既に `main` にあり、当日の Release に入る）
- ブックマークと作ってある招待の URL は、転送用の Worker（下の「旧 URL の転送」）が新しい URL へ送る。招待の秘密（URL の断片）も引き継がれるので、招待を作り直さなくてよい
- CLI と MCP の設定の URL（プロファイルの URL か `BANMEN_URL`）は、新しい URL に替える。旧 URL の `/api` は 410 の `moved` を返し、新しい URL へは転送しない。API トークンはそのまま使える
- ログインの途中だった人（OAuth の state の Cookie を持っていた人）は、もう一度ログインのボタンから始める

### 前日まで

1. ダッシュボードの Workers & Pages に `banmen` という Worker が無いことを確かめる（プレビューの `banmen-preview` は別のアカウント）
2. 本番の GitHub OAuth App の「Add redirect URI」で、`https://banmen.ucan-lab.workers.dev/api/auth/github/callback` を足す。旧 URL の戻り先は消さずに残す（上の「GitHub OAuth App」）
3. 本番の Google の OAuth クライアントの承認済みのリダイレクト URI に、`https://banmen.ucan-lab.workers.dev/api/auth/google/callback` を足す。旧 URL のものは残す。反映に数分から数時間かかることがあるので、前日までに済ませる（上の「Google の OAuth クライアント」）
4. #1423 の PR に `main` が取り込まれ、CI が通っていることを確かめる
5. チームに、移す日時と上の「当日に変わること」を知らせる

### 当日

1. #1423 の PR をマージし、Releases の下書きに #1422 と #1423 が入ったことを見る。ここから手順 3 までは、手元から本番へ `wrangler` を打たず、手順 2 が済むまで Release を publish しない（上の「`main` だけ先に `banmen` になると」）
2. ダッシュボードの Workers & Pages で `scrum-guild` を開き、Settings の General の Name を `banmen` に変える。続けて、Settings の Variables and Secrets にシークレットが、Triggers に2つの cron が、Builds に接続（ブランチ `production`）が残っていることを見る。名前を変え終えた時刻を、UTC の ISO 8601（例 `2026-11-25T01:00:00.000Z`）で控える。手順 5 で使う。名前を変えた後は、旧 URL も新しい URL も新しいセッションを作らない（旧 URL は 404、新しい URL の前の版は戻り先が旧 URL）ので、この時刻より前の行が、名前を変える前に作られた行のすべてになる
3. すぐに Release を publish する（上の「出し方」）。Builds のログで、煙のテストが `https://banmen.ucan-lab.workers.dev/api/health` で版の一致と seed のトークンの拒否まで通ったことを見る
4. 新しい URL で、次を確かめる。`/api/health` は前の版でも ok を返すので、それだけでは足りない
   - `/api/health` が ok と Release の版（`vX.Y.Z`）を返す
   - GitHub と Google でログインできる（同意画面に `redirect_uri` の誤りが出ない）
   - タスクに添付ファイルを上げ、開ける（更新系の API が Origin の検査を通り、R2 に届く）
5. 名前を変える前に作られたセッションの行を消す。旧 URL の Cookie はブラウザが新しい URL へ送らないので、消しても利用者の手間は増えない。残すと、盗まれた旧トークンを新しい名前の Cookie で新しい URL に送れば、`expires_at`（最大30日）まで使える。手順 4 の確かめのログインは控えた時刻より後に作られるので残る。読めない作成日時の行は、設定の全失効と同じく最古として消す。消すのは Cookie のセッションだけで、API トークンは消さない（盗んだ Cookie から先に発行されたトークンは残る。移す前からある限界で、トークンの取り消しは設定の全失効で本人が行う）。手元（上の「手元の準備」）で、`<時刻>` を手順 2 の値にして、件数を見てから消す。Claude のセッションは `--remote` の `wrangler d1` を実行しない

   ```bash
   pnpm exec wrangler d1 execute banmen --remote --command "SELECT count(*) AS n FROM sessions WHERE julianday(created_at) < julianday('<時刻>') OR julianday(created_at) IS NULL"
   pnpm exec wrangler d1 execute banmen --remote --command "DELETE FROM sessions WHERE julianday(created_at) < julianday('<時刻>') OR julianday(created_at) IS NULL"
   ```

6. 転送用の Worker を置く（下の「旧 URL の転送」の「置き方」）。置いた後、ブラウザで旧 URL の `/terms?q=1#check` を開き、アドレスバーが新しい URL の `/terms?q=1#check` になる（パス、クエリ、断片が残る）ことを見る。`/invite` では確かめない。招待の画面は断片の秘密を読むとすぐ URL を `/invite` に置き換えるので、届いていても断片が見えない
7. 本番の GitHub OAuth App から旧 URL の Redirect URI を消し、Homepage URL を `https://banmen.ucan-lab.workers.dev` に直す。Google のクライアントからも旧 URL のリダイレクト URI を消す
8. チームに、移し終えたことを知らせる

### 当日に戻すとき

名前を変えた後の版と前の版は、それぞれの名前と組にしてだけ動く。戻すときは、版と名前を組で戻す。

- 手順 3 のビルドが版を切り替える前に止まったとき（上の「デプロイが失敗で終わったとき」の表で、本番が「触っていない」か「コードはそのまま」の行）: 前の版のまま新しい URL で動いている。原因を直せるならビルドをやり直す。直せなければ、すぐに名前を `scrum-guild` に戻す
- 手順 3 の煙のテストに落ちて、スクリプトが前の版へ自動で戻したとき: 前の版は新しい URL では動かない。すぐに名前を `scrum-guild` に戻す。前の版が旧 URL で元どおり動く。落ちた理由が seed のトークンなら（ログに `本番が seed のトークンを受け付けました`）、名前を戻した直後に上の「seed のセッションが本番に入ったとき」の手順で行を消し、件数を確かめる。旧 URL の旧コードは、旧い名前の Cookie で seed のトークンを受け付けるため
- 手順 4 の確かめで壊れていると分かったとき: 名前が `banmen` のうちに、手元で `wrangler rollback <前の版の ID> --message "<理由>"` を打ち（上の「コードを戻す」。`wrangler.jsonc` の `name` が `banmen` なので、この順なら `--name` は要らない）、続けて名前を `scrum-guild` に戻す
- 手順 5 の後: 上と同じく戻す。消した旧セッションは戻らないので、全員が旧 URL でもログインし直す
- 手順 6 の後: 先に転送用の Worker を消してから（下の「外し方」）、上と同じく戻す。旧名が空いていないと名前を戻せない
- 手順 7 の後: 戻す前に、GitHub OAuth App に旧 URL の Redirect URI と Homepage URL を、Google のクライアントに旧 URL のリダイレクト URI を登録し直す。旧 URL は転送用の Worker が受けているので、戻す前には旧 URL でログインを試せない。Google の反映には数分から数時間かかるので、登録し直してから時間を置いて、上と同じく戻す。戻した後に旧 URL で GitHub と Google のログインを確かめる。Google の反映が済むまでは Google のログインだけが `redirect_uri_mismatch` で止まり、GitHub のログインは通る

戻したら、`main` の #1423 の変更を revert する PR を入れ、`main` と本番の名前を揃えてから、ほかの Release を出す（上の「戻したあと」）。やり直す日に、revert を戻す PR を開けておき、この手順を初めからたどる。「前日まで」の手順 2 と 3 で足した戻り先は、やり直す日の手順 7 まで両方の URL を残す。

### 移し終えた後

- 名前を変える前の版（#1423 より前の Release）へは rollback しない。`PUBLIC_ORIGIN` が旧 URL に、Cookie の名前が `__Host-sg_session` に戻り、新しい URL でログインも更新もできなくなる。壊れたら、直した版を Release で出す（上の「戻したあと」）。どうしても戻すなら、上の「当日に戻すとき」と同じく名前も `scrum-guild` に戻す組で行う
- 名前を変える前の版へ rollback した後は、seed の行が本番に残っていても、それを見つける煙のテストは走らない（rollback は煙のテストを走らせない。次のデプロイの煙のテストも、`__Host-banmen_session` の Cookie を新しい URL に送るので、旧コードでは確かめにならない）。戻したら、上の「seed のセッションが本番に入ったとき」の手順 3 の件数で、seed の行が本番に無いことを確かめる

## 旧 URL の転送

本番の Worker の名前を `banmen` に変えると、旧 URL（`https://scrum-guild.ucan-lab.workers.dev`）は 404 になる。ブックマークと招待の URL（`<公開 URL>/invite#<秘密>`）を新しい URL（`https://banmen.ucan-lab.workers.dev`）へ送るため、空いた旧名 `scrum-guild` に転送用の Worker を置く（#1421）。当日の流れの中での順番は、上の「本番の URL を banmen に移す」の「当日」の手順 6。旧名 `scrum-guild` は、転送用の Worker を消した後も、アカウントの中で別の Worker に使い回さない。古い設定の CLI と MCP が、旧 URL へ API トークンを送り続けるため。

- コードは `src/legacy-redirect/worker.ts`、設定は `wrangler.legacy-redirect.jsonc`（name `scrum-guild`。binding、シークレット、cron を持たない）。Workers Builds にはつながず、人が手元から出す
- 画面の GET と HEAD は、302 で同じパスとクエリのまま新しい URL へ送る。Location に断片を付けないので、ブラウザが元の断片（招待の秘密）を引き継ぎ、秘密はサーバーに届かない（RFC 9110 の 10.2.2）。独自ドメインへ移すときに転送先を差し替えられるよう、ブラウザに長く残る 301 にしない。同じ理由で、302 と 410 には `cache-control: no-store` を付ける
- `/api` と `/api/` の下、GET と HEAD 以外は、410 と API のエラーの形の本文（`code` は `moved`、`details.location` に新しい URL）を返す。CLI は 3xx を追わず、別のオリジンへトークンを送らせないため。新しい URL の API（Hono）はパスの百分率符号を解いてから振り分けるので、`/%61pi/health` のように符号にした形も、解いた形で `/api` の下なら 410 にする（新しい URL の資産の振り分け（`run_worker_first`）が符号を解くかは確かめていない。解かなければ画面に届くパスも 410 にするが、API のトークンを別のオリジンへ送らない側に倒す）
- 転送先は `LEGACY_REDIRECT_TARGET` に固定し、リクエストの Host などから組まない

### 置き方

本番の Worker の名前を変え、名前に合わせた Release を publish し、新しい URL でログインと更新が通るのを確かめ（`/api/health` の ok は前の版でも返るので、それだけでは足りない）、ダッシュボードの Workers & Pages に旧名 `scrum-guild` の Worker が無いこと（やり直しなら転送用の Worker だけであること）を見てから、本番と同じアカウントにログインした手元で打つ（wrangler と設定は、打ったディレクトリによらずリポジトリのものを使う）。スクリプトは公開 URL の応答で判定するので、旧名の Worker が workers.dev を切った状態で残っていると見分けられない。

```bash
node scripts/deploy-legacy-redirect.ts
```

スクリプトは、次の両方を満たすときだけ `wrangler deploy -c wrangler.legacy-redirect.jsonc` を呼ぶ。名前を変える前に打つと、同じ名前の本番の Worker を転送用で上書きするため。

- 新しい URL の `/api/health` が 200 で ok を返す
- 旧 URL の `/api/health` が Worker の無い名前の 404（本文が API のエラーの形でない。本番の Worker が返す `not_found` の 404 では止まる）か、転送用の Worker の 410 の `moved`（やり直し）を返す。届かない、200、503 などほかの応答では止まる（本番の D1 が落ちて 503 を返している間も、旧名はまだ本番の Worker のため）

置いた後は、旧 URL の `/` が新しい URL の `/` への 302 に、旧 URL の `/api/health` が 410 の `moved` になるまで、1分（5秒おきに13回）まで確かめ直す。届かなければ失敗で終わる。置いた Worker はそのまま残るので、ダッシュボードで動きを確かめ、要らなければ下の「外し方」で消す。止まったときは、理由がエラーに出る。テストは `scripts/deploy-legacy-redirect*.test.ts`（外への作用を差し替える）と `test/legacy-redirect*.test.ts`（Workers の実行環境）。

### 外し方

旧 URL に来る人がいなくなったら、ダッシュボードの Workers & Pages で `scrum-guild` を開き、Settings の Delete で消す。消すと旧 URL は 404 に戻る。消した後で本番の Worker を旧名に戻すことはしない（`PUBLIC_ORIGIN` が新しい URL のため）。移す当日に戻すときの手順（名前と版を組で戻す）は、上の「本番の URL を banmen に移す」の「当日に戻すとき」。転送用の Worker を置いた後に戻すときは、先に転送用の Worker を消してから名前を戻す（旧名が空いていないと名前を戻せない）。

## 本番の D1 と R2 を banmen に移す

本番の D1 を `scrum-guild` から `banmen` に、R2 のバケットを `scrum-guild-attachments` から `banmen-attachments` に移す（#1518、親 #1416）。D1 も R2 も作った後に名前を変えられないので、新しく作り、今のデータを写し、`wrangler.jsonc` の binding の向き先を替える版を出す。Worker は作り直さないので、シークレット、URL、Cookie の名前は変わらず、写したセッションでログインが続く。

2026-11-23 の切り替えは、この手順をたどらずに行った。切り替えの PR（#1520）を写す前にマージし、続けて v0.21.0 を publish したため、本番は空の `banmen` と `banmen-attachments` で動き始めた。人が空のままでよいと決め、旧 D1 `scrum-guild` と旧バケット `scrum-guild-attachments` は消した（#1522）。運用者は組織と最初の管理者を作り直す（上の「マイグレーションをまとめ直したとき」の手順 5）。下の手順は、次にデータを写して本番の D1 を移すときに使う。

D1 はスキーマも `d1_migrations` もそのまま写すので、写した後のデプロイには当てるマイグレーションが無い。スキーマの直しは混ぜず、上の「マイグレーションをまとめ直したとき」の #256 の作り直しは移した後も残ったまま。

いちばんの危険は順番の取り違えにある。切り替えの PR が `main` に入った後、`banmen` へ流し込む前に Release を publish すると、デプロイが空の `banmen` に全マイグレーションを当て、空の本番に切り替わる。煙のテストは空の D1 でも通るので、自動では戻らない。このため、切り替えの PR は当日の手順 5 で写せたと確かめた後、publish の直前にマージする。`main` へのマージは本番に出ないので、遅らせても失うものは無い。

コードにメンテナンスモードは無い。写す間はチームに告知して使わない時間を作り、書き込みを止める。告知には、その間にセッションの失効、API トークンの取り消し、パスワードの変更、メンバーの除外をしないことも入れる。書き出した後に旧 D1 へ書かれたものは新しい D1 に入らず、取り消したはずの権限が新しい D1 で生き返るため。cron の書き込み（期限切れの行の掃除、お試しの期限切れの停止、容量の警告）は、新しい D1 で次の回にやり直されるので、失われても困らない。

書き出したファイルは、顧客のデータ、メールアドレス、パスワードのハッシュを含む。`umask 077` のもとで `mktemp -d` で作ったディレクトリ（以下 `$dir`）に置き、iCloud Drive、Dropbox、Time Machine の対象のディレクトリを使わない。リポジトリ、Issue、チャットにも置かない。`$dir` はそのシェルにしか残らないので、作ったときに表示したパスを控え、別のシェルで続けるときは `dir=<控えたパス>` を入れ直してから打つ。

### 前日まで

1. ucan-lab のアカウントで、空の D1 `banmen`（置き場所は自動）とバケット `banmen-attachments`（上の「R2」の手順。公開アクセスは無効）を作る（2026-11-24 に作成済み、D1 の ID は `55d9a51f-bb3f-483c-8051-1d867c0f9ce8`）。`pnpm exec wrangler d1 info banmen` の `uuid` と PR の `database_id` の一致も見ておく。全組織の添付を写す前に、`pnpm exec wrangler r2 bucket dev-url get banmen-attachments` が無効と返し、`pnpm exec wrangler r2 bucket domain list banmen-attachments` が空を返すことも確かめる
2. `wrangler.jsonc` の `database_name`、`database_id`、`bucket_name` と、`scripts/preview-config.ts` の `PRODUCTION_DATABASE_ID` を新しい資源に替える PR を作り、当日の手順 5 まで開けておく
3. `main` のほかの変更を Release で出し切る。切り替えの Release に切り替えだけを載せれば、失敗したときの原因を切り替えに絞れるため
4. 流し込みが通るかを1回確かめる。使い捨ての D1（例 `banmen-import-check`）を作り、下の当日の手順 2 と同じく書き出して流し込む。落ちずに終わることと、かかった時間を控え、使い捨ての D1 と書き出したファイルを消す。落ちたら当日に進まず、原因（大きすぎる行、外部キーの順など）を直す手順を先に決める
5. R2 を写す道具を用意する。R2 の Overview の「Manage API tokens」で、期限（TTL）を当日の翌日までにした一時のトークンを作る。権限は Object Read & Write で、対象は `scrum-guild-attachments` と `banmen-attachments` の2つだけにする（旧バケットは当日の手順 10 で空にするので書き込みも要る）。手元の `rclone` には、設定ファイルに残さず環境変数で渡す。`RCLONE_CONFIG_R2_TYPE=s3`、`RCLONE_CONFIG_R2_PROVIDER=Cloudflare`、`RCLONE_CONFIG_R2_ENDPOINT=https://71293a3c23974c311b4c82b3f977049b.r2.cloudflarestorage.com` はそのまま `export` し、キーの2つは `read -rs RCLONE_CONFIG_R2_ACCESS_KEY_ID; read -rs RCLONE_CONFIG_R2_SECRET_ACCESS_KEY; export RCLONE_CONFIG_R2_ACCESS_KEY_ID RCLONE_CONFIG_R2_SECRET_ACCESS_KEY` で入れ、シェルの履歴に値を残さない。値を履歴やリポジトリ、Issue、チャットに残したら、失効させて作り直す
6. `rclone sync r2:scrum-guild-attachments r2:banmen-attachments --s3-no-check-bucket` で1回写しておく。当日は差分だけで済む
7. チームに止める日時を知らせる

### 当日

1. チームに、使わない時間に入ったことを告げる。手順 8 で再開を告げるまで、使わない時間は続く
2. 書き出して流し込む。書き出しは毎時 0 分（添付の掃除が動く）をまたがない時刻に始める

   ```sh
   umask 077; dir=$(mktemp -d); echo "$dir"
   pnpm exec wrangler d1 export scrum-guild --remote --output "$dir/scrum-guild.sql"
   pnpm exec wrangler d1 execute banmen --remote --file "$dir/scrum-guild.sql"
   ```

3. 写せたかを確かめる。新しい D1 は publish までどの Worker にもつながらず、流し込んだ直後の中身は書き出したファイルと一致するはず
   - `pnpm exec wrangler d1 export banmen --remote --output "$dir/banmen.sql"` で書き出し、`diff "$dir/scrum-guild.sql" "$dir/banmen.sql"` が何も出さない（表、索引、トリガー、値までそろっている）
   - `pnpm exec wrangler d1 execute banmen --remote --command "PRAGMA foreign_key_check"` が何も返さない
   - `d1_migrations` の行の数が `migrations/` のファイルの数と同じ
   - どれかが合わなければ、publish もマージもせずに下の「当日に戻すとき」へ進む
4. `rclone sync r2:scrum-guild-attachments r2:banmen-attachments --s3-no-check-bucket` で差分を写し、`rclone check r2:scrum-guild-attachments r2:banmen-attachments` が違いを出さないことを確かめる。違いが ETag（複数に分けて上げたファイル）だけなら `--size-only` を付けて見直す
5. 書き出した後に旧 D1 へ人が書いていないかを確かめる。`pnpm exec wrangler d1 export scrum-guild --remote --output "$dir/scrum-guild-2.sql"` で書き出し直し、`diff "$dir/scrum-guild.sql" "$dir/scrum-guild-2.sql"` の違いを1行ずつ見る。表でなく行の中身で決め、違いがすべて次の cron の書き込み（`src/server/scheduled/`）なら進む
   - 消えた行: `sessions`、`oauth_states`、`rate_limits`、`api_tokens` のうち、期限（`expires_at` など）が書き出した時刻より前の行。保持期限を過ぎて消えた `wiki_pages`、`wiki_page_revisions` の行。毎時 0 分の掃除が消した、付く先の無い `attachments` の行。既読から日が経って消えた `notifications` の行
   - 足された行と変わった行: 容量の警告の `notifications` と `organizations` の警告の列。お試しの期限切れで停止した `organizations` の停止の列と、それを記す `change_logs` の行
   - それ以外（`api_tokens` の取り消し、期限内のセッションの削除、`organizations` の停止や契約のほかの列、ほかの表の行）が1つでもあれば、人が書いている。`banmen` を作り直して手順 2 からやり直す（ID が変わるので PR を直す）
6. マージの前に `git fetch origin` し、`git log --oneline origin/production..origin/main` が何も出さないことを確かめる。出たら、切り替え以外の変更が Release に混ざるので、先にそれを出し切ってから戻る。続けて切り替えの PR をマージし、Release を publish する。ビルドのログで、当てるマイグレーションが無いことと、煙のテストが通ったことを見る
7. 切り替え前からログインしていたブラウザで `https://banmen.ucan-lab.workers.dev/` を開き、ログインし直さずに組織の画面が出ることを見る。既存のタスク、Wiki のページ、添付ファイル、プロフィール画像を開き、新しい添付ファイルを上げて開く。あわせて次を見る
   - Worker の Settings の Bindings で、`DB` が `banmen`、`ATTACHMENTS` が `banmen-attachments` を指す
   - Workers Logs で、毎分の cron がエラーを出さない
   - `pnpm exec wrangler r2 bucket dev-url get banmen-attachments` が無効と返し、`pnpm exec wrangler r2 bucket domain list banmen-attachments` が空を返す
8. チームに再開を告げる
9. publish の後の最初の毎時 0 分を待つ。お試しの停止と添付の掃除は毎時 0 分にしか動かず、毎分の cron は期限切れの行や消去対象の応答などが無い回に掃除のログを出さないので、手順 7 では新しい資源で動いたかを確かめられない。Workers Logs で `job` が `cleanup-attachments` の info のログに `complete: true` が出て、同じ時刻に error が無いことを見てから次へ進む
10. 旧 D1 `scrum-guild` を消す。旧バケットは、`rclone size r2:scrum-guild-attachments` と `rclone size r2:banmen-attachments` で対象と中身を確かめてから、`rclone purge r2:scrum-guild-attachments` で空にし、ダッシュボードで消す（一時のトークンはバケットを消す権限を持たないので、`rclone purge` の最後のバケットの削除は失敗してよい）。ダッシュボードの D1 と R2 の一覧に旧名が残っていないことを確かめる
11. 後始末をする。一時の R2 のトークンを失効させ、`rm -r "$dir"` で書き出したファイルを消し、`RCLONE_CONFIG_R2_*` の環境変数を外す

### 当日に戻すとき

どの道でも、日を改めるなら当日の手順 11 の後始末をその日のうちに行い、次の日の前日の手順 5 でトークンを作り直す。`banmen` に流し込んだ顧客のデータを残さないよう、`banmen` は消して作り直す（ID が変わるので PR を直す）。`banmen-attachments` に写した全組織の添付も、`rclone purge r2:banmen-attachments` で空にしてから後始末をする（バケットは残して次の日に使う）。

- 手順 6 のマージの前に止まったとき: 本番は旧資源のまま動いている。チームに再開を告げる。PR はマージしていないので、`main` は旧資源を向いたまま
- 手順 6 でマージした後、ビルドが版を切り替えずに止まったとき（Time Travel のブックマークを取れない、マイグレーションを当てられない、版を上げられない。上の「デプロイが失敗で終わったとき」）: 本番は旧資源のまま動くが、`main` は新しい D1 を向いている。同じ日のうちに直して publish し直せないなら、再開を告げる前に、切り替えの PR を revert する PR を `main` に入れる
- 手順 6 の煙のテストに落ちたとき: デプロイのスクリプトが切り替え前の版へ自動で戻すので、本番は旧資源のまま動く。すぐに切り替えの PR を revert する PR を `main` に入れる
- 手順 7 の確かめで壊れていると分かったとき: 旧資源を消す前なら、手元で `wrangler rollback <切り替え前の版の ID> --message "<理由>"` を打つ（上の「コードを戻す」）。切り替え前の版は旧 D1 と旧バケットにつながるので、旧資源のまま再開できる。続けて上と同じく PR を revert する。publish から rollback までに新しい D1 に書かれたものは旧 D1 に入らない。その間の書き込みは、`pnpm exec wrangler d1 export banmen --remote --output "$dir/banmen-after.sql"` と手順 3 の `"$dir/banmen.sql"` の `diff` で見つける。トークンの取り消し、メンバーの除外、組織の停止、パスワードの変更があれば、同じ操作を旧 D1 の側でやり直す

マージした後に戻すどの道でも、revert が `main` に入るまでは、再開を告げず、ほかの Release も publish しない。publish すると、写した時点の古い `banmen` に切り替わり、再開後に旧 D1 へ書かれたものが見えなくなる。

### 移し終えた後

- 切り替え前の版（#1518 より前の Release）へは rollback しない。旧 D1 と旧バケットを消した後なので、その版は存在しない資源につながり、全部の API が失敗する。壊れたら、直した版を Release で出す（上の「戻したあと」）
- `banmen` の Time Travel は、流し込みを終えた時刻より前へ戻さない。それより前は空か流し込みの途中の状態になる。上の「DB を戻す」で、流し込みより前に取ったビルドのログのブックマークは旧 D1 のものなので使えない

## GitHub の Organization を banmen-dev に移す

GitHub の Organization を `scrum-guild-dev` から `banmen-dev` に改名する（#1427、親 #1416。`docs/naming.md` の「識別子」）。リポジトリは `banmen-dev/app` と `banmen-dev/website` になる。改名は人が行い、セッションは GitHub と Cloudflare の設定を変えない。

改名してもリポジトリの ID（`1425341812`）は変わらない。プレビューの起動と掃除は ID で照合するので、名前の変更では止まらない（上の「番号付き PR から Builds を起動する」）。旧名へのアクセス（Web、API、`git`）は、旧名が空いている間だけ GitHub が新しい名前へ転送する。誰かが旧名で Organization を作ると転送が切れ、その人が作った `scrum-guild-dev/app` に、過去のリンクと古い remote が向く。古い remote で `git pull` すると、その人のコードを取り込む。旧名は自分たちで取らずに空けておく（2026-11-23 に決めた）。誰かが取ったときに困らないよう、リポジトリの中のリンクと全員の remote は新しい名前に変えておく。

### 前に要るもの

- 本番の URL を移し終えている（上の「本番の URL を banmen に移す」の「当日」の手順 8 まで）。改名は、その当日と別の日に行う。同じ日に重ねると、Builds や Release が止まったときに、どちらの変更のせいか切り分けられないため
- プレビュー（上の「名前を scrum-guild から banmen に移す」）と見本の Worker（`docs/development.md` の「見本の Worker」）の名前の変更が済み、それぞれの Builds が新しい名前で動いている
- 改名の後の直しの PR（#1460。リンクと名前を `banmen-dev` にする）を用意できる状態にしておく。マージは改名の後にする。先に入れると、新しい名前の URL が 404 になる

### 改名の前

1. `https://github.com/banmen-dev` が 404 で、名前が空いていることを確かめる。`banmen` は別の人が使っている（2026-11-23 に確かめた）
2. 開いている PR と、走っている Actions と Builds が無いことを確かめる。改名の最中に Webhook や Builds が起きたときに、どちらの名前で動いたか切り分けにくいため
3. チームに、改名の日時と、改名の後に各自が手元の remote を変えること（下の「改名の後」の手順 3）を知らせる

### 改名

1. GitHub の Organization の Settings の General で、Organization の名前を `banmen-dev` に変える
2. 改名を終えた時刻を控える

### 改名の後

1. 次の一覧を順にたどる。どれかが動かないときは、下の「戻すとき」を読む
   - Cloudflare の GitHub App: Cloudflare の接続の一覧に `banmen-dev` が出て、許可しているリポジトリが `banmen-dev/app` と `banmen-dev/website` の2件だけになっている。出ないときは、Cloudflare 側の GitHub 接続フローから認可し直す（上の「Workers Builds の接続」。GitHub の App のページから入れただけでは接続先として登録されない場合がある）
   - Builds の接続先: 本番 `banmen`、見本 `banmen-design`、プレビュー `banmen-preview`、紹介サイト `scrum-guild-website` の4つの Worker の Settings の Builds で、接続先が新しい名前を指し、Git 連携のエラーが無い。古い名前のままなら、「Disable builds」を挟んで接続し直し、ブランチ、コマンド、build watch paths、API トークンが前のままであることを見て有効に戻す（上の「Workers Builds の接続」の 2026-11-03 の記録と同じ）
   - Release の GitHub App: Organization の Settings の GitHub Apps に入ったまま、`app` のリポジトリを許可している
   - Ruleset: `refs/tags/v*` の `release-tags` と `refs/heads/production` の `release-production` の2つの Ruleset が残り、`release-tags` の bypass が管理者（Repository role の Admin）だけ、`release-production` の bypass が Release の GitHub App だけになっている（上の「Workers Builds の接続」）
   - Environment `release`: リポジトリの Settings の Environments に残り、保護の設定が前のまま
   - プレビューの Webhook: リポジトリの Settings の Webhooks の Recent Deliveries に失敗が無い。改名の後に番号付き PR を1つ更新し、プレビューの Builds が起きることを見る
   - GitHub OAuth App: 本番と開発用の OAuth App の持ち主と Client ID が変わらず、本番の GitHub のログインが通る（上の「GitHub OAuth App」）
   - Dependabot: リポジトリの Insights の Dependency graph の Dependabot に `npm` と `github-actions` の2つが出てエラーが無く、「Check for updates」か次の定期の実行で依存の更新の PR が新しい名前のリポジトリに出る（`.github/dependabot.yml`）
   - claude.ai/code の環境: クラウドの環境 `scrum-guild`（`docs/development.md` の「クラウド環境」）のリポジトリが `banmen-dev/app` を指し、新しいセッションで clone できる
2. #1460 の PR をマージする。その後の Release で、Builds が `production` からビルドし、本番の `/api/health` が新しい版を返すことを見る。この Release までは、改名の後の Builds が実際に動いたとは扱わない
3. 各自が、手元の clone とワークツリーの remote を新しい名前に変える。変えた後に `git fetch` が通ることを見る

   ```bash
   git remote set-url origin git@github.com:banmen-dev/app.git
   ```

4. チームの全員が手順 3 を済ませたことを確かめる

### 戻すとき

旧名が空いている間は、Organization の名前を `scrum-guild-dev` に戻せば、リポジトリの URL は元に戻る。戻した後も、上の「改名の後」の手順 1 の一覧を、旧名でたどり直す。#1460 をマージした後に戻すときは、#1460 を revert する PR も入れる。誰かが旧名を取った後は戻せないので、新しい名前のまま直す。

## 組織

### お試しの期限切れの停止

毎時 0 分の cron（`0 * * * *`）が、お試しの期限（`organizations.trial_ends_on`、UTC の日付）が今日（UTC）より前で、停止していない組織を、一時的な停止にする（`src/server/scheduled/suspend-expired-trials.ts`、書き込みは `docs/data-model.md` の「書き込みの単位」のお試しの期限切れによる停止）。期限の当日までは使え、期限の翌日（UTC）に入って1時間のうちに止まる。運用者が先に止めた組織と、運用者が作った組織（期限が無い）は変わらない。止めた組織の変更の履歴（`change_logs`）には、`operator` も空の行が `suspend` で残り、組織の管理の画面には「システム」の操作として出る。

ベータの間（2026-12-03 から）は会員が作る組織に期限を付けず、マイグレーション `0058_clear_trials_for_beta.sql` で停止していない組織の期限も外したので、この処理は止める組織を見つけない。`0058` を当てる前に期限で止まった組織は、運用の画面で再開する（再開で期限も空になる）。正式の開始でお試しを戻すと、また動く。

`0058` を当ててから新しい版に切り替わるまでの間（と、`0058` の後に版を戻した間）は、古い版が期限付きの組織を作りうる。`0058` は1回しか当たらないので、新しい版を出した後に Cloudflare の D1 のコンソールで次を流し、行が残っていれば同じ UPDATE（`UPDATE organizations SET trial_ends_on = NULL WHERE trial_ends_on IS NOT NULL AND suspended_at IS NULL;`）を当て直す。

```sql
SELECT id, slug, trial_ends_on FROM organizations WHERE trial_ends_on IS NOT NULL AND suspended_at IS NULL;
```

Workers Logs で `job: "suspend-expired-trials"` のログを見る。

- `level: "info"`: 止めた組織の件数（`suspended`）。止める組織が無い回は何も出ない
- `level: "warn"`（`limited: true`）: 止めた件数が1回の上限（200件）に届いた。積み残しは次の回に止まる。続けて出るなら、期限切れがたまっている
- `level: "error"`（`code: "internal"`）: 組織は止まったが、その履歴を書けなかった。`organization_id` が組織の ID、`changes` が書こうとした履歴の `changes_json`、`at` が停止の日時、`error` が例外の名前。組織の停止は残り、ほかの組織の処理は続く。履歴は、このログの値から手で補う（`change_logs` に、`entity_type` が `organization`、`action` が `suspend`、`operator` と `actor_user_id` と `workspace_id` が空の行を足す）

同じ毎時0分の cron は、停止の処理に続いて未添付ファイルの掃除も行う。片方が失敗しても残りを実行し、両方を終えてから最初の失敗を投げる。止める文が失敗した場合は、次の回（1時間後）で同じ条件の組織を止め直す。添付の掃除のログは上の「R2」で確かめる。1回に止める組織は、期限の古い順に200件まで（`SUSPEND_EXPIRED_TRIALS_LIMIT`）で、残りは次の回に回る（履歴の書き込みが D1 の呼び出し数の上限に当たらないため）。

お試しの期限切れの停止を追加する前の版へ戻すと、戻し先のコードは `0 * * * *` の式を表に持たず、毎時 0 分に例外で失敗する。triggers は版と一緒に戻らないので、戻すときは「手元の準備」の手順で、戻し先の `wrangler.jsonc` の triggers を当て直す。

### 停止と再開

運用の画面（`/operator`。運用者だけが開ける）の組織の一覧から行う。

停止する。

1. 組織の行の「停止する」を押す。確認のダイアログが開く
2. 停止の理由を選ぶ。支払いの遅れなどで止めるだけなら「一時的に止める」、解約なら「解約」
3. 「停止する」を押す。一覧の組織の行の「詳細」を開き、「停止 <日>」を確かめる。解約なら「<日> に消す」も出る

- 停止した組織には、管理者を含め誰も入れない。停止していなければ入れた人の画面は「この組織は停止しています。運用者に問い合わせてください。」で、ほかの人の画面は「見つかりません」。問い合わせの窓口は運用者
- 停止した組織にしか入れない人も、セッションは消えず、ログインできる。組織の選択の画面（`/`）に、その組織が停止していることと、運用者に問い合わせることが出る。再開すれば、ログインし直さずに入れる
- 「解約」の消す予定日は、停止した日時の UTC の日付の30日後。停止中に解約へ切り替えたときの数え方は、下の「停止の理由を変える」。一覧に出る日付（停止した日も UTC の日付）と、`organizations.purge_on` が同じ値
- 取り込み（#67）と日をまたぐ処理を作るときに、`suspended_at` の組織を飛ばす
- お試しの期限が過ぎた組織は、上の「お試しの期限切れの停止」で自動で止まる。止まった組織は一時的な停止と同じ状態（消す予定日は無い）で、運用者は同じ手順で再開か解約への切り替えができる。運用者が止めた組織の停止の理由は、この定期処理が変えない

停止の理由を変える（再開しない）。

1. 停止中の組織の行の「停止の理由を変える」を押す。今の理由を選んだ状態でダイアログが開く
2. もう一方の理由を選び、「変える」を押す。停止した日時は変わらない。一覧の行の「詳細」を開き、消す予定日の印を確かめる

- 解約に変えると、変えた日の UTC の日付の30日後が消す予定日になる。一時的な停止に変えると、消す予定日の印が消える
- 今と同じ理由には変えられない
- 解約で消す予定日を過ぎた組織（予定日が今日（UTC）より前）は、一時的な停止に変えられない。行に「停止の理由を変える」が出ず、「消す予定日を過ぎたので、再開も停止の理由の切り替えも管理者の指名もできません」と出る（自分用の行は指名の操作が無いので、「管理者の指名も」を除いた文言が出る）

再開する。

1. 停止中の組織の行の「再開する」を押す。確認は出ない
2. 一覧に「詳細」が残る場合は開き、停止日と消す予定日の印がないことを確かめる。「詳細」がなければ停止の印もない。要約は最優先の状態だけを示すため、要約の文言だけでは判断しない。元どおり入れる

- 再開した時点で、お試しは終わる。同じ文で組織のお試しの期限（`trial_ends_on`）を空にするので、期限を過ぎて自動で止まった組織も、再開の後は定期処理で止まらない（期限を過ぎていない組織を再開したときも同じ）。お試しの期限より前に支払いを受けたときは、期限が過ぎて止まるのを待ち、止まった後に再開する。お試しを、停止させずに終える操作は無い。断られた再開（409）と、停止、停止の理由の変更では期限を変えない
- 解約で消す予定日を過ぎた組織（予定日が今日（UTC）より前）は再開できない。行に「再開する」が出ず、「消す予定日を過ぎたので、再開も停止の理由の切り替えも管理者の指名もできません」と出る（自分用の行は「管理者の指名も」を除いた文言）。境目は下の「解約した組織のデータを消す」の SQL のガードと同じで、予定日の当日までは再開できる。画面を開いた後に日付が変わって断られたときも、同じ理由が出る（API は 409 の `purge_due`）。予定日を過ぎた後に戻す道は無い。顧客が戻るなら、データを消した後に組織を作り直す
- 停止、再開、停止の理由の変更は、その組織の変更の履歴（`change_logs`。`entity_type` が `organization`、`action` が `suspend`、`resume`、`update`、`operator` に運用者のログインの ID）に残る
- 履歴の書き込みに失敗しても、操作は成功する。このとき `organizations` の状態を正とし、Workers Logs の `reason: "組織の状態は書けたが、変更の履歴を書けなかった"` の行（`operation`、`action`、`organizationId`、`changes`（`changes_json` と同じ前後の値）、`at`（操作の日時）、`error`（例外の名前）が付く）を見て、欠けた履歴の行を手で補う
- 一覧が「状態が変わっていました」と出したときは、別の画面で先に操作が済んでいる。読み直した一覧を見て、必要なら操作し直す

### 契約を切り替える

ベータの間は決済サービスとつながない。支払いをアプリの外（請求書、振込など）で受けたら、その組織の契約を運用の画面で切り替える（`docs/business.md` の「契約と支払いの管理」）。

1. 組織の行の添付ファイルの上限の列で、値の下の契約の印（「チーム・月払い」の形。契約の無いチーム用の組織は「未契約」）を確かめ、「プランを変える」を押す。今の契約を選んだ状態でダイアログが開く（未契約なら今の人数の上限を満たす最小の定額プランを月払いで選ぶ。50人を超える場合は個別を選ぶ）
2. プラン（スモール、チーム、ビジネス、プロ、個別）と支払いの周期（月払い、年払い）を選び、「変える」を押す。一覧の契約の印と、人数と添付ファイルの上限が変わる

- 上限はプランの値になる（スモールは3人と10GB、チームは15人と30GB、ビジネスは30人と100GB、プロは50人と100GB。追加容量の口数があれば容量に足す）。契約のある組織の行には「人数と容量の上限を変える」が出ない
- 個別に決めた上限を契約にする場合は「個別」を選び、人数（1〜10,000人）と標準の添付容量（1〜102,400GBの整数）を入れる。人数は51人以上に限らない。追加容量は標準容量に足し、通常プランへ戻しても口数は残す。確認に上限の低下や今の人数・使用量の超過が出たら、付けてよいかを確かめる。個別の値が空の古い契約は、先に「プランを変える」で値を設定してから追加容量を変更する
- お試し中の組織は、契約するとお試しが終わり、期限で止まらない。期限切れで止まっていた組織は、契約しても止まったままなので、続けて「再開する」を押す
- 停止中の組織も切り替えられる。プランを下げて人数が上限を超えても、今いる人は残り、上限を下回るまで、まだ数えられていない人の招待と管理者への指名だけが止まる。確認に注意が出る
- 自分用の組織の行には「プランを変える」が出ない（API は 409 の `personal_organization`）。解約で消す予定日を過ぎた組織の行にも出ない（API は 409 の `purge_due`）
- 契約を外して未契約に戻す操作は無い。払われなくなったら一時的な停止にし、やめるなら解約で停止する（上の「停止と再開」）。契約の期間（更新日）はアプリに持たないので、更新の時期は運用者がアプリの外で管理する
- ダイアログを開いた後に別の画面で契約が変わっていたら「状態が変わっていました」と出て変わらない。読み直した一覧を見て、必要なら変え直す
- 変更はその組織の変更の履歴に残る。組織の管理の画面では、契約が変わると前後の契約を、同じ契約で上限を揃えると変わった上限の前後の値を出す。履歴の書き込みに失敗したときの扱いは停止と同じ（Workers Logs の `operation` は `organization-plan-update`）
- 個別契約の導入前の版へコードを戻して通常プランへ切り替えると、使われない個別の2列が残る場合がある。旧版はその列を参照せず、現在の版で契約を書き直すと空に戻る。個別値のCHECKは列単体の範囲だけを守り、プランとの組は制約にしない。

#### 既存の50人ビジネス契約を付け替える

新しいプランを選べる Release が本番に出た後、運用者が組織ごとに行う。既存の人数上限は、運用者が保存するまで50人のまま。

1. 運用の画面で契約の印が「ビジネス」で人数の上限が50人の組織を見つける。契約条件と実際の人数を確認し、「プランを変える」を開く。
2. 30人に揃えるなら「ビジネス」を選んだまま、50人を維持するなら「プロ」を選ぶ。支払いの周期を確認する。ビジネスのままなら今の上限より下がることを表示する。今の人数が30人を超えると、人数の超過も表示する。今いる人は残り、人数が上限を下回るまで新しい人の招待と管理者への指名が制限される。
3. 変更後の人数と容量を確認し、「変える」を押す。標準容量はどちらも100GBで、既存の追加容量の口数を引き継ぐ。
4. 一覧で、ビジネスなら上限30人、プロなら上限50人になったことと、契約の印・容量を確認する。

### 追加容量を変える

自分用の組織に個別契約が残る不整合な状態では、標準値の有無にかかわらず追加容量の変更を409で断る。画面にも変更操作を出さない。

支払いを受けたら、契約済みのチーム用か自分用の行の「追加容量を変える」を押す。＋10GB と ＋50GB の口数（それぞれ0〜100）を選び、自分用では支払いの周期も選び、変えた後の容量を確かめて確定する。未契約のチーム用には先にプランを付ける。チーム用の周期は現在の基本プランとそろえ、周期を変えるときは「プランを変える」を使う。自分用はパーソナルの契約を作り、追加容量だけを請求する。

契約の無い自分用の上限を以前に値で変えていた場合も、初回の契約作成で標準の1GBに口数を足した容量へ切り替わる。確認画面の現在の上限と変更後の上限を確かめ、下がる場合は注意を確認する。未契約の自分用は0口でも契約の行を作り、以後は値で上限を変えられない。

一覧の上限と口数、組織の変更の履歴を確かめる。管理者もプランの節で口数を見られる。人数とワークスペース数の上限は変わらない。口数を減らして上限を超えても既存のファイルは残り、新しい保存は上限の検査で断られる。両方0口に戻しても契約の行は残る。解約で消す予定日を過ぎた組織には操作を出さない。同時の契約変更は断られるので、一覧を読み直してからやり直す。

### 人数と添付ファイルの上限を変える

契約の無い組織（お試し中の組織、まだ契約を付けていない組織など）の上限を、値で変える。契約のある組織の上限はプランで決まり、ここでは変えられない（API は 409 の `plan_managed`）。

1. 組織の行の添付ファイルの上限の下の「人数と容量の上限を変える」を押す。今の上限に合う段階（小さい組織、標準）か、合わなければ「ほかの値」に今の値を入れた状態でダイアログが開く
2. 段階を選ぶか、「ほかの値」に人数の上限（人）と添付ファイルの上限（GB の整数）を入れ、「変える」を押す。一覧の上限が変わる

- 自分用の組織（`kind` が `personal`）の行には「人数と容量の上限を変える」が出ない（添付ファイルの上限の値は出る）。自分用の容量は「追加容量を変える」で増減する（運用者の操作は API トークンでは呼べないので、CLI では変えられない）。サーバーの `organization-quota-update` は契約が無い間は自分用の上限も受けるが、自分用の人数の守りは上限の値でなく `kind` で行うので、人数の上限を上げても人は増えない。自分用の添付ファイルの上限は、パーソナルの標準容量に追加容量の口数を足して決まる
- 停止中の組織も変えられる。人数を今の人数より小さくしても、今いる人は残り、上限を下回るまで、まだ数えられていない人の招待と管理者への指名だけが止まる
- 添付ファイルの上限を上げると、80% の通知の日時（`attachment_quota_warned_at`）が空に戻る
- ダイアログを開いた後に別の画面で上限が変わっていたら「状態が変わっていました」と出て変わらない。読み直した一覧を見て、必要なら変え直す
- 変更は、その組織の変更の履歴（`action` が `update`、変わった列の前後の値）に残る。履歴の書き込みに失敗したときの扱いは停止と同じ（Workers Logs の `operation` は `organization-quota-update`）

### 管理者の指名し直し

組織の行の「管理者を指名」から行う。指名し直しは、その組織の変更の履歴に運用者の操作として残る。

- 解約で消す予定日を過ぎた組織（予定日が今日（UTC）より前）には指名し直せない。行に「管理者を指名」が出ず、「消す予定日を過ぎたので、再開も停止の理由の切り替えも管理者の指名もできません」と出る。ダイアログを開いた後に日付が変わって断られたときも、理由が出る（API は 409 の `purge_due`）。消している途中で組織の中に行を足さないため。ただし、断る判定と組織の中への書き込みは別の DB なので、判定の直後に日付が変わる窓は残る。その窓で書かれた行は、下の「解約した組織のデータを消す」を流し直せば消える

- 自分用の組織（`kind` が `personal`）には指名し直せない。行に「管理者を指名」が出ず、管理者の状態の印も出ない（API は 409 の `personal_organization`）。自分用は持ち主の1人だけで使い、運用者の指名で2人目の管理者が入らないようにするため。最初の管理者を書けず、組織の行も戻せなかった二重の失敗で、管理者のいない自分用が残ったときは、そのアカウントの自分用の枠が塞がり、指名し直しでも直せない。直すときは、その組織を「解約」で停止し（上の「停止と再開」）、消す予定日を過ぎてから下の「解約した組織のデータを消す」で行を消す。行が消えれば、本人は自分用を作り直せる
- 運用者が自分を管理者に指名するのは、画面が断る自分の GitHub のログインに限らず、手順として行わない。自分の Google のメールアドレスで指名して招待の URL を自分で開くことと、アカウントに結んでいない別の GitHub のアカウントで指名することは、仕組みでは止められない（`docs/requirements.md` の「組織と運用者」）
- 組織の中を見る必要があるときは、その組織の管理者に頼んで、組織のユーザーとして招待か指名をしてもらう

### パスワードで指名された人が登録できないとき

- 期限切れ、取り消し、URL の紛失の場合は、指名した本人とメールアドレスを確認し、指名し直して新しい URL を本人にだけ渡す。前にパスワードを設定した人は、次の指名でそのパスワードを使う。
- URL を使い切った後に画面が止まった場合は、まず設定したパスワードで通常のログインを試す。
- 指名し直しても本人の知らないパスワードを求められるときは、同じアドレスの資格情報がすでにある。資格情報は組織間で共通なので、指名をやり直しても変わらない。#259 の再設定手段が使えるまでは、本人が使える GitHub または Google の手段で指名する。使える別の手段が無いときは運用側で個別に対応する。
- パスワード指名を有効化した版を戻すときは、発行済みの指名の扱いを確認する。古い版ではログイン手段を確認して結ぶ修正が入っていないため、有効なパスワード指名を残した状態でその版へ戻さない。

### 削除した Wiki のページを戻す

Wiki の削除したページの題・本文・過去版は、削除日時から30日間保持する。保持中も通常の画面と API からは404になる。復元は運用者が行い、利用者向けの復元画面は持たない。

1. 依頼者と対象組織を確かめ、組織の ID と、送られた Wiki のページの URL のページ ID を控える。停止・解約で消している組織にはこの手順を使わない。
2. 現行のリポジトリで `node scripts/restore-wiki-page.ts <組織の ID> <ページの ID>` を実行し、復元する SQL を生成する。このスクリプトは DB に触れない。
3. 組織とページの ID を見比べ、生成した1文を人が `wrangler d1 execute banmen --remote --command` で流す。セッションは本番に流さない。更新して返った `id` が対象のものなら復元できた。0件なら別組織、削除していない、保持期限が過ぎた、または版が残っていないので、条件を外してやり直さず調査する。
4. 依頼者が元の URL を開いて読めることを確かめる。復元で版番号と本文は変えない。

復元は対象のページだけを戻す。削除時に1段上へ移った子ページは現在の場所に残し、後から足した子や移した子も動かさない。元の親が同じ Wiki の生きたページで、復元したページが10段以内ならそこへ戻す。親が削除済み、欠けている、循環している、または深すぎれば最上段へ戻す。戻したページは兄弟の末尾に置く。

毎分の定期処理は、削除から30日経過した版を DB ごとに1回32件まで消し、版が無くなったページの最新の題と本文を1回32件まで固定の題「-」と空の本文へ置き換える。ページ行は親の外部キーと削除記録のため残す。固定の題はメタデータとして容量に数える。失敗や処理の残りは次の回で続ける。掃除の前でも30日経過したページは復元できない。定期処理が止まると期限後も内容が残るので、`cleanup-wiki` の失敗を調べ、復旧後の実行で減ることを確かめる。

### 解約した組織のデータを消す

解約で停止し、消す予定日を過ぎた組織の D1 の行を、すべて消す。消すのは、組織の中のすべての表の、その組織の行と、共通の表にある請求管理者の変更履歴（`billing_admin_events`）、請求管理者の指名（`billing_administrators`）、組織の契約（`organization_contracts`）、Stripe の顧客との対応（`stripe_customers`）の行と、最後に `organizations` の行。Stripe 側の顧客とサブスクリプションは消さないので、先に Stripe で解約を済ませておく。手順は人が手元（上の「手元の準備」）で実行する。Claude のセッションと自動のデプロイは `--remote` の `wrangler d1` を実行しない。

消さないもの。

- アカウント（`accounts`、`account_logins`）。ほかの組織でも使うので残る。どの組織にも入れなくなったアカウントをどうするかは #407 で決める
- セッション（`sessions`）。セッションはアカウントに結ぶので、組織を消しても消さない。入れる組織を失った人のセッションは消さない（アカウントがあればログインできる）。消えるのは、ログアウトと期限切れ

消した行は戻せない。Time Travel（上の「DB を戻す」。直近30日まで）は DB の全体を戻し、その後に書かれたほかの組織のデータも失うので、この組織だけを戻す手段にはならない。一方で、消した後も最大30日は、Time Travel に消す前の状態が残る。この組織のデータが D1 から跡形もなく無くなるのは、消してから30日後。

Wiki、お気に入り（`favorites`）、依頼先（`delegatees`）、タスクの前後関係（`task_dependencies`）、組織の契約（`organization_contracts`）、請求管理者の指名と変更履歴（`billing_administrators`、`billing_admin_events`）、Stripe の顧客との対応（`stripe_customers`）、作業ログ（`work_logs`。#1931）の表を足した版以降は、コードを戻した場合も削除に使うスクリプトは現行版を使う。これらの表を知らない古い版のスクリプトは外部キーで止まるため使わない。お気に入りは Wiki のページやタスクなどの対象より先に、タスクの前後関係はタスクより先に、依頼先はタスクを消した後、作業ログはストーリー、タスク、ユーザーより先に、請求管理者の変更履歴・指名と契約と Stripe の顧客との対応は組織を消す前に消す。

この手順を本番で初めて使う前に、#406（外部キーの子の列の索引）を済ませる。#406 が無いと、親の行を消す文が子の表を全組織の分まで読み、DB が大きいと1文が時間の上限に当たる。

消す予定日を過ぎた組織は、運用の画面からも API からも再開できず、一時的な停止にも切り替えられない（409 の `purge_due`。上の「停止と再開」）。境目は消す SQL のガード（`purge_on < date('now')`）と同じなので、ガードが真の組織を、消している間に戻されることはない。消している途中の組織を戻す道は無いので、消し始めたら終えるまで進める。

1. 運用の画面（`/operator`）の組織の一覧で、その組織の行の「詳細」を開く。「停止 <日>」と「<日> に消す」が出ていて、消す日が今日（UTC）より前であることを確かめる。「<日> に消す」が無い組織（一時的な停止）と、消す日が今日か先の組織は消さない。名前の列の slug を控える
2. 組織の ID を確かめる。運用の画面には ID が出ないので、控えた slug で引く。`suspended_at` と `purge_on` が空でなく、`purge_on` が今日（UTC）より前であることも見る

   ```bash
   pnpm exec wrangler d1 execute banmen --remote --command "SELECT id, slug, name, suspended_at, purge_on FROM organizations WHERE slug = '<slug>'"
   ```

3. 消す SQL を、リポジトリの外（`/tmp`）へ書き出す。スクリプトは DB に触らず、組織の ID を埋めた `DELETE` を1行に1文で書くだけ（コメントの行は無い）。ID は小文字の UUID の形だけを受ける。以降の段は、同じシェルで `id` を使う

   ```bash
   id=<組織の ID>
   node scripts/purge-organization.ts "$id" > "/tmp/purge-$id.sql"
   ```

   書き出した SQL は、外部キーの子から順に表ごとの `DELETE` を並べ、組織の中の行の後に請求管理者の変更履歴、請求管理者の指名、契約の行の順で消し、最後に `organizations` の行を消す。どの文にも「その組織が解約で停止していて、`purge_on` が今日（UTC）より前」の条件が付く。ID を取り違えても、一時的な停止の組織、停止していない組織、消す日が今日か先の組織、無い ID では1行も消えない。
   D1 の行を消す前に、その組織の添付ファイルのキーも `/tmp` に書き出す。失敗したら先へ進まない。途中から再開するときは、最初に書き出したファイルを上書きせず保持する（行を消した後はキーを引けない）。

   ```bash
   if [ -e "/tmp/purge-$id.attachments.json" ]; then
     echo "書き出し済み。上書きしない"
   else
     pnpm exec wrangler d1 execute banmen --remote --json --command "SELECT object_key FROM attachments WHERE workspace_id IN (SELECT id FROM workspaces WHERE organization_id = '$id')" > "/tmp/purge-$id.attachments.tmp" &&
       jq -e '.[0].success == true and (.[0].results | type == "array")' "/tmp/purge-$id.attachments.tmp" &&
       mv "/tmp/purge-$id.attachments.tmp" "/tmp/purge-$id.attachments.json"
   fi
   jq '.[0].results | length' "/tmp/purge-$id.attachments.json"
   ```

   本来の名前（`.json`）のファイルは、`wrangler` が成功を返し、`jq` で `success` が真で `results` が配列だと確かめた後にだけできる。`wrangler` か `jq` が失敗したら `.json` はできず、最後の `jq` が誤りで止まる。そのときは `/tmp/purge-$id.attachments.tmp` を消してから、この段を流し直す。`.json` が既にあれば書き出さない（流し直しで、行を消した後の空の結果に上書きしないため）。最後の `jq` が返す数（添付が無ければ 0）を控える。
4. 流す前の数を控える。`--count` は、組織の slug と停止の状態（`suspended_at`、`purge_on`）と、`organizations` と消す表ごとの、その組織の行の数を返す1行の `SELECT` を書き出す。出力の `slug` が手順 1 で控えた slug と同じであることを確かめる（違えば ID を取り違えているので、ここで止まる）。出力を手元に残し、手順 6 で比べる

   ```bash
   pnpm exec wrangler d1 execute banmen --remote --json --command "$(node scripts/purge-organization.ts --count "$id")" | tee "/tmp/purge-$id.before.json"
   ```

5. まず、書き出したファイルの先頭6文（お気に入り、組織とワークスペースそれぞれの Wiki の版、ページ、取り込み元の応答）だけを1文ずつ流す。版は1文32件、ページも版と子が残っていない葉から1文32件ずつ、取り込み元の応答（`task_source_payloads`）も1文32件ずつ消す。`node scripts/purge-organization.ts --count "$id"` の数える文を使い、`wiki_page_revisions`、`wiki_pages`、`task_source_payloads` がすべて0になるまで先頭6文を繰り返す。0になったら、下のループでファイル全体を1文ずつ流す。先頭6文を再実行しても安全である。

   1文ずつ流す。`--file` は使わない。`--file` は取り込みの API を使い、流している間は D1 全体がクエリに答えなくなる（wrangler が「your D1 database will be unavailable to serve queries」と出す）。`--command` の1文は、ほかのクエリと並んで動く。文が誤りを返したら、そこで止まる

   ```bash
   while IFS= read -r statement <&3; do
     echo "$statement"
     pnpm exec wrangler d1 execute banmen --remote --command "$statement" || { echo "ここで止まった: $statement" >&2; break; }
   done 3< "/tmp/purge-$id.sql"
   ```

   止まっても、ループ全体の終了コードは 0 になる。「ここで止まった」が出ていないことを見てから手順 6 へ進む（出ていても、手順 6 の表で見分けられる）。

   ファイルは標準入力でなく3番で読む。標準入力で渡すと、ループの中のコマンドが標準入力を読んだときに残りの行を読んでしまい、その後の文が流れない。
6. 残りを数え、手順 4 の数と比べる

   ```bash
   pnpm exec wrangler d1 execute banmen --remote --json --command "$(node scripts/purge-organization.ts --count "$id")"
   ```

   表の上の行から順に当てはめる。

   | 流した後 | 起きたこと | すること |
   | --- | --- | --- |
   | `organizations` が 1 で、`suspended_at` か `purge_on` が空 | 消している間に再開された。一部の行が消えた組織が動いている。画面と API は予定日を過ぎた組織の再開を断るので、D1 を直に書き換えたときだけ起こる | 流し直さない（条件に当たって何も消えない）。どうするか（もう一度解約で停止し、予定日の後に消し直すなど）は、その組織の管理者と話して人が決める |
   | 全部 0（`suspended_at` と `purge_on` は空） | 消し終えた | 手順 7 へ進む |
   | `organizations` が 1 で、ほかのどれかが手順 4 の数より減っている | 途中で止まった | 手順 5 を同じ順でもう一度流す |
   | 全部が手順 4 の数のまま | 条件に当たって、何も消えていない | 手順 2 の値を見直す（一時的な停止、消す日が今日か先、ID の誤り）。手順 5 が最初の文で誤りを返して止まったときもこの形になるので、そのときは誤りを見て流し直す |

7. 書き出した JSON の `results` の `object_key` ごとに、次のコマンドで R2 のファイルを消す。キーが対象の `<組織の ID>/` で始まることを確かめてから `<キー>` に入れ、すべての削除の成功を確かめる。失敗したキーはやり直す

   ```bash
   pnpm exec wrangler r2 object delete "banmen-attachments/<キー>" --remote
   ```

   Cloudflare のダッシュボードで R2 のバケット `banmen-attachments` のオブジェクトの一覧を開き、`<組織の ID>/` の前方一致で絞る。残り（D1 に行の無いファイルを含む）があれば消し、一覧を再読み込みして残りが無いことを確かめる。プロフィール画像のファイル（`<組織の ID>/avatars/` の下。行は手順 5 の `user_avatars` の削除で消え、手順 3 で書き出す添付の一覧には入らない）と、消せずに残ったファイルは、ここで接頭辞ごと消える。wrangler 4.153 には R2 の一覧のコマンドが無いので、この最後の確認にはダッシュボードを使う。ここまで人が手元で行い、セッションは実行しない。
8. 消したことを #220 にコメントで残す。書くのは、消した日（UTC）と組織の ID。このリポジトリは公開なので、slug と組織の名前（顧客を表しうる）と、実在の個人名は書かない
9. 書き出したファイル（`/tmp/purge-$id.sql`、`/tmp/purge-$id.before.json`、`/tmp/purge-$id.attachments.json`、残っていれば `/tmp/purge-$id.attachments.tmp`）を消す

- 途中で止まったら（通信が切れた、D1 が誤りを返した）、手順 5 を同じファイルでもう一度流す。どの文にも条件が付き、`organizations` の行を最後に消すので、条件は最後の文まで当たり続け、残った行から消える。消し終えた後にもう一度流しても誤りにならない
- 1文は D1 の1クエリとして動き、1クエリの時間の上限（30秒）を超えると、その文は何も消さずに誤りを返す。親の行を消す文は、外部キーの検査で子の表をほかの組織の分まで読むので、時間は消す組織の大きさでなく DB 全体の大きさで決まる。索引（#406 で足す）が揃うまでは、DB が大きいと1文が上限に当たりうる。同じ文で繰り返し止まるなら、流し直しを続けず、#406 を待つ
- 組織の中の表を足したときは、消す文も足す（`docs/development.md` の「入口を守る規則」の、表を足すときの箇条書き。足し忘れると `test/purge-organization.test.ts` が落ちる）

## 鍵の入れ替え

接続の認証情報の暗号鍵を、取り込みを止めずに新しい版へ入れ替える。定期の入れ替えをするときと、鍵が漏れた疑いがあるときに行う。鍵そのものの作り方と形は、上の「接続の認証情報の鍵」にある。

仕組み: 毎時 0 分の定期処理（`src/server/scheduled/rotate-credential-keys.ts`）が、`credential_key_version` が現行（シークレットの最大の版）より小さい暗号文を、組織ごとに復号して現行の鍵で暗号化し直す。1回に200件、200組織、20秒を上限にし、残りは次の回に続ける（位置は R2 の `system/rotate-credential-keys-cursor`）。書き直しは、読んだときの暗号文と版のままの行だけに当て、同じ間に認証情報を更新した接続は上書きしない。同期の続きの位置は保つ。書き直しと重なった同期の回は、その回だけ中断して次の回に続く。`updated_at` と変更の履歴は動かさない。停止中の接続、停止した組織の接続も書き直す。件数が多いと、古い鍵を外せるまでに時間がかかる（5,000件で約25時間）。

手順（人が手元で行う。Claude のセッションと自動のデプロイは `--remote` の `wrangler d1` を実行しない）:

1. 新しい版の鍵を足す。シークレットは読み戻せないので、鍵の値は必ず保管場所（パスワード管理など）に控える。先に `openssl rand -base64 32` で新しい鍵を作って保管場所に写し、今ある**すべての版の鍵**（保管場所から取る）と新しい鍵を並べた JSON を1行で作り、標準入力から入れる（シェルの履歴とファイルに鍵を残さない）。新しい版は今の最大より大きい整数にし、同じ版を書き換えない

   ```bash
   # 例: 版 1 を残して版 2 を足す。2回目以降は、今ある版の分だけ read を増やし、JSON の版を直す（版 2 → 3 なら "2" と "3"）
   read -rs OLD && read -rs NEW && printf '%s\n%s\n' "$OLD" "$NEW" \
     | node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{const [o,n]=s.trim().split("\n");console.log(JSON.stringify({"1":o,"2":n}))})' \
     | pnpm exec wrangler secret put CONNECTION_CREDENTIAL_KEYS
   ```

   `read -rs` は入力を隠して読む。`OLD` は保管場所の版 1 の値、`NEW` は控えた新しい鍵。入れたら `/api/health` を読み、HTTP 200 と `credentialKeys: "ok"` を確かめ、既存の接続の同期が成功することも確かめる（health は形式しか見ないので、古い鍵を落としていても ok になる）
2. 次の毎時 0 分の後、残りを数える。新しい版を `<N>` として次を流す。読み取りだけで、認証情報の値は出さない

   ```sh
   pnpm exec wrangler d1 execute banmen --remote --command "SELECT credential_key_version, COUNT(*) AS n FROM connections WHERE credential_key_version IS NOT NULL GROUP BY credential_key_version"
   ```

   `<N>` より小さい版の行が無くなれば、古い版の暗号文は残っていない。数が減らないときは、Workers Logs で `job: "rotate-credential-keys"` を探す。`skipped` が0でなければ、復号できない暗号文がある（その版の鍵を、先に外したか、足し忘れた）。外した鍵を戻して次の回を待つ。戻せない鍵の暗号文は、下の「鍵を失ったとき」に従う。`limited: true` は1回の上限に当たった印で、次の回に続く。ログの `skipped` は参考で、確かめは SQL で行う
3. `<N>` より小さい版が0件になったことを確かめてから、古い版の鍵をシークレットから外す（手順 1 と同じ形で、残す鍵だけを入れ直す）。D1 の Time Travel（30日）や定期の書き出しから書き直し前の時点へ戻すと、古い版の暗号文が戻り、外した鍵では復号できない。戻したときは、手順 2 の SQL で確かめ、戻った行は各自が登録し直す。余裕があれば、Time Travel の保持期間が過ぎてから外す。外した後は `/api/health` と同期を確かめる。新しい接続は現行の版で書くので、古い版は増えない
4. 巡回を終えて残りが無いと、定期処理は版が変わらない限り1日に1回だけ調べ直す。復号できない行（`skipped`）が残る間は、巡回を終えた印を付けず、毎時全組織を巡る（D1 の読み取りが増える）。原因の暗号文を片付ければ止まる。ログの `skipped` には、復号できない行のほかに、D1 の読み取りの失敗も数える。巡回の位置の R2 のキー `system/rotate-credential-keys-cursor` は、添付の容量と組織の消去の対象に入らない（認証情報も組織の ID 以外も入らない）。待たずに確かめたいときは、手順 2 の SQL を使う

戻し方: 現行の版の鍵（`<N>`）は、足した直後から新しい暗号文に使われるので、手順 2 の SQL で `<N>` の行が0件でない限り、外してはいけない。外すと、その行はどの鍵でも復号できず、各自の登録し直しになる。戻したいときは `<N>` を残したまま、さらに大きい版を足す。

鍵が漏れた疑いがあるとき: 書き直しは、今の D1 の行を新しい鍵にするだけで、漏れた鍵で作った暗号文は D1 の Time Travel（30日）と、`wrangler d1 export` で書き出したファイルに残る。漏れた鍵とそれらを両方持つ人は、PAT と API キーを復号できる。入れ替えに加えて、取り込み元（GitHub の PAT、Backlog の API キー）での失効と再発行を、各自に依頼し、書き出したファイルを消す。

鍵を失ったとき: 失った版の暗号文は復号できない。書き直しは、その行を書き換えずに飛ばして `skipped` に数え、該当する接続の同期は「認証情報を復号できない」で失敗する。管理者は次を各自に伝える。

- 接続の画面で、自分の接続の認証情報（GitHub の PAT、Backlog の API キー）を、取り込み元で発行し直して入れ直す。入れ直した接続は、次の同期から新しい認証情報を使い、暗号文は現行の版になる
- 持ち主が去った接続や、持ち主が入れ直せない状態で止まった接続（`member_left`、`owner`、`leader` で止めた接続）は、画面から入れ直せない。管理者かリーダーが、その接続を削除する（削除すると認証情報の列が空になり、手順 2 の SQL の行からも外れる）

入れ直しと削除が済んだ後、手順 2 の SQL で、失った版の行が無いことを確かめる。

## 本番で壊れたとき

運用者は、通知や問い合わせが来たら、発生時刻（タイムゾーン込み）、症状、影響を受けた操作を控える。[本番で壊れたことに気づく手段](development.md#本番で壊れたことに気づく)と、下の手順を使って影響と戻す範囲を判断する。

### Monitors の通知を受けたとき

1. Cloudflare のダッシュボードで ucan-lab のアカウントの Observability → Monitors を開き、該当する通知の対象、データセット、条件、集計期間を確かめる。本番 Worker `banmen` が対象なら、通知の集計期間とその前後を Workers Logs で見る。通知の設定と受信の確認は #1796 で行う。
2. 同じ種類のエラーがいつから何件出ているかを調べ、直前の Workers Builds の実行結果と Deployments の切り替え時刻を照らし合わせる。定期の確認で Issue が立ったときは、Issue にある検知時刻と `/api/health` の応答を起点にする。ログは `job` の処理名で絞る。詳しくは下の[定期処理の成功時刻](#定期処理の成功時刻)。
3. 運用者が本番の `/api/health` の HTTP ステータス、`database`、`credentialKeys`、`version` と、影響を受けた操作の状態を確かめる。ヘルスチェックが 200 でも、個別の操作は失敗しうる。見えた影響、版、時刻を関係者に共有し、復旧が必要なら下の手順へ進む。

### Workers Logs で調べる

Cloudflare のダッシュボードの Workers & Pages で本番 Worker `banmen` を選び、Observability の Events（Workers Logs）を開く。時刻の範囲を絞り、API の失敗は `operation`、`status`、`code` で探す。エラー画面や応答で `cf-ray` が分かるときは、ログの `requestId` と照合する。ログの項目は [API のエラーとログ](development.md#api-のエラーとログ)を参照する。画面の例外は下の「画面のエラー」の手順で追う。

共有するときは時刻、件数、操作名、エラーコードなど調査に必要な情報に絞り、認証情報や利用者の情報がログに残っていないかを確かめる。

### 定期処理の成功時刻

本番の `GET /api/health` を認証なしで呼び、HTTP 200 の応答にある `lastScheduledSuccess` を見る。項目は毎分の `* * * * *`、15分ごとの `*/15 * * * *`、毎時の `0 * * * *`。値は式ごとの最後の成功時刻（UTC、ISO 8601）で、その回の仕事がすべて成功すると更新される。途中で失敗した回は前回の値を保つ。

記録がまだ無いか、R2 の読み取りに失敗したり1秒で応答が無かったりすると、その式の値は `null` になる。共有プレビューは R2 を持たないため、3項目とも常に `null` を返す。

初回の実行間隔を過ぎても `null` のままか時刻が古い場合は、式が起動しているかと、起動した回のどの仕事が失敗したかを Workers Logs で確認する。成功時刻の記録や読み取りのエラーは `job` が `scheduled-success` の行にあり、`reason` はそれぞれ `write_failed`、`read_failed`。

取り込みの間隔を `IMPORT_SYNC_CRON` で変えるときは、同じ PR でヘルスチェックと監視が見る式も見直す。

### 復旧する

- 直前の配信で壊れ、D1 のデータを戻す必要がなければ、運用者は[コードを戻す](#コードを戻す)に従う。戻し先が今の D1 と互換で、必要な設定やシークレットを保つことを確かめ、版の ID を明示して rollback する。配信で cron やルートも変えたときは、[戻るもの、戻らないもの](#戻るもの戻らないもの)に従って設定を当て直す。安全な戻し先が無い場合は修正版を Release で出す。
- D1 のデータが壊れていれば、運用者が復元時点と、その後に失われる全組織の書き込みの影響を確かめ、復元するかを決める。戻す場合は[DB を戻す](#db-を戻す)に従い、復元後のスキーマで動く版を先に稼働させてから、D1 `banmen` を指定したブックマークへ戻す。復元時点以後に行った失効やアクセス制限を適用し直す。

### 復旧を確認する

`/api/health` の応答と想定した `version`、障害が出た操作、Workers Logs のエラーの推移を確かめる。復旧した範囲と時刻を共有し、戻した場合は[戻したあと](#戻したあと)に従って修正を進める。

### 画面のエラー

画面で捕まえていない例外と Promise の拒否は、Workers Logs に `level: "error"`、`source: "client"` の1行で残る（送り方と受け方は `docs/development.md` の「本番で壊れたことに気づく」）。届いたことを知らせる通知は無いので、出した後や「画面が動かない」と言われたときに見る。

探し方: Cloudflare のダッシュボードの Workers & Pages で `banmen` の Observability を開き、Events（Workers Logs）で `source` が `client` のものに絞る。版ごとに見るなら `version`（Worker の版）か `clientVersion`（画面の版）、画面ごとなら `route` で絞り、`name` と `message` でまとめる。

項目の意味:

| 項目 | 意味 |
| --- | --- |
| `requestId` | 送信を受けた呼び出しの `cf-ray` |
| `kind` | `error`（捕まえていない例外）か `unhandledrejection`（捕まえていない Promise の拒否） |
| `name` | 例外の名前（`TypeError` など）。英字40字までに合わなければ `Error` |
| `message` | メッセージ。サーバーが次の順に `…` に伏せた先頭200字: 1. `スキーム://` から末尾までと、V8 の `Invalid regular expression: /…/` の元の文字列 2. 引用符の種類ごとに最初の引用符から最後の引用符まで（1つだけなら末尾まで） 3. 最初の「`: `」か「` in `」の後ろを末尾まで 4. 英字だけでない語（数字、`@`、`/`、`.`、`-`、`_`、英字でない文字を含む語）と UUID。伏せすぎることが多い（`can't save 'x'` は `can'…'`、`Unexpected token "x" in JSON` は `Unexpected token "…" in …` になる）ので、元の文言は `name` と場所から、手元で再現して確かめる。Error でない拒否は文字列ならそのまま、ほかは `Non-Error rejection (<型>)` |
| `location` | 起きた場所の1か所（`file`、`line`、`column`）。`file` は `/_app/` の下のファイルで、ほかのオリジンや拡張機能なら `external`。場所が取れなければ `null` |
| `route` | 画面の `route.id`（`/[slug]/w/[id]/plan` など）。当たらない経路は `null` |
| `clientVersion` | 画面の版（Release の `vX.Y.Z`。#1165 より前の版は build のコミットの SHA）。開いたままの古い画面からは、前の版が来る。形の合わない値（英数字と `.`、`_`、`-` の64字まででない）は `invalid` |
| `version` | 受けた Worker の版 |
| `browser` | `family`（`chrome`、`firefox`、`safari`、`edge`、`other`）、`major`（主な版）、`mobile` |

誰のエラーか、IP、URL のクエリはログに残らない。ただし、回数の上限を数える D1 の `rate_limits` には、IP のキー（`client-error:<IP>`、IPv6 は /64 と /48）が、最長の窓（10分。フィードバックの送信を出した後は1時間）を過ぎて毎分の掃除が消すまで残る（`docs/data-model.md` の `rate_limits`）。送信は10分に、同じ IP（IPv6 は /64）から20回、IPv6 の /48 から40回、全体で300回までで、超えた分と、同じページで同じエラーの2回目からは残らない。数が少ないから影響が小さいとは限らない。Origin の検査はブラウザの外（`curl` など）からは偽れるので、行は誰でも作れる。画面の外から来た行を見分ける手段は無く、手元で再現できるかで確かめる。

残る危険（受け入れた）: `message` の伏せ方は、引用符、区切り（`: `、` in `）、英字でない文字を目印にする。英字だけの値（人の名前や英単語のパスワードなど）が、引用符の外で、区切りに当たらない位置に入る文言は、伏せられずに残りうる。ログを読めるのは運用者（Cloudflare のアカウントのメンバー）だけ。読んだ行を Issue などに貼るときは、`message` に利用者の値が残っていないかを見てから貼る。

元の位置へ戻す: `file` は build で圧縮したファイルなので、`clientVersion` の版を手元で同じに build し、ソースマップで元のファイルと行に戻す。`clientVersion` は画面が送る値なので、`vX.Y.Z` の形か16進の SHA であることを確かめてから使う（`-` で始まる値やブランチ名を git に渡さない）。`vX.Y.Z` なら、そのタグを完全な名前（`refs/tags/vX.Y.Z`）で下の `<版か SHA>` に使う。SHA（#1165 より前の版）なら、`git fetch origin` の後に `git merge-base --is-ancestor <SHA> origin/main` が 0 で終わる（`main` に入ったコミットである）ことを確かめてから使う。ブランチを push できる人が選んだコミットを、運用者の端末で build しないため。

1. その版のワークツリーを切る: `git fetch --tags origin && git worktree add worktrees/client-error-<版か SHA の先頭7字> <版か SHA>`。切ったワークツリーで [ワークツリーで作業する](development.md#ワークツリーで作業する) に従い、pnpm の保存先を確認してから依存を入れる。
2. 本番と同じ版で、ソースマップを出して build する: `APP_VERSION=<clientVersion の値> pnpm exec vite build --sourcemap hidden`。`hidden` は JS に参照を足さないので、出る JS は本番と同じ（2026-10-27 に確かめた）。`build<file>` があることを確かめる。無ければ版か依存が違う
3. 行と列を戻す（`column` は1から数え、ソースマップは0から数えるので1を引く）

```sh
node --input-type=module -e "
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(process.cwd() + '/node_modules/.pnpm/node_modules/');
const { TraceMap, originalPositionFor } = require('@jridgewell/trace-mapping');
const [file, line, column] = process.argv.slice(1);
console.log(originalPositionFor(new TraceMap(readFileSync('build' + file + '.map', 'utf8')), { line: Number(line), column: Number(column) - 1 }));
" <file> <line> <column>
```

4. 終わったら `git worktree remove worktrees/client-error-<SHA の先頭7字>` で消す

## 最初の請求管理者の指名（#1240）

本人に通常のアカウントでログインし `/auth/billing` のアカウントIDを共有してもらう。運用者は同画面の「最初の請求管理者を指名」で組織slugとIDを入力する。業務を利用する組織管理者の指名とは独立しており、請求専用の人を組織管理者にしない。本人が届いた指名を承諾すると請求管理者になる。

承諾後の追加・解除は現在の請求管理者が同画面で行う。交代は新担当者の指名・本人承諾が済んでから元担当者を解除する。契約の行か Stripe の顧客がある組織の最後の担当者は解除できない（#1904）。Stripe の顧客、サブスクリプション、支払い方法、請求書は組織に結ぶので、交代で変わらない。Stripe の請求書と通知のメールの送り先は、新しい担当者がカスタマーポータル（「支払いを管理する」）で自分のメールアドレスに変える。問い合わせを受けたら、この手順を案内する。後任がいないと最後の担当者は外れられない（運用者は承諾済みの担当者がいる組織に追加指名できない）ので、組織の側で後任を立ててもらう。Checkout の支払いから webhook の反映までの間に最後の担当者が自分を外すと、顧客と契約が付いた後に担当者が0人になりうる。そのときは、承諾済みの担当者がいないので、運用者が「最初の請求管理者を指名」で指名し直す。ベータ中のプラン変更・支払いの受付は既存の運用者の契約変更手順を使う。

組織を消すSQLは `scripts/purge-organization-sql.ts` の最新版で生成する。請求の監査・権限行を organizations より先に消す。コードを戻してもスキーマは戻さず、古い版のpurge生成器は新しい請求の子行を知らないので使わない。古い版の組織作成失敗の補償削除が扱うのは請求行が無い作成直後の組織だけである。

### 最新50件より前の請求管理者の履歴を調べる

請求画面の「担当者の変更履歴」は最新50件だけを表示する。共通DBの `billing_admin_events` は、それより前の行も保持し、表示件数を超えたことや操作の回数制限を理由に消さない。組織の消去時に、その組織の履歴も消す。指名などが続いて調べたい操作が画面の50件から外れた場合は、次の読み取りで調べる。アプリの表示は今回も最新50件のままにする。

未承諾指名の自動失効は、指名元の解除または最初の担当者の承諾と同じトランザクションで行う。その自動失効ごとの独立した履歴行は作らないため、指名時の履歴と、それに続く指名元の解除・初回承諾の履歴を照合する。現在の指名の状態は履歴とは別の `billing_administrators` が保持する。

この調査は人の運用者が行う。Cloudflare のダッシュボードで D1 の共通DB（現在は `banmen`）の Console を開き、以下の `SELECT` だけを実行する。組織ごとにDBを分けた後も、業務用のDBでなく共通の表を持つDBを選ぶ。セッションは本番への問い合わせを実行しない。調査のために組織の中の表や認証情報を読む必要はない。

1. 問い合わせの対象の組織名とslugを運用の画面で確かめる。slugは英小文字と数字で始まる英小文字・数字・ハイフンの2〜40字だけを使い、次の `<確認したslug>` を置き換える。返った名前とslugが問い合わせの対象であることを再確認し、組織のIDを控える。行が無い・別の組織なら先へ進まない。

   ```sql
   SELECT id, slug, name
   FROM organizations
   WHERE slug = '<確認したslug>'
   LIMIT 1;
   ```

2. 返った小文字のUUIDを `<確認した組織のID>` に入れ、その組織の履歴だけを50件読む。`organization_id` の条件はどの回も外さない。必要な列だけを選び、日時とIDの降順にそろえる。共通の表の索引（`organization_id, created_at DESC, id DESC`）で読むため、全組織を走査せず小分けに調査できる。

   ```sql
   SELECT id, created_at, action, actor_account_id, target_account_id
   FROM billing_admin_events
   WHERE organization_id = '<確認した組織のID>'
   ORDER BY created_at DESC, id DESC
   LIMIT 50;
   ```

3. さらに前を見るときは、直前の結果の最後の行の `created_at` と `id` をそのまま控える。日時はDBのUTC表記（ミリ秒3桁の `YYYY-MM-DDTHH:mm:ss.sssZ`）、IDは小文字のUUIDであることを確かめ、次の2つの日時の欄に同じ値、IDの欄に控えたIDを入れる。画面に整形した日時へ置き換えず、SQLの文字列の引用符を含む値も入れない。

   ```sql
   SELECT id, created_at, action, actor_account_id, target_account_id
   FROM billing_admin_events
   WHERE organization_id = '<確認した組織のID>'
     AND (
       created_at < '<直前の最後の行のcreated_at>'
       OR (created_at = '<直前の最後の行のcreated_at>' AND id < '<直前の最後の行のid>')
     )
   ORDER BY created_at DESC, id DESC
   LIMIT 50;
   ```

   結果の最後の行で日時とIDを更新して繰り返し、結果が空になったら、最初に読んだ行より前の履歴まで読み終えている。同時刻の行もIDで続きを決めるため読み落とさず、新しく履歴が追加されても件数の位置を使うページングのように境目がずれない。調査中に追加された新しい行も必要なら、手順2から読み直す。

調査結果にはアカウントIDが含まれる。問い合わせに必要な範囲で扱い、全件をIssueやチャットに貼らない。日時・操作・必要な対象だけを確認してから結果を伝える。更新・削除や、件数の上限を外した全件取得で代用しない。
