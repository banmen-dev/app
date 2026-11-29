// 鍵の入れ替えで、接続の認証情報の暗号文を現行の鍵で書き直す文（src/server/scheduled/rotate-credential-keys.ts が使う）。
// 定期処理が共通の表から読んだ組織の ID から、この中だけで組織の入口を作る。入口は外へ出さない。
// 組織の中の表だけを使い、共通の表とは結合しない。接続は、ワークスペースを organization_id で絞って組織に結ぶ
import { sql } from 'kysely';
import { orgDb } from './entries.ts';
import { issueVerifiedOrganization } from './verify-organization.ts';

export type OutdatedCredential = { id: string; credential_ciphertext: string; credential_key_version: number };

// 鍵の版が belowVersion より古い暗号文を持つ接続を、ID の昇順で afterId の次から limit 件読む。
// 停止中や閉じたワークスペースの接続も含める（古い鍵を外す前に、暗号文を残さないため）。削除した接続は認証情報の列が空なので入らない
export async function readOutdatedCredentials(
  env: Env,
  organizationId: string,
  belowVersion: number,
  afterId: string,
  limit: number,
): Promise<OutdatedCredential[]> {
  const db = orgDb(env, issueVerifiedOrganization(organizationId));
  const rows = await db.rows(
    db.statement((q) =>
      q
        .selectFrom('connections')
        .select(['id', 'credential_ciphertext', 'credential_key_version'])
        .where('workspace_id', 'in', (eb) =>
          eb.selectFrom('workspaces').select('id').where('organization_id', '=', db.organizationId),
        )
        .where('credential_key_version', '<', belowVersion)
        .where('credential_ciphertext', 'is not', null)
        .where('deleted_at', 'is', null)
        .where('id', '>', afterId)
        .orderBy('id')
        .limit(limit),
    ),
  );
  return rows.flatMap((row) =>
    row.credential_ciphertext === null || row.credential_key_version === null
      ? []
      : [
          {
            id: row.id,
            credential_ciphertext: row.credential_ciphertext,
            credential_key_version: row.credential_key_version,
          },
        ],
  );
}

export type CredentialRewrite = {
  id: string;
  from: { ciphertext: string; keyVersion: number; stamp: string };
  to: { ciphertext: string; keyVersion: number; stamp: string };
};

// 読んだときの暗号文と版のままの行だけを書き換える。読んだ後に認証情報を更新・消去された接続は0件になり、上書きしない。
// 同期の続きの位置（sync_state_json の credential）は、同じ認証情報の指紋だったときだけ新しい指紋に写す。
// updated_at と変更の履歴は動かさない（本人の操作ではなく、見える値が変わらないため）。書き換えた行の数を返す
export async function rewriteCredential(env: Env, organizationId: string, rewrite: CredentialRewrite): Promise<number> {
  const db = orgDb(env, issueVerifiedOrganization(organizationId));
  const result = await db.run(
    db.statement((q) =>
      q
        .updateTable('connections')
        .set({
          credential_ciphertext: rewrite.to.ciphertext,
          credential_key_version: rewrite.to.keyVersion,
          sync_state_json: sql<string>`CASE WHEN json_extract(connections.sync_state_json, '$.credential') = ${rewrite.from.stamp} THEN json_set(connections.sync_state_json, '$.credential', ${rewrite.to.stamp}) ELSE connections.sync_state_json END`,
        })
        .where('id', '=', rewrite.id)
        .where('workspace_id', 'in', (eb) =>
          eb.selectFrom('workspaces').select('id').where('organization_id', '=', db.organizationId),
        )
        .where('credential_ciphertext', '=', rewrite.from.ciphertext)
        .where('credential_key_version', '=', rewrite.from.keyVersion)
        .where('deleted_at', 'is', null),
    ),
  );
  return result.changes;
}
