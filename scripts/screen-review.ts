import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import type { Browser, BrowserContextOptions, Page } from '@playwright/test';
import {
  addSeedSessionCookie,
  CAPTURE_THEMES,
  captureScreen,
  DESKTOP_VIEWPORT,
  NARROW_VIEWPORT,
  setSeedTheme,
} from '../e2e/screen-capture.ts';
import { todayIn } from '../src/shared/clock.ts';
import { addDays } from '../src/shared/due.ts';
import { epicCreate } from '../src/shared/operations/epic/epic-create.ts';
import { storyCreate } from '../src/shared/operations/story/story-create.ts';
import { taskCreate } from '../src/shared/operations/task/task-create.ts';
import { workspaceCreate } from '../src/shared/operations/workspace/workspace-create.ts';
import { word } from '../src/shared/vocabulary.ts';
import { extractDesignRules } from './screen-review-design.ts';
import {
  composeContactSheet,
  composePair,
  frameComposer,
  referenceFontFailure,
  reviewImagePaths,
} from './screen-review-images.ts';
import { captureReviewMotion } from './screen-review-motion.ts';
import {
  reviewCaptureTime,
  screenReviewOptions,
  screenReviewOutput,
  type ScreenReviewScreen,
} from './screen-review-options.ts';
import { seedBase, seedWeekDate } from './seed-dates.ts';
import { launchChromium, localReviewRuntime, serveReference } from './screen-review-runtime.ts';

const PIN_TITLE = '障害時の連絡手順を書く';
const PINNED_LIST = '今日やると決めたもの';
const STATIC_OPTIONS: BrowserContextOptions = {
  locale: 'ja-JP',
  timezoneId: 'Asia/Tokyo',
  colorScheme: 'light',
  deviceScaleFactor: 1,
  reducedMotion: 'reduce',
};

async function appToday(page: Page, origin: string, fixedTime: Date) {
  await page.clock.setFixedTime(fixedTime);
  await page.goto(`${origin}/aoba`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1, name: word('pageToday'), exact: true }).waitFor();
  await page.getByRole('heading', { level: 2, name: word('workspace'), exact: true }).waitFor();
  return page.getByRole('region', { name: word('sectionToday'), exact: true });
}

async function prepareToday(browser: Browser, origin: string, fixedTime: Date) {
  const context = await browser.newContext({ ...STATIC_OPTIONS, viewport: DESKTOP_VIEWPORT });
  try {
    await addSeedSessionCookie(context, origin, 'admin');
    const page = await context.newPage();
    const list = await appToday(page, origin, fixedTime);
    await page
      .getByRole('button', { name: word('todayMarkLabel', { mark: word('todayMark'), title: PIN_TITLE }), exact: true })
      .click();
    await list.getByText(PIN_TITLE, { exact: true }).waitFor();
  } finally {
    await context.close();
  }
}

const GANTT_WORKSPACE = '019a0000-0000-7000-8000-000000000401';
const GANTT_TASK = '見積もりを送る';
const GANTT_INSERT_BEFORE = '提供日程を整える';

async function prepareGantt(browser: Browser, origin: string, fixedTime: Date) {
  const context = await browser.newContext({ ...STATIC_OPTIONS, viewport: DESKTOP_VIEWPORT });
  try {
    await addSeedSessionCookie(context, origin, 'admin');
    async function post(name: string, fields: object): Promise<unknown> {
      const response = await context.request.post(`${origin}/api/aoba/${name}`, {
        headers: { Origin: origin },
        data: { ...fields, workspace_id: GANTT_WORKSPACE },
      });
      if (!response.ok()) throw new Error(`${name} に失敗しました（${response.status()}）`);
      return response.json();
    }

    const date = fixedTime.toISOString().slice(0, 10);
    // 既存の seed 行より前に置き、狭い幅でも起票欄を開いた状態を比較できるようにする。
    const { epic } = epicCreate.output.parse(await post(epicCreate.name, { title: '提供の準備', after_epic_id: null }));
    const { story } = storyCreate.output.parse(
      await post(storyCreate.name, {
        title: GANTT_INSERT_BEFORE,
        epic_id: epic.id,
      }),
    );
    await post(taskCreate.name, {
      title: GANTT_TASK,
      story_id: story.id,
      start_on: addDays(date, -3),
      due_on: addDays(date, 9),
      assignee_user_id: '019a0000-0000-7000-8000-000000000301',
    });
    await post(storyCreate.name, { title: '公開を案内する', epic_id: epic.id, due_on: addDays(date, 11) });
    await post(taskCreate.name, { title: '連絡する日', due_on: addDays(date, -1) });
    await post(taskCreate.name, { title: '公開手順を書く' });
  } finally {
    await context.close();
  }
}

async function openGantt(page: Page, origin: string, fixedTime: Date) {
  await page.clock.setFixedTime(fixedTime);
  await page.goto(`${origin}/aoba/w/${GANTT_WORKSPACE}/gantt`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1, name: word('ganttTitle'), exact: true }).waitFor();
  await page.getByRole('link', { name: GANTT_TASK, exact: true }).waitFor();
  await page.locator('.gantt-today-label').waitFor();
}

async function appGantt(page: Page, origin: string, fixedTime: Date) {
  await openGantt(page, origin, fixedTime);
  const gap = page.getByRole('button', { name: word('ganttAddAboveRow', { title: GANTT_INSERT_BEFORE }), exact: true });
  if (page.viewportSize()!.width > 760) {
    await gap.hover();
    await gap.locator('span').click();
    await checkGanttDraftAlignment(page);
    await page.getByRole('textbox', { name: word('ganttInsert'), exact: true }).press('Escape');
    await page.locator('.gantt-insert-draft').waitFor({ state: 'detached' });
  }
  const menu = page.getByRole('button', { name: word('rowMenuLabel', { title: GANTT_INSERT_BEFORE }), exact: true });
  await menu.focus();
  await menu.press('Enter');
  await page.getByRole('menuitem', { name: word('ganttAddAbove'), exact: true }).press('Enter');
  await page.locator('.gantt-insert-draft').waitFor();
  await checkGanttDraftAlignment(page);
  await showGanttGap(page);
}

async function showGanttGap(page: Page) {
  if (page.viewportSize()!.width > 760) await page.locator('.gantt-gap').first().hover();
}

async function checkGanttDraftAlignment(page: Page) {
  await page.waitForFunction(() => {
    const row = document.querySelector('.gantt-insert-draft');
    if (!row?.parentElement) return false;
    const rows = row.closest('table')?.querySelectorAll('tbody tr, tfoot tr');
    const index = rows ? Array.from(rows).indexOf(row) : -1;
    const lane = document.querySelectorAll('.gantt-body > .gantt-lane')[index];
    if (!lane) return false;
    const left = row.getBoundingClientRect();
    const right = lane.getBoundingClientRect();
    const mobileNav = document.querySelector('.mobile-navigation')?.getBoundingClientRect();
    const submit = row.querySelector('.draft-row > button')?.getBoundingClientRect();
    const submitVisible = !mobileNav?.height || (submit !== undefined && submit.bottom <= mobileNav.top);
    return submitVisible && Math.abs(left.height - right.height) < 1 && Math.abs(left.top - right.top) < 1;
  });
}

const MY_GANTT_TASK = '公開日程を確かめる';

async function prepareMyGantt(browser: Browser, origin: string, fixedTime: Date) {
  const context = await browser.newContext(STATIC_OPTIONS);
  try {
    await addSeedSessionCookie(context, origin, 'admin');
    const today = todayIn(STATIC_OPTIONS.timezoneId!, fixedTime);
    const me = '019a0000-0000-7000-8000-000000000301';
    async function post(name: string, data: object): Promise<unknown> {
      const response = await context.request.post(`${origin}/api/aoba/${name}`, { headers: { Origin: origin }, data });
      if (!response.ok()) throw new Error(`${name} に失敗しました（${response.status()}）`);
      return response.json();
    }
    const { workspace_id } = workspaceCreate.output.parse(
      await post(workspaceCreate.name, { name: '社内ツール', timezone: 'Asia/Tokyo', leader_user_id: me }),
    );
    for (const [id, title] of [
      [workspace_id, MY_GANTT_TASK],
      [GANTT_WORKSPACE, GANTT_TASK],
    ] as const) {
      await post(taskCreate.name, {
        workspace_id: id,
        title,
        assignee_user_id: me,
        start_on: addDays(today, -2),
        due_on: addDays(today, 5),
      });
    }
  } finally {
    await context.close();
  }
}

const BACKLOG_BUG = '付与履歴で件数の表示がずれる';
const BACKLOG_QUERY = '件数の表示';
const BACKLOG_PATH = `/aoba/w/${GANTT_WORKSPACE}`;

async function prepareBacklog(browser: Browser, origin: string) {
  const context = await browser.newContext(STATIC_OPTIONS);
  try {
    await addSeedSessionCookie(context, origin, 'admin');
    for (const [issue_type, title] of [
      ['bug', BACKLOG_BUG],
      ['task', '運用ツールの依存ライブラリを更新する'],
    ]) {
      const response = await context.request.post(`${origin}/api/aoba/${storyCreate.name}`, {
        headers: { Origin: origin },
        data: { workspace_id: GANTT_WORKSPACE, issue_type, title },
      });
      if (!response.ok()) throw new Error(`${storyCreate.name} に失敗しました（${response.status()}）`);
    }
  } finally {
    await context.close();
  }
}

async function waitForIssueIcons(page: Page) {
  const tree = page.locator('.tree');
  for (const kind of ['epic', 'story', 'bug', 'issueTask', 'task'] as const) {
    await tree
      .getByRole('img', { name: word(kind), exact: true })
      .first()
      .waitFor();
  }
}

type Screen = {
  account?: { user: Parameters<typeof addSeedSessionCookie>[2]; slug: string };
  prepare?: (browser: Browser, origin: string, time: Date) => Promise<void>;
  app: (page: Page, origin: string, time: Date) => Promise<void>;
  reference: (page: Page, origin: string) => Promise<void>;
};

const screens: Record<ScreenReviewScreen, Screen> = {
  backlog: {
    prepare: prepareBacklog,
    async app(page, origin, time) {
      await page.clock.setFixedTime(time);
      await page.goto(`${origin}${BACKLOG_PATH}`, { waitUntil: 'domcontentloaded' });
      await waitForIssueIcons(page);
    },
    async reference(page, origin) {
      await page.goto(`${origin}/backlog.html`, { waitUntil: 'domcontentloaded' });
      await waitForIssueIcons(page);
    },
  },
  'backlog-search': {
    prepare: prepareBacklog,
    async app(page, origin, time) {
      await page.clock.setFixedTime(time);
      await page.goto(`${origin}${BACKLOG_PATH}?q=${encodeURIComponent(BACKLOG_QUERY)}`, {
        waitUntil: 'domcontentloaded',
      });
      const result = page.locator('.tree-row', { has: page.getByRole('link', { name: BACKLOG_BUG, exact: true }) });
      await result.getByRole('img', { name: word('bug'), exact: true }).waitFor();
    },
    async reference(page, origin) {
      await page.goto(`${origin}/backlog.html?q=${encodeURIComponent(BACKLOG_QUERY)}`, {
        waitUntil: 'domcontentloaded',
      });
      const result = page.locator('.tree-row', { has: page.getByRole('link', { name: BACKLOG_BUG, exact: true }) });
      await result.getByRole('img', { name: word('bug'), exact: true }).waitFor();
    },
  },
  records: {
    async app(page, origin, time) {
      await page.clock.setFixedTime(time);
      const month = seedWeekDate(seedBase(time), -3).slice(0, 7);
      await page.goto(`${origin}${BACKLOG_PATH}/records?month=${month}`, { waitUntil: 'domcontentloaded' });
      await page
        .getByRole('table', { name: word('pageRecords') })
        .getByRole('cell')
        .first()
        .waitFor();
    },
    async reference(page, origin) {
      await page.goto(`${origin}/records.html`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('heading', { level: 1, name: word('pageRecords') }).waitFor();
      await page.getByRole('table').nth(1).getByRole('cell').first().waitFor();
    },
  },
  board: {
    account: { user: 'otherOrg', slug: 'hibari' },
    async app(page, origin, time) {
      await page.clock.setFixedTime(time);
      await page.goto(`${origin}/hibari/w/019a0000-0000-7000-8000-000000000404/board`, {
        waitUntil: 'domcontentloaded',
      });
      await page
        .locator('.card-title-row')
        .getByRole('img', { name: word('task'), exact: true })
        .first()
        .waitFor();
    },
    async reference(page, origin) {
      await page.goto(`${origin}/sprint.html`, { waitUntil: 'domcontentloaded' });
      await page
        .locator('.card-title-row')
        .getByRole('img', { name: word('task'), exact: true })
        .first()
        .waitFor();
    },
  },
  today: {
    prepare: prepareToday,
    async app(page: Page, origin: string, time: Date) {
      const list = await appToday(page, origin, time);
      await list.getByText(PIN_TITLE, { exact: true }).waitFor();
    },
    async reference(page: Page, origin: string) {
      await page.goto(`${origin}/today.html`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('heading', { level: 1, name: word('pageToday'), exact: true }).waitFor();
      await page.getByRole('heading', { level: 3, name: PINNED_LIST }).waitFor();
    },
  },
  gantt: {
    prepare: prepareGantt,
    app: appGantt,
    async reference(page: Page, origin: string) {
      await page.goto(`${origin}/gantt.html?view=editing&insert=1`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('heading', { level: 1, name: 'ガントチャート', exact: true }).waitFor();
      await page.locator('.gantt-bar').first().waitFor();
      await page.locator('.gantt-insert-draft').waitFor();
      await checkGanttDraftAlignment(page);
      await showGanttGap(page);
    },
  },
  'my-gantt': {
    prepare: prepareMyGantt,
    async app(page: Page, origin: string, time: Date) {
      await page.clock.setFixedTime(time);
      await page.goto(`${origin}/aoba/gantt`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('heading', { level: 1, name: word('myGanttTitle'), exact: true }).waitFor();
      await page.getByRole('link', { name: MY_GANTT_TASK, exact: true }).waitFor();
      await page.locator('.gantt-today-label').waitFor();
    },
    async reference(page: Page, origin: string) {
      await page.goto(`${origin}/gantt.html?view=personal`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('heading', { level: 1, name: word('myGanttTitle'), exact: true }).waitFor();
      await page.locator('.gantt-bar').first().waitFor();
    },
  },
};

async function showGanttFooter(page: Page) {
  await page.locator('.gantt-root-create').click();
  if (page.viewportSize()!.width <= 760) {
    // 最下段と凡例が固定メニューの上に見える、スクロール末尾を撮る。
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  }
  await checkGanttDraftAlignment(page);
}

const ganttFooter: Screen = {
  prepare: prepareGantt,
  async app(page, origin, time) {
    await openGantt(page, origin, time);
    await showGanttFooter(page);
  },
  async reference(page, origin) {
    await page.goto(`${origin}/gantt.html?view=editing`, { waitUntil: 'domcontentloaded' });
    await showGanttFooter(page);
  },
};

async function captureList(
  screen: Screen,
  browser: Browser,
  appOrigin: string,
  referenceOrigin: string,
  directory: string,
  fixedTime: Date,
) {
  const originals = join(directory, 'originals');
  const pairs = join(directory, 'pairs');
  await Promise.all([mkdir(originals), mkdir(pairs)]);
  await screen.prepare?.(browser, appOrigin, fixedTime);
  const comparison = await browser.newPage();
  const results = [];
  try {
    for (const theme of CAPTURE_THEMES) {
      for (const viewport of [DESKTOP_VIEWPORT, NARROW_VIEWPORT]) {
        const label = `${theme}-${viewport.width}`;
        const referenceFontFailures = new Set<string>();
        const appPath = join(originals, `${label}-app.png`);
        const referencePath = join(originals, `${label}-reference.png`);
        const appContext = await browser.newContext({ ...STATIC_OPTIONS, viewport });
        const referenceContext = await browser.newContext({ ...STATIC_OPTIONS, viewport });
        try {
          await addSeedSessionCookie(appContext, appOrigin, screen.account?.user ?? 'admin');
          await setSeedTheme(appContext, appOrigin, theme, screen.account?.slug);
          const app = await appContext.newPage();
          await screen.app(app, appOrigin, fixedTime);
          await captureScreen(app, viewport, theme, appPath);
          if (await app.evaluate(() => Array.from(document.fonts).some((font) => font.status === 'error')))
            throw new Error(`実装のフォントを読み込めません（${label}）`);

          const reference = await referenceContext.newPage();
          const recordFontFailure = (url: string, status?: number) => {
            const failure = referenceFontFailure(url, status);
            if (failure) referenceFontFailures.add(failure);
          };
          reference.on('requestfailed', (request) => recordFontFailure(request.url()));
          reference.on('response', (response) => recordFontFailure(response.url(), response.status()));
          await reference.addInitScript((value) => localStorage.setItem('sq-design-theme', value), theme);
          await screen.reference(reference, referenceOrigin);
          await reference
            .locator('img:visible')
            .evaluateAll((images) => Promise.all(images.map((image) => (image as HTMLImageElement).decode())));
          await captureScreen(reference, viewport, theme, referencePath);
          if (await reference.evaluate(() => Array.from(document.fonts).some((font) => font.status === 'error')))
            referenceFontFailures.add('見本のフォントの読み込みに失敗');
          if (referenceFontFailures.size)
            console.warn(
              `見本のフォントが代替表示の可能性があります（${label}）: ${[...referenceFontFailures].join('、')}`,
            );
        } finally {
          await Promise.all([appContext.close(), referenceContext.close()]);
        }
        const images = await composePair(
          comparison,
          appPath,
          referencePath,
          pairs,
          label,
          referenceFontFailures.size > 0,
        );
        results.push({
          theme,
          viewport,
          app: relative(directory, appPath),
          reference: relative(directory, referencePath),
          referenceFontFailures: [...referenceFontFailures],
          pairs: images.map((file) => relative(directory, file)),
        });
        console.log(`撮影済み ${theme} ${viewport.width}px`);
      }
    }
    await composeContactSheet(
      comparison,
      results.flatMap(({ pairs: files }) => files.map((file) => join(directory, file))),
      join(directory, 'contact-sheet.png'),
    );
    return results;
  } finally {
    await comparison.close();
  }
}

async function saveRound(staging: string, output: string) {
  const files = [
    'originals',
    'pairs',
    'motion',
    'contact-sheet.png',
    'design-rules.md',
    'exclusions.md',
    'capture.json',
  ];
  // capture.json は最後に置く。途中で移動が止まった周は採点資料として使わない。
  await rm(join(output, 'capture.json'), { force: true });
  // #1605 より前の版は、周のディレクトリに docs/design.md の全文を design.md として置いた。
  // 撮り直した周に古い全文が design-rules.md と並んで残り、採点役に混ざるので、ここで消す。
  // 手元の screen-review-results/ に design.md の残る周が無くなったら、この削除は外してよい。
  await rm(join(output, 'design.md'), { force: true });
  for (const name of files) {
    await rm(join(output, name), { recursive: true, force: true });
    await rename(join(staging, name), join(output, name));
  }
}

async function main() {
  const options = screenReviewOptions(process.argv.slice(2));
  const root = process.cwd();
  const fixedTime = reviewCaptureTime(new Date());
  const output = screenReviewOutput(root, options);
  const exclusions = options.exclusions && (await readFile(resolve(root, options.exclusions)));
  // 見出しが変わったときに空の規則で採点しないよう、ロックとブラウザの前に抜き出す。
  const designRules = extractDesignRules(await readFile(join(root, 'docs/design.md'), 'utf8'));
  await mkdir(output, { recursive: true });
  const lock = join(output, '.capture-in-progress');
  try {
    await mkdir(lock);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST')
      throw new Error(
        `この周には撮影ロックがあります: ${lock}。異常終了したときの確認と復旧手順は docs/agent-workflows/screen-review.md を参照してください`,
        { cause: error },
      );
    throw error;
  }

  const abort = new AbortController();
  let browser: Browser | undefined;
  const interrupt = () => {
    abort.abort(new Error('撮影を中断しました'));
    void browser?.close().catch(() => undefined);
  };
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  const staging = join(lock, 'output');
  let scratch: string | undefined;
  let runtime: ReturnType<typeof localReviewRuntime> | undefined;
  let reference: Awaited<ReturnType<typeof serveReference>> | undefined;
  try {
    scratch = await mkdtemp(join(tmpdir(), 'screen-review-'));
    await mkdir(staging);
    runtime = localReviewRuntime(root, scratch, fixedTime, `screen-review-${randomUUID()}`, abort.signal);
    reference = await serveReference(root);
    browser = await launchChromium(runtime.options);
    await runtime.resetSeed();
    await runtime.start();
    const images = await captureList(
      options.state === 'footer' ? ganttFooter : screens[options.screen],
      browser,
      runtime.origin,
      reference.origin,
      staging,
      fixedTime,
    );
    if (options.screen === 'today') {
      await captureReviewMotion({
        browser,
        origin: runtime.origin,
        fixedTime,
        outputDir: staging,
        resetSeed: runtime.resetSeed,
        themes: CAPTURE_THEMES,
        signIn: addSeedSessionCookie,
        setTheme: setSeedTheme,
        composeFrames: frameComposer(browser),
      });
    } else {
      await mkdir(join(staging, 'motion'));
    }
    await writeFile(join(staging, 'design-rules.md'), designRules.text);
    if (exclusions) await writeFile(join(staging, 'exclusions.md'), exclusions);
    else {
      await copyFile(join(output, 'exclusions.md'), join(staging, 'exclusions.md'), constants.COPYFILE_EXCL).catch(
        async (error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error;
          await writeFile(join(staging, 'exclusions.md'), '# 除外一覧\n\nなし。\n');
        },
      );
    }
    await writeFile(
      join(staging, 'capture.json'),
      JSON.stringify(
        {
          screen: options.screen,
          state: options.state,
          round: Number(options.round),
          fixedTime: fixedTime.toISOString(),
          browser: browser.version(),
          images,
          contactSheet: 'contact-sheet.png',
          motion: options.screen === 'today' ? 'motion/results.json' : null,
          designRules: 'design-rules.md',
          designRuleHeadings: designRules.headings,
          exclusions: 'exclusions.md',
        },
        null,
        2,
      ) + '\n',
    );
    abort.signal.throwIfAborted();
    await saveRound(staging, output);
    console.log(`撮影が完了しました。採点資料: ${output}`);
  } catch (error) {
    const failed = join(output, `failed-${randomUUID()}`);
    try {
      await rename(staging, failed);
      await writeFile(join(failed, 'failure.txt'), error instanceof Error ? error.message : String(error));
      console.error(`失敗した時点までの資料: ${failed}`);
    } catch (saveError) {
      console.error('撮影失敗時の資料を保存できません', saveError);
    }
    throw error;
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
    await Promise.allSettled([browser?.close(), runtime?.close()]);
    reference?.close();
    if (scratch) await rm(scratch, { recursive: true, force: true });
    await rm(lock, { recursive: true, force: true });
  }
  // 周の確定後の表示なので try の外に置く。一覧を作れなくても撮影は成功のまま、理由だけ出して終了コードは変えない。
  try {
    console.log(
      `採点役に渡す画像（周のディレクトリでなく、この絶対パスを1枚ずつ渡す）:\n${(await reviewImagePaths(output)).join('\n')}`,
    );
  } catch (error) {
    console.error('採点役に渡す画像の一覧を作れません。周のディレクトリの pairs/ と motion/ を確かめてください', error);
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
