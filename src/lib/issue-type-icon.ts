import { issueTypeWord, type IssueType } from '../shared/story.ts';
import type { DictionaryKey } from '../shared/vocabulary.ts';
import type { IconName } from './icons.ts';

export type IssueIconType = IssueType | 'epic' | 'subtask';

export const issueTypeIcons = {
  epic: 'zap',
  story: 'bookmark',
  bug: 'bug',
  task: 'square-check',
  subtask: 'corner-down-right',
} as const satisfies Record<IssueIconType, IconName>;

// API の kind は保存先を指し、課題タイプとは別に持つ。tasks の行はサブタスク。
export function displayIssueType(kind: 'epic' | 'story' | 'task', issueType?: IssueType): IssueIconType {
  return kind === 'story' ? (issueType ?? 'story') : kind === 'task' ? 'subtask' : kind;
}

export function issueIconWord(type: IssueIconType): DictionaryKey {
  if (type === 'epic') return 'epic';
  if (type === 'subtask') return 'task';
  return issueTypeWord(type);
}
