// 開始日と期日の食い違い。開始日が期日より後になる保存は、サーバーが 400 の invalid_input で断り、
// details の path は start_on（期日を開始日より前に直した保存も同じ）。画面は、どちらを直した保存でも、理由を開始日の欄の近くに出す
import type { ErrorBody } from '../shared/errors.ts';

export function isStartAfterDue(status: number, error: ErrorBody['error'] | null | undefined): boolean {
  if (status !== 400 || error?.code !== 'invalid_input' || !Array.isArray(error.details)) return false;
  const first: unknown = error.details[0];
  return typeof first === 'object' && first !== null && 'path' in first && first.path === 'start_on';
}
