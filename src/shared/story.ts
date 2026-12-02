// ストーリーの共通の値。作る操作・変える操作と、ストーリーを作るダイアログ、直す引き出しが同じ決まりを使う。
// 画面の束にも入るので、Worker のコードを引かない。scripts/ からも読むので、Node の型の除去で動く書き方に留める
import { z } from 'zod';
import './zod-config.ts';
import { isCalendarDate } from './due.ts';
import { hasHiddenCharacter } from './hidden-characters.ts';
import { shortTextProblem, type ShortTextProblem } from './text-rules.ts';

export const issueTypes = ['story', 'bug', 'task'] as const;
export const issueTypeSchema = z.enum(issueTypes);
export type IssueType = z.infer<typeof issueTypeSchema>;

export function issueTypeWord(type: IssueType) {
  return type === 'task' ? 'issueTask' : type;
}

// タイトルはタスクと同じ決まり。前後の空白を除いて 1〜200 字（コードポイントで数える）
export const STORY_TITLE_MAX_LENGTH = 200;

export type StoryTitleProblem = ShortTextProblem;

// 画面の検査と API の検証が同じ判定を使う。title は前後の空白を除いた後の値
export function storyTitleProblem(title: string): StoryTitleProblem | null {
  return shortTextProblem(title, STORY_TITLE_MAX_LENGTH);
}

export const storyTitleSchema = z
  .string()
  .trim()
  .superRefine((title, ctx) => {
    const problem = storyTitleProblem(title);
    if (problem !== null) ctx.addIssue({ code: 'custom', message: `ストーリーのタイトルが使えない（${problem}）` });
  });

// 受け入れ条件と本文。Markdown の文字のまま持つ。字数はコードポイントで数える
export const STORY_TEXT_MAX_LENGTH = 10_000;

export type LongTextProblem = 'too_long' | 'invalid_character';

// 改行は \r\n と \r を \n にそろえ、前後の空行と末尾の空白だけを落とす。先頭の行の字下げ（Markdown のコードブロックなど）は残す。
// 空白だけなら null
export function normalizeLongText(raw: string): string | null {
  const value = raw
    .replace(/\r\n?/g, '\n')
    .replace(/^(?:[^\S\n]*\n)+/u, '')
    // /\s+$/ は長い空白の列で二乗の時間になり、字数の検査の前に CPU を使い切るので使わない
    .trimEnd();
  return value === '' ? null : value;
}

// 改行とタブは使える。それ以外の制御文字と見えない文字は断る。value は normalizeLongText を通した後の値
export function longTextProblem(value: string, maxLength: number = STORY_TEXT_MAX_LENGTH): LongTextProblem | null {
  if (hasHiddenCharacter(value.replace(/[\n\t]/g, ''))) return 'invalid_character';
  if ([...value].length > maxLength) return 'too_long';
  return null;
}

// 空（空白だけを含む）は null にそろえる。null はそのまま通す
export const longTextSchema = z
  .string()
  .transform((raw, ctx) => {
    const value = normalizeLongText(raw);
    const problem = value === null ? null : longTextProblem(value);
    if (problem !== null) {
      ctx.addIssue({ code: 'custom', message: `本文が使えない（${problem}）` });
      return z.NEVER;
    }
    return value;
  })
  .nullable();

// 期日は YYYY-MM-DD。暦に存在する日付だけ。空は null
export const dueOnSchema = z
  .string()
  .refine(isCalendarDate, { message: '期日が使えない（YYYY-MM-DD の暦の日付）' })
  .nullable();

// 開始日も YYYY-MM-DD の暦の日付だけ。空は null。期日より後かの検査は、書く操作が行う（#1741）
export const startOnSchema = z
  .string()
  .refine(isCalendarDate, { message: '開始日が使えない（YYYY-MM-DD の暦の日付）' })
  .nullable();

// リンクは http と https の URL だけ。2048 字まで（コードポイント）
export const LINK_URL_MAX_LENGTH = 2048;

export type LinkUrlProblem = 'too_long' | 'invalid_url';

// 前後の空白を除く。空は null
export function normalizeLinkUrl(raw: string): string | null {
  const value = raw.trim();
  return value === '' ? null : value;
}

// DB の CHECK（LIKE 'http://%' OR 'https://%'）に通る形だけを認める。ユーザー名とパスワードを含む URL（https://user:pass@host）は
// 資格情報を保存して画面に出してしまうので断る。value は normalizeLinkUrl を通した後の値。
// 保存する値は canonicalLinkUrl で正規化した href なので、その長さも上限に数える
export function linkUrlProblem(value: string): LinkUrlProblem | null {
  if ([...value].length > LINK_URL_MAX_LENGTH) return 'too_long';
  if (!/^https?:\/\//i.test(value) || /\s/u.test(value) || hasHiddenCharacter(value)) return 'invalid_url';
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'invalid_url';
    if (url.hostname === '' || url.username !== '' || url.password !== '') return 'invalid_url';
    return [...url.href].length > LINK_URL_MAX_LENGTH ? 'too_long' : null;
  } catch {
    return 'invalid_url';
  }
}

// 保存する URL。解釈した href にそろえる（ホスト名の大文字小文字、空のパスの `/`、記号の符号化）。linkUrlProblem を通した値だけを渡す
export function canonicalLinkUrl(value: string): string {
  return new URL(value).href;
}

export const linkUrlSchema = z
  .string()
  .transform((raw, ctx) => {
    const value = normalizeLinkUrl(raw);
    if (value === null) return null;
    if (linkUrlProblem(value) !== null) {
      ctx.addIssue({ code: 'custom', message: 'リンクが使えない（http か https の URL、2048 字まで）' });
      return z.NEVER;
    }
    return canonicalLinkUrl(value);
  })
  .nullable();
