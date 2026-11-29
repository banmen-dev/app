// 鍵の入れ替え。接続の認証情報の暗号文のうち、現行（シークレットの最大の版）より古い鍵で暗号化したものを、現行の鍵で書き直す。
// 運用者が新しい版の鍵を足すと、次の毎時の回から始まる。手順は docs/operations.md の「鍵の入れ替え」
// 復号できない暗号文（外した鍵の版、壊れたもの）は書き換えず、件数だけをログに出す。鍵も平文も暗号文も、ログにも例外にも出さない
import { credentialStampOf } from '../import/credential-stamp.ts';
import { currentCredentialKeyVersion, reencryptCredential } from '../crypto/credential.ts';
import { commonDb, readOutdatedCredentials, rewriteCredential } from '../db/index.ts';

const JOB = 'rotate-credential-keys';
// アップロードのキー（先頭が UUID の組織 ID）と重ならない内部の進捗。認証情報は入れない
const CURSOR_KEY = 'system/rotate-credential-keys-cursor';
export const ROTATE_MAX_REWRITES = 200;
export const ROTATE_TIME_BUDGET_MS = 20_000;
const ORGANIZATION_PAGE_SIZE = 50;
// 1回に調べる組織の数。古い行の無い組織も1回は問い合わせるので、D1 の呼び出し数（1回の呼び出しの上限がある）を、組織の数で区切る。
// 上限に当たったら止まった位置を保存し、次の回が続きから巡る
export const ROTATE_MAX_ORGANIZATIONS = 200;
const CONNECTION_PAGE_SIZE = 50;
// 巡回を終えて残りが無かったとき、同じ版のままなら次に調べ直すまで空ける。新しい接続は現行の版で書くので、版が変わらない限り古い行は増えない。
// 鍵を足す前の古い Worker が走っていた間に書かれた行を拾うため、1日に1回は巡り直す
export const ROTATE_RECHECK_MS = 24 * 60 * 60 * 1000;

const KEY_VERSION_MAX = 999_999_999;

type Progress = {
  version: number;
  organizationId: string;
  // 巡回を終えて残りが無かった時刻
  completedAt: string | null;
  // この巡回の前の回までに、復号できずに飛ばした行か、書けずに競合した行があった（回をまたいで持ち越し、巡回を終えた印を付けない）
  pending: boolean;
};

function parseProgress(value: string): Progress | undefined {
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== 'object' || parsed === null) return undefined;
    const { version, organizationId, completedAt, pending } = parsed as Record<string, unknown>;
    if (
      typeof version === 'number' &&
      Number.isInteger(version) &&
      version >= 1 &&
      version <= KEY_VERSION_MAX &&
      typeof organizationId === 'string' &&
      organizationId.length <= 64 &&
      (completedAt === null || (typeof completedAt === 'string' && completedAt.length <= 64)) &&
      typeof pending === 'boolean'
    )
      return { version, organizationId, completedAt, pending };
  } catch {
    // 壊れた進捗は先頭から巡り直す
  }
  return undefined;
}

export type RotateOptions = { maxRewrites?: number; timeBudgetMs?: number; maxOrganizations?: number };

export async function rotateCredentialKeys(env: Env, scheduledTime: Date, options: RotateOptions = {}): Promise<void> {
  const {
    maxRewrites = ROTATE_MAX_REWRITES,
    timeBudgetMs = ROTATE_TIME_BUDGET_MS,
    maxOrganizations = ROTATE_MAX_ORGANIZATIONS,
  } = options;
  if (
    !Number.isInteger(maxRewrites) ||
    maxRewrites < 1 ||
    maxRewrites > ROTATE_MAX_REWRITES ||
    !Number.isInteger(maxOrganizations) ||
    maxOrganizations < 1 ||
    maxOrganizations > ROTATE_MAX_ORGANIZATIONS ||
    !Number.isFinite(timeBudgetMs) ||
    timeBudgetMs < 0 ||
    timeBudgetMs > ROTATE_TIME_BUDGET_MS
  )
    throw new Error('鍵の入れ替えの予算が範囲外');

  const startedAt = Date.now();
  const hasBudget = () => Date.now() - startedAt < timeBudgetMs;
  let rewritten = 0;
  let skipped = 0;
  let conflicts = 0;
  let version = 0;
  try {
    version = currentCredentialKeyVersion(env);
    let progress: Progress = { version, organizationId: '', completedAt: null, pending: false };
    const stored = await env.ATTACHMENTS.get(CURSOR_KEY);
    if (stored !== null && stored.size <= 256) {
      const parsed = parseProgress(await stored.text());
      // 鍵の版が変わったら、先頭から巡り直す
      if (parsed !== undefined && parsed.version === version) progress = parsed;
    }
    if (progress.completedAt !== null) {
      const elapsed = scheduledTime.getTime() - Date.parse(progress.completedAt);
      // 未来の時刻や読めない時刻は壊れた進捗として、巡り直す
      if (elapsed >= 0 && elapsed < ROTATE_RECHECK_MS) return;
      progress = { version, organizationId: '', completedAt: null, pending: false };
    }

    const common = commonDb(env);
    let after = progress.organizationId;
    let exhausted = false;
    let visited = 0;
    let stoppedByBudget = false;
    while (!exhausted) {
      // 停止中の組織も含める。古い鍵を外すと、止めた組織の接続を再開したときに復号できなくなる
      const organizations = await common.rows(
        common.statement((q) =>
          q
            .selectFrom('organizations')
            .select('id')
            .where('id', '>', after)
            .orderBy('id')
            .limit(ORGANIZATION_PAGE_SIZE),
        ),
      );
      for (const { id: organizationId } of organizations) {
        if (visited >= maxOrganizations) {
          stoppedByBudget = true;
          break;
        }
        visited++;
        let connectionAfter = '';
        for (;;) {
          if (!hasBudget() || rewritten >= maxRewrites) {
            stoppedByBudget = true;
            break;
          }
          let rows: Awaited<ReturnType<typeof readOutdatedCredentials>>;
          try {
            rows = await readOutdatedCredentials(env, organizationId, version, connectionAfter, CONNECTION_PAGE_SIZE);
          } catch (error) {
            // 1組織の読み取りの失敗で、後ろの組織を止めない。残りがあるものとして数え、次の回に読み直す
            skipped++;
            logRowFailure(error);
            break;
          }
          for (const row of rows) {
            connectionAfter = row.id;
            if (!hasBudget() || rewritten >= maxRewrites) {
              stoppedByBudget = true;
              break;
            }
            try {
              const sealed = await reencryptCredential(
                env,
                { ciphertext: row.credential_ciphertext, keyVersion: row.credential_key_version },
                row.id,
              );
              const changes = await rewriteCredential(env, organizationId, {
                id: row.id,
                from: {
                  ciphertext: row.credential_ciphertext,
                  keyVersion: row.credential_key_version,
                  stamp: await credentialStampOf(row.credential_key_version, row.credential_ciphertext),
                },
                to: {
                  ciphertext: sealed.ciphertext,
                  keyVersion: sealed.keyVersion,
                  stamp: await credentialStampOf(sealed.keyVersion, sealed.ciphertext),
                },
              });
              if (changes === 1) rewritten++;
              else conflicts++;
            } catch (error) {
              // 復号できない行は書き換えない。D1 の失敗も、この行だけを飛ばして続ける
              skipped++;
              logRowFailure(error);
            }
          }
          if (stoppedByBudget || rows.length < CONNECTION_PAGE_SIZE) break;
        }
        if (stoppedByBudget) break;
        after = organizationId;
      }
      if (stoppedByBudget) break;
      exhausted = organizations.length < ORGANIZATION_PAGE_SIZE;
    }

    // 予算で止まったら、止まった組織から続ける（その組織の残りは次の回の先頭で読み直す）。飛ばした行と競合は、巡回を終えるまで持ち越す
    const pending = progress.pending || skipped > 0 || conflicts > 0;
    const next: Progress = stoppedByBudget
      ? { version, organizationId: after, completedAt: null, pending }
      : // 巡回を終えても、飛ばした行や競合で書けなかった行があれば残りがあるので、次の回も巡る
        { version, organizationId: '', completedAt: pending ? null : scheduledTime.toISOString(), pending: false };
    await env.ATTACHMENTS.put(CURSOR_KEY, JSON.stringify(next));
    if (rewritten > 0 || skipped > 0 || conflicts > 0 || stoppedByBudget) {
      const fields = { job: JOB, version, rewritten, skipped, conflicts, limited: stoppedByBudget };
      if (skipped > 0) console.warn(JSON.stringify({ level: 'warn', ...fields }));
      else console.info(JSON.stringify({ level: 'info', ...fields }));
    }
  } catch (error) {
    console.error(
      JSON.stringify({
        level: 'error',
        job: JOB,
        version: version === 0 ? undefined : version,
        rewritten,
        error: error instanceof Error ? error.name : typeof error,
      }),
    );
    throw new Error('接続の認証情報の鍵の入れ替えに失敗した', { cause: error });
  }
}

// 行の ID も暗号文も出さず、失敗の種類だけを残す
function logRowFailure(error: unknown): void {
  console.warn(JSON.stringify({ level: 'warn', job: JOB, error: error instanceof Error ? error.name : typeof error }));
}
