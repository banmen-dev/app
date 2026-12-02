import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ESLint } from 'eslint';

const eslint = new ESLint({ cwd: import.meta.dirname + '/..' });

async function errors(code: string, filePath = 'e2e/journey-example.test.ts') {
  const [result] = await eslint.lintText(code, { filePath });
  assert.ok(result);
  return result.messages.filter(({ severity }) => severity === 2);
}

describe('流れの e2e の lint', () => {
  const prohibited = [
    ...['mockOperation', 'failOperation', 'rewriteOperation', 'routeOperation', 'routeBinaryOperation'].map(
      (name) => `import { ${name} as replace } from './operations.ts'; void replace;`,
    ),
    "import { mockSeedAdminLists as replace } from './helpers.ts'; void replace;",
    'const replace = page.route; void replace;',
    "page.route('**', handler);",
    'const { routeFromHAR: replace } = context; void replace;',
    "context['routeWebSocket']('**');",
    'page.setViewportSize({ width: 390, height: 844 });',
    'page[`setViewportSize`]({ width: 390, height: 844 });',
    'document.body.getBoundingClientRect();',
    'getComputedStyle(document.body);',
    "expect(locator).toHaveCSS('display', 'grid');",
    'locator.boundingBox();',
    'expect(document.documentElement.scrollWidth).toBe(document.documentElement.clientWidth);',
    'expect(document.body.offsetHeight).toBe(44);',
    "page.emulateMedia({ colorScheme: 'dark' });",
    'test.use({ viewport: { width: 390, height: 844 } });',
    "test.use({ colorScheme: 'dark' });",
    'test.use({ isMobile: true });',
    'browser.newContext({ viewport });',
    "import { devices } from '@playwright/test'; test.use({ ...devices['iPhone 13'] });",
    "import { applyTheme as theme } from './helpers.ts'; void theme;",
    "import { expectNarrowLayout as narrow } from './helpers.ts'; void narrow;",
    "import { NARROW_VIEWPORT as viewport } from './screen-capture.ts'; void viewport;",
    "import { CAPTURE_THEMES as themes } from './screen-capture.ts'; void themes;",
    "import { DESKTOP_VIEWPORT as viewport } from './screen-capture.ts'; void viewport;",
    "import { A11Y_THEMES, LAYOUT_THEMES } from './helpers.ts'; void [A11Y_THEMES, LAYOUT_THEMES];",
    ...['setCaptureViewport', 'setSeedTheme', 'captureScreen'].map(
      (name) => `import { ${name} as capture } from './screen-capture.ts'; void capture;`,
    ),
    "import { expectNoA11yViolationsInThemes as check } from './helpers.ts'; void check;",
    "import AxeBuilder from '@axe-core/playwright'; void AxeBuilder;",
    "await import('@axe-core/playwright');",
    "import { openCatalog } from './design-samples.ts'; void openCatalog;",
    "import { routeDesignCatalog, CATALOG_THEMES } from './design-samples.ts'; void [routeDesignCatalog, CATALOG_THEMES];",
    "await import('./design-samples.ts');",
    "import { checkCatalogAccessibility } from './design-catalog-a11y.ts'; void checkCatalogAccessibility;",
    "import { checkCatalogNavWrapping } from './design-catalog-nav-wrapping.ts'; void checkCatalogNavWrapping;",
    "await import('./a11y-screen-fixtures.ts');",
  ];

  for (const code of prohibited) {
    test(`流れのファイルで拒否する: ${code}`, async () => {
      const violations = await errors(code);
      assert.ok(violations.some(({ message }) => message.includes('流れの e2e は本物の API と DB を通す')));
    });
  }

  test('fixture と本物の API の応答を待つヘルパーを使える', async () => {
    assert.deepEqual(
      await errors(`
        import { test, expect } from './fixtures.ts';
        import { signIn, waitForResponses } from './helpers.ts';
        test('操作結果を確認する', async ({ page }) => {
          await signIn(page, 'admin');
          const saved = waitForResponses(page, '/api/me');
          await page.getByRole('button').click();
          await saved;
          const next = page.getByRole('button', { name: '次へ' });
          await next.scrollIntoViewIfNeeded();
          await page.evaluate(() => { document.documentElement.scrollTop = 0; });
          const response = await page.request.post('/api/me');
          expect(response.ok()).toBeTruthy();
          await expect(page.getByRole('heading')).toBeVisible();
        });
      `),
      [],
    );
  });

  test('Playwright からの test の直接 import も引き続き拒否する', async () => {
    const violations = await errors("import { test } from '@playwright/test'; void test;");
    assert.ok(violations.some(({ ruleId }) => ruleId === 'no-restricted-imports'));
  });

  test('既存ファイルでは従来のモックと寸法の確認を使える', async () => {
    assert.deepEqual(
      await errors(
        "import { mockOperation } from './operations.ts'; void mockOperation; locator.boundingBox();",
        'e2e/legacy.test.ts',
      ),
      [],
    );
  });
});
