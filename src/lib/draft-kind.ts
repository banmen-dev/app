// バックログの木の末尾の空の行で、最後に選んだ種類。端末の見た目の好みなので、ブラウザの localStorage に覚える（ワークスペースをまたいで同じ）。
export const backlogDraftKinds = ['epic', 'story', 'bug', 'issueTask', 'task'] as const;
export type BacklogDraftKind = (typeof backlogDraftKinds)[number];

// 初めて開いたとき、または覚えた値が読めないときの種類
const defaultDraftKind = 'task';
export const draftKindKey = 'banmen-backlog-draft-kind';

function storage(): Storage | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

export function readBacklogDraftKind(): BacklogDraftKind {
  try {
    const value = storage()?.getItem(draftKindKey);
    return backlogDraftKinds.find((kind) => kind === value) ?? defaultDraftKind;
  } catch {
    return defaultDraftKind;
  }
}

export function writeDraftKind(kind: BacklogDraftKind): void {
  try {
    storage()?.setItem(draftKindKey, kind);
  } catch {
    /* 覚えられない端末では、今の画面の間だけ選んだままにする */
  }
}
