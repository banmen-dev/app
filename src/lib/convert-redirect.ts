// 種類を変えた項目の古い URL を、先へ案内するための純粋な関数と型。API を呼ばない（ルートの load が import するため。load の中の API の読み取りは load のファイルに直に書く）。
// 種類の変更の画面側の決まりの残りは convert-kind.ts

export type ItemKind = 'task' | 'story' | 'epic';
export type ConvertTo = { kind: ItemKind; id: string };

// 変えた元の読み取り（404）の details から、先の種類と ID を取る
export function convertedToOf(details: unknown): ConvertTo | undefined {
  if (typeof details !== 'object' || details === null || !('converted_to' in details)) return undefined;
  const to = details.converted_to;
  if (typeof to !== 'object' || to === null) return undefined;
  const { kind, id } = to as { kind?: unknown; id?: unknown };
  if ((kind !== 'task' && kind !== 'story' && kind !== 'epic') || typeof id !== 'string' || id === '') return undefined;
  return { kind, id };
}

// 変えた先を開く URL。タスクとエピックは専用の画面、ストーリーはバックログの上の引き出し。
// 開いていた画面が引き出しでなく、専用の画面（タスクの画面、エピックの画面）のときに使う
export function convertedHref(slug: string, workspaceId: string, to: ConvertTo): string {
  const base = `/${encodeURIComponent(slug)}/w/${encodeURIComponent(workspaceId)}`;
  const id = encodeURIComponent(to.id);
  if (to.kind === 'task') return `${base}/tasks/${id}`;
  if (to.kind === 'epic') return `${base}/epics/${id}`;
  return `${base}?story=${id}`;
}
