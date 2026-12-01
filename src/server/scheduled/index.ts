// wrangler.jsonc の固定の式と vars.IMPORT_SYNC_CRON から処理を引く。どちらにもない式は設定の食い違いとして例外にする
import { attachmentQuotaWarningJob } from './attachment-quota-warning.ts';
import { cleanupWiki } from './cleanup-wiki.ts';
import { cleanupAttachments } from './cleanup-attachments.ts';
import { cleanupApiTokens } from './cleanup-api-tokens.ts';
import { cleanupExpired } from './cleanup-expired.ts';
import { cleanupSourcePayloads } from './cleanup-source-payloads.ts';
import { rotateCredentialKeys } from './rotate-credential-keys.ts';
import { recordScheduledSuccess } from './success.ts';
import { suspendExpiredTrialsJob } from './suspend-expired-trials.ts';
import { syncImports } from './sync-imports.ts';

type ScheduledJob = (env: Env, scheduledTime: Date) => Promise<void>;

// 1つが失敗しても残りを実行する。最初の失敗を、全部を終えてから投げる（cron の失敗として残る）
async function runJobs(jobs: readonly ScheduledJob[], env: Env, scheduledTime: Date): Promise<void> {
  const failures: unknown[] = [];
  for (const job of jobs) {
    try {
      await job(env, scheduledTime);
    } catch (err) {
      failures.push(err);
    }
  }
  if (failures.length > 0) throw failures[0];
}

const minuteJobs: readonly ScheduledJob[] = [
  cleanupExpired,
  cleanupApiTokens,
  cleanupWiki,
  attachmentQuotaWarningJob,
  cleanupSourcePayloads,
];

const scheduledJobs: ReadonlyMap<string, ScheduledJob> = new Map<string, ScheduledJob>([
  // 毎分: 保持期限を過ぎた行と保存を止めた応答を消し、容量警告を再試行する
  ['* * * * *', (env, at) => runJobs(minuteJobs, env, at)],
  // 毎時 0 分: お試しの期限切れを止め、停止していない組織の未添付のファイルを消し、古い鍵の暗号文を現行の鍵で書き直す
  ['0 * * * *', (env, at) => runJobs([suspendExpiredTrialsJob, cleanupAttachments, rotateCredentialKeys], env, at)],
]);

export async function runScheduled(controller: ScheduledController, env: Env): Promise<void> {
  const { cron } = controller;
  const job = scheduledJobs.get(cron);
  const scheduledTime = new Date(controller.scheduledTime);
  if (cron === env.IMPORT_SYNC_CRON) {
    await runJobs(job === undefined ? [syncImports] : [job, syncImports], env, scheduledTime);
  } else {
    if (job === undefined) throw new Error(`定期処理の表に無い cron の式: ${cron}`);
    await job(env, scheduledTime);
  }
  await recordScheduledSuccess(env.ATTACHMENTS, cron);
}
