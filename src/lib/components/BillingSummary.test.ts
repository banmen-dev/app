// 請求の画面の契約と使用量（BillingSummary.svelte）を svelte/server で HTML にして、プランを変えるボタンと問い合わせの案内の出し分けを確かめる
import { render } from 'svelte/server';
import { expect, test } from 'vitest';
import BillingSummary from './BillingSummary.svelte';

const GIB = 1024 ** 3;
type Props = Parameters<typeof render<typeof BillingSummary>>[1] extends { props?: infer P } ? P : never;
type Summary = Props['summary'];

const base: Summary = {
  kind: 'team',
  state: 'active',
  purge_on: null,
  purge_due: false,
  trial_ends_on: null,
  contract: {
    plan: 'team',
    billing_interval: 'monthly',
    extra_10gb_units: 0,
    extra_50gb_units: 0,
    custom_member_limit: null,
    custom_attachment_quota_bytes: null,
  },
  member_limit: 15,
  attachment_quota_bytes: 30 * GIB,
  usage: { seats_used: 4, attachment_used_bytes: GIB },
  checkout_enabled: false,
  repurchase: false,
  portal: false,
  subscribed: false,
};
const onchange = () => {};
const bodyOf = (summary: Summary, withChange = true) =>
  render(BillingSummary, { props: { summary, ...(withChange ? { onchange } : {}) } })
    .body.replace(/<!--.*?-->/gs, '')
    .replaceAll(' ', ' ');

test('利用中のチーム用の組織は、プランを変えるボタンとベータの間は無料であること、追加容量の問い合わせを出す', () => {
  const body = bodyOf(base);
  expect(body).toContain('プランを変える');
  expect(body).toContain('ベータの間は、どのプランも無料です。');
  expect(body).toContain('追加容量を足すときと、51 人以上の個別の契約にするときは');
});

test('未契約の組織も変えられる', () => {
  expect(bodyOf({ ...base, contract: null })).toContain('プランを変える');
});

test('変える道が無い（onchange が無い）ときはボタンを出さない', () => {
  expect(bodyOf(base, false)).not.toContain('プランを変える');
});

test('停止中、解約で停止、個別の契約、自分用の組織はボタンを出さず、運用者への問い合わせを出す', () => {
  for (const state of ['suspended', 'cancelled'] as const) {
    const body = bodyOf({ ...base, state });
    expect(body).not.toContain('プランを変える');
    expect(body).toContain('プラン、支払いの周期、追加容量を変えるときは、運用者に問い合わせてください。');
  }
  const custom = bodyOf({
    ...base,
    contract: { ...base.contract!, plan: 'custom', custom_member_limit: 80, custom_attachment_quota_bytes: 200 * GIB },
    member_limit: 80,
  });
  expect(custom).not.toContain('プランを変える');
  expect(custom).toContain('個別の契約です。');
  const personal = bodyOf({ ...base, kind: 'personal', contract: null, member_limit: 1 });
  expect(personal).not.toContain('プランを変える');
  expect(personal).toContain('容量を足すときは、運用者に問い合わせてください。');
});

// 解約かお試しの期限切れで止まった組織は、請求管理者が買い直せる（Issue #1907）
test('買い直せる停止（repurchase）は、停止中の案内の下に「プランを買い直す」と、支払いが済むと使えるようになる案内を出す', () => {
  const body = bodyOf({ ...base, state: 'suspended', checkout_enabled: true, repurchase: true });
  expect(body).toContain('プランを買い直す');
  expect(body).toContain('支払いが済むと、');
  expect(body).toContain('は使えるようになります。');
  // 変えるボタンは出さない（停止中は変えられない）
  expect(body).not.toContain('プランを変える');
});

test('買い直せない停止（運用者の停止、解約で消す予定日あり）は「プランを買い直す」を出さない', () => {
  for (const state of ['suspended', 'cancelled'] as const) {
    const body = bodyOf({ ...base, state, checkout_enabled: true, repurchase: false });
    expect(body).not.toContain('プランを買い直す');
    expect(body).not.toContain('支払いが済むと、');
  }
});

test('「プランを買い直す」は、支払いが済むと使えるようになる案内を説明として指す（aria-describedby）', () => {
  const body = bodyOf({ ...base, state: 'suspended', checkout_enabled: true, repurchase: true });
  expect(body).toMatch(/<button[^>]*aria-describedby="billing-repurchase-note"[^>]*>\s*プランを買い直す/);
  expect(body).toMatch(/<p[^>]*id="billing-repurchase-note"[^>]*>\s*支払いが済むと、/);
});

// 支払いから戻って読み直すまで（画面が onchange を渡さない間）は、2つ目の Checkout を作らないようボタンを出さない
test('変える道が無い（onchange が無い）ときは「プランを買い直す」も出さない', () => {
  const body = bodyOf({ ...base, state: 'suspended', checkout_enabled: true, repurchase: true }, false);
  expect(body).not.toContain('プランを買い直す');
});

// Stripe のカスタマーポータル（Issue #1903）。portal と subscribed は billing-organization-summary の応答に足す値
type PortalSummary = Summary & { portal: boolean; subscribed: boolean };
const onportal = () => {};
const portalBodyOf = (summary: PortalSummary, options: { change?: boolean; portal?: boolean } = {}) =>
  render(BillingSummary, {
    props: {
      summary,
      ...(options.change === false ? {} : { onchange }),
      ...(options.portal === false ? {} : { onportal }),
    } as Props,
  })
    .body.replace(/<!--.*?-->/gs, '')
    .replaceAll(' ', ' ');
const withPortal = (overrides: Partial<PortalSummary> = {}): PortalSummary => ({
  ...base,
  checkout_enabled: true,
  portal: true,
  subscribed: false,
  ...overrides,
});
const PORTAL_ACTION = '支払いを管理する';
const PORTAL_NOTE = '支払い方法、請求書と領収書、解約は Stripe の画面で行います。';
const PORTAL_PLAN_NOTE = 'プランの変更も Stripe の画面で行います。';
const PORTAL_EMAIL_NOTE =
  '請求のメールの送り先も Stripe の画面で変えます。担当を引き継いだら、自分のメールアドレスに変えてください。';

test('portal が真なら「支払いを管理する」ボタンと、Stripe の画面で行うことの案内を出す', () => {
  const body = portalBodyOf(withPortal());
  expect(body).toMatch(/<button[^>]*class="btn"[^>]*>\s*支払いを管理する\s*<\/button>/);
  expect(body).toMatch(
    /<p[^>]*class="props-note"[^>]*>\s*支払い方法、請求書と領収書、解約は Stripe の画面で行います。/,
  );
});

test('portal が偽なら「支払いを管理する」も案内も出さない（顧客が無い、フラグがオフ）', () => {
  for (const summary of [withPortal({ portal: false }), withPortal({ portal: false, checkout_enabled: false })]) {
    const body = portalBodyOf(summary);
    expect(body).not.toContain(PORTAL_ACTION);
    expect(body).not.toContain(PORTAL_NOTE);
  }
});

test('onportal が無いときは「支払いを管理する」を出さない', () => {
  expect(portalBodyOf(withPortal(), { portal: false })).not.toContain(PORTAL_ACTION);
});

test('subscribed が真なら「プランを変える」を出さず、プランの変更も Stripe の画面で行う案内を出す', () => {
  const body = portalBodyOf(withPortal({ subscribed: true }));
  expect(body).not.toContain('プランを変える');
  expect(body).toMatch(/<p[^>]*class="props-note"[^>]*>\s*プランの変更も Stripe の画面で行います。/);
  expect(body).toContain(PORTAL_ACTION);
});

test('subscribed が偽（顧客だけ結ばれた未購入）なら、「プランを変える」（Checkout）と「支払いを管理する」を両方出す', () => {
  const body = portalBodyOf(withPortal({ subscribed: false }));
  expect(body).toContain('プランを変える');
  expect(body).toContain(PORTAL_ACTION);
  expect(body).not.toContain(PORTAL_PLAN_NOTE);
});

test('停止中の組織でも portal が真なら「支払いを管理する」を出す（請求書を見る、解約で止まった後の支払いの確かめ）', () => {
  for (const state of ['suspended', 'cancelled'] as const) {
    const body = portalBodyOf(withPortal({ state, subscribed: true }));
    expect(body, state).toContain(PORTAL_ACTION);
    expect(body, state).not.toContain('プランを変える');
  }
});

// 担当者の交代（Issue #1904）。通知先のメールは新しい担当者がポータルで自分で変えるので、ポータルの入口に案内を添える
test('portal が真なら、引き継いだら請求のメールの送り先を自分のものに変える案内を出し、偽なら出さない', () => {
  expect(portalBodyOf(withPortal())).toContain(PORTAL_EMAIL_NOTE);
  expect(portalBodyOf(withPortal({ portal: false }))).not.toContain(PORTAL_EMAIL_NOTE);
  expect(portalBodyOf(withPortal(), { portal: false })).not.toContain(PORTAL_EMAIL_NOTE);
});
