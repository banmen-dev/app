---
name: incident
description: Banmen の本番障害で、Workers Logs の調査、Monitors の通知への対応、Worker の rollback と D1 の Time Travel を運用者に案内する。
disable-model-invocation: true
---

# 本番障害の調査と復旧

本番での確認と操作は運用者が手元で行う。セッションは手順書と運用者が共有した結果を読み、次に確認する項目と判断材料を案内する。セッションから本番の URL、Cloudflare のダッシュボードや API には接続しない。ここに出てくる `wrangler rollback`、`wrangler d1 time-travel`、`--remote` を付けた `wrangler d1` などの本番コマンドは、運用者に案内するためのもの。運用者から実行を頼まれても、セッションでは打たない。

1. 発生時刻とタイムゾーン、症状、影響を受けた操作を運用者から聞く。[本番で壊れたとき](../../../docs/operations.md#本番で壊れたとき)を読み、通知がきっかけなら Monitors の対象と集計期間を確かめるよう案内する。
2. [Workers Logs で調べる](../../../docs/operations.md#workers-logs-で調べる)に従い、運用者が本番 Worker `banmen` の Events を発生時刻の前後で絞る。`requestId`、操作名、状態コード、件数、稼働中の版と直前のデプロイ時刻から影響を見立てる。画面の例外は[画面のエラー](../../../docs/operations.md#画面のエラー)を参照する。共有を求めるのは秘密や利用者の情報を除いた要約に限る。
3. コードを戻す場合は、[手元の準備](../../../docs/operations.md#手元の準備)と[コードを戻す](../../../docs/operations.md#コードを戻す)を案内する。運用者がアカウントと Worker を確認し、Deployments で戻し先の版の ID を特定する。D1 のスキーマ、設定、シークレットとの互換を確かめたうえで、手元で版の ID を指定して `wrangler rollback` を行う。安全な版が見つからなければ修正版を Release で出す手順へ進む。
4. D1 のデータが壊れていれば、[DB を戻す](../../../docs/operations.md#db-を戻す)を案内する。運用者が復元時点と、その後に失われる全組織の書き込みの影響を確かめ、復元するかを決める。復元する場合は、復元後のスキーマで動く版を先に稼働させ、D1 `banmen` のブックマークを確認してから、手元で Time Travel を実行する。復元時点以後に行った失効やアクセス制限を適用し直すよう案内する。
5. [復旧を確認する](../../../docs/operations.md#復旧を確認する)に沿って、運用者が `/api/health` の応答、稼働中の版、障害が出た操作、エラーの推移を確かめる。復旧状況と残る影響をまとめ、戻した場合は[戻したあと](../../../docs/operations.md#戻したあと)を案内する。
