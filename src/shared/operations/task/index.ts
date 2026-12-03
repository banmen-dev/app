import { taskDelegate } from './task-delegate.ts';
// バックログの木と、タスクの作成、読み取り、変更、担当の変更、今日やるの印、完了、完了を戻す、削除、移動、変更の履歴、コメントの操作の定義
import type { AnyOperationDefinition } from '../define.ts';
import { backlogCompletedTasks } from './backlog-completed-tasks.ts';
import { completionList } from './completion-list.ts';
import { backlogTree } from './backlog-tree.ts';
import { ganttView } from './gantt-view.ts';
import { archiveList, archiveToInbox, taskArchive } from './archive.ts';
import { inboxList, inboxToBacklog } from './inbox.ts';
import { commentCreate, commentDelete, commentList, commentUpdate } from './comment.ts';
import { taskAssign } from './task-assign.ts';
import { taskComplete } from './task-complete.ts';
import { taskConvert } from './task-convert.ts';
import { taskCreate } from './task-create.ts';
import { taskDelete } from './task-delete.ts';
import { taskDependencyAdd, taskDependencyCandidates, taskDependencyRemove } from './task-dependency.ts';
import { taskDetail } from './task-detail.ts';
import { taskFieldSet } from './task-field-set.ts';
import { taskHistory } from './task-history.ts';
import { taskMove } from './task-move.ts';
import { taskReopen } from './task-reopen.ts';
import { taskRestore } from './task-restore.ts';
import { taskTodayMark } from './task-today-mark.ts';
import { taskUpdate } from './task-update.ts';

export {
  archiveList,
  archiveToInbox,
  taskArchive,
  backlogTree,
  backlogCompletedTasks,
  completionList,
  ganttView,
  inboxList,
  inboxToBacklog,
  taskAssign,
  taskDelegate,
  taskComplete,
  taskConvert,
  taskCreate,
  taskDelete,
  taskDetail,
  taskFieldSet,
  taskHistory,
  taskMove,
  taskReopen,
  taskRestore,
  taskTodayMark,
  taskUpdate,
};
export {
  taskFieldConflictReasonOf,
  taskFieldConflictReasons,
  type TaskFieldConflictReason,
  type TaskFieldValue,
  taskFieldValueSchema,
} from './task-field-set.ts';
export {
  taskConvertConflictReasonOf,
  taskConvertConflictReasons,
  taskConvertKinds,
  type TaskConvertConflictReason,
  type TaskConvertKind,
} from './task-convert.ts';
export { taskCreateConflictReasonOf, taskCreateConflictReasons, type TaskCreateConflictReason } from './task-create.ts';
export { taskReopenConflictReasonOf, taskReopenConflictReasons, type TaskReopenConflictReason } from './task-reopen.ts';
export {
  taskRestoreClearedFields,
  taskRestoreConflictReasonOf,
  taskRestoreConflictReasons,
  type TaskRestoreClearedField,
  type TaskRestoreConflictReason,
} from './task-restore.ts';
export {
  taskTodayMarkConflictReasonOf,
  taskTodayMarkConflictReasons,
  type TaskTodayMarkConflictReason,
} from './task-today-mark.ts';
export {
  ARCHIVE_LIST_LIMIT,
  ARCHIVE_MOVE_LIMIT,
  archiveRestoreConflictReasonOf,
  archiveRestoreConflictReasons,
  taskArchiveConflictReasonOf,
  taskArchiveConflictReasons,
  type ArchiveRestoreConflictReason,
  type ArchiveTask,
  type TaskArchiveConflictReason,
} from './archive.ts';
export {
  INBOX_LIST_LIMIT,
  INBOX_MOVE_LIMIT,
  inboxMoveConflictReasonOf,
  inboxMoveConflictReasons,
  type InboxMoveConflictReason,
  type InboxTask,
} from './inbox.ts';
export type { GanttView } from './gantt-view.ts';
export { taskDetailSchema, type TaskDetail } from './task.ts';
export { TASK_HISTORY_PAGE_SIZE, type TaskHistoryEntry, type TaskHistoryValue } from './task-history.ts';
export { commentCreate, commentDelete, commentList, commentUpdate };
export {
  COMMENT_PAGE_SIZE,
  commentConflictReasons,
  commentSchema,
  type Comment,
  type CommentCursor,
} from './comment.ts';

export const taskOperations: readonly AnyOperationDefinition[] = [
  taskCreate,
  backlogTree,
  backlogCompletedTasks,
  completionList,
  ganttView,
  inboxList,
  inboxToBacklog,
  archiveList,
  taskArchive,
  archiveToInbox,
  taskComplete,
  taskReopen,
  taskDetail,
  taskUpdate,
  taskFieldSet,
  taskAssign,
  taskDelegate,
  taskTodayMark,
  taskDelete,
  taskDependencyAdd,
  taskDependencyCandidates,
  taskDependencyRemove,
  taskRestore,
  taskConvert,
  taskMove,
  taskHistory,
  commentList,
  commentCreate,
  commentUpdate,
  commentDelete,
];
