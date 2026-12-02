// 0049 より前のスキーマ（epics.reward_tier が NOT NULL）へ seed を流す検査用。seed は reward_tier を書かなくなったので、旧スキーマ向けに値を足す。
const EPIC_INSERT =
  /^INSERT INTO epics \(id, workspace_id, title, body_md, due_on, link_url, requester_user_id\b([^;]*?)\) VALUES\n([^;]*);/gm;

// 0050 で足した start_on を書く UPDATE は、旧スキーマには列が無いので外す
const START_ON_UPDATE = /^UPDATE (?:epics|stories|tasks) SET start_on = .*;$/gm;

// 0055 で足した接頭辞も旧スキーマでは設定しない。
const ISSUE_PREFIX_UPDATE = /^UPDATE workspaces SET issue_prefix = .*;$/gm;

export function withEpicRewardTier(seed: string): string {
  // 番人は epics の INSERT の置換だけで判定する（start_on の UPDATE の除去で seed が変わっても、見逃さない）
  const withTier = seed.replace(
    EPIC_INSERT,
    (_all, columnsRest: string, rows: string) =>
      `INSERT INTO epics (id, workspace_id, title, body_md, due_on, link_url, reward_tier, requester_user_id${columnsRest}) VALUES\n` +
      `${rows.replace(/, NULL, ('019a0000-0000-7000-8000-[0-9a-f]+', '019a0000-0000-7000-8000-[0-9a-f]+', 'a)/g, ", NULL, 'medium', $1")};`,
  );
  if (withTier === seed) throw new Error('seed の epics の INSERT が見つからない');
  const result = withTier.replace(START_ON_UPDATE, '').replace(ISSUE_PREFIX_UPDATE, '');
  if (/SET start_on\b/.test(result)) throw new Error('seed の start_on の UPDATE が残っている');
  if (/SET issue_prefix\b/.test(result)) throw new Error('seed の issue_prefix の UPDATE が残っている');
  return result;
}
