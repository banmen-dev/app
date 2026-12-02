import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import svelte from 'eslint-plugin-svelte';
import { defineConfig, includeIgnoreFile } from 'eslint/config';
import globals from 'globals';
import path from 'node:path';
import ts from 'typescript-eslint';
import { dbEntryConfig } from './eslint.config.db-entry.js';

const gitignorePath = path.resolve(import.meta.dirname, '.gitignore');

const ROUTE_MESSAGE =
  'page.route / context.route（と routeFromHAR）を直に書かない。操作のモックは e2e/operations.ts のヘルパーで作る。操作でない直書きのルートだけ、理由を書いた eslint-disable-next-line で例外にする（docs/development.md の「e2e の書き方」）';

const E2E_FIXTURES_IMPORT = {
  name: '@playwright/test',
  importNames: ['test'],
  message: "e2e のテストは test を './fixtures.ts' から import する（docs/development.md の「e2e の書き方」）",
};

const JOURNEY_MESSAGE =
  '流れの e2e は本物の API と DB を通す。応答の差し替えと、寸法・スタイル・テーマ・axe・狭い幅の検査は別の層に置く（docs/development.md の「テストを書く層の選び方」）';
const JOURNEY_MOCKS =
  'mockOperation|failOperation|rewriteOperation|routeOperation|routeBinaryOperation|mockSeedAdminLists';
const JOURNEY_CHECKS =
  'setViewportSize|getBoundingClientRect|getComputedStyle|toHaveCSS|boundingBox|shownBox|' +
  '(client|offset|scroll)(Width|Height)|emulateMedia|applyTheme|setSeedTheme|(CAPTURE|A11Y|LAYOUT|CATALOG)_THEMES|' +
  'findA11yViolations|checkA11y|expectNoA11yViolations(InThemes)?|' +
  'find(TargetSize|Overflow)Violations|createLayoutCheck|expectNarrowLayout|' +
  '(DESKTOP|NARROW)_VIEWPORT|setCaptureViewport|captureScreen|routeDesignCatalog|openCatalog';
const JOURNEY_MEMBERS = `^(route|routeFromHAR|routeWebSocket|devices|${JOURNEY_MOCKS}|${JOURNEY_CHECKS})$`;
const JOURNEY_AUDIT_MODULE = String.raw`(design-samples|design-catalog-[a-z0-9-]+|a11y-[a-z0-9-]+)(\.[cm]?[jt]s)?$`;
const JOURNEY_BROWSER_OPTIONS = '^(viewport|colorScheme|isMobile|deviceScaleFactor|hasTouch|screen)$';

export default defineConfig(
  includeIgnoreFile(gitignorePath),
  { ignores: ['design/', '.claude/', 'worker-configuration.d.ts'] },
  js.configs.recommended,
  ts.configs.recommended,
  svelte.configs.recommended,
  prettier,
  svelte.configs.prettier,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      // 型の検査が受け持つ（typescript-eslint の FAQ）
      'no-undef': 'off',
    },
  },
  {
    files: ['**/*.svelte', '**/*.svelte.ts'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        extraFileExtensions: ['.svelte'],
        parser: ts.parser,
      },
    },
  },
  // 入口を守る規則。禁止の定義と例外は eslint.config.db-entry.js の1つの規則に置き、この設定からは足すだけにする
  dbEntryConfig,
  {
    // 画面は API を HTTP で呼ぶ。Worker のコード（と、その先の D1 の binding や秘密）を画面の束に入れない。
    // src/shared は画面の束にも入るので、同じく src/server を引かせない。相対パスと $lib だけを見て、
    // 外部のパッケージの server（svelte/server など）は止めない
    files: ['src/routes/**', 'src/lib/**', 'src/shared/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(\\.{1,2}/)+(.*/)?server(/|$)|^\\$lib/server(/|$)',
              message: '画面と src/shared から src/server を import しない。データは Hono の API から取る',
            },
          ],
        },
      ],
    },
  },
  {
    // e2e のテストは test を e2e/fixtures.ts から取る。テストの後で route を外し、
    // 終わった後の route.fetch() の失敗が次のテストに付かないようにするため（#318）。型と expect は止めない。
    // 操作を呼ぶ page.route / context.route は直に書かず、e2e/operations.ts のヘルパーで作る（#332）
    // bind/call/apply、Reflect.apply、分割代入、routeFromHAR も止める。別名を挟む書き方は止めない（#1711）
    files: ['e2e/**/*.test.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "CallExpression[callee.type='MemberExpression']:matches([callee.computed=false][callee.property.name=/^route(FromHAR)?$/], [callee.computed=true][callee.property.value=/^route(FromHAR)?$/])",
          message: ROUTE_MESSAGE,
        },
        // 呼び出しをすり抜ける書き方も止める（#1711）。page.route.bind(page)(...)、.call、.apply
        {
          selector:
            'CallExpression > MemberExpression.callee[property.name=/^(bind|call|apply)$/] > MemberExpression.object:matches([property.name=/^route(FromHAR)?$/], [property.value=/^route(FromHAR)?$/])',
          message: ROUTE_MESSAGE,
        },
        // Reflect.apply(page.route, ...)
        {
          selector:
            "CallExpression[callee.object.name='Reflect'] > MemberExpression.arguments:matches([property.name=/^route(FromHAR)?$/], [property.value=/^route(FromHAR)?$/])",
          message: ROUTE_MESSAGE,
        },
        // const { route } = page / context。ヘルパーの call や route の処理の引数の分割は止めない
        {
          selector:
            'VariableDeclarator[init.name=/^(page|context|.*Page|.*Context)$/] > ObjectPattern > Property:matches([key.name=/^route(FromHAR)?$/], [key.value=/^route(FromHAR)?$/])',
          message: ROUTE_MESSAGE,
        },
      ],
      'no-restricted-imports': [
        'error',
        {
          paths: [E2E_FIXTURES_IMPORT],
        },
      ],
    },
  },
  {
    files: ['e2e/journey-*.test.ts'],
    rules: {
      // 既存ファイルの route 制限を含め、流れではルートの参照自体を止める。
      'no-restricted-syntax': [
        'error',
        {
          // MemberExpression は、呼び出しと別名への代入の両方を拾う。
          selector: `MemberExpression:matches([computed=false][property.name=/${JOURNEY_MEMBERS}/], [computed=true][property.value=/${JOURNEY_MEMBERS}/])`,
          message: JOURNEY_MESSAGE,
        },
        {
          selector: `MemberExpression[computed=true] > TemplateLiteral.property[expressions.length=0] > TemplateElement[value.cooked=/${JOURNEY_MEMBERS}/]`,
          message: JOURNEY_MESSAGE,
        },
        {
          selector: `ObjectPattern > Property:matches([key.name=/${JOURNEY_MEMBERS}/], [key.value=/${JOURNEY_MEMBERS}/])`,
          message: JOURNEY_MESSAGE,
        },
        {
          selector: 'ImportExpression[source.value=/^(@axe-core|axe-core)/]',
          message: JOURNEY_MESSAGE,
        },
        {
          selector: String.raw`ImportExpression[source.value=/\b${JOURNEY_AUDIT_MODULE}/]`,
          message: JOURNEY_MESSAGE,
        },
        {
          selector:
            "CallExpression:matches([callee.object.name='test'][callee.property.name='use'], " +
            "[callee.object.name='test'][callee.property.value='use'], " +
            '[callee.property.name=/^new(Context|Page)$/], [callee.property.value=/^new(Context|Page)$/])' +
            ` > ObjectExpression.arguments > Property:matches([key.name=/${JOURNEY_BROWSER_OPTIONS}/], [key.value=/${JOURNEY_BROWSER_OPTIONS}/])`,
          message: JOURNEY_MESSAGE,
        },
      ],
      'no-restricted-globals': ['error', { name: 'getComputedStyle', message: JOURNEY_MESSAGE }],
      'no-restricted-imports': [
        'error',
        {
          paths: [
            E2E_FIXTURES_IMPORT,
            { name: '@playwright/test', importNames: ['devices'], message: JOURNEY_MESSAGE },
          ],
          patterns: [
            { regex: '^(?:@axe-core/|axe-core(?:/|$))', message: JOURNEY_MESSAGE },
            { regex: `^\\.{1,2}/(.*/)?${JOURNEY_AUDIT_MODULE}`, message: JOURNEY_MESSAGE },
            {
              regex: '^\\.{1,2}/.*\\b(?:operations|helpers|screen-capture)(?:\\.[cm]?[jt]s)?$',
              importNamePattern: `^(${JOURNEY_MOCKS}|${JOURNEY_CHECKS})$`,
              message: JOURNEY_MESSAGE,
            },
          ],
        },
      ],
    },
  },
);
