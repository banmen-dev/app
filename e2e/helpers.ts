import AxeBuilder from '@axe-core/playwright';
import { expect, test, type BrowserContext, type Locator, type Page, type Response } from '@playwright/test';
import type { SEED_SESSIONS } from '../seed/sessions.ts';
import { userList } from '../src/shared/operations/organization/user.ts';
import { workspaceList } from '../src/shared/operations/workspace/workspace-list.ts';
import { workspaceCreate } from '../src/shared/operations/workspace/workspace-create.ts';
import { word, type DictionaryKey, type TemplateParams } from '../src/shared/vocabulary.ts';
import { mockOperation } from './operations.ts';
import { refreshSeedSessionCreatedAt } from './local-d1.ts';
import { addSeedSessionCookie, NARROW_VIEWPORT, setCaptureViewport } from './screen-capture.ts';

import {
  exclusionsFor,
  formatStaleExclusions,
  isAxeCheck,
  isLayoutCheck,
  type UiExclusion,
  type UiScreen,
} from './ui-exclusions.ts';

export { NARROW_VIEWPORT } from './screen-capture.ts';

// axe で確かめる規則。WCAG 2.2 の A と AA（文字のコントラストを含む）。best-practice は入れない（#320）
export const A11Y_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

export interface A11yViolation {
  rule: string;
  // axe が出す要素のセレクタ
  target: string;
  // 規則の要約（axe の help）と、その要素で何が足りないか（axe の failureSummary）
  help: string;
  summary: string;
  helpUrl: string;
}

// 今の画面に axe を走らせ、違反を要素ごとに並べて返す
export async function findA11yViolations(page: Page, include?: string): Promise<A11yViolation[]> {
  return (await runA11y(page, include)).violations;
}

// undecided は、axe が判定を保留した（incomplete の）文字のコントラストの要素の数。
// 地のグラデーションの上の文字などで、違反に数えないので別に返す
async function runA11y(page: Page, include?: string): Promise<{ violations: A11yViolation[]; undecided: number }> {
  // 利用する違反・保留だけ全要素の結果を作る。合格・対象外の要素までセレクタを作ると、
  // 大きなカタログでは検査後の結果生成だけでも重くなる。規則と検査対象は減らさない。
  const builder = new AxeBuilder({ page }).options({
    runOnly: { type: 'tag', values: A11Y_TAGS },
    resultTypes: ['violations', 'incomplete'],
  });
  if (include !== undefined) builder.include(include);
  const results = await builder.analyze();
  const undecided = results.incomplete
    .filter((result) => result.id === 'color-contrast')
    .reduce((sum, result) => sum + result.nodes.length, 0);
  const violations = results.violations.flatMap((violation) =>
    violation.nodes.map((node) => ({
      rule: violation.id,
      target: node.target.map((part) => (Array.isArray(part) ? part.join(' >>> ') : part)).join(' '),
      help: violation.help,
      summary: node.failureSummary ?? '',
      helpUrl: violation.helpUrl,
    })),
  );
  return { violations, undecided };
}

// 違反のうち、除外の一覧の要素に当たるものを外す。used は、実際に要素を外した除外。
// axe の違反と、狭い幅の検査（44px の押せる範囲、はみ出し）の違反の両方に使う
export async function excludeKnownViolations<V extends { rule: string; target: string }>(
  page: Page,
  violations: readonly V[],
  exclusions: readonly UiExclusion[],
): Promise<{ remaining: V[]; used: Set<UiExclusion> }> {
  const used = new Set<UiExclusion>();
  const remaining: V[] = [];
  for (const violation of violations) {
    const candidates = exclusions.filter((exclusion) => exclusion.check === violation.rule);
    const matched = await page.evaluate(
      ({ target, selectors }) => {
        const element = document.querySelector(target);
        return selectors.map((selector) => element !== null && element.matches(selector));
      },
      { target: violation.target, selectors: candidates.map((exclusion) => exclusion.selector) },
    );
    const hits = candidates.filter((_, index) => matched[index]);
    for (const hit of hits) used.add(hit);
    if (hits.length === 0) remaining.push(violation);
  }
  return { remaining, used };
}

// 落ちたときに出す文。規則、要素、どのテーマで出たか、何が足りないかを並べ、直す所を探しやすくする
export function formatA11yViolations(violations: readonly (A11yViolation & { themes?: string[] })[]): string {
  return [
    `axe の違反が ${violations.length} 件ある（直せないものは e2e/ui-exclusions.ts に理由と Issue の番号つきで置く）:`,
    ...violations.map((violation) =>
      [
        `- ${violation.rule}: ${violation.target}${violation.themes ? `（${violation.themes.join('、')}）` : ''}`,
        `  ${violation.help}`,
        `  ${violation.summary.replaceAll('\n', '\n  ')}`,
        `  ${violation.helpUrl}`,
      ].join('\n'),
    ),
  ].join('\n');
}

// 今の画面に axe を走らせ、その画面の除外の要素を外した違反と、実際に要素を外した除外を返す
export async function checkA11y(
  page: Page,
  screen: UiScreen,
): Promise<{ remaining: A11yViolation[]; used: Set<UiExclusion> }> {
  return excludeKnownViolations(page, await findA11yViolations(page), exclusionsFor(screen, isAxeCheck));
}

// 今の画面に axe を走らせ、その画面の除外を外して違反が0件であることを確かめる
export async function expectNoA11yViolations(page: Page, screen: UiScreen): Promise<void> {
  const { remaining } = await checkA11y(page, screen);
  if (remaining.length > 0) throw new Error(formatA11yViolations(remaining));
}

// axe で確かめるテーマ。コントラストはテーマで変わり、言葉では変わらないので、言葉はスクラムの言葉だけにする（docs/design.md）
// 画面採点の対象を絞っても、axe はこの2テーマを毎回検査する。
export const A11Y_THEMES = ['simple_light', 'simple_dark'] as const;

// 落ち着いた画面に2つのテーマを順に当てて axe を走らせ、違反の無いことと、その画面の除外がどれかのテーマで当たったことを確かめる。
// 同じ要素の同じ違反は、出たテーマをまとめて1件にする。exclusions は、壊した HTML で確かめるときだけ差し替える。
// axe が判定を保留した文字のコントラストの数は、テーマごとにテストの annotation に出す（保留が増えても違反にならないため、見えるようにする）
export async function expectNoA11yViolationsInThemes(
  page: Page,
  screen: UiScreen,
  exclusions: readonly UiExclusion[] = exclusionsFor(screen, isAxeCheck),
): Promise<void> {
  const used = new Set<UiExclusion>();
  const found = new Map<string, A11yViolation & { themes: string[] }>();
  const undecided: string[] = [];
  for (const theme of A11Y_THEMES) {
    await applyTheme(page, theme);
    const run = await runA11y(page);
    // 画面の読み直し（組織の枠の applyOrganization）で DB のテーマに戻っていたら、別のテーマを測ったことになる
    const applied = await page.evaluate(() => document.documentElement.dataset.theme);
    if (applied !== theme)
      throw new Error(`[${screen}] テーマ ${theme} を当てたが、axe の後に ${applied} になっていた`);
    undecided.push(`${theme} ${run.undecided}`);
    const result = await excludeKnownViolations(page, run.violations, exclusions);
    for (const exclusion of result.used) used.add(exclusion);
    for (const violation of result.remaining) {
      const key = `${violation.rule} ${violation.target}`;
      const known = found.get(key);
      if (known) known.themes.push(theme);
      else found.set(key, { ...violation, themes: [theme] });
    }
  }
  test
    .info()
    .annotations.push({ type: 'axe の保留（color-contrast）', description: `${screen}: ${undecided.join('、')}` });
  const failures: string[] = [];
  if (found.size > 0) failures.push(`[${screen}] ${formatA11yViolations([...found.values()])}`);
  const stale = exclusions.filter((exclusion) => !used.has(exclusion));
  if (stale.length > 0) failures.push(formatStaleExclusions(stale));
  if (failures.length > 0) throw new Error(failures.join('\n\n'));
}

// ---- 狭い幅の検査（#336）。44px の押せる範囲と、横のはみ出し ----

// 狭い幅の検査の違反。rule は検査の種類（除外の一覧の check と同じ）、target は要素の短く一意なセレクタ、
// detail は何が起きたか（当たった別の要素、右端の位置など）
export interface LayoutViolation {
  rule: 'target-44' | 'overflow';
  target: string;
  detail: string;
}

// 押せる範囲の一辺。docs/design.md の「押せる範囲」。760px 以下か pointer: coarse で効く
export const TARGET_SIZE = 44;

// 見えている押せる要素について、中心と、中心から上下左右と斜めに 21px の点を document.elementFromPoint で調べ、
// 要素自身か子孫（入力欄は結び付いた label も）に当たることを確かめる。見た目を小さく保ち ::before と ::after で
// 押せる範囲を広げた部品は、疑似要素に当たると要素自身が返るので通る。
// 数えないもの: inert の中（引き出しの後ろの画面）、見えないもの（checkVisibility が偽、幅か高さが 0）、文中のリンク
// （下の inSentence）。disabled と aria-disabled は数える。折り返した inline の要素は、行の箱のうち一番大きいものの中心から調べる。
// 点が画面の外に出るときは画面の内側に寄せる（画面の端より外は押せない）。画面の外の要素は scrollIntoView で中央へ入れ、
// 調べた後は、動かした window と祖先の入れ物の位置を元に戻す
export async function findTargetSizeViolations(page: Page): Promise<LayoutViolation[]> {
  return (await measureLayout(page, 'target-44')).violations;
}

// ページ全体が横に動かない（scrollWidth が画面の幅以下）ことと、文字を持つ要素（文字のノードを直に持つ要素と入力欄）の
// 右端が画面の右端を越えないことを確かめる。横に送る設計の入れ物（LAYOUT_SCROLL_CONTAINERS）の中は、中で横に送れるので許す。
// ほかの入れ物（overflow-x が hidden、clip、auto、scroll）の中は、入れ物の右端で切った位置で見る。そのうちスクロールする入れ物
// （auto、scroll）は、入れ物そのものが横にはみ出している（scrollWidth が clientWidth を越える）ことも違反にする。
// overflow-y を auto にした箱は overflow-x の計算値も auto になるので、縦にだけスクロールさせる引き出しや dialog もここに入る。
// inert の中と見えないものは数えない
export async function findOverflowViolations(page: Page): Promise<LayoutViolation[]> {
  return (await measureLayout(page, 'overflow')).violations;
}

// 横に送る設計の入れ物。design/components.css で overflow-x: auto を明示しているもの。中の要素が画面の右端を越えても、
// 入れ物の中で横に送れるので許す（組織の管理のワークスペースの表、Markdown の本文の表とコードなど）。
// 部品を足して横に送る入れ物を作ったら、ここにも足す
export const LAYOUT_SCROLL_CONTAINERS = [
  '.table-wrap',
  '.board-wrap',
  '.doc-box',
  '.doc-box pre',
  '.doc-table',
  '.tree .entry.has-attrs .entry-chips',
];

// 2つの検査は、要素のセレクタの作り方を共有するので、1つの evaluate にまとめる。counted は調べた要素の数
// （押せる要素か、文字を持つ要素）。0 件なら画面が描けていないまま測ったことになる（createLayoutCheck が落とす）
async function measureLayout(
  page: Page,
  rule: LayoutViolation['rule'],
): Promise<{ violations: LayoutViolation[]; counted: number }> {
  return page.evaluate(
    ({ rule, size, scrollContainers }) => {
      const root = document.documentElement;
      // 短く一意なセレクタ。id、なければ class（Svelte の svelte- は除く）と、要るときだけ :nth-of-type を、一意になるまで上へ足す
      // $props.id() の作る id（c12、c12-due など）は、描く順で変わるので使わない
      const generatedId = /^c\d+(-|$)/;
      const selectorOf = (element: Element): string => {
        const parts: string[] = [];
        for (let node: Element | null = element; node !== null && node !== root; node = node.parentElement) {
          if (
            node.id !== '' &&
            !generatedId.test(node.id) &&
            document.querySelectorAll(`#${CSS.escape(node.id)}`).length === 1
          ) {
            parts.unshift(`#${CSS.escape(node.id)}`);
            return parts.join(' > ');
          }
          let part =
            node.localName +
            [...node.classList]
              .filter((name) => !name.startsWith('svelte-'))
              .map((name) => `.${CSS.escape(name)}`)
              .join('');
          const parent = node.parentElement;
          if (parent !== null) {
            const current = part;
            const siblings = [...parent.children].filter((child) => child.matches(current));
            if (siblings.length > 1) {
              const sameTag = [...parent.children].filter((child) => child.localName === node!.localName);
              part += `:nth-of-type(${sameTag.indexOf(node) + 1})`;
            }
          }
          parts.unshift(part);
          const candidate = parts.join(' > ');
          if (document.querySelectorAll(candidate).length === 1) return candidate;
        }
        // html そのもの（body の外の余白に当たったときなど）は、上の繰り返しに入らない
        return parts.length === 0 ? 'html' : parts.join(' > ');
      };
      const visible = (element: Element): boolean => {
        if (element.closest('[inert]') !== null) return false;
        if (!element.checkVisibility({ visibilityProperty: true })) return false;
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };
      const viewportWidth = root.clientWidth;
      const viewportHeight = root.clientHeight;
      const round = (value: number): number => Math.round(value * 10) / 10;
      const violations: { rule: typeof rule; target: string; detail: string }[] = [];

      if (rule === 'overflow') {
        if (root.scrollWidth > viewportWidth) {
          violations.push({
            rule,
            target: 'html',
            detail: `ページの幅 ${root.scrollWidth}px が画面の幅 ${viewportWidth}px を越え、横に動く`,
          });
        }
        // 祖先の overflow-x を一度だけ読む
        const overflowOf = new Map<Element, string>();
        const overflowX = (element: Element): string => {
          let value = overflowOf.get(element);
          if (value === undefined) {
            value = getComputedStyle(element).overflowX;
            overflowOf.set(element, value);
          }
          return value;
        };
        const allowed = scrollContainers.join(', ');
        let counted = 0;
        for (const element of document.body.querySelectorAll('*')) {
          if (!visible(element)) continue;
          // 横に送る設計に無いスクロールする入れ物は、入れ物そのものが横にはみ出していれば違反にする（小数の丸めの差は見ない）
          const own = overflowX(element);
          if ((own === 'auto' || own === 'scroll') && !element.matches(allowed)) {
            if (element.scrollWidth > element.clientWidth + 0.5) {
              violations.push({
                rule,
                target: selectorOf(element),
                detail: `中身の幅 ${element.scrollWidth}px が入れ物の幅 ${element.clientWidth}px を越え、中で横に送れる（横に送る設計なら LAYOUT_SCROLL_CONTAINERS に足す）`,
              });
            }
          }
          const textual =
            element.matches('input:not([type="hidden"]), select, textarea') ||
            [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim() !== '');
          if (!textual) continue;
          counted++;
          let right = element.getBoundingClientRect().right;
          let scrolls = false;
          for (
            let ancestor = element.parentElement;
            ancestor !== null && ancestor !== root;
            ancestor = ancestor.parentElement
          ) {
            const value = overflowX(ancestor);
            if (value === 'visible') continue;
            if ((value === 'auto' || value === 'scroll') && ancestor.matches(allowed)) {
              scrolls = true;
              break;
            }
            right = Math.min(right, ancestor.getBoundingClientRect().right);
          }
          // 小数の丸めの差は見ない
          if (!scrolls && right > viewportWidth + 0.5) {
            violations.push({
              rule,
              target: selectorOf(element),
              detail: `右端 ${round(right)}px が画面の右端 ${viewportWidth}px を越える（「${(element.textContent ?? '').trim().slice(0, 20)}」）`,
            });
          }
        }
        return { violations, counted };
      }

      const scrollX = window.scrollX;
      const scrollY = window.scrollY;
      const candidates = document.querySelectorAll(
        [
          'button',
          'a[href]',
          'input:not([type="hidden"])',
          'select',
          'textarea',
          'summary',
          '[role="button"]',
          '[role="link"]',
          '[role="checkbox"]',
          '[role="radio"]',
          '[role="switch"]',
          '[role="tab"]',
          '[role="menuitem"]',
        ].join(', '),
      );
      // 文中のリンク（WCAG 2.5.8 の例外）。Markdown の本文（.doc-box）の中のリンクと、inline のリンクのうち、文の入れ物
      // （p、li、dd、td、label）の中にあって、入れ物の自分以外の文字が 5 文字以上あるもの。「キー: x」のように前後に数文字しか
      // 無い単独のリンクや、文の入れ物の外（div の直下など）のリンクは、文中と見ずに数える。
      // 数える文字は、自分を含めて入れ物の中のリンクとボタンの文字を除いたもの（リンクだけが並ぶ li を文と見ないため）
      const sentenceMinimum = 5;
      const inSentence = (element: Element): boolean => {
        if (!element.matches('a, [role="link"]')) return false;
        if (element.closest('.doc-box') !== null) return true;
        if (getComputedStyle(element).display !== 'inline') return false;
        const container = element.parentElement?.closest('p, li, dd, td, label');
        if (container === null || container === undefined) return false;
        const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
        let others = '';
        for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
          if (node.parentElement?.closest('a, button, [role="link"], [role="button"]') === null)
            others += node.textContent ?? '';
        }
        return [...others.replace(/\s/g, '')].length >= sentenceMinimum;
      };
      // 調べる箱。入力欄を包む label は、全体が押せる範囲なので label の箱にする（区切りのボタン .segmented の選択肢は、
      // 見えない input が既定の余白の分だけ label より小さく、中心もずれる）。折り返した inline の要素は、外接の箱の中心が
      // 行の間に落ちるので、行の箱（getClientRects）のうち一番大きいものにする
      const boxOf = (element: Element, labels: readonly HTMLLabelElement[]): DOMRect => {
        const target = labels.find((label) => label.contains(element)) ?? element;
        const rects = [...target.getClientRects()];
        if (rects.length < 2) return target.getBoundingClientRect();
        return rects.reduce((largest, rect) =>
          rect.width * rect.height > largest.width * largest.height ? rect : largest,
        );
      };
      // scrollIntoView で動いた入れ物を、調べた後に元へ戻すため、祖先の入れ物の位置を初めて見たときに控える
      const scrolled = new Map<Element, [number, number]>();
      const remember = (element: Element): void => {
        for (let ancestor = element.parentElement; ancestor !== null; ancestor = ancestor.parentElement) {
          if (ancestor === root || ancestor === document.body || scrolled.has(ancestor)) continue;
          scrolled.set(ancestor, [ancestor.scrollLeft, ancestor.scrollTop]);
        }
      };
      // 四隅は、44px の円の上（中心から斜めに reach）の点にする。角を丸めた 44px のボタンは、箱の角の点では丸みの外に出て
      // 外れるため。縦と横の大きさは、上下左右の点で確かめる（reach が 21px なので、43px 前後の箱は通る）
      const d = Math.SQRT1_2;
      const offsets: [string, number, number][] = [
        ['中心', 0, 0],
        ['左上', -d, -d],
        ['上', 0, -1],
        ['右上', d, -d],
        ['左', -1, 0],
        ['右', 1, 0],
        ['左下', -d, d],
        ['下', 0, 1],
        ['右下', d, d],
      ];
      const clamp = (value: number, max: number): number => Math.min(Math.max(value, 0), max - 1);
      let counted = 0;
      for (const element of candidates) {
        if (!visible(element) || inSentence(element)) continue;
        counted++;
        const labels = [...((element as HTMLInputElement).labels ?? [])];
        remember(element);
        (labels.find((label) => label.contains(element)) ?? element).scrollIntoView({
          block: 'center',
          inline: 'nearest',
          behavior: 'instant',
        });
        const rect = boxOf(element, labels);
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;
        const misses: string[] = [];
        // 44px 四方の端の線の上の点は、ちょうど 44px の箱の外になるので、内側へ 1px 入れた点を調べる
        const reach = size / 2 - 1;
        for (const [name, dx, dy] of offsets) {
          const x = clamp(centerX + dx * reach, viewportWidth);
          const y = clamp(centerY + dy * reach, viewportHeight);
          const hit = document.elementFromPoint(x, y);
          if (hit !== null && (element.contains(hit) || labels.some((label) => label.contains(hit)))) continue;
          misses.push(`${name}（${round(x)}, ${round(y)}）は ${hit === null ? '何もない' : selectorOf(hit)}`);
        }
        if (misses.length > 0) {
          violations.push({
            rule,
            target: selectorOf(element),
            detail: `見た目の箱は ${round(rect.width)}×${round(rect.height)}px。${size}px 四方のうち ${misses.join('、')}`,
          });
        }
      }
      for (const [element, [left, top]] of scrolled) element.scrollTo({ left, top, behavior: 'instant' });
      window.scrollTo({ left: scrollX, top: scrollY, behavior: 'instant' });
      return { violations, counted };
    },
    { rule, size: TARGET_SIZE, scrollContainers: LAYOUT_SCROLL_CONTAINERS },
  );
}

// 狭い幅の検査で回すテーマ。書体と寸法はライトとダークで同じだが、axe と同じ2つにそろえ、ダークでも同じ幅で崩れないことを保つ
// （docs/design.md の「狭い幅と押せる範囲を機械で確かめる」）
export const LAYOUT_THEMES = ['simple_light', 'simple_dark'] as const;

type LayoutFound = LayoutViolation & { combinations: string[] };

// 1つの画面の狭い幅の検査。テーマごとに重ねて測り、最後に finish で、残った違反と当たらなくなった除外で落とす。
// 同じ要素の同じ違反は、出たテーマをまとめて1件にする。exclusions は、壊した HTML で確かめるときだけ差し替える
export function createLayoutCheck(
  screen: UiScreen,
  exclusions: readonly UiExclusion[] = exclusionsFor(screen, isLayoutCheck),
): { inThemes: (page: Page) => Promise<void>; finish: () => void } {
  const used = new Set<UiExclusion>();
  const found = new Map<string, LayoutFound>();
  // 押せる要素か文字を持つ要素を1つも数えなかった組み合わせ。画面が描けていないまま測ると、違反が0件で通ってしまう
  const noTargets: string[] = [];
  const noText: string[] = [];
  return {
    // 落ち着いた画面に2つのテーマを順に当て、はみ出しと 44px を測る
    async inThemes(page) {
      for (const theme of LAYOUT_THEMES) {
        await applyTheme(page, theme);
        const overflow = await measureLayout(page, 'overflow');
        const targets = await measureLayout(page, 'target-44');
        const violations = [...overflow.violations, ...targets.violations];
        if (overflow.counted === 0) noText.push(theme);
        if (targets.counted === 0) noTargets.push(theme);
        // 画面の読み直し（組織の枠の applyOrganization）で DB のテーマに戻っていたら、別のテーマを測ったことになる
        const applied = await page.evaluate(() => document.documentElement.dataset.theme);
        if (applied !== theme)
          throw new Error(`[${screen}] テーマ ${theme} を当てたが、狭い幅の検査の後に ${applied} になっていた`);
        const result = await excludeKnownViolations(page, violations, exclusions);
        for (const exclusion of result.used) used.add(exclusion);
        for (const violation of result.remaining) {
          const key = `${violation.rule} ${violation.target}`;
          const known = found.get(key);
          if (known) known.combinations.push(theme);
          else found.set(key, { ...violation, combinations: [theme] });
        }
      }
    },
    finish() {
      const failures: string[] = [];
      if (noTargets.length > 0)
        failures.push(`[${screen}] 押せる要素を 1 つも数えなかった組み合わせがある: ${noTargets.join('、')}`);
      if (noText.length > 0)
        failures.push(`[${screen}] 文字を持つ要素を 1 つも数えなかった組み合わせがある: ${noText.join('、')}`);
      if (found.size > 0) failures.push(`[${screen}] ${formatLayoutViolations([...found.values()])}`);
      const stale = exclusions.filter((exclusion) => !used.has(exclusion));
      if (stale.length > 0) failures.push(formatStaleExclusions(stale));
      if (failures.length > 0) throw new Error(failures.join('\n\n'));
    },
  };
}

// 落ちたときに出す文。検査の種類、要素、どの組み合わせで出たか、何が起きたか（最初に出た組み合わせのもの）を並べる
export function formatLayoutViolations(violations: readonly (LayoutViolation & { combinations?: string[] })[]): string {
  return [
    `狭い幅（${NARROW_VIEWPORT.width}px）の違反が ${violations.length} 件ある（直せないものは e2e/ui-exclusions.ts に理由と Issue の番号つきで置く）:`,
    ...violations.map((violation) =>
      [
        `- ${violation.rule}: ${violation.target}${violation.combinations ? `（${violation.combinations.join('、')}）` : ''}`,
        `  ${violation.detail}`,
      ].join('\n'),
    ),
  ].join('\n');
}

// 主な画面を幅 390px で、2つのテーマ × スクラムの言葉で開き、横のはみ出しと 44px の押せる範囲を確かめる。
// open は画面を開き、落ち着いたとみなす要素を待つ。w は辞書の文言（見出しの名前などに使う）。
// 開いた後、要求が止み、見えている所の読み込みが終わり、上の帯の組織の言葉が出てから測る
export async function expectNarrowLayout(
  page: Page,
  screen: UiScreen,
  open: (w: (key: DictionaryKey, params?: TemplateParams) => string) => Promise<void>,
): Promise<void> {
  await setCaptureViewport(page, NARROW_VIEWPORT);
  const check = createLayoutCheck(screen);
  await open((key, params) => word(key, params));
  await page.waitForLoadState('networkidle');
  await expect(page.locator('[aria-busy="true"]:visible')).toHaveCount(0);
  await expect(page.locator('.org-menu-label')).toHaveText(word('organization'));
  await check.inThemes(page);
  check.finish();
}

// テーマを html の data-theme で当てる（DB は書き換えない。ほかのファイルと並べて走るため）。
// 色の切り替えの transition と書体の読み込みを待ってから返す（途中の色でコントラストを測らないため）
export async function applyTheme(page: Page, theme: string): Promise<void> {
  await page.evaluate(async (value) => {
    document.documentElement.dataset.theme = value;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    // 送りに連動するアニメーション（view timeline。ガントの見出しを隠す）は時間で終わらず finished が返らないので、
    // 時間で進むものだけを待つ
    const finite = document
      .getAnimations()
      .filter(
        (animation) =>
          animation.timeline instanceof DocumentTimeline &&
          animation.effect?.getComputedTiming().iterations !== Infinity,
      );
    await Promise.all(finite.map((animation) => animation.finished.catch(() => undefined)));
    await document.fonts.ready;
  }, theme);
}

// CSP の違反は、ページのスクリプトより先に securitypolicyviolation を拾い、コンソールのエラーと合わせて集める
export async function watchViolations(page: Page): Promise<() => Promise<string[]>> {
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => consoleErrors.push(error.message));
  await page.addInitScript(() => {
    const violations: string[] = [];
    (window as unknown as { __cspViolations: string[] }).__cspViolations = violations;
    document.addEventListener('securitypolicyviolation', (event) => {
      violations.push(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });
  return async () => {
    const violations = await page.evaluate(() => (window as unknown as { __cspViolations: string[] }).__cspViolations);
    return [...violations, ...consoleErrors];
  };
}

// 開いた画面の読み込みが終わるまで待つ。読み込みで行が動いている間に押すと、Playwright は押し直す前に画面をスクロールするので、
// 背景の画面のスクロールの位置が実行ごとに変わる（#354）。ダイアログを開くなど、背景の画面が残るときは、押す前に呼ぶ
export async function waitForSettled(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle');
  await expect(page.locator('[aria-busy="true"]:visible')).toHaveCount(0);
}

// 書体の読み込みが終わり、続けて2回の描画で縦のスクロールの位置が変わらなくなってから、その位置を返す。
// 書体は font-display: swap で、読み込み中は代わりの書体で組む。IBM Plex Mono の latin が届く前と後で、バックログのページの高さが
// 1px 違い、一番下まで送った位置が書体の差し替えだけで 1px 動く（#428。向きは実行する環境の代わりの書体による）。
// 開く前と後の位置を比べるときは、どちらもこれで読む。新しい文字で後から始まる読み込みも待つよう、回るたびに fonts.ready を待ち直す。
// 描画が止まったページで待ち続けないよう、1回の描画の待ちと全体を時間で切り、落ち着かなければ最後の値を添えて落とす
export async function settledScrollY(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const deadline = performance.now() + 5000;
    const frame = () =>
      new Promise((resolve) => {
        requestAnimationFrame(resolve);
        setTimeout(resolve, 100);
      });
    let previous = window.scrollY;
    while (performance.now() < deadline) {
      await Promise.race([
        document.fonts.ready,
        new Promise((resolve) => setTimeout(resolve, Math.max(0, deadline - performance.now()))),
      ]);
      await frame();
      await frame();
      if (window.scrollY === previous && document.fonts.status === 'loaded') return previous;
      previous = window.scrollY;
    }
    throw new Error(`スクロールの位置が 5 秒で落ち着かない（最後の値は ${window.scrollY}）`);
  });
}

// seed のセッション（seed/sessions.ts）の Cookie を置いて、ログインした状態にする。
// 名前は画面を開く URL で決まる（e2e は pnpm preview の http の localhost なので banmen_session）
export async function signIn(
  context: BrowserContext,
  baseURL: string | undefined,
  who: keyof typeof SEED_SESSIONS,
): Promise<void> {
  if (baseURL === undefined) throw new Error('baseURL が無い');
  await refreshSeedSessionCreatedAt(who);
  await addSeedSessionCookie(context, baseURL, who);
}

// 組織の管理の画面の上の2つの節（ユーザーとワークスペースの一覧）を、あおば開発の seed（seed/data.sql）の行に固定する。
// 並べて走るほかのテストが作ったワークスペースと所属で、ワークスペースの行の数とミナトの所属の数が実行ごとに変わり、
// 下の節の中身と位置がずれるため（#509）。最後に入った日時だけは seed に無い値を置く。ログインで入り、
// サーバーの今日で変わるので、ミナトは決まった日（2026-10-20 の UTC の正午。UTC±11 時間のどのタイムゾーンでも同じ日）にする。seed のユーザーとワークスペースを変えたら、ここも直す
export async function mockSeedAdminLists(page: Page): Promise<void> {
  await mockOperation(
    page,
    userList,
    { slug: 'aoba' },
    {
      users: [
        {
          id: '019a0000-0000-7000-8000-000000000308',
          name: 'ソラ',
          avatar_url: null,
          is_admin: false,
          disabled_at: null,
          workspace_count: 0,
          last_seen_at: '2026-10-12T01:00:00.000Z',
        },
        {
          id: '019a0000-0000-7000-8000-000000000302',
          name: 'ハルカ',
          avatar_url: null,
          is_admin: false,
          disabled_at: null,
          workspace_count: 2,
          last_seen_at: null,
        },
        {
          id: '019a0000-0000-7000-8000-000000000301',
          name: 'ミナト',
          avatar_url: null,
          is_admin: true,
          disabled_at: null,
          workspace_count: 1,
          last_seen_at: '2026-10-20T12:00:00.000Z',
        },
        {
          id: '019a0000-0000-7000-8000-000000000309',
          name: 'ユイ',
          avatar_url: null,
          is_admin: false,
          disabled_at: null,
          workspace_count: 0,
          last_seen_at: null,
        },
      ],
    },
  );
  await mockOperation(
    page,
    workspaceList,
    { slug: 'aoba' },
    {
      workspaces: [
        {
          id: '019a0000-0000-7000-8000-000000000401',
          name: '受託開発チーム',
          member_count: 2,
          leader_count: 1,
          created_on: '2026-10-01',
          closed_at: null,
        },
        {
          id: '019a0000-0000-7000-8000-000000000407',
          name: '問い合わせ対応チーム',
          member_count: 1,
          leader_count: 1,
          created_on: '2026-10-01',
          closed_at: null,
        },
      ],
    },
  );
}

// 管理の画面から、自分をリーダーにワークスペースを作り、完了の表示で「開く」を押してその画面へ移る（admin でログインしている前提）
export async function createWorkspace(page: Page, name: string): Promise<void> {
  await page.goto('/aoba/admin');
  // ダイアログの表示と候補の読み込みは別。候補の応答を受けてから選べる状態を確かめる。
  const candidates = waitForResponses(page, '/workspace-leader-candidates');
  await page.getByRole('button', { name: 'ワークスペースを作る' }).first().click();
  expect((await candidates).ok()).toBe(true);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('combobox')).toBeEnabled();
  await dialog.getByLabel('名前').fill(name);
  const creating = waitForResponses(page, `/${workspaceCreate.name}`);
  await dialog.getByRole('button', { name: '作る' }).click();
  const created = await creating;
  expect(created.ok()).toBe(true);
  const { workspace_id: workspaceId } = workspaceCreate.output.parse(await created.json());
  await expect(dialog.getByRole('heading', { name: 'ワークスペースを作りました' })).toBeVisible();
  // 「開く」の移動は枠も読み直す。前の画面に残った別の木の応答で待ちを終えないよう、作ったIDで絞る。
  const openedTree = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/aoba/backlog-tree' &&
      response.request().method() === 'POST' &&
      response.request().postDataJSON()?.workspace_id === workspaceId,
  );
  void openedTree.catch(() => {});
  await dialog.getByRole('button', { name: '開く' }).click();
  expect((await openedTree).ok()).toBe(true);
  await expect(page).toHaveURL(/\/aoba\/w\/[0-9a-f-]{36}$/);
  // 見出しは画面の名前（バックログ）。ワークスペースの名前は、761px 以上では見出しの上のパンくずに出す
  // （760px 以下はパンくずを出さないので、題名だけで確かめる）
  await expect(page.getByRole('heading', { level: 1, name: 'バックログ' })).toBeVisible();
  if ((page.viewportSize()?.width ?? 1280) > 760) {
    await expect(
      page.getByRole('navigation', { name: 'パンくず' }).getByRole('link', { name, exact: true }),
    ).toBeVisible();
  }
  await expect(page).toHaveTitle(`バックログ・${name} - Banmen`);
}

type ModalFocusStage = 'hidden' | 'open' | 'focusIn' | 'close' | 'return';

// ダイアログと引き出しのフォーカスの決まりを確かめる。opener を押すと modal が開いて中にフォーカスが入り、Esc で閉じ、
// 閉じたらフォーカスが returnTo（無ければ opener）にあり、2回描画した後も留まる。空振りしないよう、開く前に modal が見えていないことから確かめ、
// 最後の留まる確かめを除き、どの段も待ってから確かめる（e2e/modal-focus.test.ts が、壊れたダイアログでそれぞれの段が落ちることを確かめる。
// 開かない段（モーダルが開かない）だけは、壊れたダイアログを置いておらず確かめていない）。
// 2回の描画より長く留まってから外れるフォーカスは捕まえない。
// press を渡すと、opener にフォーカスを置いてそのキーで開く（キーボードだけで開く確かめ）。
// whileOpen は、開いている間に足して確かめるもの。timeouts は段ごとの待ちで、渡さない段は expect の既定。
// 落ちるはずの確かめで、落とすつもりの段だけを短くする（前の段まで短くすると、混んだマシンで別の段が時間切れになる）。
// 最後の留まる段は待たずに確かめるので、渡せない（描画の待ちの上限を短くしても速くならず、描画より先に切れると空振りする）
export async function expectModalFocus(
  page: Page,
  {
    opener,
    modal,
    returnTo,
    press,
    whileOpen,
    timeouts = {},
  }: {
    opener: Locator;
    modal: Locator;
    returnTo?: Locator;
    press?: string;
    whileOpen?: () => Promise<void>;
    timeouts?: Partial<Record<ModalFocusStage, number>>;
  },
): Promise<void> {
  await expect(modal, '開く前からモーダルが見えている').toBeHidden({ timeout: timeouts.hidden });
  if (press === undefined) {
    await opener.click({ timeout: timeouts.open });
  } else {
    await opener.focus({ timeout: timeouts.open });
    await page.keyboard.press(press);
  }
  await expect(modal, 'モーダルが開かない').toBeVisible({ timeout: timeouts.open });
  await expect
    .poll(() => modal.evaluate((element) => element.contains(document.activeElement)), {
      message: 'モーダルの中にフォーカスが入らない',
      timeout: timeouts.focusIn,
    })
    .toBe(true);
  await whileOpen?.();
  await page.keyboard.press('Escape');
  await expect(modal, 'Esc で閉じない').toBeHidden({ timeout: timeouts.close });
  await expectFocusReturned(page, returnTo ?? opener, { timeout: timeouts.return });
}

// ダイアログや引き出しを閉じた後、フォーカスが target へ戻り、そこに留まることを確かめる。
// Esc 以外（ボタン、外側のクリック、戻る）で閉じたときに使う。Esc で開閉するなら expectModalFocus を使う。
// timeout は戻るのを待つ段の待ち。留まる段は待たずに確かめるので効かない（expectModalFocus の timeouts.return と同じ）
export async function expectFocusReturned(
  page: Page,
  target: Locator,
  { timeout }: { timeout?: number } = {},
): Promise<void> {
  await expect(target, '閉じたらフォーカスが戻らない').toBeFocused({ timeout });
  // Chromium の <dialog> は close() の中で開いたボタンへフォーカスを戻し、close イベントは後のタスクで出す。
  // close イベントで別の場所へ移すダイアログでも、その前の一瞬は戻る先にフォーカスがあり、上の確かめが通ってしまう。
  // 2回描画を待った後に、まだ戻る先にあることを待たずに確かめる。描画が止まったページで待ち続けないよう、
  // 5 秒で待ちを切る（CI の expect の既定と同じ。手元の既定の 15 秒には合わせない）
  await page.evaluate(
    (limit) =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
        setTimeout(resolve, limit);
      }),
    5000,
  );
  expect(
    await target.evaluate((element) => element === document.activeElement),
    '閉じたらフォーカスが戻らない（一瞬戻ってすぐ外れる）',
  ).toBe(true);
}

// 行の先頭のつまみ（handle）をマウスで押し、row の上端寄り（top）、下端寄り（bottom）、真ん中（middle）まで動かして離す。
// 離す直前に beforeRelease を呼ぶので、落とす位置の印（線か囲み）を確かめられる。
// Playwright の mouse は Chromium のネイティブのドラッグ（dragstart、dragover、drop）を起こす
export async function dragTo(
  page: Page,
  handle: Locator,
  row: Locator,
  where: 'top' | 'bottom' | 'middle',
  beforeRelease?: () => Promise<void>,
): Promise<void> {
  // 木が画面より長いと、つまみが画面の外に出る（boundingBox はスクロールしないので、外の座標では掴めない）
  await handle.evaluate((node) => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const from = await handle.boundingBox();
  if (from === null) throw new Error('つまみが見えていない');
  const startX = from.x + from.width / 2;
  const startY = from.y + from.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 4, startY + 4, { steps: 3 });
  // 行き先の行は、つかんだ後に出るもの（親なしの段が空のときの落とし先）もあるので、つかんでから位置を測る
  await row.waitFor({ state: 'visible' });
  await row.evaluate((node) => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const to = await row.boundingBox();
  if (to === null) throw new Error('行が見えていない');
  const endX = to.x + to.width / 2;
  const endY = where === 'top' ? to.y + 3 : where === 'bottom' ? to.y + to.height - 3 : to.y + to.height / 2;
  await page.mouse.move(endX, endY, { steps: 12 });
  // 同じ場所でもう一度動かし、重ねた行の更新を確かにする
  await page.mouse.move(endX + 1, endY);
  await beforeRelease?.();
  await page.mouse.up();
}

// path（'/task-move' など）で終わる要求の応答が、仕掛けてから count 件目に返るまで待つ。書き込む操作の前に呼んで（ここで await しない）、
// 返った promise を読み直す前に await する。
// waitForLoadState('networkidle') は、画面の読み込みの後に飛んだ要求を待たずに返るので、書き込みの後の読み直しには使わない。
// 並べ替えと親の移動は前の応答の後に次を送る（src/lib/move-queue.ts）ので、続けて動かしたときは件数で最後の応答を待つ
export function waitForResponses(page: Page, path: string, count = 1): Promise<Response> {
  let seen = 0;
  const pending = page.waitForResponse(
    (response) => new URL(response.url()).pathname.endsWith(path) && ++seen === count,
  );
  // await より前でテストが落ちると、画面を閉じたときにこの待ちが reject し、元の失敗に別のエラーが重なる。
  // await したときは、この catch と関わりなく失敗が伝わる
  void pending.catch(() => {});
  return pending;
}

// 行の「⋯」（RowMenu）。バックログの行（タスク、ストーリー、エピック）の、完了の丸のほかの操作は、このメニューから選ぶ。
// メニューは閉じている間 hidden なので、閉じたまま属性を確かめるときは includeHidden で引く（rowMenuItem）
export function rowMenuToggle(scope: Page | Locator, title: string): Locator {
  return scope.getByRole('button', { name: `操作: ${title}`, exact: true });
}

export function rowMenuItem(scope: Page | Locator, title: string, label: string): Locator {
  return scope
    .getByRole('menu', { name: `操作: ${title}`, exact: true, includeHidden: true })
    .getByRole('menuitem', { name: label, exact: true, includeHidden: true });
}

// 「⋯」を開いて項目を選ぶ。項目を選ぶとメニューは閉じ、フォーカスは「⋯」へ戻る
export async function chooseRowAction(scope: Page | Locator, title: string, label: string): Promise<void> {
  await rowMenuToggle(scope, title).click();
  await rowMenuItem(scope, title, label).click();
}

// ---- 木の空の行でエピックとストーリーを作る（見出しの右の「エピックを作る」「ストーリーを作る」は無い） ----
// 何も無いバックログにも、空の状態の下に木の末尾の空の行を出す。作った行は読み直さずに木へ入る（絞り込み中は読み直す）
async function ensureTree(page: Page): Promise<void> {
  await expect(page.locator('.tree > .draft-row').first()).toBeVisible();
}

// 作った行が木に出るのを待つ。直前の操作（引き出しを閉じる、タスクを消す）の木の読み直しが、作った後に届くと、
// 画面だけに足した行が読み直しの木で置き換わって消える（作ったものはサーバーにある）。見えなければ読み直して確かめる
async function expectRowOrReload(page: Page, title: string, input: Locator): Promise<void> {
  const row = page.getByRole('link', { name: title, exact: true });
  try {
    await expect(row).toBeVisible({ timeout: 3000 });
    await expect(input).toHaveValue('', { timeout: 1000 });
  } catch {
    await page.reload();
    await expect(row).toBeVisible();
  }
}

// 木の末尾の1つの空の行で、足す種類を選ぶ（選んだ種類はブラウザに覚えられ、欄の名前が「<種類>を足す」に替わる。#1645）
export async function chooseTreeKind(
  page: Page,
  kind: 'エピック' | 'ストーリー' | 'バグ' | 'タスク' | 'サブタスク',
): Promise<Locator> {
  await ensureTree(page);
  const row = page.locator('.tree > .draft-row');
  await row.getByRole('radio', { name: kind, exact: true }).check({ force: true });
  const input = row.getByRole('textbox', { name: `${kind}を足す`, exact: true });
  await expect(input).toBeVisible();
  return input;
}

// 木の末尾の空の行で、エピックを作る
export async function addEpicRow(page: Page, title: string): Promise<void> {
  const input = await chooseTreeKind(page, 'エピック');
  await input.fill(title);
  await input.press('Enter');
  await expectRowOrReload(page, title, input);
}

// ストーリーを作る。epicTitle を渡せばそのエピックの配下の末尾の行で、渡さなければ木の末尾の行（親のないストーリー）で作る
export async function addStoryRow(page: Page, title: string, epicTitle?: string): Promise<void> {
  await ensureTree(page);
  const input =
    epicTitle === undefined
      ? await chooseTreeKind(page, 'ストーリー')
      : page.getByRole('textbox', { name: `ストーリーを足す: ${epicTitle}`, exact: true });
  await input.fill(title);
  await input.press('Enter');
  await expectRowOrReload(page, title, input);
}

// 親なしは木の末尾、親付きは詳細から作る。
export async function addTaskRow(page: Page, title: string, storyTitle?: string): Promise<void> {
  if (storyTitle === undefined) {
    const input = await chooseTreeKind(page, 'サブタスク');
    await input.fill(title);
    await input.press('Enter');
    await expectRowOrReload(page, title, input);
    return;
  }

  await page.locator('.tree').getByRole('link', { name: storyTitle, exact: true }).click();
  const drawer = page.getByRole('dialog', { name: storyTitle, exact: true });
  const section = drawer.getByRole('region', { name: 'サブタスク', exact: true });
  const input = section.getByRole('textbox', { name: 'サブタスクを足す', exact: true });
  await input.fill(title);
  await input.press('Enter');
  await expect(section.getByRole('link', { name: title, exact: true })).toBeVisible();
  await expect(input).toHaveValue('');
  await drawer.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(drawer).toBeHidden();
  await expect(page.locator('.tree').getByRole('link', { name: title, exact: true })).toBeVisible();
}

// 空の行は題だけを作るので、本文やリンクなど、ほかの欄を最初から持つストーリーは、作った後に本物の API で書く。
// 木の題のリンク（data-story-id）から ID を取り、いまのワークスペースの story-update を呼ぶ
export async function fillStoryFields(
  page: Page,
  baseURL: string,
  title: string,
  fields: Record<string, string | null>,
  slug = 'aoba',
): Promise<void> {
  const workspaceId = new URL(page.url()).pathname.split('/')[3]!;
  const storyId = await page.getByRole('link', { name: title, exact: true }).getAttribute('data-story-id');
  if (storyId === null) throw new Error(`ストーリー「${title}」の ID が無い`);
  const response = await page.request.post(`/api/${slug}/story-update`, {
    headers: { Origin: new URL(baseURL).origin, 'Content-Type': 'application/json' },
    data: { workspace_id: workspaceId, story_id: storyId, ...fields },
  });
  expect(response.status()).toBe(200);
}

// エピックの題のリンク（data-epic-id）から、本物の API で欄を書く
export async function fillEpicFields(
  page: Page,
  baseURL: string,
  title: string,
  fields: Record<string, string | null>,
  slug = 'aoba',
): Promise<void> {
  const workspaceId = new URL(page.url()).pathname.split('/')[3]!;
  const epicId = await page.getByRole('link', { name: title, exact: true }).getAttribute('data-epic-id');
  if (epicId === null) throw new Error(`エピック「${title}」の ID が無い`);
  const response = await page.request.post(`/api/${slug}/epic-update`, {
    headers: { Origin: new URL(baseURL).origin, 'Content-Type': 'application/json' },
    data: { workspace_id: workspaceId, epic_id: epicId, ...fields },
  });
  expect(response.status()).toBe(200);
}

// 木のエピックの題を押して引き出しを開き、その下の「エピックの画面を開く」でエピックの画面へ移る
export async function openEpicPage(page: Page, title: string): Promise<void> {
  await page.getByRole('link', { name: title, exact: true }).click();
  const drawer = page.getByRole('dialog', { name: title, exact: true });
  await expect(drawer).toBeVisible();
  await drawer.getByRole('link', { name: 'エピックの画面を開く' }).click();
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
}

// 見えている要素の位置と大きさ。見えていない（null）ときは、位置を比べる前に落とす（null 同士で素通りさせない）
export async function shownBox(locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error(`見えていない要素の位置を比べようとした: ${locator.toString()}`);
  return box;
}

// ボードの画面（#1497）の見出しは「ボード」だけで、進行中のスプリントの名前は見出しの下の帯の右端のスプリントのボタンに出る（#1498）。
// 名前の無いスプリント（unnamed）は期間「M/D〜M/D」が名前になる
export async function expectBoardHeading(
  page: Page,
  sprint: string,
  options: { unnamed?: boolean } = {},
): Promise<void> {
  await expect(page.getByRole('heading', { level: 1, name: 'ボード', exact: true })).toBeVisible();
  // 見出しの下の道具の帯の右端に、スプリントの名前（無ければ期間）のボタンを置く（#1498）。何日目かは小窓の中
  const button = sprintButton(page);
  const text = button.locator('.popover-btn-text');
  await expect(text).toHaveText(sprint);
  if (options.unnamed) await expect(text).toHaveText(/^\d{1,2}\/\d{1,2}〜\d{1,2}\/\d{1,2}$/);
}

// ボードの道具の帯の右端のスプリントのボタン（Popover）
export function sprintButton(page: Page): Locator {
  return page.locator('.board-toolbar').getByRole('button', { name: /^スプリントの情報: / });
}

// スプリントのボタンを押して小窓を開き、小窓を返す。開いていればそのまま返す
export async function openSprintPopover(page: Page): Promise<Locator> {
  const button = sprintButton(page);
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
  const popover = page.getByRole('dialog', { name: 'スプリントの情報', exact: true });
  await expect(popover).toBeVisible();
  return popover;
}
