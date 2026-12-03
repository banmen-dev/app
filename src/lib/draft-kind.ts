// バックログとガントで最後に選んだ起票の種類。ワークスペースをまたいで端末の localStorage に覚える。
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
