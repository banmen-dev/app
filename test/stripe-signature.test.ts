// Stripe-Signature の検証（src/server/billing/stripe-signature.ts、Issue #1901）。
// HMAC-SHA256(secret, "<t>.<生の本文>") の hex が v1 のどれかと一致し、|now - t| <= 300 秒のときだけ通す。v0 は見ない
import { describe, expect, test } from 'vitest';
import { verifyStripeSignature } from '../src/server/billing/stripe-signature.ts';
import { FAKE_STRIPE_WEBHOOK_SECRET, hmacSha256Hex, stripeSignature, unixSeconds } from './stripe-helpers.ts';

const SECRET = FAKE_STRIPE_WEBHOOK_SECRET;
const NOW = new Date('2026-12-03T00:00:00.000Z');
const T = unixSeconds(NOW);
const PAYLOAD = JSON.stringify({ id: 'evt_FAKE0001', type: 'invoice.paid', data: { object: { id: 'in_FAKE' } } });

const verify = (header: string | null | undefined, payload = PAYLOAD, now = NOW, secret = SECRET) =>
  verifyStripeSignature(payload, header, secret, now);

describe('完了条件: 正しい署名を通す', () => {
  test('v1 が1つで一致する', async () => {
    await expect(verify(await stripeSignature(PAYLOAD, T))).resolves.toBe(true);
  });

  test('v1 が複数あり、後ろの1つだけが一致する', async () => {
    const good = await hmacSha256Hex(SECRET, `${T}.${PAYLOAD}`);
    const bad = await hmacSha256Hex('whsec_FAKEold', `${T}.${PAYLOAD}`);
    await expect(verify(`t=${T},v1=${bad},v1=${good}`)).resolves.toBe(true);
  });

  test('v1 が複数あり、前の1つだけが一致する', async () => {
    const good = await hmacSha256Hex(SECRET, `${T}.${PAYLOAD}`);
    const bad = await hmacSha256Hex('whsec_FAKEold', `${T}.${PAYLOAD}`);
    await expect(verify(`t=${T},v1=${good},v1=${bad}`)).resolves.toBe(true);
  });

  test('v0 が並んでいても、一致する v1 があれば通す', async () => {
    const good = await hmacSha256Hex(SECRET, `${T}.${PAYLOAD}`);
    await expect(verify(`t=${T},v1=${good},v0=deadbeef`)).resolves.toBe(true);
  });

  test('t が後ろにあっても通す（要素の順を問わない）', async () => {
    const good = await hmacSha256Hex(SECRET, `${T}.${PAYLOAD}`);
    await expect(verify(`v1=${good},t=${T}`)).resolves.toBe(true);
  });

  test('本文の多バイト文字は UTF-8 のバイトで署名を比べる', async () => {
    const payload = JSON.stringify({
      id: 'evt_FAKE0002',
      type: 'customer.updated',
      data: { object: { name: '青葉工房 🌿' } },
    });
    await expect(verify(await stripeSignature(payload, T), payload)).resolves.toBe(true);
  });
});

describe('断る場合: 署名が無い・合わない', () => {
  test.each([
    ['null', null],
    ['undefined', undefined],
    ['空', ''],
  ])('ヘッダーが %s', async (_, header) => {
    await expect(verify(header)).resolves.toBe(false);
  });

  test('別のシークレットで作った署名', async () => {
    await expect(verify(await stripeSignature(PAYLOAD, T, 'whsec_FAKEother'))).resolves.toBe(false);
  });

  test('本文が1文字違う', async () => {
    const header = await stripeSignature(PAYLOAD, T);
    await expect(verify(header, PAYLOAD.replace('invoice.paid', 'invoice.pa1d'))).resolves.toBe(false);
  });

  test('本文の前後に空白を足すと通らない（生の本文で比べる）', async () => {
    const header = await stripeSignature(PAYLOAD, T);
    await expect(verify(header, `${PAYLOAD}\n`)).resolves.toBe(false);
    await expect(verify(header, ` ${PAYLOAD}`)).resolves.toBe(false);
  });

  test('署名に使った t と、ヘッダーの t が違う', async () => {
    const mac = await hmacSha256Hex(SECRET, `${T - 1}.${PAYLOAD}`);
    await expect(verify(`t=${T},v1=${mac}`)).resolves.toBe(false);
  });

  test('v0 だけが一致し、v1 が無い', async () => {
    const mac = await hmacSha256Hex(SECRET, `${T}.${PAYLOAD}`);
    await expect(verify(`t=${T},v0=${mac}`)).resolves.toBe(false);
  });

  test('v0 だけが一致し、v1 は合わない', async () => {
    const mac = await hmacSha256Hex(SECRET, `${T}.${PAYLOAD}`);
    await expect(verify(`t=${T},v1=${'0'.repeat(64)},v0=${mac}`)).resolves.toBe(false);
  });

  test('t が無い', async () => {
    const mac = await hmacSha256Hex(SECRET, `${T}.${PAYLOAD}`);
    await expect(verify(`v1=${mac}`)).resolves.toBe(false);
  });

  test('v1 が空', async () => {
    await expect(verify(`t=${T},v1=`)).resolves.toBe(false);
  });

  test.each([
    ['区切りが無い', (mac: string) => `t=${T}v1=${mac}`],
    ['= が無い要素だけ', () => `garbage`],
    ['キーが大文字', (mac: string) => `T=${T},V1=${mac}`],
    ['区切りがセミコロン', (mac: string) => `t=${T};v1=${mac}`],
  ])('形が崩れている: %s', async (_, make) => {
    const mac = await hmacSha256Hex(SECRET, `${T}.${PAYLOAD}`);
    await expect(verify(make(mac))).resolves.toBe(false);
  });
});

describe('断る場合: t が数でない（署名は t の文字列どおりに作っても通さない）', () => {
  test.each([
    ['英字', 'abc'],
    ['空', ''],
    ['数の後ろに英字', `${T}abc`],
    ['16進', `0x${T.toString(16)}`],
    ['小数', `${T}.0`],
    ['指数', `${T / 1e9}e9`],
    ['先頭に +', `+${T}`],
    ['負の数', `-${T}`],
    ['先頭に空白', ` ${T}`],
  ])('%s', async (_, t) => {
    await expect(verify(await stripeSignature(PAYLOAD, t))).resolves.toBe(false);
  });
});

describe('境界: 時刻の差は 300 秒まで', () => {
  const at = (seconds: number) => new Date(NOW.getTime() + seconds * 1000);

  test('300 秒前に作った署名は通す', async () => {
    await expect(verify(await stripeSignature(PAYLOAD, T), PAYLOAD, at(300))).resolves.toBe(true);
  });

  test('301 秒前に作った署名は断る', async () => {
    await expect(verify(await stripeSignature(PAYLOAD, T), PAYLOAD, at(301))).resolves.toBe(false);
  });

  test('300 秒先の t は通す', async () => {
    await expect(verify(await stripeSignature(PAYLOAD, T), PAYLOAD, at(-300))).resolves.toBe(true);
  });

  test('301 秒先の t は断る', async () => {
    await expect(verify(await stripeSignature(PAYLOAD, T), PAYLOAD, at(-301))).resolves.toBe(false);
  });

  test('1日前の署名は断る', async () => {
    await expect(verify(await stripeSignature(PAYLOAD, T - 86_400))).resolves.toBe(false);
  });

  test('t が 0 は断る', async () => {
    await expect(verify(await stripeSignature(PAYLOAD, 0))).resolves.toBe(false);
  });
});

describe('すり抜け', () => {
  test('一致する hex の前半だけを v1 にしても通さない（前方一致で比べない）', async () => {
    const mac = await hmacSha256Hex(SECRET, `${T}.${PAYLOAD}`);
    await expect(verify(`t=${T},v1=${mac.slice(0, 32)}`)).resolves.toBe(false);
    await expect(verify(`t=${T},v1=${mac.slice(0, 1)}`)).resolves.toBe(false);
  });

  test('一致する hex の後ろに文字を足しても通さない', async () => {
    const mac = await hmacSha256Hex(SECRET, `${T}.${PAYLOAD}`);
    await expect(verify(`t=${T},v1=${mac}00`)).resolves.toBe(false);
  });

  test('要素の間に空白がある形は、Stripe の送る形でないので通さない', async () => {
    const mac = await hmacSha256Hex(SECRET, `${T}.${PAYLOAD}`);
    await expect(verify(`t=${T}, v1=${mac}`)).resolves.toBe(false);
    await expect(verify(`t=${T},v1= ${mac}`)).resolves.toBe(false);
  });

  test('古い t と新しい t を並べても、古い方の署名では通さない', async () => {
    const old = T - 86_400;
    const mac = await hmacSha256Hex(SECRET, `${old}.${PAYLOAD}`);
    await expect(verify(`t=${old},t=${T},v1=${mac}`)).resolves.toBe(false);
    await expect(verify(`t=${T},t=${old},v1=${mac}`)).resolves.toBe(false);
  });
});
