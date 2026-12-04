<script lang="ts">
  import type { OutputOf } from '../../../shared/operations/define.ts';
  import type { organizationInfo } from '../../../shared/operations/organization/index.ts';
  import { formatCount, quotaSize } from '../../format.ts';
  import { planLabel } from '../../plan-terms.ts';
  import { t } from '../../vocabulary.svelte.ts';
  import Icon from '../Icon.svelte';

  // プランの節の中身（PlanSetting.svelte が読んだ plan を出す）。
  // チーム用の組織の管理者は、定額プランと支払いの周期を「プランを変える」で自分で変えられる（onchange。docs/requirements.md の「組織と運用者」）。
  // 追加容量と、個別の契約は運用者が変えるので、問い合わせの案内を出す。自分用はプランが固定なので、容量を足す案内だけにする。
  // 請求を始めている間（checkout_enabled）は、ベータの間は無料である案内を出さない（変えるときは Stripe の支払いの画面へ移る）。
  // サブスクリプションの記録がある組織（subscribed）は、プランの変更を Stripe のカスタマーポータルで行う（Issue #1903）。
  // 組織の管理者に開けるとき（portal）は同じ「プランを変える」でポータルへ移り（PlanSetting が分ける）、開けないときはボタンを出さず、請求管理者に頼む案内を出す。
  // ポータルへ送っている間（busy）は押し直せない
  type Plan = NonNullable<OutputOf<typeof organizationInfo>['plan']>;
  let {
    plan,
    kind,
    onchange,
    busy = false,
  }: {
    plan: Plan;
    kind: 'team' | 'personal';
    onchange?: (trigger: HTMLElement) => void;
    busy?: boolean;
  } = $props();

  const contract = $derived(plan.contract);
  const custom = $derived(contract?.plan === 'custom');
  const askBillingAdmin = $derived(kind === 'team' && !custom && plan.subscribed && !plan.portal);
  const changeable = $derived(kind === 'team' && !custom && !askBillingAdmin && onchange !== undefined);
  const extras = $derived(
    contract === null
      ? []
      : [
          { size: 10, units: contract.extra_10gb_units },
          { size: 50, units: contract.extra_50gb_units },
        ].filter((extra) => extra.units > 0),
  );
  function sizeText(bytes: number): string {
    const quota = quotaSize(bytes);
    return t(quota.unit === 'gb' ? 'operatorQuotaSize' : 'operatorQuotaSizeMb', { size: quota.size });
  }
</script>

<dl class="props">
  <div>
    <dt>{t('orgPlanTermsLabel')}</dt>
    <dd>
      {#if contract === null && kind === 'team'}<span class="chip">{t('operatorPlanNone')}</span>
      {:else}{planLabel({ kind, contract }, t)}{/if}
    </dd>
  </div>
  {#if contract !== null}
    <div>
      <dt>{t('orgPlanExtraLabel')}</dt>
      <dd>
        {#if extras.length === 0}{t('orgPlanExtraNone')}
        {:else}{extras
            .map((extra) => t('orgPlanExtraUnits', { size: extra.size, units: formatCount(extra.units) }))
            .join('、')}{/if}
      </dd>
    </div>
  {/if}
  <div>
    <dt>{t('orgPlanMemberLimitLabel')}</dt>
    <dd>{t('orgPlanMemberLimit', { count: formatCount(plan.member_limit) })}</dd>
  </div>
  <div>
    <dt>{t('orgPlanQuotaLabel')}</dt>
    <dd>{sizeText(plan.attachment_quota_bytes)}</dd>
  </div>
</dl>
{#if kind === 'personal'}<p class="props-note">{t('orgPlanPersonalNote', { organization: t('organization') })}</p>
{:else if contract === null}<p class="props-note">{t('orgPlanNoneNote')}</p>{/if}
{#if changeable}
  {#if !plan.checkout_enabled}<p class="props-note">{t('orgPlanBetaFree')}</p>{/if}
  <div class="form-actions">
    <button
      class="btn"
      type="button"
      aria-disabled={busy}
      aria-busy={busy}
      onclick={(event) => {
        if (!busy) onchange?.(event.currentTarget);
      }}
    >
      {t('orgPlanChangeAction')}
    </button>
  </div>
{:else if askBillingAdmin}<p class="props-note">{t('orgPlanAskBillingAdmin')}</p>{/if}
<div class="callout is-info">
  <Icon name="mail" /><span>
    {t(kind === 'personal' ? 'orgPlanContactPersonal' : custom ? 'orgPlanContactCustom' : 'orgPlanContactExtra')}
  </span>
</div>
