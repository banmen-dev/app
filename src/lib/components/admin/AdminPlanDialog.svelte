<script lang="ts">
  import type { z } from 'zod';
  import type { organizationContract } from '../../../shared/operations/operator/index.ts';
  import { billingCheckoutStart, billingPlanChange } from '../../../shared/operations/billing.ts';
  import {
    organizationCheckoutStart,
    organizationInfo,
    organizationPlanChange,
  } from '../../../shared/operations/organization/index.ts';
  import {
    selfServePlans,
    type SelfServePlan,
  } from '../../../shared/operations/organization/organization-plan-change.ts';
  import {
    billingIntervals,
    contractLimits,
    PLAN_LIMITS,
    type BillingInterval,
  } from '../../../shared/organization-plan.ts';
  import { callOperation } from '../../api.ts';
  import { checkoutStartResultOf } from '../../billing-checkout.ts';
  import { formatCount, quotaSize } from '../../format.ts';
  import { planLabel } from '../../plan-terms.ts';
  import { t } from '../../vocabulary.svelte.ts';
  import Dialog from '../Dialog.svelte';
  import Icon from '../Icon.svelte';
  import { initialSelection, planChangeResultOf, type PlanChangeOutcome } from './admin-plan-change.ts';

  // 組織の管理者が自分の組織の契約（定額プランと支払いの周期）を変えるダイアログ（organization-plan-change）。
  // 運用者の OrganizationPlanDialog と同じ組み立てで、個別の契約は選べない（運用者に問い合わせる）。
  // 今の契約を選んだ状態で開く。未契約なら、今の人数の上限を満たす最小の定額プランを月払いで選ぶ（admin-plan-change.ts）。
  // 開いたときの契約（未契約なら null）を expected に添えて送り、開いた後に別の人が変えていればサーバーが 409 で断る。
  // 変えた後の上限（追加容量の口数は残す）と、今の人数と合計が超えるときの注意、ベータの間は無料であることを出す。
  // 添付ファイルと Wiki の合計は重い読み取りなので、プランの節を開いたときではなく、このダイアログを開いたときに読む。
  // 読む間は送らず（超過の注意を見ないまま下げないため）、読めなければ確かめられないことを出す。
  // 結果は onfinish で渡し、プランの節が読み直す。書かれたか分からない失敗（5xx、通信の切れ）は、閉じたときに読み直す。
  // 請求の画面（billing）からは、承諾済みの請求管理者が同じ規則で担当組織のプランを変える（billing-plan-change）。
  // そのときは、請求の画面が読んだ合計（storage_used）を受け取り、開いたときに読み直さない。
  // 請求のフラグがオンのとき（target.checkout_enabled）は、契約を直接書かず、確定でプランと周期の Checkout を作り（organization-checkout-start、
  // 請求の画面からは billing-checkout-start）、返った Stripe の URL へ移る。契約は支払いが済んだ後に webhook が書くので、
  // 今の契約と同じ選び方も送れる（ベータの間に直接変えた契約から、同じプランで買い始める）。サブスクリプションを持つ組織は 409 で閉じ、
  // 支払いの管理の画面で変える案内を出す
  type Outcome = PlanChangeOutcome | 'reload';
  type Contract = z.infer<typeof organizationContract>;
  type Target = {
    contract: Contract | null;
    member_limit: number;
    attachment_quota_bytes: number;
    seats_used: number;
    trial: boolean;
    // プランの変更を Stripe Checkout で行うか（organization-info と billing-organization-summary の checkout_enabled）
    checkout_enabled: boolean;
    // 請求の画面が読んだ添付ファイルと Wiki の合計。無ければ開いたときに読む
    storage_used?: number;
  };
  let {
    slug,
    billing = false,
    onfinish,
  }: { slug: string; billing?: boolean; onfinish: (outcome: Outcome) => void } = $props();

  let open = $state(false);
  let dialog = $state<ReturnType<typeof Dialog>>();
  let target = $state<Target | null>(null);
  let plan = $state<SelfServePlan>('team');
  let interval = $state<BillingInterval>('monthly');
  // 開いてから読む合計。読めなければ null のまま（超過の注意を出さない）
  let storageUsed = $state<number | null>(null);
  let storageLoading = $state(false);
  let storageFailed = $state(false);
  let submitting = $state(false);
  let submitError = $state<string | null>(null);
  let reloadOnClose = false;
  let generation = 0;

  const ids = $props.id();
  const formId = `${ids}-form`;
  const planLabelId = `${ids}-plan`;
  const intervalLabelId = `${ids}-interval`;
  const unchangedHintId = `${ids}-unchanged`;
  const storageHintId = `${ids}-storage`;

  $effect(() => {
    return () => {
      generation++;
      submitting = false;
      open = false;
    };
  });

  // Stripe へ移った後にブラウザの「戻る」で戻ると（bfcache）、移る途中の状態のまま残るので、送る前の状態に戻して閉じる
  $effect(() => {
    const restore = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      generation++;
      submitting = false;
      open = false;
    };
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  });

  $effect(() => {
    if (open || !reloadOnClose) return;
    reloadOnClose = false;
    onfinish('reload');
  });

  function choose(): void {
    submitError = null;
  }

  function sizeText(bytes: number): string {
    const quota = quotaSize(bytes);
    return t(quota.unit === 'gb' ? 'operatorQuotaSize' : 'operatorQuotaSizeMb', { size: quota.size });
  }
  function usageText(bytes: number): string {
    return bytes < 1024 ** 2 ? t('storageByteSize', { size: formatCount(bytes) }) : sizeText(bytes);
  }

  export function show(current: Target, trigger?: HTMLElement | null): void {
    generation++;
    const mine = generation;
    target = current;
    ({ plan, interval } = initialSelection(current.contract, current.member_limit));
    reloadOnClose = false;
    submitting = false;
    submitError = null;
    storageUsed = current.storage_used ?? null;
    storageLoading = current.storage_used === undefined;
    storageFailed = false;
    dialog?.show(trigger);
    if (current.storage_used !== undefined) return;
    void callOperation(organizationInfo, { include_storage: true }, { slug }).then((result) => {
      if (mine !== generation) return;
      storageLoading = false;
      if (result.ok && result.data.storage !== null) storageUsed = result.data.storage.used_bytes;
      else storageFailed = true;
    });
  }

  const next = $derived(
    contractLimits({
      plan,
      extra_10gb_units: target?.contract?.extra_10gb_units ?? 0,
      extra_50gb_units: target?.contract?.extra_50gb_units ?? 0,
    }),
  );
  const checkout = $derived(target?.checkout_enabled === true);
  const unchanged = $derived(
    !checkout &&
      target !== null &&
      target.contract !== null &&
      target.contract.plan === plan &&
      target.contract.billing_interval === interval &&
      target.member_limit === next.member_limit &&
      target.attachment_quota_bytes === next.attachment_quota_bytes,
  );

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    // 合計を読む間は、容量の超過を確かめられないので送らない
    if (target === null || submitting || unchanged || storageLoading) return;
    const mine = generation;
    submitting = true;
    submitError = null;
    // Stripe へ移る間は、押し直せないよう送る途中の状態のままにする
    let leaving = false;
    try {
      if (target.checkout_enabled) {
        const body = { plan, billing_interval: interval };
        const result = billing
          ? await callOperation(billingCheckoutStart, { slug, ...body })
          : await callOperation(organizationCheckoutStart, body, { slug });
        if (mine !== generation) return;
        const started = checkoutStartResultOf(result);
        if ('redirect' in started) {
          leaving = true;
          window.location.assign(started.redirect);
        } else if ('close' in started) {
          // ログインへ移るときは、移る前に閉じない
          if (started.close !== 'unauthenticated') open = false;
          onfinish(started.close);
        } else {
          // Checkout は何も書いていないので、そのまま選び直してもう一度送れる
          submitError = t(started.stay === 'rate_limited' ? 'orgPlanCheckoutRateLimited' : 'orgPlanCheckoutFailed');
        }
        return;
      }
      const body = { plan, billing_interval: interval, expected: target.contract };
      const result = billing
        ? await callOperation(billingPlanChange, { slug, ...body })
        : await callOperation(organizationPlanChange, body, { slug });
      if (mine !== generation) return;
      const outcome = planChangeResultOf(result);
      if ('close' in outcome) {
        // ログインへ移るときは、移る前に閉じない
        if (outcome.close !== 'unauthenticated') open = false;
        onfinish(outcome.close);
      } else if (outcome.stay === 'unknown') {
        // 書けた後に応答だけが失われたこともある。閉じたら読み直す
        submitError = t('orgPlanChangeFailedUnknown');
        reloadOnClose = true;
      } else {
        submitError = t('orgPlanChangeFailed');
      }
    } finally {
      if (mine === generation && !leaving) submitting = false;
    }
  }

  const status = $derived(submitting ? t(checkout ? 'orgPlanCheckoutMoving' : 'operatorChanging') : '');
  const text = $derived(
    target === null
      ? ''
      : t('orgPlanChangeText', {
          terms:
            target.contract === null
              ? t('operatorPlanNone')
              : planLabel({ kind: 'team', contract: target.contract }, t),
          used: target.seats_used,
          limit: target.member_limit,
        }),
  );
  const planNames = $derived({
    small: t('planSmall'),
    team: t('planTeam'),
    business: t('planBusiness'),
    pro: t('planPro'),
  });
  const intervalNames = $derived({ monthly: t('billingMonthly'), yearly: t('billingYearly') });
</script>

<Dialog bind:this={dialog} bind:open dismissible={!submitting} title={t('orgPlanChangeTitle')}>
  <form id={formId} class="form" onsubmit={submit} novalidate>
    <p>{text}</p>
    <p class="field-hint" aria-live="polite">
      {#if storageUsed !== null && target !== null}
        {t('orgPlanChangeStorage', { storage: usageText(storageUsed), quota: sizeText(target.attachment_quota_bytes) })}
      {:else if storageLoading}
        <span id={storageHintId}>{t('orgPlanChangeStorageLoading')}</span>
      {:else if storageFailed}
        {t('orgPlanChangeStorageFailed')}
      {/if}
    </p>
    <div class="callout is-info">
      <Icon name="check" /><span>{t(checkout ? 'orgPlanCheckoutNote' : 'orgPlanBetaFree')}</span>
    </div>
    <div class="form-fields">
      <div class="field">
        <span class="field-label" id={planLabelId}>{t('operatorPlanChoices')}</span>
        <div class="choice-list" role="radiogroup" aria-labelledby={planLabelId}>
          {#each selfServePlans as value (value)}
            <label class="choice">
              <input type="radio" name="{ids}-plan" {value} bind:group={plan} onchange={choose} />
              <div>
                <b>{planNames[value]}</b><span>
                  {t('operatorQuotaTierValue', {
                    members: PLAN_LIMITS[value].member_limit,
                    quota: sizeText(PLAN_LIMITS[value].attachment_quota_bytes),
                  })}
                </span>
              </div>
            </label>
          {/each}
        </div>
      </div>
      <div class="field">
        <span class="field-label" id={intervalLabelId}>{t('operatorPlanIntervalChoices')}</span>
        <div class="choice-list" role="radiogroup" aria-labelledby={intervalLabelId}>
          {#each billingIntervals as value (value)}
            <label class="choice">
              <input type="radio" name="{ids}-interval" {value} bind:group={interval} onchange={choose} />
              <div><b>{intervalNames[value]}</b></div>
            </label>
          {/each}
        </div>
      </div>
      <div class="form-fields" aria-live="polite" aria-atomic="false">
        {#if unchanged}
          <span class="field-hint" id={unchangedHintId}>{t('operatorPlanUnchangedHint')}</span>
        {:else}
          <p class="field-hint">
            {t('operatorPlanAfter', { members: next.member_limit, quota: sizeText(next.attachment_quota_bytes) })}
          </p>
        {/if}
        {#if target !== null && !unchanged && target.seats_used > next.member_limit}
          <div class="callout is-warn">
            <Icon name="alert" /><span>
              {t('operatorPlanSeatsOver', { used: target.seats_used, limit: next.member_limit })}
            </span>
          </div>
        {/if}
        {#if storageUsed !== null && !unchanged && next.attachment_quota_bytes < storageUsed}
          <div class="callout is-warn"><Icon name="alert" /><span>{t('operatorStorageBelowUsage')}</span></div>
        {/if}
      </div>
      {#if target?.trial && !unchanged}
        <p class="field-hint">{t(checkout ? 'orgPlanCheckoutTrialNote' : 'operatorPlanTrialNote')}</p>
      {/if}
      <p class="field-hint">
        {t(
          checkout
            ? 'orgPlanCheckoutHistoryNote'
            : billing
              ? 'billingPlanChangeHistoryNote'
              : 'orgPlanChangeHistoryNote',
          { organization: t('organization') },
        )}
      </p>
    </div>
    {#if submitError !== null}
      <div class="callout is-danger" role="alert"><Icon name="alert" /><span>{submitError}</span></div>
    {/if}
  </form>
  <span class="visually-hidden" role="status">{status}</span>
  {#snippet footer(close)}
    <button class="btn is-quiet" type="button" aria-disabled={submitting} onclick={close}>{t('cancel')}</button>
    <button
      class="btn is-primary"
      type="submit"
      form={formId}
      aria-disabled={submitting || unchanged || storageLoading}
      aria-describedby={unchanged ? unchangedHintId : storageLoading ? storageHintId : undefined}
    >
      {submitting
        ? t(checkout ? 'orgPlanCheckoutMoving' : 'operatorChanging')
        : t(checkout ? 'orgPlanCheckoutSubmit' : 'operatorChangeSubmit')}
    </button>
  {/snippet}
</Dialog>
