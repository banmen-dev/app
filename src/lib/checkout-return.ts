// Stripe Checkout から戻ったとき（?checkout=success か ?checkout=cancel）の知らせ（Issue #1902）。
// 組織の管理のプランの節と請求の画面が、画面に着いたときに1回だけ呼ぶ。知らせを出したら、再読み込みで同じ知らせを出さないよう、
// ?checkout= を除いた URL を返す（呼び出し側が replaceState で差し替える）。戻りの URL でなければ null。
// 支払いが済んだ（success）ときは、webhook の反映が戻りより遅れることがあるので、呼び出し側は少し後にもう一度読み直す
import { checkoutReturnOf } from './billing-checkout.ts';

// 支払いから戻った後に、契約を読み直すまでの時間
export const CHECKOUT_RELOAD_DELAY_MS = 5_000;
import { showToast } from './toast.svelte.ts';
import { t } from './vocabulary.svelte.ts';

export function announceCheckoutReturn(href: string): { url: URL; result: 'success' | 'cancel' } | null {
  const url = new URL(href);
  const result = checkoutReturnOf(url.searchParams);
  if (result === null) return null;
  if (result === 'success') showToast(t('orgPlanCheckoutSuccess'), 'check');
  else showToast(t('orgPlanCheckoutCancel'));
  url.searchParams.delete('checkout');
  return { url, result };
}
