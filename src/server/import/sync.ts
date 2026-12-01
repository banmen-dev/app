// 取り込み元に依らない同期の仕組み（docs/requirements.md の「取り込み」、docs/data-model.md の「書き込みの単位」）。
// 接続を1つ、範囲ごとに続きの位置で頁を取り、新しい項目をタスクと task_sources に書く。
// 「今すぐ同期」と、後の定期処理が同じ関数を呼ぶ。取り込み元ごとの違いは ImportSource の実装の中に閉じ、ここは取り込み元の名前を知らない。
// 通常項目は新規未完了だけを取り込み、既にある項目は取り込み元が持つ属性（タイトル、状態、期限、URL、完了の印）だけを更新する。
// レビュー依頼は target で照合し、完了印と再依頼時の復帰を保存する。保存を選んだ組織では、タスクの作成・更新と一緒に応答も書く。
//
// 人が差分を読む領域（docs/development.md の「マージの判定」）
import { generateNKeysBetween } from 'fractional-indexing';
import {
  importTaskStatements,
  readKnownTarget,
  readSourcePayloadGeneration,
  readReviewTarget,
  reviewUpdateStatements,
  updateImportedStatements,
  readInboxTailPosition,
  readRepositoriesByContainer,
  readSyncConnection,
  reconcileMarkStatement,
  reconcileStateStatement,
  syncOutcomeStatement,
  type ImportedTask,
  type OrganizationDb,
  type SyncOutcome,
  type Statement,
} from '../db/index.ts';
import { decryptCredential } from '../crypto/credential.ts';
import { credentialStampOf } from './credential-stamp.ts';
import { serializeSourcePayload, type SourcePayload } from './source-payload.ts';
import { uuidv7 } from '../uuid.ts';
import { stripHiddenCharacters } from '../../shared/hidden-characters.ts';
import { TASK_TITLE_MAX_LENGTH } from '../../shared/task.ts';
import { BLANK_CHARACTERS } from '../../shared/text-rules.ts';
import { importSourceOf, isImportSourceKind } from './index.ts';
import {
  ImportSourceError,
  type ImportItem,
  type ImportSource,
  type ImportSourceFailure,
  type FetchPageResult,
} from './source.ts';

// 1回の同期で取る要求・取得口の呼び出しの上限。超えたら続きの位置を保存して止め、次の同期で続ける
export const DEFAULT_MAX_PAGES = 10;
// 頁の間で判定する。開始済みの1頁（GitHub は1要求、初回だけ本人照会が加わる）は完了してから保存する。
export const DEFAULT_MAX_DURATION_MS = 60_000;
// 1頁の項目の数の上限。超える応答は想定と違うものとして断る（1回の batch() の文を抑える）
export const MAX_ITEMS_PER_PAGE = 100;
// 束縛値の JSON 化でメモリを使うため、応答の文字列は1 batch あたり 2 MiB を目安に分ける。
const MAX_BATCH_PAYLOAD_BYTES = 2 * 1024 * 1024;
// 発見の走査が予算を使い切っても、取り込み済みの項目の段が1回の同期で最低これだけの項目を取れるようにする
const KNOWN_RESERVE = 3;
// 照合（取り込み済みの項目を不変の ID で確かめ、「取り込み元で見つからない」の印を付け外す。#914）の間隔と、1回の同期で確かめる項目の上限。
// 上限に達したら続きの位置を保存して止め、次の同期で続きから確かめる
export const RECONCILE_INTERVAL_MS = 24 * 60 * 60_000;
export const RECONCILE_ITEMS_PER_SYNC = 20;
// 続きの位置の長さの上限（取り込み元が返した値をそのまま保存するため）
const MAX_CURSOR_LENGTH = 2000;
const MAX_FIELD_LENGTH = 2000;

// connections.last_error_message に書く固定の文。取り込み元や例外の message は書かない（認証情報や URL が混ざりうるため）
const FAILURE_MESSAGES: Record<ImportSourceFailure, string> = {
  invalid_format: '認証情報が使えない形になっている',
  unauthorized: '取り込み元が認証情報を受け付けなかった',
  forbidden: '取り込み元が権限を認めなかった',
  unavailable: '取り込み元に届かないか、応答が想定と違う',
};
const CREDENTIAL_UNAVAILABLE_MESSAGE = '認証情報を取り出せなかった';
const UNKNOWN_FAILURE_MESSAGE = '同期で想定外の失敗が起きた';

// 差分の起点は、前回の同期が終わった時点（last_success_at）から少し戻す。
// 終わった時点の直前に更新された項目と、取り込み元との時計のずれ、複数の要求にまたがる走査の間の更新を拾うため
export const SINCE_MARGIN_MS = 5 * 60_000;
function sinceOf(lastSuccessAt: string | null): string | null {
  if (lastSuccessAt === null) return null;
  const time = Date.parse(lastSuccessAt);
  return Number.isNaN(time) ? null : new Date(time - SINCE_MARGIN_MS).toISOString();
}

export type SyncOptions = {
  // 取り込み元の実装。省くと接続の種類から引く（テストが偽の取り込み元を差す）
  source?: ImportSource;
  fetcher?: typeof fetch;
  now?: () => Date;
  maxPages?: number;
  maxDurationMs?: number;
  // 1回の同期で照合する項目の上限（既定は RECONCILE_ITEMS_PER_SYNC。テストが小さくする）
  reconcileLimit?: number;
};

type ScheduledSyncOptions = SyncOptions & { absoluteDeadline: number };
type DeferredSync = { outcome: 'budget_exhausted' };

export type SyncResult =
  // 接続が無い（別の組織、別のワークスペース、削除済み）か、閉じたワークスペース
  | { outcome: 'not_found' }
  // 止まっている接続は同期しない
  | { outcome: 'stopped' }
  // 範囲が空で、取り込み元に問い合わせていない
  | { outcome: 'no_scope' }
  // imported: 今回入れたタスクの数。more: 上限で止め、続きの位置を保存した
  | { outcome: 'success'; imported: number; more: boolean }
  // imported: 失敗するまでに入れた数
  | { outcome: 'auth_failed' | 'error'; imported: number };

type Resume = {
  scope: string;
  cursor: string | null;
  phase: 'items' | 'reviews' | 'targets';
  after: string;
  targetId?: string;
  targetRevision?: number;
};
type ScopeBatch = { candidates: Scope[]; next: string | null };
type Progress = { resume: Resume | null; scopeBatch: ScopeBatch | null; candidateCursor: string | null };
// 発見の走査の後で、取り込み済みの項目を不変の ID で取りに行く段の続きの位置（#1543）。after は最後に取りに行った task_id
type Known = { after: string };
type SyncState = Progress & {
  credential: string | null;
  known: Known | null;
  itemsOnly: boolean;
  reviewRetry: Progress | null;
  // 進行中の同期の差分の起点。同期の始めに決め、途中保存をまたいで変えない
  since: string | null;
  // 進行中の同期を始めた時刻。全部を読み終えたとき、last_success_at にこれを書く（次の起点を、終わった時刻でなく始めた時刻から作るため）
  startedAt: string | null;
};
function parseProgress(value: Record<string, unknown>): Progress {
  const r = value.position as Partial<Resume> | undefined;
  const validCursor = (v: unknown): v is string | null =>
    v === null || (typeof v === 'string' && v.length > 0 && v.length <= MAX_CURSOR_LENGTH);
  const resume: Resume | null =
    r && typeof r.scope === 'string' && validCursor(r.cursor) && ['items', 'reviews', 'targets'].includes(r.phase ?? '')
      ? {
          scope: r.scope,
          cursor: r.cursor,
          phase: r.phase!,
          after: typeof r.after === 'string' ? r.after : '',
          targetId: typeof r.targetId === 'string' ? r.targetId : undefined,
          targetRevision: Number.isSafeInteger(r.targetRevision) ? r.targetRevision : undefined,
        }
      : null;
  const batch = value.scopeBatch as Partial<ScopeBatch> | undefined;
  const scopeBatch =
    batch &&
    Array.isArray(batch.candidates) &&
    batch.candidates.length <= MAX_ITEMS_PER_PAGE &&
    batch.candidates.every((c) => c && isText(c.id) && isText(c.name)) &&
    validCursor(batch.next)
      ? (batch as ScopeBatch)
      : null;
  return { resume, scopeBatch, candidateCursor: validCursor(value.candidateCursor) ? value.candidateCursor : null };
}
function parseSyncState(json: string): SyncState {
  const empty: SyncState = {
    resume: null,
    credential: null,
    scopeBatch: null,
    candidateCursor: null,
    itemsOnly: false,
    reviewRetry: null,
    known: null,
    since: null,
    startedAt: null,
  };
  try {
    const value = JSON.parse(json);
    if (typeof value !== 'object' || value === null || value.version !== 2) return empty;
    return {
      ...parseProgress(value),
      credential: typeof value.credential === 'string' ? value.credential : null,
      itemsOnly: value.itemsOnly === true,
      known:
        value.known && typeof value.known === 'object' && typeof value.known.after === 'string'
          ? { after: value.known.after.slice(0, MAX_CURSOR_LENGTH) }
          : null,
      startedAt:
        typeof value.startedAt === 'string' && !Number.isNaN(Date.parse(value.startedAt)) ? value.startedAt : null,
      since: typeof value.since === 'string' && !Number.isNaN(Date.parse(value.since)) ? value.since : null,
      reviewRetry: value.reviewRetry && typeof value.reviewRetry === 'object' ? parseProgress(value.reviewRetry) : null,
    };
  } catch {
    return empty;
  }
}
function progressValue(progress: Progress) {
  return { position: progress.resume, scopeBatch: progress.scopeBatch, candidateCursor: progress.candidateCursor };
}

function validPage(page: FetchPageResult, cursor: string | null): boolean {
  return (
    typeof page === 'object' &&
    page !== null &&
    Array.isArray(page.items) &&
    page.items.length <= MAX_ITEMS_PER_PAGE &&
    (page.next === null ||
      (typeof page.next === 'string' &&
        page.next !== '' &&
        page.next.length <= MAX_CURSOR_LENGTH &&
        page.next !== cursor))
  );
}

function parseSettings(json: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(json);
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    // 壊れた設定は空として扱う
  }
  return {};
}

// 手で入れるタイトルと同じ整え方: 見えない文字を除いて前後の空白を落とし、200字（コードポイント）で切る。
// 改行とタブは語をつなげないよう、除く前に空白にする。何も残らなければ取り込み元のキーを使う
export function importedTitle(raw: string, fallback: string): string {
  const blank = (text: string) => text.replace(BLANK_CHARACTERS, '') === '';
  // 手で入れるタイトルと同じく、空白や幅の無い文字だけのタイトルは空と同じ扱いにする。切った後に空に見えるものも同じ
  const shape = (text: string) => {
    const cleaned = stripHiddenCharacters(text.replace(/[\t\n\r]+/g, ' ')).trim();
    const cut = [...cleaned].slice(0, TASK_TITLE_MAX_LENGTH).join('').trim();
    return blank(cut) ? '' : cut;
  };
  return shape(raw) || shape(fallback);
}

function invalid(): ImportSourceError {
  return new ImportSourceError('unavailable', FAILURE_MESSAGES.unavailable);
}

function isText(value: unknown, allowEmpty = false): value is string {
  return typeof value === 'string' && value.length <= MAX_FIELD_LENGTH && (allowEmpty || value !== '');
}

// 画面がリンクにする値なので http と https だけを通す
function isWebUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

// ISO 8601 の日時（ミリ秒なしの Z や UTC からのずれ付きも受ける）。受けた値は保存の前にミリ秒付きの UTC に直す
function isoInstant(value: string): string | null {
  if (!ISO_INSTANT.test(value)) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

// 取り込み元の実装が返した項目の形を確かめる。外から来た値なので、書く前に形と長さを見る。
// 合わない項目は取り込まずに飛ばす（1件の不備で、その頁より後の頁と後ろの範囲を塞がない）
function isValidItem(item: ImportItem): boolean {
  const kinds = ['issue', 'pull_request', 'review_request'];
  if (
    typeof item !== 'object' ||
    item === null ||
    !kinds.includes(item.kind) ||
    !isText(item.sourceId) ||
    !isText(item.reviewerSourceId, true) ||
    (item.kind === 'review_request') !== (item.reviewerSourceId !== '') ||
    (item.kind === 'review_request' && !isText(item.reviewCycle)) ||
    !isText(item.key) ||
    !isText(item.url) ||
    !isWebUrl(item.url) ||
    !isText(item.title, true) ||
    !isText(item.containerId) ||
    !isText(item.containerName) ||
    !isText(item.status) ||
    !isText(item.updatedAt) ||
    isoInstant(item.updatedAt) === null ||
    typeof item.isDone !== 'boolean' ||
    (item.dueOn !== null && (typeof item.dueOn !== 'string' || !isDate(item.dueOn)))
  ) {
    return false;
  }
  // 見えない文字を除いて空になる欄は、表示に使えない
  // 手で入れるタイトルと同じ判定（BLANK_CHARACTERS）で、空白や幅の無い文字だけの欄も飛ばす。sourceId はタイトルの最後の替えにも使う
  return [item.key, item.containerName, item.status, item.sourceId].every(
    (text) => stripHiddenCharacters(text).replace(BLANK_CHARACTERS, '') !== '',
  );
}

// 照合の続きの位置。after は最後に確かめた項目の task_id、startedAt はその回の照合を始めた日時（終えたとき last_reconciled_at に書く）
type ReconcileState = { after: string; startedAt: string };

function parseReconcileState(json: string): ReconcileState | null {
  try {
    const value: unknown = JSON.parse(json);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const { after, startedAt } = value as Record<string, unknown>;
    if (
      typeof after !== 'string' ||
      after.length > MAX_CURSOR_LENGTH ||
      typeof startedAt !== 'string' ||
      isoInstant(startedAt) === null
    ) {
      return null;
    }
    return { after, startedAt };
  } catch {
    return null;
  }
}

// 最後に終えた照合の始めから1日たつ（または一度も終えていない）。壊れた日時は一度も終えていないものとして扱う
function isReconcileDue(lastReconciledAt: string | null, at: Date): boolean {
  if (lastReconciledAt === null) return true;
  const last = Date.parse(lastReconciledAt);
  return Number.isNaN(last) || at.getTime() - last >= RECONCILE_INTERVAL_MS;
}

type Scope = { id: string; name: string };

async function scopesOf(
  source: ImportSource,
  mode: string,
  stored: Scope[],
  credential: string,
  fetcher: typeof fetch,
): Promise<Scope[]> {
  if (mode !== 'exclude') return stored;
  // 「すべてから除外を挙げる」: 持ち主のすべての範囲の候補から、除外に挙げたものを引く
  const excluded = new Set(stored.map((scope) => scope.id));
  const candidates = await source.listScopeCandidates(credential, fetcher);
  return candidates.filter((candidate) => !excluded.has(candidate.id)).sort((a, b) => (a.id < b.id ? -1 : 1));
}

export function syncConnection(
  env: Env,
  db: OrganizationDb,
  workspaceId: string,
  connectionId: string,
  options: ScheduledSyncOptions,
): Promise<SyncResult | DeferredSync>;
export function syncConnection(
  env: Env,
  db: OrganizationDb,
  workspaceId: string,
  connectionId: string,
  options?: SyncOptions & { absoluteDeadline?: never },
): Promise<SyncResult>;
export async function syncConnection(
  env: Env,
  db: OrganizationDb,
  workspaceId: string,
  connectionId: string,
  options: SyncOptions & { absoluteDeadline?: number } = {},
): Promise<SyncResult | DeferredSync> {
  const absoluteDeadline = options.absoluteDeadline;
  const jobTimeExpired = () => absoluteDeadline !== undefined && Date.now() >= absoluteDeadline;
  let requests = 0;
  let budgetReached = false;
  let requestLimit = DEFAULT_MAX_PAGES;
  const fetcher: typeof fetch = async (...args) => {
    if (requests >= requestLimit) {
      budgetReached = true;
      throw invalid();
    }
    requests++;
    return (options.fetcher ?? fetch)(...args);
  };
  const now = options.now ?? (() => new Date());
  const maxPages = Math.min(DEFAULT_MAX_PAGES, Math.max(1, options.maxPages ?? DEFAULT_MAX_PAGES));

  const read = await readSyncConnection(db, workspaceId, connectionId);
  if (read === undefined) return { outcome: 'not_found' };
  const { connection } = read;
  if (connection.status === 'stopped') return { outcome: 'stopped' };
  // 対象を挙げる接続で範囲が空なら、取り込み元に問い合わせない（登録した直後の状態）
  if (connection.scope_mode !== 'exclude' && read.scopes.length === 0) return { outcome: 'no_scope' };
  if (jobTimeExpired()) return { outcome: 'budget_exhausted' };

  let imported = 0;
  let resume: Resume | null = null;
  let scopeBatch: ScopeBatch | null = null;
  let candidateCursor: string | null = null;
  let reviewRetry: Progress | null = null;
  let known: Known | null = null;
  // 取り込み済みの項目の段に入った（発見の走査は終えている）
  let inKnown = false;
  let itemsOnly = false;
  // 認証情報を替えた場合、本人 ID を含む保存カーソルは使わない。平文も暗号文も状態には保存しない。
  const credentialStamp = await credentialStampOf(connection.credential_key_version, connection.credential_ciphertext);
  const storedState = parseSyncState(connection.sync_state_json);
  if (storedState.credential === credentialStamp) {
    resume = storedState.resume;
    scopeBatch = storedState.scopeBatch;
    candidateCursor = storedState.candidateCursor;
    reviewRetry = storedState.reviewRetry;
    known = storedState.known;
    itemsOnly = storedState.itemsOnly;
  }
  // 続きの位置があるのに認証情報の指紋が合わず捨てた状態は、起点を失っているので全部を読む
  // （途中保存でも last_success_at は進むので、そこから起点を作ると、まだ読んでいない古い項目を飛ばす）
  const discardedProgress =
    storedState.credential !== credentialStamp &&
    (storedState.resume !== null ||
      storedState.scopeBatch !== null ||
      storedState.candidateCursor !== null ||
      storedState.reviewRetry !== null);
  // known（取り込み済みの項目を取りに行く段の位置）は発見の走査の続きではないので、進行中に数えない。
  // 発見の走査は毎回の同期で差分から始め、known は同期をまたいで残りの予算で進める（新しい担当の取り込みを遅らせないため）
  const inProgress = resume !== null || scopeBatch !== null || candidateCursor !== null || reviewRetry !== null;
  // 続きの同期は、始めに決めた起点を使う（途中保存でも last_success_at は進むので、新しい同期の起点とは別に持つ）。
  // 新しい同期は、前の同期が全部を読み終えた時点（その書き込みが最後の last_success_at）から始める。
  // 起点が無い途中の状態（旧形式）は全部を読む。初めての同期（last_success_at が空）も全部を読む
  const since: string | null = inProgress
    ? storedState.since
    : discardedProgress
      ? null
      : // 除外で持つ接続は、後から見えるようになった範囲の古い項目を差分で飛ばさないよう、毎回全部を読む
        connection.scope_mode === 'exclude'
        ? null
        : sinceOf(connection.last_success_at);
  const startedAt: string = (inProgress ? storedState.startedAt : null) ?? now().toISOString();
  const stateJson = () =>
    resume === null && scopeBatch === null && candidateCursor === null && reviewRetry === null && known === null
      ? '{}'
      : JSON.stringify({
          version: 2,
          ...progressValue({ resume, scopeBatch, candidateCursor }),
          credential: credentialStamp,
          since,
          startedAt,
          itemsOnly,
          known,
          reviewRetry: reviewRetry === null ? null : progressValue(reviewRetry),
        });
  // 通常項目（Issue/PR）だけの走査はレビューの失敗を解消していないので、接続の成功・失敗の記録を変えない。
  const checkpoint = (preserveFailure = false): SyncOutcome =>
    preserveFailure || itemsOnly || reviewRetry !== null
      ? { kind: 'progress', syncStateJson: stateJson() }
      : { kind: 'success', syncStateJson: stateJson() };
  // 保存条件が変わった場合も、認証情報の差し替えを「停止」とは報告しない。
  const interrupted = async (): Promise<SyncResult> => {
    const latest = await readSyncConnection(db, workspaceId, connectionId);
    return latest === undefined || latest.connection.status === 'stopped'
      ? { outcome: 'stopped' }
      : { outcome: 'error', imported };
  };
  // 状態の文が通らなかった（同期の最中に接続が止まった、削除された、ワークスペースが閉じた）ときは false
  const finish = async (outcome: SyncOutcome): Promise<boolean> => {
    const result = await db.run(
      syncOutcomeStatement(
        db,
        {
          id: connection.id,
          workspaceId,
          credential: connection.credential_ciphertext,
          keyVersion: connection.credential_key_version,
          ignoreSourceDueGeneration: Number(connection.ignore_source_due_generation),
        },
        outcome,
        now().toISOString(),
      ),
    );
    return result.changes > 0;
  };

  try {
    if (jobTimeExpired()) return { outcome: 'budget_exhausted' };
    const source =
      options.source ?? (isImportSourceKind(connection.provider) ? importSourceOf(connection.provider) : undefined);
    if (source === undefined) throw invalid();
    const scopedConnection = { ...connection, scopeKind: source.scopeKind };

    const payloadGeneration = await readSourcePayloadGeneration(env, db.organizationId);
    const includePayload = payloadGeneration !== undefined;
    const payloadOf = (item: ImportItem) => serializeSourcePayload(item.payload, payloadGeneration);
    // 別々の DB なので共通の設定を応答の書き込みごとに確かめ、消去後は組織 DB の条件でも拒む。
    const canWritePayload = async () =>
      includePayload && (await readSourcePayloadGeneration(env, db.organizationId)) === payloadGeneration;
    const payloadForWrite = async (item: ImportItem) =>
      item.payload !== undefined && (await canWritePayload()) ? payloadOf(item) : undefined;
    const credential = await credentialOf(env, connection);
    if (jobTimeExpired()) return { outcome: 'budget_exhausted' };
    const settings = parseSettings(connection.settings_json);
    const stored = read.scopes.map((scope) => ({ id: scope.source_id, name: scope.source_name }));
    const deadline = absoluteDeadline ?? Date.now() + (options.maxDurationMs ?? DEFAULT_MAX_DURATION_MS);
    const repositories = await readRepositoriesByContainer(db, workspaceId, connection.provider);
    let pages = 0;
    const pause = async (): Promise<SyncResult | DeferredSync> => {
      // 接続の始めの読み取りだけで定期処理の期限に達した場合、同期の進捗も巡回位置も進めない。
      if (pages === 0 && requests === 0 && jobTimeExpired()) return { outcome: 'budget_exhausted' };
      if (!(await finish(checkpoint()))) return interrupted();
      return { outcome: 'success', imported, more: true };
    };
    // 照合（1日1回）。取り込み済みの項目を不変の ID で確かめ、取り込み元で恒久的に取れないものに「取り込み元で見つからない」の印を付け、
    // 取れたものの印を外して最後に確認できた日時を進める（#914）。発見の走査の前に、専用の予算で進める
    // （PAT で読めなくなったリポジトリでは発見の走査が失敗して後ろの段に届かないため、そこにある項目を確かめられなくなる）。
    // 認証の失敗は投げて接続を止め、権限・5xx・届かないは印にせず、3件続けたらその回の照合を止める（接続の取得そのものが失敗した日は項目を動かさない）。
    // 位置は発見の走査の結果と別の文で保存し、発見が失敗した回でも残す
    // この同期で照合が項目を取りに行った（取り込み済みの項目の段は、同じ項目を取り直さないよう飛ばす）
    let reconciledNow = false;
    if (source.fetchKnownItem !== undefined) {
      const reconcileAt = now();
      const stored = parseReconcileState(connection.reconcile_state_json);
      if ((stored !== null || isReconcileDue(connection.last_reconciled_at, reconcileAt)) && !jobTimeExpired()) {
        const reconcileLimit = Math.max(
          1,
          Math.min(RECONCILE_ITEMS_PER_SYNC, options.reconcileLimit ?? RECONCILE_ITEMS_PER_SYNC),
        );
        const started: ReconcileState = stored ?? { after: '', startedAt: reconcileAt.toISOString() };
        let state = started;
        let finished = false;
        let handled = 0;
        let streak = 0;
        let streakFirst = '';
        // 1項目は移動を追うと2要求なので、この上限の分だけ要求を足す。終えたら、発見の走査が元の上限をそのまま使えるよう戻す
        const discoveryLimit = requestLimit;
        requestLimit = requests + reconcileLimit * 2;
        let failure: { error: unknown } | null = null;
        // 今取りに行っている項目の task_id と、印を書いて確かめ終えた項目の数
        let attempting = '';
        let checked = 0;
        try {
          while (true) {
            const target = await readKnownTarget(db, scopedConnection, state.after);
            if (!target) {
              finished = true;
              break;
            }
            if (handled >= reconcileLimit || Date.now() >= deadline || jobTimeExpired()) break;
            handled++;
            attempting = target.task_id;
            const mark = (result: 'confirmed' | 'missing') =>
              reconcileMarkStatement(
                db,
                {
                  workspaceId,
                  connectionId: connection.id,
                  credentialCiphertext: connection.credential_ciphertext,
                  credentialKeyVersion: connection.credential_key_version,
                  scopeKind: source.scopeKind,
                  containerId: target.source_container_id,
                  taskId: target.task_id,
                },
                result,
                now().toISOString(),
              );
            let item: ImportItem;
            try {
              item = await source.fetchKnownItem({
                includePayload,
                credential,
                fetcher,
                settings,
                target: {
                  kind: target.source_kind as 'issue' | 'pull_request',
                  sourceId: target.source_id,
                  key: target.source_key,
                  containerId: target.source_container_id,
                  containerName: target.source_container_name,
                },
              });
            } catch (error) {
              if (budgetReached) {
                // 要求の上限に当たった項目は確かめていない。位置を進めず、次の同期でやり直す
                budgetReached = false;
                break;
              }
              if (error instanceof ImportSourceError && error.gone) {
                // 恒久的に取れない（取り込み元に無い、権限を失って見えない、ID が合わない）。印を付けて次へ進む
                const [result] = await db.batch([mark('missing')]);
                checked += result.changes;
                state = { ...state, after: target.task_id };
                streak = 0;
                continue;
              }
              if (
                error instanceof ImportSourceError &&
                (error.failure === 'unavailable' || error.failure === 'forbidden')
              ) {
                // 一時的な失敗と思われるもの。印にせず飛ばし、3件続いたら取り込み元の障害か制限とみなして、その回の照合を止める
                if (streak === 0) streakFirst = target.task_id;
                streak++;
                if (streak >= 3) {
                  state = { ...state, after: streakFirst };
                  break;
                }
                state = { ...state, after: target.task_id };
                continue;
              }
              throw error;
            }
            streak = 0;
            // 別の項目が返った応答は、確かめられたことにしない（不変の ID と種別が保存した値と同じ項目だけ）
            if (isValidItem(item) && item.kind === target.source_kind && item.sourceId === target.source_id) {
              checked += await writeKnown(
                db,
                scopedConnection,
                workspaceId,
                item,
                target.source_container_id,
                now,
                await payloadForWrite(item),
                mark('confirmed'),
              );
            }
            state = { ...state, after: target.task_id };
          }
        } catch (error) {
          failure = { error };
        }
        // 認証の失敗は接続を止める。ほかの想定外の失敗は、失敗した項目を飛ばして位置を進め（同じ項目で毎回止まらない）、
        // 例外の種別だけをログに出して（本文は出さない）、照合を打ち切って発見の走査に進む
        const fatal =
          failure !== null &&
          failure.error instanceof ImportSourceError &&
          (failure.error.failure === 'unauthorized' || failure.error.failure === 'invalid_format');
        if (failure !== null && !fatal) {
          console.error(
            '取り込みの照合で想定外の失敗',
            failure.error instanceof Error ? failure.error.name : 'unknown',
          );
          if (attempting > state.after) state = { ...state, after: attempting };
        }
        requestLimit = requests + discoveryLimit;
        // 終えたら位置を空にして始めた日時を残し、途中なら位置を残す。どちらも変わらなければ書かない
        if (finished) {
          await db.run(
            reconcileStateStatement(
              db,
              {
                id: connection.id,
                workspaceId,
                credential: connection.credential_ciphertext,
                keyVersion: connection.credential_key_version,
              },
              { stateJson: '{}', reconciledAt: started.startedAt },
              now().toISOString(),
            ),
          );
        } else if (state.after !== started.after || stored === null) {
          await db.run(
            reconcileStateStatement(
              db,
              {
                id: connection.id,
                workspaceId,
                credential: connection.credential_ciphertext,
                keyVersion: connection.credential_key_version,
              },
              { stateJson: JSON.stringify(state) },
              now().toISOString(),
            ),
          );
        }
        if (fatal) throw failure!.error;
        // 照合の印を書けた同期だけ、取り込み済みの項目の段を飛ばす。範囲の変更などで書けない項目は数えない。
        reconciledNow = checked > 0;
      }
    }
    const pagedCandidates = connection.scope_mode === 'exclude' && source.fetchScopeCandidatesPage !== undefined;
    while (true) {
      if (pagedCandidates && scopeBatch === null) {
        if (requests >= requestLimit || pages >= maxPages || Date.now() >= deadline) {
          // 候補一覧だけで上限に達しても、その続きの位置から再開する。
          return await pause();
        }
        pages++;
        const page = await source.fetchScopeCandidatesPage!({ credential, fetcher, cursor: candidateCursor });
        if (
          !Array.isArray(page.candidates) ||
          page.candidates.length > MAX_ITEMS_PER_PAGE ||
          !page.candidates.every((s) => s && isText(s.id) && isText(s.name)) ||
          (page.next !== null && (!isText(page.next) || page.next === candidateCursor))
        )
          throw invalid();
        scopeBatch = page;
      }
      if (jobTimeExpired()) return await pause();
      const excluded = new Set(stored.map((s) => s.id));
      const scopes = pagedCandidates
        ? scopeBatch!.candidates.filter((s) => !excluded.has(s.id))
        : await scopesOf(source, connection.scope_mode, stored, credential, fetcher);
      const start = resume === null ? -1 : scopes.findIndex((scope) => scope.id === resume!.scope);
      for (let index = Math.max(start, 0); index < scopes.length; index++) {
        const scope = scopes[index]!;
        let current: Resume =
          index === start && resume !== null
            ? { ...resume }
            : {
                scope: scope.id,
                cursor: null,
                phase: !itemsOnly && source.fetchReviewRequestsPage ? 'targets' : 'items',
                after: '',
              };
        while (true) {
          resume = current;
          if (pages >= maxPages || requests >= requestLimit || Date.now() >= deadline) {
            return await pause();
          }
          const input = { credential, fetcher, settings, scope, cursor: current.cursor, since, includePayload };
          if (current.phase === 'targets') {
            const target = await readReviewTarget(db, connection, scope.id, current.after);
            if (jobTimeExpired()) return await pause();
            if (!target) {
              current = { ...current, phase: 'items', cursor: null };
              continue;
            }
            if (!source.fetchReviewRequestsPage) throw invalid();
            // 対象の削除や並行同期を挟んだら、別の項目・古い版の履歴カーソルを使わない。
            current = {
              ...current,
              targetId: target.task_id,
              targetRevision: target.review_revision,
              cursor:
                current.targetId === target.task_id && current.targetRevision === target.review_revision
                  ? current.cursor
                  : null,
            };
            resume = current;
            pages++;
            let page: FetchPageResult;
            try {
              page = await source.fetchReviewRequestsPage({
                ...input,
                cursor: current.cursor,
                target: { sourceId: target.source_id, key: target.source_key },
              });
            } catch (error) {
              if (budgetReached) throw error;
              if (!(error instanceof ImportSourceError) || error.failure !== 'unavailable') throw error;
              // 不明な項目は動かさず、他の保存済み項目を照合する。次の走査で再試行する。
              current = { ...current, after: target.task_id, cursor: null };
              continue;
            }
            if (!validPage(page, current.cursor)) throw invalid();
            for (const item of page.items) {
              if (
                !isValidItem(item) ||
                item.kind !== 'review_request' ||
                item.sourceId !== target.source_id ||
                item.reviewerSourceId !== target.reviewer_source_id ||
                item.containerId !== scope.id
              )
                continue;
              const tail = await readInboxTailPosition(db, workspaceId);
              const [position] = generateNKeysBetween(tail ?? null, null, 1);
              await db.batch(
                reviewUpdateStatements(
                  db,
                  scopedConnection,
                  target,
                  item,
                  position!,
                  now().toISOString(),
                  await payloadForWrite(item),
                ),
              );
            }
            current =
              page.next === null
                ? { ...current, cursor: null, after: target.task_id }
                : { ...current, cursor: page.next };
            continue;
          }
          pages++;
          const page =
            current.phase === 'reviews' ? await source.fetchReviewRequestsPage!(input) : await source.fetchPage(input);
          if (!validPage(page, current.cursor)) throw invalid();
          // 発見は未完了新規だけを作る。既存は target の応答だけが更新できる。
          const items =
            current.phase === 'reviews'
              ? page.items.filter((item) => item.containerId === scope.id && item.kind === 'review_request')
              : page.items;
          await writePage(
            db,
            scopedConnection,
            workspaceId,
            items,
            repositories,
            now,
            payloadOf,
            canWritePayload,
            (created) => {
              imported += created;
            },
          );
          if (page.next !== null) {
            current = { ...current, cursor: page.next };
            continue;
          }
          if (!itemsOnly && current.phase === 'items' && source.fetchReviewRequestsPage) {
            current = { ...current, phase: 'reviews', cursor: null };
            continue;
          }
          break;
        }
      }
      resume = null;
      if (!pagedCandidates || scopeBatch!.next === null) {
        scopeBatch = null;
        candidateCursor = null;
        break;
      }
      candidateCursor = scopeBatch!.next;
      scopeBatch = null;
    }
    if (itemsOnly && reviewRetry !== null) {
      ({ resume, scopeBatch, candidateCursor } = reviewRetry);
      reviewRetry = null;
      itemsOnly = false;
      if (!(await finish(checkpoint(true)))) return interrupted();
      return { outcome: 'success', imported, more: true };
    }
    resume = null;
    // 発見の走査で見えなかった取り込み済みの項目（担当が外れた、範囲の外へ移った）も、不変の ID で取りに行って同じ更新を当てる。
    // 発見の走査を先に済ませ、残りの予算（頁・要求・時間は発見の走査と同じに数える）で、続きの task_id から進める。
    // 全件を取り終えるまでは同期をまたぎ、止まった位置は known に残す（発見の走査は毎回やり直す）
    if (source.fetchKnownItem !== undefined && !reconciledNow) {
      inKnown = true;
      known ??= { after: '' };
      // 発見の走査が予算を使い切っても、取り込み済みの項目の段が進むよう、最低 KNOWN_RESERVE 項目ぶんは取れるようにする
      // （範囲が2つなどで発見が10要求を使うと、この段に一度も入れず、担当が外れた項目が永久に更新されない）
      const knownPageEnd = Math.max(maxPages, pages + KNOWN_RESERVE);
      requestLimit = Math.max(requestLimit, requests + KNOWN_RESERVE * 2);
      // 一時的な失敗と思われるもの（権限、届かない）が続いたら、その回の段を止め、続く項目を無駄に飛ばさない
      let streak = 0;
      let streakFirst = '';
      const stop = async (): Promise<SyncResult> => {
        if (!(await finish({ kind: 'success', syncStateJson: stateJson(), lastSuccessAt: startedAt }))) {
          return interrupted();
        }
        return { outcome: 'success', imported, more: false };
      };
      while (true) {
        const target = await readKnownTarget(db, scopedConnection, known.after);
        if (!target) break;
        if (pages >= knownPageEnd || requests >= requestLimit || Date.now() >= deadline || jobTimeExpired()) {
          return await stop();
        }
        pages++;
        let item: ImportItem;
        try {
          item = await source.fetchKnownItem({
            includePayload,
            credential,
            fetcher,
            settings,
            target: {
              kind: target.source_kind as 'issue' | 'pull_request',
              sourceId: target.source_id,
              key: target.source_key,
              containerId: target.source_container_id,
              containerName: target.source_container_name,
            },
          });
        } catch (error) {
          if (budgetReached) throw error;
          // 取れない項目（見つからない、権限で断られた、応答が想定と違う）は動かさず、次の項目へ進む。
          // 「取り込み元で見つからない」の印は #914 の照合が付ける。3件続けて取れなければ、
          // 取り込み元の障害か制限とみなし、最初に取れなかった項目までを済ませた位置に戻して、その回の段を止める
          if (error instanceof ImportSourceError && error.gone) {
            // 恒久的に取れない項目（取り込み元に無い、ID が合わない、保存値の形が合わない）は、障害とみなさず飛ばす
            known = { after: target.task_id };
            continue;
          }
          if (
            error instanceof ImportSourceError &&
            (error.failure === 'unavailable' || error.failure === 'forbidden')
          ) {
            if (streak === 0) streakFirst = target.task_id;
            streak++;
            if (streak >= 3) {
              // 最初に取れなかった項目だけを飛ばして止める（同じ3件で毎回止まり、後ろの項目に届かなくなるのを防ぐ）
              known = { after: streakFirst };
              return await stop();
            }
            known = { after: target.task_id };
            continue;
          }
          throw error;
        }
        streak = 0;
        // 別の項目が返った応答は使わない（不変の ID と種別が保存した値と同じ項目だけ更新する）
        if (isValidItem(item) && item.kind === target.source_kind && item.sourceId === target.source_id) {
          await writeKnown(
            db,
            scopedConnection,
            workspaceId,
            item,
            target.source_container_id,
            now,
            await payloadForWrite(item),
          );
        }
        known = { after: target.task_id };
      }
      known = null;
    }
    // 取り込み済みの項目の段を飛ばした回（照合が項目を取りに行った）は、その段の続きを消さずに持ち越す
    if (!(await finish({ kind: 'success', syncStateJson: stateJson(), lastSuccessAt: startedAt })))
      return interrupted();
    return { outcome: 'success', imported, more: false };
  } catch (error) {
    if (budgetReached && inKnown) {
      if (!(await finish({ kind: 'success', syncStateJson: stateJson(), lastSuccessAt: startedAt }))) {
        return interrupted();
      }
      return { outcome: 'success', imported, more: false };
    }
    if (budgetReached && (resume !== null || candidateCursor !== null || scopeBatch !== null)) {
      if (!(await finish(checkpoint()))) return interrupted();
      return { outcome: 'success', imported, more: true };
    }
    // 403/429の回は直ちに止める。失敗したレビューの位置を保持し、次回は通常項目（Issue/PR）だけを全範囲へ通す。
    // 権限不足とレート制限を推測で区別せず、Issueの走査が終わった後で元のレビューを再試行する。
    if (
      error instanceof ImportSourceError &&
      error.failure === 'forbidden' &&
      resume !== null &&
      resume.phase !== 'items' &&
      !itemsOnly
    ) {
      reviewRetry = { resume, scopeBatch, candidateCursor };
      resume = null;
      itemsOnly = true;
    }
    const failure = failureOf(error);
    // 認証の失敗（取り込み元が受け付けない、保存した認証情報が使えない形）は接続を止める。ほかは止めず、次の同期で再試行する
    if (failure.stop) {
      if (!(await finish({ kind: 'auth_failed', message: failure.message, syncStateJson: stateJson() })))
        return interrupted();
      return { outcome: 'auth_failed', imported };
    }
    if (!(await finish({ kind: 'error', message: failure.message, syncStateJson: stateJson() }))) return interrupted();
    return { outcome: 'error', imported };
  }
}

async function credentialOf(
  env: object,
  connection: { id: string; credential_ciphertext: string | null; credential_key_version: number | null },
): Promise<string> {
  if (connection.credential_ciphertext === null || connection.credential_key_version === null) {
    throw new CredentialUnavailable();
  }
  try {
    return await decryptCredential(
      env,
      { ciphertext: connection.credential_ciphertext, keyVersion: connection.credential_key_version },
      connection.id,
    );
  } catch {
    throw new CredentialUnavailable();
  }
}

class CredentialUnavailable extends Error {
  constructor() {
    super(CREDENTIAL_UNAVAILABLE_MESSAGE);
    this.name = 'CredentialUnavailable';
  }
}

function failureOf(error: unknown): { stop: boolean; message: string } {
  if (error instanceof ImportSourceError) {
    const known = Object.hasOwn(FAILURE_MESSAGES, error.failure);
    return {
      stop: error.failure === 'unauthorized' || error.failure === 'invalid_format',
      message: known ? FAILURE_MESSAGES[error.failure] : UNKNOWN_FAILURE_MESSAGE,
    };
  }
  if (error instanceof CredentialUnavailable) return { stop: false, message: CREDENTIAL_UNAVAILABLE_MESSAGE };
  return { stop: false, message: UNKNOWN_FAILURE_MESSAGE };
}

// 頁を書き、成功した batch() ごとに入れたタスクの数を渡す。
// 既にある項目（Issue と PR）は、取り込み元が持つ属性だけを更新する（完了した項目の完了の印と、開き直された項目の印の取り外しもここ）。
// 新しく入れるのは未完了の項目だけ（取り込んでいない項目が完了していたら取り込まない）。形の合わない項目は飛ばす
async function writePage(
  db: OrganizationDb,
  connection: {
    id: string;
    provider: string;
    owner_user_id: string;
    credential_ciphertext: string | null;
    credential_key_version: number | null;
    scopeKind: ImportSource['scopeKind'];
  },
  workspaceId: string,
  items: readonly ImportItem[],
  repositories: ReadonlyMap<string, string>,
  now: () => Date,
  payloadOf: (item: ImportItem) => SourcePayload | undefined,
  canWritePayload: () => Promise<boolean>,
  onImported: (created: number) => void,
): Promise<void> {
  const valid = items.filter((item) => isValidItem(item));
  const open = valid.filter((item) => !item.isDone);
  const at = now();
  const tail = open.length > 0 ? await readInboxTailPosition(db, workspaceId) : null;
  const positions = generateNKeysBetween(tail ?? null, null, open.length);
  const tasks: ImportedTask[] = open.map((item, index) => ({
    taskId: uuidv7(at),
    workspaceId,
    connectionId: connection.id,
    provider: connection.provider,
    assigneeUserId: connection.owner_user_id,
    repositoryId: repositories.get(item.containerId) ?? null,
    position: positions[index]!,
    title: titleOf(item),
    kind: item.kind,
    sourceId: item.sourceId,
    reviewerSourceId: item.reviewerSourceId,
    reviewCycle: item.reviewCycle,
    credentialCiphertext: connection.credential_ciphertext,
    credentialKeyVersion: connection.credential_key_version,
    scopeKind: connection.scopeKind,
    key: stripHiddenCharacters(item.key),
    url: item.url,
    containerId: item.containerId,
    containerName: stripHiddenCharacters(item.containerName),
    status: stripHiddenCharacters(item.status),
    dueOn: item.dueOn,
    updatedAt: isoInstant(item.updatedAt)!,
  }));
  // 同じ取り込み元 ID に対する更新と挿入は、頁を分けても同じ batch に置く。
  type WriteItem = { item: ImportItem; task: ImportedTask | undefined };
  const groups = new Map<string, WriteItem[]>();
  let openIndex = 0;
  for (const item of valid) {
    const key = JSON.stringify([item.kind, item.sourceId, item.reviewerSourceId]);
    const entry = { item, task: item.isDone ? undefined : tasks[openIndex++] };
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [entry]);
    else group.push(entry);
  }
  let entries: (WriteItem & { payload: SourcePayload | undefined })[] = [];
  let bytes = 0;
  const flush = async () => {
    if (entries.length === 0) return;
    const storePayload = bytes > 0 && (await canWritePayload());
    const statements: Statement<'organization'>[] = entries.flatMap(({ item, payload }) =>
      updateStatementsOf(db, connection, workspaceId, item, item.containerId, at, storePayload ? payload : undefined),
    );
    const insertedAt: number[] = [];
    for (const { task, payload } of entries) {
      if (!task) continue;
      insertedAt.push(statements.length);
      statements.push(...importTaskStatements(db, task, at.toISOString(), storePayload ? payload : undefined));
    }
    const results = await db.batch(statements);
    onImported(insertedAt.reduce((total, index) => total + results[index]!.changes, 0));
    entries = [];
    bytes = 0;
  };

  for (const group of groups.values()) {
    const next = group.map((entry) => ({ ...entry, payload: payloadOf(entry.item) }));
    const size = next.reduce((total, { item, payload }) => {
      // 対象の有無は batch の中で決まる。未完了の通常項目は更新と挿入の両方に応答を束縛する。
      const copies = Number(item.kind !== 'review_request') + Number(!item.isDone);
      return total + (payload?.bytes ?? 0) * copies;
    }, 0);
    if (bytes + size > MAX_BATCH_PAYLOAD_BYTES) await flush();
    entries.push(...next);
    bytes += size;
  }
  await flush();
}

type UpdateConnection = Parameters<typeof writePage>[1];

// 取り込み済みの1件に当てる更新の文。発見の走査と、不変の ID で取りに行く段が同じ更新を当てる
function updateStatementsOf(
  db: OrganizationDb,
  connection: UpdateConnection,
  workspaceId: string,
  item: ImportItem,
  containerId: string,
  at: Date,
  payload?: SourcePayload,
) {
  // レビュー依頼は対象にしない（個別の照合が持つ）
  if (item.kind === 'review_request') return [];
  return updateImportedStatements(
    db,
    {
      workspaceId,
      connectionId: connection.id,
      provider: connection.provider,
      credentialCiphertext: connection.credential_ciphertext,
      credentialKeyVersion: connection.credential_key_version,
      scopeKind: connection.scopeKind,
      containerId,
      kind: item.kind,
      sourceId: item.sourceId,
      title: titleOf(item),
      url: item.url,
      status: stripHiddenCharacters(item.status),
      dueOn: item.dueOn,
      isDone: item.isDone,
      updatedAt: isoInstant(item.updatedAt)!,
    },
    at.toISOString(),
    payload,
  );
}

// 不変の ID で取った1件を、更新だけで書く（新しい項目は入れない。項目の行が無ければ0件になる）
async function writeKnown(
  db: OrganizationDb,
  connection: UpdateConnection,
  workspaceId: string,
  item: ImportItem,
  // 移動を追った応答でも、読み取りに使った保存済みの入れ物が今も範囲内なら更新する。
  containerId: string,
  now: () => Date,
  payload: SourcePayload | undefined,
  mark?: ReturnType<typeof reconcileMarkStatement>,
): Promise<number> {
  const statements = updateStatementsOf(db, connection, workspaceId, item, containerId, now(), payload);
  if (mark) statements.push(mark);
  if (statements.length === 0) return 0;
  const results = await db.batch(statements);
  return mark ? results[statements.length - 1]!.changes : 0;
}

function titleOf(item: ImportItem): string {
  return importedTitle(item.title, item.key) || importedTitle(item.sourceId, '');
}
