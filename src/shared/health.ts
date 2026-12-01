export const SCHEDULED_CRONS = {
  minute: '* * * * *',
  quarterHour: '*/15 * * * *',
  hour: '0 * * * *',
} as const;

export type ScheduledCron = (typeof SCHEDULED_CRONS)[keyof typeof SCHEDULED_CRONS];
export type LastScheduledSuccess = Record<ScheduledCron, string | null>;

type HealthStatus = {
  status: 'ok';
  // D1 に届いた。届かないときは 200 ではなく 503 の unavailable を返す
  database: 'ok';
  // 鍵の設定を暗号化と同じ規則で読める。安全性や既存の暗号文の復号までは検査しない
  credentialKeys: 'ok';
  // ビルドで埋めたコミットの SHA。埋めていなければ dev
  version: string;
};

export type Health = HealthStatus & {
  // 式ごとの成功完了時刻（UTC）。まだ成功していないか時刻を読めなければ null
  lastScheduledSuccess: LastScheduledSuccess;
};

// 版と疎通だけを確かめる運用スクリプトは、定期処理の時刻を持たない旧版にも使う
export function isHealthStatus(value: unknown): value is HealthStatus {
  return (
    typeof value === 'object' &&
    value !== null &&
    'status' in value &&
    value.status === 'ok' &&
    'database' in value &&
    value.database === 'ok' &&
    'credentialKeys' in value &&
    value.credentialKeys === 'ok' &&
    'version' in value &&
    typeof value.version === 'string'
  );
}

function isSuccessTime(value: unknown): boolean {
  if (value === null) return true;
  if (typeof value !== 'string' || value.length !== 24) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === value;
}

const cronExpressions: ReadonlySet<string> = new Set(Object.values(SCHEDULED_CRONS));

export function isHealth(value: unknown): value is Health {
  if (!isHealthStatus(value) || !('lastScheduledSuccess' in value)) return false;
  const times = value.lastScheduledSuccess;
  if (typeof times !== 'object' || times === null || Array.isArray(times)) return false;
  const entries = Object.entries(times);
  return (
    entries.length === cronExpressions.size &&
    entries.every(([cron, at]) => cronExpressions.has(cron) && isSuccessTime(at))
  );
}
