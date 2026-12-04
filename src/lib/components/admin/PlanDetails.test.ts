// プランの節の中身（PlanDetails.svelte）を svelte/server で HTML にして、契約のある組織、未契約のチーム用、契約の無い自分用の出し分けを確かめる
import { render } from 'svelte/server';
import { expect, test } from 'vitest';
import PlanDetails from './PlanDetails.svelte';

const GIB = 1024 ** 3;
type Props = Parameters<typeof render<typeof PlanDetails>>[1] extends { props?: infer P } ? P : never;

const bodyOf = (props: Props) =>
  render(PlanDetails, { props })
    .body.replace(/<!--.*?-->/gs, '')
    .replaceAll('\u00a0', ' ');

test('契約のある組織は、契約、追加容量の口数、人数と添付ファイルの上限、追加容量の問い合わせの案内を出す', () => {
  const body = bodyOf({
    kind: 'team',
    plan: {
      contract: {
        custom_member_limit: null,
        custom_attachment_quota_bytes: null,
        plan: 'team',
        billing_interval: 'monthly',
        extra_10gb_units: 2,
        extra_50gb_units: 1,
      },
      member_limit: 15,
      attachment_quota_bytes: 100 * GIB,
      seats_used: 1,
      checkout_enabled: false,
      portal: false,
      subscribed: false,
    },
  });
  expect(body).toContain('チーム・月払い');
  expect(body).toContain('+10 GB × 2 口、+50 GB × 1 口');
  expect(body).toContain('15 人');
  expect(body).toContain('100 GB');
  expect(body).toContain('運用者に問い合わせてください');
  expect(body).not.toContain('未契約');
});

test('追加容量の口数が無い契約は「なし」と出す', () => {
  const body = bodyOf({
    kind: 'team',
    plan: {
      contract: {
        custom_member_limit: null,
        custom_attachment_quota_bytes: null,
        plan: 'business',
        billing_interval: 'yearly',
        extra_10gb_units: 0,
        extra_50gb_units: 0,
      },
      member_limit: 30,
      attachment_quota_bytes: 100 * GIB,
      seats_used: 1,
      checkout_enabled: false,
      portal: false,
      subscribed: false,
    },
  });
  expect(body).toContain('ビジネス・年払い');
  expect(body).toMatch(/<dt>追加容量<\/dt>\s*<dd>\s*なし\s*<\/dd>/);
});

test('未契約のチーム用の組織は「未契約」と今の上限を出し、追加容量は出さない', () => {
  const body = bodyOf({
    kind: 'team',
    plan: {
      contract: null,
      member_limit: 20,
      attachment_quota_bytes: 40 * GIB,
      seats_used: 3,
      checkout_enabled: false,
      portal: false,
      subscribed: false,
    },
  });
  expect(body).toContain('<span class="chip">未契約</span>');
  expect(body).toContain('20 人');
  expect(body).toContain('40 GB');
  expect(body).toContain('まだ契約していません');
  expect(body).not.toContain('<dt>追加容量</dt>');
  expect(body).toContain('運用者に問い合わせてください');
});

test('契約の無い自分用の組織は「パーソナル」と出し、「未契約」とは出さない', () => {
  const body = bodyOf({
    kind: 'personal',
    plan: {
      contract: null,
      member_limit: 1,
      attachment_quota_bytes: GIB,
      seats_used: 1,
      checkout_enabled: false,
      portal: false,
      subscribed: false,
    },
  });
  expect(body).toContain('パーソナル');
  expect(body).not.toContain('未契約');
  expect(body).toContain('1 人');
  expect(body).toContain('1 GB');
  // プランは固定で運用者も変えないので、プランを変える案内は出さず、容量を足す案内だけを出す
  expect(body).toContain('自分用の組織は、人数が本人1人のパーソナルに決まっています。');
  expect(body).toContain('容量を足すときは、運用者に問い合わせてください。');
  expect(body).not.toContain('プラン、支払いの周期');
});

test('追加容量のある自分用の組織はパーソナルの契約と口数を出す', () => {
  const body = bodyOf({
    kind: 'personal',
    plan: {
      contract: {
        custom_member_limit: null,
        custom_attachment_quota_bytes: null,
        plan: 'personal',
        billing_interval: 'monthly',
        extra_10gb_units: 1,
        extra_50gb_units: 0,
      },
      member_limit: 1,
      attachment_quota_bytes: 11 * GIB,
      seats_used: 1,
      checkout_enabled: false,
      portal: false,
      subscribed: false,
    },
  });
  expect(body).toContain('パーソナル・月払い');
  expect(body).toContain('+10 GB × 1 口');
  expect(body).toContain('11 GB');
  expect(body).toContain('1 人');
});

test('個別の契約は人数と追加容量を含む上限を示す', () => {
  const body = bodyOf({
    kind: 'team',
    plan: {
      contract: {
        plan: 'custom',
        billing_interval: 'yearly',
        custom_member_limit: 80,
        custom_attachment_quota_bytes: 200 * GIB,
        extra_10gb_units: 0,
        extra_50gb_units: 1,
      },
      member_limit: 80,
      attachment_quota_bytes: 250 * GIB,
      seats_used: 1,
      checkout_enabled: false,
      portal: false,
      subscribed: false,
    },
  });
  expect(body).toContain('個別・年払い');
  expect(body).toContain('80 人');
  expect(body).toContain('250 GB');
  expect(body).toContain('+50 GB × 1 口');
});

const onchange = () => {};

test('チーム用の組織は、変える道があればプランを変えるボタンとベータの間は無料であることを出す', () => {
  const body = bodyOf({
    kind: 'team',
    plan: {
      contract: null,
      member_limit: 15,
      attachment_quota_bytes: 30 * GIB,
      seats_used: 3,
      checkout_enabled: false,
      portal: false,
      subscribed: false,
    },
    onchange,
  });
  expect(body).toContain('プランを変える</button>');
  expect(body).toContain('ベータの間は、どのプランも無料です。');
  expect(body).toContain('追加容量を足すときと、51 人以上の個別の契約にするときは、運用者に問い合わせてください。');
});

test('変える道を渡さなければボタンを出さない', () => {
  const body = bodyOf({
    kind: 'team',
    plan: {
      contract: null,
      member_limit: 15,
      attachment_quota_bytes: 30 * GIB,
      seats_used: 3,
      checkout_enabled: false,
      portal: false,
      subscribed: false,
    },
  });
  expect(body).not.toContain('<button');
});

test('個別の契約と自分用の組織は、変える道があってもボタンを出さない', () => {
  const custom = bodyOf({
    kind: 'team',
    plan: {
      contract: {
        plan: 'custom',
        billing_interval: 'yearly',
        custom_member_limit: 80,
        custom_attachment_quota_bytes: 200 * GIB,
        extra_10gb_units: 0,
        extra_50gb_units: 0,
      },
      member_limit: 80,
      attachment_quota_bytes: 200 * GIB,
      seats_used: 3,
      checkout_enabled: false,
      portal: false,
      subscribed: false,
    },
    onchange,
  });
  expect(custom).not.toContain('<button');
  expect(custom).toContain(
    '個別の契約です。プラン、支払いの周期、追加容量を変えるときは、運用者に問い合わせてください。',
  );
  const personal = bodyOf({
    kind: 'personal',
    plan: {
      contract: null,
      member_limit: 1,
      attachment_quota_bytes: GIB,
      seats_used: 1,
      checkout_enabled: false,
      portal: false,
      subscribed: false,
    },
    onchange,
  });
  expect(personal).not.toContain('<button');
});

// Stripe のカスタマーポータル（Issue #1903）。設定があれば、組織の管理者はプランの変更や支払い方法の更新ができるポータルへ移る
const subscribedPlan = (portal: boolean) => ({
  contract: {
    custom_member_limit: null,
    custom_attachment_quota_bytes: null,
    plan: 'team' as const,
    billing_interval: 'monthly' as const,
    extra_10gb_units: 0,
    extra_50gb_units: 0,
  },
  member_limit: 15,
  attachment_quota_bytes: 30 * GIB,
  seats_used: 1,
  checkout_enabled: true,
  portal,
  subscribed: true,
});
const noop = () => {};

test('サブスクリプションがあり、組織の管理者にポータルを開けないときは「プランを変える」を出さず、請求管理者に頼む案内を出す', () => {
  const body = bodyOf({ kind: 'team', plan: subscribedPlan(false), onchange: noop });
  expect(body).not.toContain('プランを変える');
  expect(body).toContain('プランの変更は請求管理者に頼んでください。');
});

test('ポータルを開けるときは「プランを変える」を出し、頼む案内は出さない', () => {
  const body = bodyOf({ kind: 'team', plan: subscribedPlan(true), onchange: noop });
  expect(body).toContain('プランを変える');
  expect(body).not.toContain('プランの変更は請求管理者に頼んでください。');
});

test('送っている間（busy）は「プランを変える」を aria-disabled と aria-busy にする', () => {
  const body = bodyOf({ kind: 'team', plan: subscribedPlan(true), onchange: noop, busy: true });
  expect(body).toMatch(/<button[^>]*aria-disabled="true"[^>]*aria-busy="true"[^>]*>\s*プランを変える/);
  const idle = bodyOf({ kind: 'team', plan: subscribedPlan(true), onchange: noop });
  expect(idle).not.toMatch(/aria-disabled="true"/);
});
