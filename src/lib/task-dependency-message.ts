import { t } from './vocabulary.svelte.ts';

export function taskDependencyMessage(status: number, error: { code: string; details?: unknown } | null): string {
  if (error?.code === 'workspace_closed') return t('workspaceClosedReadOnly', { workspace: t('workspace') });
  if (status === 404) return t('taskDependencyGone');
  const details = error?.details;
  const reason = details && typeof details === 'object' && 'reason' in details ? details.reason : null;
  switch (reason) {
    case 'cycle':
      return t('taskDependencyCycle');
    case 'self':
      return t('taskDependencySelf');
    case 'limit':
      return t('taskDependencyLimit');
    default:
      return t('taskDependencySaveFailed');
  }
}
