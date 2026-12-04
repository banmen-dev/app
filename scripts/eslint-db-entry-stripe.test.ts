// #1902 の Stripe の履歴の関数（appendStripeChangeLog）を、Stripe の webhook の処理（src/server/billing/stripe-handlers.ts）の外から
// 使う書き方を止める（eslint.config.db-entry.js の stripeOnly）。使える場所は1つだけで、似たパスと、ほかの絞った集合の場所からは使えない
import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { ESLint } from 'eslint';

const RULE = 'db-entry/guard';
const NAME = 'appendStripeChangeLog';

let eslint: ESLint;
before(() => {
  eslint = new ESLint({ cwd: import.meta.dirname + '/..' });
});

async function messageIdsOf(filePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  assert.ok(result);
  assert.deepEqual(
    result.messages.filter((message) => message.fatal),
    [],
    `${filePath} を読めない`,
  );
  return result.messages.filter((message) => message.ruleId === RULE).map((message) => String(message.messageId));
}

const forms: Record<string, string> = {
  import: `import { ${NAME} } from '../db/index.ts'; export const a = ${NAME};`,
  'export from': `export { ${NAME} } from '../db/index.ts';`,
  名前空間からの参照: `import * as db from '../db/index.ts'; export const a = db.${NAME};`,
  名前空間の取り出し: `import * as db from '../db/index.ts'; const { ${NAME}: read } = db; export const a = read;`,
  'Reflect.get': `import * as db from '../db/index.ts'; export const a = Reflect.get(db, '${NAME}');`,
};

describe('appendStripeChangeLog', () => {
  test('stripe-handlers.ts だけが使える', async () => {
    for (const [name, code] of Object.entries(forms)) {
      assert.deepEqual(await messageIdsOf('src/server/billing/stripe-handlers.ts', code), [], name);
    }
  });

  for (const file of [
    'src/server/billing/stripe-webhook.ts',
    'src/server/billing/stripe-checkout.ts',
    'src/server/billing/stripe-handlers.tsx',
    'src/server/operations/account.ts',
    'src/server/operations/operator-tools.ts',
    'src/server/scheduled/cleanup-attachments.ts',
    'src/server/operations/billing.ts',
    'test/stripe-x.test.ts',
  ]) {
    test(`${file}: どの形でも stripeOnly で落ちる`, async () => {
      for (const [name, code] of Object.entries(forms)) {
        assert.ok((await messageIdsOf(file, code)).includes('stripeOnly'), name);
      }
    });
  }

  test('stripe-handlers.ts は、運用者の道具だけの関数を使えないまま', async () => {
    const code = `import { appendOperatorChangeLog } from '../db/index.ts'; export const a = appendOperatorChangeLog;`;
    assert.deepEqual(await messageIdsOf('src/server/billing/stripe-handlers.ts', code), ['operatorToolsOnly']);
  });
});
