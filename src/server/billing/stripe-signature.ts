// Stripe-Signature ヘッダーの検証（Issue #1901）。
// ヘッダーは `t=<UNIX秒>,v1=<hex>[,v1=<hex>...][,v0=...]`。HMAC-SHA256(secret, "<t>.<生の本文>") の hex が v1 のどれかと
// 一致し、|now - t| が 300 秒以内のときだけ通す。v0（テストモードの旧式）は見ない。
// 比べるのは crypto.subtle.verify（定数時間）。本文は文字列のまま渡されるので、UTF-8 のバイトに直して署名と突き合わせる
export const STRIPE_SIGNATURE_TOLERANCE_SECONDS = 300;

const HEX_SHA256 = /^[0-9a-f]{64}$/;
const UNIX_SECONDS = /^[0-9]{1,15}$/;
// v1 の候補の数の上限。Stripe はシークレットを入れ替える猶予の間でも数個しか並べない。
// 上限が無いと、署名を知らない呼び出しが候補を並べて、本文の HMAC を何百回も計算させられる
export const STRIPE_SIGNATURE_MAX_CANDIDATES = 8;

export async function verifyStripeSignature(
  payload: string,
  header: string | null | undefined,
  secret: string,
  now: Date,
): Promise<boolean> {
  // workerd の Web Crypto は長さ 0 の HMAC の鍵で例外を投げる。空のシークレットでは何も通さない
  if (secret === '' || header === null || header === undefined || header === '') return false;

  let timestamp: string | undefined;
  const candidates: string[] = [];
  for (const item of header.split(',')) {
    const separator = item.indexOf('=');
    if (separator === -1) continue;
    const name = item.slice(0, separator);
    const value = item.slice(separator + 1);
    if (name === 't') {
      // t が複数ある形は、どれで署名したかが曖昧なので通さない
      if (timestamp !== undefined) return false;
      timestamp = value;
    } else if (name === 'v1') {
      candidates.push(value);
      if (candidates.length > STRIPE_SIGNATURE_MAX_CANDIDATES) return false;
    }
  }
  if (timestamp === undefined || !UNIX_SECONDS.test(timestamp)) return false;
  const seconds = Number(timestamp);
  if (!Number.isSafeInteger(seconds) || seconds <= 0) return false;
  // now が Invalid Date（NaN）でも通さないよう、許す側の条件で比べる
  if (!(Math.abs(Math.floor(now.getTime() / 1000) - seconds) <= STRIPE_SIGNATURE_TOLERANCE_SECONDS)) return false;

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const message = new TextEncoder().encode(`${timestamp}.${payload}`);
  let matched = false;
  // 全部の候補を比べる（一致した時点で止めず、比べた数を署名の中身に依らせない）
  for (const candidate of candidates) {
    if (!HEX_SHA256.test(candidate)) continue;
    if (await crypto.subtle.verify('HMAC', key, hexToBytes(candidate), message)) matched = true;
  }
  return matched;
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}
