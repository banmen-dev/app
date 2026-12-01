import { SCHEDULED_CRONS, type LastScheduledSuccess, type ScheduledCron } from '../../shared/health.ts';

const READ_TIMEOUT_MS = 1_000;

const markerKeys = {
  [SCHEDULED_CRONS.minute]: 'system/scheduled-success/minute',
  [SCHEDULED_CRONS.quarterHour]: 'system/scheduled-success/quarter-hour',
  [SCHEDULED_CRONS.hour]: 'system/scheduled-success/hour',
};

function isTrackedCron(cron: string): cron is ScheduledCron {
  return Object.hasOwn(markerKeys, cron);
}

export async function recordScheduledSuccess(bucket: R2Bucket, cron: string): Promise<void> {
  if (!isTrackedCron(cron)) return;
  // 空のオブジェクトを上書きし、R2 が付ける保存時刻を採用する
  try {
    await bucket.put(markerKeys[cron], '');
  } catch {
    console.error(JSON.stringify({ level: 'error', job: 'scheduled-success', reason: 'write_failed', cron }));
    throw new Error('定期処理の成功時刻を保存できなかった');
  }
}

async function readSuccessTime(bucket: R2Bucket | undefined, cron: ScheduledCron): Promise<string | null> {
  if (bucket === undefined) return null;
  // R2 の遅延で D1 と鍵の疎通を確認する応答まで止めない。
  let timeout: ReturnType<typeof setTimeout> | null = null;
  try {
    const deadline = new Promise<never>((_, reject) => {
      timeout = setTimeout(() => reject(new Error('定期処理の成功時刻の読み取りが時間切れ')), READ_TIMEOUT_MS);
    });
    const marker = await Promise.race([bucket.head(markerKeys[cron]), deadline]);
    return marker?.uploaded.toISOString() ?? null;
  } catch {
    console.error(JSON.stringify({ level: 'error', job: 'scheduled-success', reason: 'read_failed', cron }));
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function readScheduledSuccess(bucket: R2Bucket | undefined): Promise<LastScheduledSuccess> {
  const { minute, quarterHour, hour } = SCHEDULED_CRONS;
  const [lastMinute, lastQuarterHour, lastHour] = await Promise.all([
    readSuccessTime(bucket, minute),
    readSuccessTime(bucket, quarterHour),
    readSuccessTime(bucket, hour),
  ]);
  return { [minute]: lastMinute, [quarterHour]: lastQuarterHour, [hour]: lastHour };
}
