<script lang="ts">
  import type { OutputOf } from '../../../shared/operations/define.ts';
  import { organizationInfo, organizationPortalStart } from '../../../shared/operations/organization/index.ts';
  import { callOperation } from '../../api.ts';
  import { t } from '../../vocabulary.svelte.ts';
  import { afterNavigate, replaceState } from '$app/navigation';
  import { page } from '$app/state';
  import { onDestroy } from 'svelte';
  import { portalStartResultOf } from '../../billing-portal.ts';
  import { announceCheckoutReturn, CHECKOUT_RELOAD_DELAY_MS } from '../../checkout-return.ts';
  import { loginUrl } from '../../login-redirect.ts';
  import { showToast } from '../../toast.svelte.ts';
  import Setting from '../Setting.svelte';
  import AdminPlanDialog from './AdminPlanDialog.svelte';
  import type { PlanChangeOutcome } from './admin-plan-change.ts';
  import PlanDetails from './PlanDetails.svelte';
  import SectionBoundary from './SectionBoundary.svelte';
  import { SectionLoad } from './section-load.svelte.ts';

  // プランの節（admin.html）。容量の節と同じく、組織の枠が持つ値を使わず、管理画面へ入るたびと組織が替わるたびに
  // organization を include_plan:true で読み直す（運用者が契約を変えた後に開き直すと、新しい契約が出る）。
  // 組織の種類は契約に関わらず変わらないので、枠の値を受け取る。
  // 契約を付けるとお試しが終わる（trial が null になる）ので、同じ応答の trial を ontrial で画面へ渡し、お試しの節も同じ時点の値にそろえる。
  // チーム用の組織の管理者は「プランを変える」で定額プランを選べる（AdminPlanDialog）。変えた後と、先に変えられていたときは読み直す。
  // 請求のフラグがオンのときは、Stripe Checkout で買い、戻ったとき（?checkout=success か cancel）に知らせを出して、URL から ?checkout= を除く。
  // サブスクリプションの記録がある組織は、plan.portal が真なら「プランを変える」でダイアログを開かず、Stripe のカスタマーポータル
  // （プランと周期の変更だけ）へ移る。偽なら「プランを変える」を出さず、請求管理者に頼む案内を出す（Issue #1903）
  type Output = OutputOf<typeof organizationInfo>;
  type Plan = NonNullable<Output['plan']>;
  let { slug, kind, ontrial }: { slug: string; kind: 'team' | 'personal'; ontrial?: (trial: Output['trial']) => void } =
    $props();
  const currentSlug = $derived(slug);
  let plan = $state<Plan | null>(null);
  const section = new SectionLoad<{ plan: Plan; trial: Output['trial'] }>(
    async () => {
      const result = await callOperation(organizationInfo, { include_plan: true }, { slug: currentSlug });
      if (!result.ok) return result;
      // 枠を読んだ後に管理者の権限を失っていたときも、契約を出さない
      if (result.data.plan === null) return { ok: false, status: 404, error: null };
      return { ok: true, data: { plan: result.data.plan, trial: result.data.trial } };
    },
    (data) => {
      plan = data.plan;
      trial.active = data.trial !== null;
      ontrial?.(data.trial);
    },
  );
  section.attach(
    () => currentSlug,
    () => (plan = null),
  );

  let dialog = $state<ReturnType<typeof AdminPlanDialog>>();
  const trial = $state({ active: false });
  function openDialog(trigger: HTMLElement): void {
    if (plan === null) return;
    if (plan.portal) {
      void openPortal();
      return;
    }
    dialog?.show({ ...plan, trial: trial.active }, trigger);
  }
  // 送っている間は押し直せない。移るときは、画面が離れるまで押せないままにする（戻るで戻ったときの pageshow で戻す）
  let portalBusy = $state(false);
  async function openPortal(): Promise<void> {
    if (portalBusy) return;
    const openedFor = currentSlug;
    portalBusy = true;
    const outcome = portalStartResultOf(await callOperation(organizationPortalStart, {}, { slug: openedFor }));
    if ('redirect' in outcome) {
      window.location.assign(outcome.redirect);
      return;
    }
    portalBusy = false;
    // 送っている間に別の組織へ替わっていれば、その組織の画面に知らせを出さない
    if (openedFor !== currentSlug) return;
    if (outcome.error === 'unauthenticated') {
      window.location.assign(loginUrl(page.url));
      return;
    }
    if (outcome.error === 'unavailable') showToast(t('orgPlanChangeUnavailable'), 'alert');
    else if (outcome.error === 'rate_limited') showToast(t('orgPlanCheckoutRateLimited'), 'alert');
    else showToast(t('billingPortalFailed'), 'alert');
    // 顧客やサブスクリプションが無くなっているなど、状態が変わっていたときは、入口の出し分けを読み直す
    if (outcome.error === 'state_changed' || outcome.error === 'unavailable') void section.load();
  }
  // Checkout から戻った URL（?checkout=）を、着いたときに1回だけ知らせる。URL は知らせの後に差し替える（再読み込みで繰り返さない）。
  // 差し替えに失敗しても（遷移の準備前など）知らせは出ているので、そのままにする。
  // 支払いが済んだときは、webhook の反映が戻りより遅れることがあるので、少し後にプランの節をもう一度読む
  let reloadTimer: ReturnType<typeof setTimeout> | undefined;
  onDestroy(() => clearTimeout(reloadTimer));
  afterNavigate(() => {
    const returned = announceCheckoutReturn(page.url.href);
    if (returned === null) return;
    try {
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- 今の経路から ?checkout= を除くだけ
      replaceState(returned.url, page.state);
    } catch {
      // 知らせは出した
    }
    if (returned.result === 'success') {
      clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => void section.load(), CHECKOUT_RELOAD_DELAY_MS);
    }
  });
  function finish(outcome: PlanChangeOutcome | 'reload'): void {
    if (outcome === 'unauthenticated') {
      window.location.assign(loginUrl(page.url));
      return;
    }
    if (outcome === 'done') showToast(t('orgPlanChangeDone'), 'check');
    else if (outcome === 'state_changed') showToast(t('orgPlanChangeConflict'), 'alert');
    else if (outcome === 'custom_contract') showToast(t('orgPlanChangeCustom'), 'alert');
    else if (outcome === 'checkout_required') showToast(t('orgPlanCheckoutRequired'), 'alert');
    else if (outcome === 'subscription_exists') showToast(t('orgPlanCheckoutExists'), 'alert');
    else if (outcome === 'unavailable') showToast(t('orgPlanChangeUnavailable'), 'alert');
    void section.load();
  }
</script>

<svelte:window
  onpageshow={(event) => {
    if (event.persisted) portalBusy = false;
  }}
/>
<Setting title={t('orgPlanTitle')} description={t('orgPlanDesc')}>
  <SectionBoundary {section} failedTitle={t('orgPlanLoadFailed')} refreshFailedText={t('orgPlanRefreshFailed')}>
    {#if plan !== null}<PlanDetails {plan} {kind} onchange={openDialog} busy={portalBusy} />{/if}
  </SectionBoundary>
</Setting>
{#if kind === 'team'}<AdminPlanDialog bind:this={dialog} {slug} onfinish={finish} />{/if}
