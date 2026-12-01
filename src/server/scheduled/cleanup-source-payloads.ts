import {
  deleteSourcePayloadChunk,
  readDueSourcePayloadCleanups,
  settleSourcePayloadCleanup,
  SOURCE_PAYLOAD_CLEANUP_ROW_LIMIT,
} from '../db/index.ts';

const MAX_ORGANIZATIONS = 8;
const MAX_ROUNDS_PER_ORGANIZATION = 4;
const TIME_BUDGET_MS = 10_000;
const JOB = 'cleanup-source-payloads';

export async function cleanupSourcePayloads(env: Env, at: Date): Promise<void> {
  const deadline = Date.now() + TIME_BUDGET_MS;
  const nextDueAt = new Date(at.getTime() + 1).toISOString();
  let organizations;
  try {
    organizations = await readDueSourcePayloadCleanups(env, at.toISOString(), MAX_ORGANIZATIONS + 1);
  } catch {
    console.error(JSON.stringify({ level: 'error', job: JOB, listFailures: 1 }));
    throw new Error('取り込み元の応答の定期消去に失敗した');
  }

  let visited = 0;
  let deleted = 0;
  let deferred = 0;
  let deleteFailures = 0;
  let settleFailures = 0;
  for (const organization of organizations.slice(0, MAX_ORGANIZATIONS)) {
    if (Date.now() >= deadline) break;
    visited++;
    let complete = false;
    try {
      for (let round = 0; round < MAX_ROUNDS_PER_ORGANIZATION && Date.now() < deadline; round++) {
        const removed = await deleteSourcePayloadChunk(env, organization);
        deleted += removed;
        if (removed < SOURCE_PAYLOAD_CLEANUP_ROW_LIMIT) {
          complete = true;
          break;
        }
      }
    } catch {
      deleteFailures++;
    }
    if (!complete) deferred++;
    // 同じ回の対象より後ろに戻し、繰り返し失敗する組織が後続の消去を止めないようにする。
    try {
      await settleSourcePayloadCleanup(env, organization, complete ? null : nextDueAt);
    } catch {
      settleFailures++;
    }
  }

  const remaining = organizations.length - visited;
  const metrics = { job: JOB, visited, deleted, deferred, remaining, deleteFailures, settleFailures };
  if (deleteFailures > 0 || settleFailures > 0) {
    console.error(JSON.stringify({ level: 'error', ...metrics }));
    throw new Error('取り込み元の応答の定期消去に失敗した');
  }
  if (deferred > 0 || remaining > 0) console.warn(JSON.stringify({ level: 'warn', ...metrics }));
  else if (deleted > 0) console.info(JSON.stringify({ level: 'info', ...metrics }));
}
