<script lang="ts">
  import type { z } from 'zod';
  import type { organizationContract } from '../../../shared/operations/operator/index.ts';
  import { organizationInfo, organizationPlanChange } from '../../../shared/operations/organization/index.ts';
  import {
    organizationPlanChangeConflictReasons,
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
  import { formatCount, quotaSize } from '../../format.ts';
  import { isUnauthenticated } from '../../login-redirect.ts';
  import { planLabel } from '../../plan-terms.ts';
  import { t } from '../../vocabulary.svelte.ts';
  import Dialog from '../Dialog.svelte';
  import Icon from '../Icon.svelte';

  // 組織の管理者が自分の組織の契約（定額プランと支払いの周期）を変えるダイアログ（organization-plan-change）。
  // 運用者の OrganizationPlanDialog と同じ組み立てで、個別の契約は選べない（運用者に問い合わせる）。
  // 今の契約を選んだ状態で開く。未契約なら、今の人数の上限を満たす最小の定額プランを月払いで選ぶ（50 人を超えるならプロ）。
  // 開いたときの契約（未契約なら null）を expected に添えて送り、開いた後に別の人が変えていればサーバーが 409 で断る。
  // 変えた後の上限（追加容量の口数は残す）と、今の人数と合計が超えるときの注意、ベータの間は無料であることを出す。
  // 添付ファイルと Wiki の合計は重い読み取りなので、プランの節を開いたときではなく、このダイアログを開いたときに読む。
  // 読む間は送らず（超過の注意を見ないまま下げないため）、読めなければ確かめられないことを出す。
  // 結果は onfinish で渡し、プランの節が読み直す。書かれたか分からない失敗（5xx、通信の切れ）は、閉じたときに読み直す
  type Outcome = 'done' | 'state_changed' | 'custom_contract' | 'unavailable' | 'unauthenticated' | 'reload';
  type Contract = z.infer<typeof organizationContract>;
  type Target = {
    contract: Contract | null;
    member_limit: number;
    attachment_quota_bytes: number;
    seats_used: number;
    trial: boolean;
  };
  let { slug, onfinish }: { slug: string; onfinish: (outcome: Outcome) => void } = $props();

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

  $effect(() => {
    if (open || !reloadOnClose) return;
    reloadOnClose = false;
    onfinish('reload');
  });

  function conflictReasonOf(details: unknown): string | undefined {
    if (typeof details !== 'object' || details === null || !('reason' in details)) return undefined;
    const { reason } = details;
    return (organizationPlanChangeConflictReasons as readonly unknown[]).includes(reason) ? String(reason) : undefined;
  }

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

  const isSelfServe = (value: string): value is SelfServePlan => (selfServePlans as readonly string[]).includes(value);

  // 未契約の組織は、今の人数の上限を満たす最小の定額プラン。50 人を超える上限ならプロ（個別は選べない）
  function initialPlan(memberLimit: number): SelfServePlan {
    return selfServePlans.find((value) => PLAN_LIMITS[value].member_limit >= memberLimit) ?? 'pro';
  }

  export function show(current: Target, trigger?: HTMLElement | null): void {
    generation++;
    const mine = generation;
    target = current;
    const { contract } = current;
    if (contract !== null && isSelfServe(contract.plan)) {
      plan = contract.plan;
      interval = contract.billing_interval;
    } else {
      plan = initialPlan(current.member_limit);
      interval = contract?.billing_interval ?? 'monthly';
    }
    reloadOnClose = false;
    submitting = false;
    submitError = null;
    storageUsed = null;
    storageLoading = true;
    storageFailed = false;
    dialog?.show(trigger);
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
  const unchanged = $derived(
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
    try {
      const result = await callOperation(
        organizationPlanChange,
        { plan, billing_interval: interval, expected: target.contract },
        { slug },
      );
      if (mine !== generation) return;
      if (result.ok) {
        open = false;
        onfinish('done');
      } else if (isUnauthenticated(result)) {
        onfinish('unauthenticated');
      } else if (result.status === 409) {
        // 別の人が先に変えた（expected の不一致、同時の書き込み）か、運用者が個別の契約にしていた。どちらも読み直した契約を見てもらう
        open = false;
        onfinish(conflictReasonOf(result.error?.details) === 'custom_contract' ? 'custom_contract' : 'state_changed');
      } else if (result.status === 404 || result.status === 403) {
        // 管理者でなくなった、組織に入れなくなった
        open = false;
        onfinish('unavailable');
      } else if (result.status === 0 || result.status >= 500) {
        // 書けた後に応答だけが失われたこともある。閉じたら読み直す
        submitError = t('orgPlanChangeFailedUnknown');
        reloadOnClose = true;
      } else {
        submitError = t('orgPlanChangeFailed');
      }
    } finally {
      if (mine === generation) submitting = false;
    }
  }

  const status = $derived(submitting ? t('operatorChanging') : '');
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
    <div class="callout is-info"><Icon name="check" /><span>{t('orgPlanBetaFree')}</span></div>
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
        <p class="field-hint">{t('operatorPlanTrialNote')}</p>
      {/if}
      <p class="field-hint">{t('orgPlanChangeHistoryNote', { organization: t('organization') })}</p>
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
      {submitting ? t('operatorChanging') : t('operatorChangeSubmit')}
    </button>
  {/snippet}
</Dialog>
