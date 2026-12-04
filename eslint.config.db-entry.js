// 入口を守る規則（docs/development.md の「入口を守る規則」）。D1 には src/server/db/ の入口（commonDb と orgDb）からだけ問い合わせる。
// 禁止の定義はこの1つの規則に置く。ESLint は同じ規則を設定ごとに書くと後ろが前を置き換えるので、
// no-restricted-imports などに分けて並べると、設定を足したときに黙って消える。ファイルごとの違いは規則の中で判定する。
//
// src/server/db/ の外で禁じるもの:
//   - kysely の import（静的、動的、型の import()、require、export from）
//   - db/ の内部のファイルの import（入口のモジュール db/index.ts 以外）
//   - db/testing.ts の import（test/ だけが使える）
//   - 引数が文字列のリテラルでない import()、createRequire、process.getBuiltinModule（import の検査を抜けるため）
//   - D1 の binding（env.DB、env['DB']、env[`DB`]、{ DB } の取り出し、Reflect.get(env, 'DB')、Env['DB']）
//   - D1Database の型
//   - 運用者の道具だけの関数（運用者の履歴の appendOperatorChangeLog と、管理者の指名し直しの reassignOrganizationAdmin と、
//     組織をまたいで数える adminStatusesOf、organizationUsageOf。import、export from、名前空間からの参照（. と ['...']）、
//     取り出し（{ name } と、Reflect.get、Reflect.getOwnPropertyDescriptor、Object.getOwnPropertyDescriptor の文字列のキー））。
//     使えるのは運用者の道具 src/server/operations/operator-tools.ts だけ。
//     組織の中の表に運用者が書く口と、組織で絞らずに数える口を、処理から直に呼ばせない
//   - 定期処理の履歴の appendScheduledChangeLog、未添付の掃除の deleteExpiredAttachments、取り込みの同期・応答消去の専用関数
//     （運用者の道具だけの関数と同じ形で止める）。
//     使えるのは定期処理 src/server/scheduled/ のファイルだけ。operator-tools.ts や、ほかの場所からは使えない。
//     運用者の道具だけの関数とは別の集合で、appendOperatorChangeLog は定期処理から使えないまま
//   - Stripe の履歴の appendStripeChangeLog（運用者の道具だけの関数と同じ形で止める）。
//     使えるのは Stripe の webhook の処理 src/server/billing/stripe-handlers.ts だけ。
//     共通の表で Stripe の顧客に結ばれた組織に、した人のいない履歴を1行足す口で、別の集合
//   - 請求管理者に見せる使用量の集計の readBillingOrganizationSummary（運用者の道具だけの関数と同じ形で止める）。
//     使えるのは組織の外の操作の文脈 src/server/operations/account.ts だけ。operator-tools.ts や定期処理、ほかの場所からは使えない。
//     共通の表で承諾済みの担当者を確かめた後に、1組織の人数と容量の合計の2値だけを返す口で、別の集合
// Reflect と Object のプロパティを読むメソッドは、直に呼ぶ形だけを見る。.call、.apply、取り出した get、カンマ式で呼ぶ形は
// 止めない。名前空間を Object.values や Object.entries で列挙して取り出す形も止めない
// （D1 の binding も運用者の道具だけの関数も同じ。差分を読む人が見る。docs/development.md の「入口を守る規則」）。
// 例外は、入口を通さない次の 2 つのテストだけ（規則を丸ごと外す）。
//   test/apply-migrations.ts: 全マイグレーションを D1 の binding に直に当てる。入口より前に要る
//   test/schema.test.ts: CHECK や一意を確かめるため、型を外れた生の INSERT を送る。入口の型を通すと、壊れた値を書けない
import path from 'node:path';

const DB_DIR = 'src/server/db/';
const EXCEPTIONS = new Set(['test/apply-migrations.ts', 'test/schema.test.ts']);
const BINDING = 'DB';
// 運用者の道具だけが使える db/ の関数
// appendOperatorChangeLog と reassignOrganizationAdmin は、既にある組織の中の表に運用者が書く口（組織の中の入口を渡さない）。
// adminStatusesOf と organizationUsageOf は、組織で絞らずにすべての組織の中の表を数える口（運用者の組織の一覧だけが使う）
const OPERATOR_TOOLS_ONLY = new Set([
  'appendOperatorChangeLog',
  'reassignOrganizationAdmin',
  'adminStatusesOf',
  'organizationUsageOf',
]);
const OPERATOR_TOOLS = 'src/server/operations/operator-tools.ts';
// 定期処理（src/server/scheduled/）だけが使える db/ の関数。
// appendScheduledChangeLog は、既にある組織の変更の履歴に operator も actor_user_id も空で足す口（組織の中の入口を渡さない）
// deleteExpiredAttachments は、共通の表で確認した組織の ID を受けて期限切れの未添付の行だけを消す口
// readOutdatedCredentials と rewriteCredential は、共通の表で確認した組織の ID を受けて、古い鍵の暗号文を読み、現行の鍵の暗号文に書き直す口
// readDueSourcePayloadCleanups と settleSourcePayloadCleanup は応答消去の予定を読み書きする口。deleteSourcePayloadChunk はその予定で組織の旧応答を消す口
const SCHEDULED_ONLY = new Set([
  'appendScheduledChangeLog',
  'deleteExpiredAttachments',
  'readOutdatedCredentials',
  'rewriteCredential',
  'readScheduledImportConnections',
  'syncScheduledImportConnection',
  'readDueSourcePayloadCleanups',
  'deleteSourcePayloadChunk',
  'settleSourcePayloadCleanup',
]);
const SCHEDULED_DIR = 'src/server/scheduled/';
// 組織の外の操作の文脈（src/server/operations/account.ts）だけが使える db/ の関数。
// readBillingOrganizationSummary は、承諾済みの担当者かを共通の表で確かめ、1組織の人数と容量の合計の2値だけを返す口。
// appendBillingChangeLog は、請求管理者が担当組織のプランを変えた操作を、その組織の変更の履歴に1行足す口
const ACCOUNT_ONLY = new Set(['readBillingOrganizationSummary', 'appendBillingChangeLog']);
const ACCOUNT_FILE = 'src/server/operations/account.ts';
// Stripe の webhook の処理（src/server/billing/stripe-handlers.ts）だけが使える db/ の関数。
// appendStripeChangeLog は、Stripe が契約へ反映した変更を、その組織の変更の履歴に、した人を空にして1行足す口（組織の中の入口を渡さない）
const STRIPE_ONLY = new Set(['appendStripeChangeLog']);
const STRIPE_FILE = 'src/server/billing/stripe-handlers.ts';
// 第2引数に名前を取って、プロパティを読む関数
const PROPERTY_READERS = new Set(['get', 'getOwnPropertyDescriptor']);

function stringOf(node) {
  if (!node) return undefined;
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked ?? undefined;
  return undefined;
}

// キーの名前。{ DB }、{ 'DB': d }、{ ['DB']: d }、{ [`DB`]: d } のどれでも DB を返す
function keyName(key, computed) {
  if (!computed && key.type === 'Identifier') return key.name;
  return stringOf(key);
}

const rule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      kysely:
        'kysely を src/server/db/ の外で使わない。問い合わせは入口（commonDb、orgDb）から、型は db/index.ts から取る',
      internal: 'src/server/db/ の内部のファイルを import しない。入口のモジュール（db/index.ts）から取る',
      testing: 'db/testing.ts は test/ からだけ import する。組織を確かめずに入口を作る口を、本番のコードに入れない',
      dynamicImport:
        'import() の引数は文字列のリテラルにする。式で渡すと、kysely と db/ の内部のファイルの検査を抜けられる',
      operatorToolsOnly:
        '運用者の履歴の関数、管理者の指名し直しの関数、組織をまたいで数える関数は、運用者の道具（src/server/operations/operator-tools.ts）だけが使う。処理には道具が包んだ関数を渡す',
      accountOnly:
        '請求管理者の使用量の集計と、請求管理者の操作の履歴は、組織の外の操作の文脈（src/server/operations/account.ts）だけが使う。請求の操作には account.billingOrganization と account.logBillingPlanChange を通して渡す',
      stripeOnly:
        'Stripe の履歴の関数は、Stripe の webhook の処理（src/server/billing/stripe-handlers.ts）だけが使う。ほかの処理から、した人のいない履歴を組織に書かせない',
      scheduledOnly:
        '定期処理専用の関数は、定期処理（src/server/scheduled/）のファイルだけが使う。ほかの処理から組織の確認を経ずに組織のデータを読み書きさせない',
      createRequire:
        'createRequire と process.getBuiltinModule を使わない。import の検査を抜けて kysely と db/ の内部のファイルを読めてしまう',
      binding: 'D1 の binding（DB）を直に使わない。src/server/db/ の入口（commonDb、orgDb）から問い合わせる',
      d1Database:
        'D1Database の型を src/server/db/ の外で使わない。src/server/db/ の入口（commonDb、orgDb）から問い合わせる',
    },
  },
  create(context) {
    const rel = path.relative(context.cwd, context.filename).split(path.sep).join('/');
    if (rel.startsWith(DB_DIR) || EXCEPTIONS.has(rel)) return {};

    const inTest = rel.startsWith('test/');
    const isOperatorTools = rel === OPERATOR_TOOLS;
    const isScheduled = rel.startsWith(SCHEDULED_DIR);
    const isAccount = rel === ACCOUNT_FILE;
    const isStripe = rel === STRIPE_FILE;

    // 使える場所を絞った関数の名前（運用者の道具だけの関数と、定期処理だけの関数と、組織の外の操作の文脈だけの関数）を、使えない場所で見つけたら報告する
    function checkOperatorToolsOnly(node, name) {
      if (!isOperatorTools && name !== undefined && OPERATOR_TOOLS_ONLY.has(name)) {
        context.report({ node, messageId: 'operatorToolsOnly' });
      }
      if (!isScheduled && name !== undefined && SCHEDULED_ONLY.has(name)) {
        context.report({ node, messageId: 'scheduledOnly' });
      }
      if (!isAccount && name !== undefined && ACCOUNT_ONLY.has(name)) {
        context.report({ node, messageId: 'accountOnly' });
      }
      if (!isStripe && name !== undefined && STRIPE_ONLY.has(name)) {
        context.report({ node, messageId: 'stripeOnly' });
      }
    }

    function checkSpecifier(node, specifier) {
      if (specifier === undefined) return;
      if (/^kysely(\/|$)/.test(specifier)) {
        context.report({ node, messageId: 'kysely' });
      } else if (/(^|\/)db\/(?!(index|testing)(\.ts)?$).+/.test(specifier)) {
        context.report({ node, messageId: 'internal' });
      } else if (!inTest && /(^|\/)db\/testing(\.ts)?$/.test(specifier)) {
        context.report({ node, messageId: 'testing' });
      }
    }

    const checkSource = (node) => node.source && checkSpecifier(node, stringOf(node.source));

    return {
      ImportDeclaration: checkSource,
      ExportNamedDeclaration: checkSource,
      ExportAllDeclaration: checkSource,
      ImportExpression(node) {
        const specifier = stringOf(node.source);
        if (specifier === undefined) context.report({ node, messageId: 'dynamicImport' });
        else checkSpecifier(node, specifier);
      },
      // type K = import('kysely').Kysely
      TSImportType(node) {
        checkSpecifier(node, stringOf(node.argument?.literal ?? node.argument));
      },
      // import k = require('kysely')
      TSImportEqualsDeclaration(node) {
        if (node.moduleReference.type === 'TSExternalModuleReference') {
          checkSpecifier(node, stringOf(node.moduleReference.expression));
        }
      },
      ImportSpecifier(node) {
        const imported = node.imported.type === 'Identifier' ? node.imported.name : node.imported.value;
        if (imported === 'createRequire') context.report({ node, messageId: 'createRequire' });
        checkOperatorToolsOnly(node, imported);
      },
      // export { appendOperatorChangeLog } from '...'（別名で再び出す形も、元の名前で止める）
      ExportSpecifier(node) {
        checkOperatorToolsOnly(node, node.local.type === 'Identifier' ? node.local.name : node.local.value);
      },
      CallExpression(node) {
        const { callee } = node;
        if (callee.type === 'Identifier') {
          if (callee.name === 'require') checkSpecifier(node, stringOf(node.arguments[0]));
          if (callee.name === 'createRequire') context.report({ node, messageId: 'createRequire' });
          return;
        }
        if (callee.type !== 'MemberExpression') return;
        const name = keyName(callee.property, callee.computed);
        if (name === 'createRequire' || name === 'getBuiltinModule') {
          context.report({ node, messageId: 'createRequire' });
        } else if (
          callee.object.type === 'Identifier' &&
          (callee.object.name === 'Reflect' || callee.object.name === 'Object') &&
          PROPERTY_READERS.has(name ?? '')
        ) {
          // Reflect.get(x, 'DB')、Object.getOwnPropertyDescriptor(x, 'appendOperatorChangeLog') など、
          // 文字列のリテラルのキーでプロパティを読む形。D1 の binding と運用者の道具だけの関数の両方を止める
          const key = stringOf(node.arguments[1]);
          if (key === BINDING) context.report({ node, messageId: 'binding' });
          checkOperatorToolsOnly(node, key);
        }
      },
      MemberExpression(node) {
        const name = keyName(node.property, node.computed);
        if (name === BINDING) context.report({ node, messageId: 'binding' });
        checkOperatorToolsOnly(node, name);
      },
      // const { DB } = env、const { 'DB': d } = env、const { ['DB']: d } = env
      'ObjectPattern > Property'(node) {
        const name = keyName(node.key, node.computed);
        if (name === BINDING) context.report({ node, messageId: 'binding' });
        checkOperatorToolsOnly(node, name);
      },
      // Env['DB']
      TSIndexedAccessType(node) {
        if (stringOf(node.indexType.literal) === BINDING) context.report({ node, messageId: 'binding' });
      },
      Identifier(node) {
        if (node.name === 'D1Database') context.report({ node, messageId: 'd1Database' });
      },
    };
  },
};

export const dbEntryConfig = {
  plugins: { 'db-entry': { rules: { guard: rule } } },
  rules: { 'db-entry/guard': 'error' },
};
