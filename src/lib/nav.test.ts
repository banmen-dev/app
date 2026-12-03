import { expect, test } from 'vitest';
import { favoriteNavItem, visibleNav, visibleWorkspaceTabs } from './nav.ts';

test.each([false, true])(
  'ワークスペースの有無（%s）によらず、左のメニューにアカウントと組織の入口を出さない',
  (hasWorkspace) => {
    for (const hasWorkspaceMenu of [false, true]) {
      for (const isAdmin of [false, true]) {
        const labels = visibleNav(undefined, {
          hasWorkspace,
          hasWorkspaceMenu,
          isAdmin,
          workspaceId: 'w1',
        }).flatMap((section) => section.items.map((item) => item.label));
        expect(labels).not.toContain('pageMe');
        expect(labels).not.toContain('pageOrgAdmin');
        if (!hasWorkspaceMenu) expect(labels).toEqual(['pageToday', 'myGanttTitle', 'pageNotifications', 'orgWiki']);
      }
    }
  },
);

test('ワークスペースの設定は、管理者かリーダーのときだけ残す', () => {
  const labels = (options: { isAdmin?: boolean; isLeader?: boolean }) =>
    visibleNav(undefined, {
      hasWorkspace: false,
      hasWorkspaceMenu: true,
      workspaceId: 'w1',
      ...options,
    }).flatMap((section) => section.items.map((item) => item.label));
  expect(labels({ isAdmin: true })).toContain('pageSettings');
  expect(labels({ isLeader: true })).toContain('pageSettings');
  expect(labels({})).not.toContain('pageSettings');
});

test('お気に入りはアプリのbaseを保ち、対象の種類とworkspaceで行き先を分ける', () => {
  const row = { id: 'mark', target_id: '対象/1', workspace_id: 'w 1', title: '題', created_at: '' };
  for (const [target_type, suffix, icon] of [
    ['task', '/w/w%201/tasks/対象%2F1', 'check'],
    ['story', '/w/w%201?story=対象%2F1', 'board'],
    ['epic', '/w/w%201/epics/対象%2F1', 'flag'],
    ['wiki_page', '/w/w%201/wiki/対象%2F1', 'file'],
  ] as const) {
    const result = favoriteNavItem('/base/aoba', { ...row, target_type });
    expect(result).toEqual({ href: '/base/aoba' + suffix.replace('対象', encodeURIComponent('対象')), icon });
  }
  expect(favoriteNavItem('/base/aoba', { ...row, workspace_id: null, target_type: 'wiki_page' }).href).toBe(
    '/base/aoba/wiki/' + encodeURIComponent('対象/1'),
  );
});

test.each(['task', 'story', 'epic'] as const)('workspaceを欠いた%sのお気に入りはリンクにしない', (target_type) => {
  expect(
    favoriteNavItem('/aoba', {
      id: 'mark',
      target_type,
      target_id: 'one',
      workspace_id: null,
      title: '架空の題',
      created_at: '',
    }).href,
  ).toBeNull();
});

test('ワークスペースのタブは、受信箱からメンバーの順に並べ、設定は管理者かリーダーにだけ出す', () => {
  const labels = (options: { isAdmin?: boolean; isLeader?: boolean }) =>
    visibleWorkspaceTabs(options).map((tab) => tab.label);
  const common = ['inbox', 'backlog', 'board', 'plan', 'ganttTab', 'pageRecords', 'wiki', 'connection', 'pageMembers'];
  expect(labels({})).toEqual(common);
  expect(labels({ isLeader: true })).toEqual([...common, 'pageSettings']);
  expect(labels({ isAdmin: true })).toEqual([...common, 'pageSettings']);
});

test('画面の検索の候補はタブと同じ定義から作り、左のメニューと浮きメニュー（workspaceItems: false）はワークスペースの機能を出さない', () => {
  const options = { hasWorkspace: true, hasWorkspaceMenu: true, isLeader: true, workspaceId: 'w1' };
  const inMenu = visibleNav(undefined, options);
  expect(inMenu.map((section) => section.heading)).toEqual([undefined, 'workspace', 'groupManage']);
  // 検索の候補などの節の振り分け（「管理」の下は接続、メンバー、設定）
  const labelsOf = (sections: typeof inMenu, heading: string) =>
    sections.find((section) => section.heading === heading)?.items.map((item) => item.label);
  expect(labelsOf(inMenu, 'workspace')).toEqual([
    'inbox',
    'backlog',
    'board',
    'plan',
    'ganttTab',
    'pageRecords',
    'wiki',
  ]);
  expect(labelsOf(inMenu, 'groupManage')).toEqual(['connection', 'pageMembers', 'pageSettings']);
  const asAdmin = visibleNav(undefined, { ...options, isLeader: false, isAdmin: true });
  expect(labelsOf(asAdmin, 'groupManage')).toEqual(['connection', 'pageMembers', 'pageSettings']);
  const asMember = visibleNav(undefined, { ...options, isLeader: false });
  expect(labelsOf(asMember, 'groupManage')).toEqual(['connection', 'pageMembers']);
  expect(inMenu.flatMap((section) => section.items).filter((item) => item.href.startsWith('/[slug]/w/'))).toEqual(
    visibleWorkspaceTabs({ isLeader: true }).map(({ icon, label, href, leaderOnly }) => ({
      icon,
      label,
      href,
      ...(leaderOnly ? { leaderOnly } : {}),
    })),
  );
  const inBinding = visibleNav(undefined, { ...options, workspaceItems: false });
  // ワークスペースの見出し（切り替えの置き場所）は残し、「管理」の見出しは項目が無いので外す
  expect(inBinding.map((section) => section.heading)).toEqual([undefined, 'workspace']);
  expect(inBinding.flatMap((section) => section.items).map((item) => item.label)).toEqual([
    'pageToday',
    'myGanttTitle',
    'pageNotifications',
    'orgWiki',
  ]);
});
