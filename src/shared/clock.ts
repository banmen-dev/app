// 今の日時と、タイムゾーンでの今日・今月。Worker の処理は、日時をここから取る。
// 開発用の時計（DEV_NOW）は、Worker のミドルウェア（src/server/dev-clock.ts）が setFixedNow で渡す。
// このファイルは scripts/ からも読むので、cloudflare:workers を import しない

import { addDays, weekEndOf } from './due.ts';

let fixedAt: Date | undefined;

// 渡すと、now() はその時刻を返し続ける（時刻を止める）。undefined で本物の時計に戻す
export function setFixedNow(at: Date | undefined): void {
  fixedAt = at;
}

export function now(): Date {
  return fixedAt === undefined ? new Date() : new Date(fixedAt);
}

// DB の実時計と比較する処理で、開発用に止めた時計を使っているかを見分ける。
export function isClockFixed(): boolean {
  return fixedAt !== undefined;
}

export type DevNow = { ok: true; at: Date } | { ok: false };

const DEV_NOW_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|([+-])(\d{2}):(\d{2}))$/;

// DEV_NOW の値（ISO 8601、時差付き。例 2026-10-26T10:00:00+09:00）を解釈する。時差の無い値と、存在しない日時
// （2026-02-30、24 時）は解釈できないものとして扱う。Date.parse は日付の繰り上がりを黙って通すので、読み戻して突き合わせる
export function parseDevNow(raw: unknown): DevNow {
  if (typeof raw !== 'string') return { ok: false };
  const match = DEV_NOW_PATTERN.exec(raw);
  if (match === null) return { ok: false };
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number);
  const sign = match[8] === '-' ? -1 : 1;
  const offsetMinutes = match[7] === 'Z' ? 0 : sign * (Number(match[9]) * 60 + Number(match[10]));
  const at = new Date(raw);
  if (Number.isNaN(at.getTime())) return { ok: false };
  const local = new Date(at.getTime() + offsetMinutes * 60_000);
  const same =
    local.getUTCFullYear() === year &&
    local.getUTCMonth() + 1 === month &&
    local.getUTCDate() === day &&
    local.getUTCHours() === hour &&
    local.getUTCMinutes() === minute &&
    local.getUTCSeconds() === second;
  return same ? { ok: true, at } : { ok: false };
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timezone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timezone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    formatters.set(timezone, formatter);
  }
  return formatter;
}

function datePartsIn(timezone: string, at: Date): { year: string; month: string; day: string } {
  const parts = Object.fromEntries(
    formatterFor(timezone)
      .formatToParts(at)
      .map((part) => [part.type, part.value]),
  );
  return { year: String(parts.year).padStart(4, '0'), month: String(parts.month), day: String(parts.day) };
}

// タイムゾーンでの日付（YYYY-MM-DD）。timezone は normalizeTimezone を通した名前
export function todayIn(timezone: string, at: Date = now()): string {
  const { year, month, day } = datePartsIn(timezone, at);
  return `${year}-${month}-${day}`;
}

// タイムゾーンでの月（YYYY-MM）
export function monthIn(timezone: string, at: Date = now()): string {
  const { year, month } = datePartsIn(timezone, at);
  return `${year}-${month}`;
}

const HOUR_MS = 3_600_000;

// タイムゾーンで、その日（YYYY-MM-DD）が始まる最初の時刻。夏時間などで 0 時が無い日は、その日の最初の時刻になる。
// タイムゾーンの時差は UTC−12 時間から +14 時間なので、その日の UTC の 0 時の前後 15 時間の中で、日付が初めてその日になる時刻を二分探索する
export function startOfDayIn(timezone: string, date: string): Date {
  const [year, month, day] = date.split('-').map(Number);
  const base = new Date(0);
  base.setUTCFullYear(year!, month! - 1, day!);
  let low = base.getTime() - 15 * HOUR_MS; // この時刻の現地の日付は、その日より前
  let high = base.getTime() + 15 * HOUR_MS; // この時刻の現地の日付は、その日以後
  while (high - low > 1) {
    const middle = low + Math.floor((high - low) / 2);
    if (todayIn(timezone, new Date(middle)) < date) low = middle;
    else high = middle;
  }
  return new Date(high);
}

// 時刻を含む週の範囲を、UTC の ISO の時刻で返す。始まり（含む）は週の始まり（0〜6、0 が日曜）の日の 0 時、終わり（含まない）は7日後の 0 時。
// 日付と週の始まりはワークスペースのタイムゾーンで数える。UTC の ISO の時刻と同じ形なので、文字列のまま範囲を比べられる
export function weekRangeIn(timezone: string, weekStart: number, at: Date): { start: string; end: string } {
  const weekEnd = weekEndOf(todayIn(timezone, at), weekStart);
  return {
    start: startOfDayIn(timezone, addDays(weekEnd, -6)).toISOString(),
    end: startOfDayIn(timezone, addDays(weekEnd, 1)).toISOString(),
  };
}
