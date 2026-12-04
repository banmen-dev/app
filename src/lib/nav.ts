import type { DictionaryKey } from '../shared/vocabulary.ts';
import type { IconName } from './icons.ts';

// メニューの行き先。NavMenu が slug（ワークスペースの経路はワークスペースの ID も）で resolve する。
// ワークスペースの経路（WorkspaceNavRoute）は、メニューの対象の ID があるときだけ出す（組織の画面も同じ）
const workspaceRoutes = [
  '/[slug]/w/[id]',
  '/[slug]/w/[id]/board',
  '/[slug]/w/[id]/connections',
  '/[slug]/w/[id]/gantt',
  '/[slug]/w/[id]/inbox',
  '/[slug]/w/[id]/members',
  '/[slug]/w/[id]/plan',
  '/[slug]/w/[id]/records',
  '/[slug]/w/[id]/settings',
  '/[slug]/w/[id]/wiki',
] as const;
export type WorkspaceNavRoute = (typeof workspaceRoutes)[number];
export type NavRoute = '/[slug]' | '/[slug]/gantt' | '/[slug]/wiki' | '/[slug]/notifications' | WorkspaceNavRoute;

// `g` の次のキーで移る画面。メニューの項目の label から引く（AppShell が登録し、NavMenu が aria-keyshortcuts に伝える）
export const GO_KEYS: Partial<Record<DictionaryKey, string>> = {
  backlog: 'g b',
  board: 'g s',
  pageToday: 'g t',
};

export function isWorkspaceRoute(route: NavRoute): route is WorkspaceNavRoute {
  return (workspaceRoutes as readonly string[]).includes(route);
}

// ワークスペースの経路を resolve できる ID か。空の文字列は、/aoba/w//members のような壊れたリンクになるので ID と見ない。
// visibleNav（項目を残すか）と NavMenu（リンクを作るか）が同じ判定を使う
export function isWorkspaceId(id: string | null | undefined): id is string {
  return typeof id === 'string' && id !== '';
}

// メニューの項目。左のメニューも浮きメニューも組織の画面だけを並べ、ワークスペースの機能（workspaceTabs）は画面の上のタブで移る（#1516）。
// 見本の kit.js の PAGES は、見本だけの画面（エピック、積載量など）も持つ。
// href が null の項目は、画面がまだ無いのでメニューに出さない（今の定義には無いが、visibleNav は外す）（色を薄くして押せなくする形は、
// 状態が色だけに頼り、コントラストも足りないので採らない）。画面を足したら href に経路の ID を入れる。
// leaderOnly の項目は、メニューの対象ワークスペースのリーダーと管理者にだけ出す
export type NavItem = {
  icon: IconName;
  label: DictionaryKey;
  href: NavRoute | null;
  leaderOnly?: true;
};

// slot は、見出しのすぐ下にワークスペースの一覧を置く位置。ワークスペースのメニューを出すときは、
// 項目が無くても見出しと一覧を出す。
// inWorkspace は、ワークスペースの中の画面の見出し。所属するワークスペースが無い人（最初のワークスペースを作る前の管理者）には出さない
export type NavSection = {
  heading?: DictionaryKey;
  slot?: 'workspace';
  inWorkspace?: true;
  items: NavItem[];
};

export type VisibleNavItem = { icon: IconName; label: DictionaryKey; href: NavRoute };
export type VisibleNavSection = Omit<NavSection, 'items'> & { items: VisibleNavItem[] };

export type VisibleNavOptions = {
  // ワークスペースの中の見出しを出すか
  hasWorkspace?: boolean;
  isAdmin?: boolean;
  // メニューの対象ワークスペースのリーダー
  isLeader?: boolean;
  // ワークスペースのメニューを出す。項目の無い slot の見出しも出す
  hasWorkspaceMenu?: boolean;
  // メニューの対象ワークスペースの ID。無いときは、ワークスペースの経路の項目を出さない
  workspaceId?: string | null;
  // ワークスペースの機能（workspaceTabs）の項目を出すか。左のメニューと浮きメニュー（NavMenu）は、機能をタブに任せて出さない（偽）。
  // 画面の検索の候補とパンくずは出す（真）
  workspaceItems?: boolean;
};

// 画面のある項目だけを残す。項目が1つも無い見出しは、見出しごと外す（ワークスペースのメニューを出すときの slot を除く）
export function visibleNav(
  sections: NavSection[] = navSections,
  {
    hasWorkspace = true,
    isAdmin = false,
    isLeader = false,
    hasWorkspaceMenu = false,
    workspaceId = null,
    workspaceItems = true,
  }: VisibleNavOptions = {},
): VisibleNavSection[] {
  return sections
    .filter((section) => hasWorkspace || hasWorkspaceMenu || !section.inWorkspace)
    .map((section) => ({
      ...section,
      items: section.items.filter(
        (item): item is VisibleNavItem =>
          item.href !== null &&
          (!item.leaderOnly || isAdmin || isLeader) &&
          (!isWorkspaceRoute(item.href) || (workspaceItems && hasWorkspaceMenu && isWorkspaceId(workspaceId))),
      ),
    }))
    .filter((section) => section.items.length > 0 || (hasWorkspaceMenu && section.slot !== undefined));
}

// 今の画面を指す項目か。NavMenu の aria-current とパンくずが同じ判定を使う。
// Wiki は下の階層（ページ）でも、その項目を今の画面とする
export function isNavItemCurrent(label: DictionaryKey, href: string, current: string): boolean {
  return current === href || ((label === 'wiki' || label === 'orgWiki') && current.startsWith(href + '/'));
}

// ワークスペースの機能。どの幅でもワークスペースの画面の上のタブ（WorkspaceTabs）で移る。
// （下の navSections が manage で節を分けて読む。）画面の検索の候補、パンくずの画面名、`g b`・`g s` も、
// navSections を通してこの1つの定義を読む。並びはタブの並び。画面の無い機能（エピック、積載量、アーカイブ、履歴）は載せない。
// leaderOnly の項目は、対象のワークスペースのリーダーと管理者にだけ出す。manage の項目は、画面の検索の候補などで「管理」の節に分ける
export type WorkspaceTab = {
  icon: IconName;
  label: DictionaryKey;
  href: WorkspaceNavRoute;
  leaderOnly?: true;
  manage?: true;
};

export const workspaceTabs: readonly WorkspaceTab[] = [
  { icon: 'inbox', label: 'inbox', href: '/[slug]/w/[id]/inbox' },
  { icon: 'board', label: 'backlog', href: '/[slug]/w/[id]' },
  { icon: 'columns', label: 'board', href: '/[slug]/w/[id]/board' },
  { icon: 'calendar', label: 'plan', href: '/[slug]/w/[id]/plan' },
  { icon: 'calendar', label: 'ganttTab', href: '/[slug]/w/[id]/gantt' },
  { icon: 'check', label: 'pageRecords', href: '/[slug]/w/[id]/records' },
  { icon: 'file', label: 'wiki', href: '/[slug]/w/[id]/wiki' },
  { icon: 'link', label: 'connection', href: '/[slug]/w/[id]/connections', manage: true },
  { icon: 'users', label: 'pageMembers', href: '/[slug]/w/[id]/members', manage: true },
  { icon: 'gear', label: 'pageSettings', href: '/[slug]/w/[id]/settings', leaderOnly: true, manage: true },
];

// 出すタブ。設定は対象のリーダーと管理者にだけ出す（visibleNav の leaderOnly と同じ条件）
export function visibleWorkspaceTabs({
  isAdmin = false,
  isLeader = false,
}: { isAdmin?: boolean; isLeader?: boolean } = {}): WorkspaceTab[] {
  return workspaceTabs.filter((tab) => !tab.leaderOnly || isAdmin || isLeader);
}

const tabItems = (manage: boolean): NavItem[] =>
  workspaceTabs
    .filter((tab) => (tab.manage === true) === manage)
    .map(({ icon, label, href, leaderOnly }) => ({ icon, label, href, ...(leaderOnly ? { leaderOnly } : {}) }));

export const navSections: NavSection[] = [
  {
    items: [
      { icon: 'house', label: 'pageToday', href: '/[slug]' },
      { icon: 'calendar', label: 'myGanttTitle', href: '/[slug]/gantt' },
      { icon: 'bell', label: 'pageNotifications', href: '/[slug]/notifications' },
      { icon: 'file', label: 'orgWiki', href: '/[slug]/wiki' },
    ],
  },
  { heading: 'workspace', slot: 'workspace', inWorkspace: true, items: tabItems(false) },
  { heading: 'groupManage', inWorkspace: true, items: tabItems(true) },
];

// 読み取り操作が返した対象だけから、組織をまたがないリンクを組む。
export function favoriteNavItem(
  base: string,
  favorite: import('./favorites.svelte.ts').Favorite,
): { href: string | null; icon: IconName } {
  const id = encodeURIComponent(favorite.target_id);
  const workspace = favorite.workspace_id === null ? null : `${base}/w/${encodeURIComponent(favorite.workspace_id)}`;
  switch (favorite.target_type) {
    case 'task':
      return { href: workspace === null ? null : `${workspace}/tasks/${id}`, icon: 'check' };
    case 'story':
      return { href: workspace === null ? null : `${workspace}?story=${id}`, icon: 'board' };
    case 'epic':
      return { href: workspace === null ? null : `${workspace}/epics/${id}`, icon: 'flag' };
    case 'wiki_page':
      return { href: `${workspace ?? base}/wiki/${id}`, icon: 'file' };
  }
}
