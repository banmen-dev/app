<script lang="ts">
  import type { OutputOf } from '../../shared/operations/define.ts';
  import type { billingOrganizationSummary } from '../../shared/operations/billing.ts';
  import { formatCount, quotaSize } from '../format.ts';
  import { formatTrialStopDateTime } from '../format-datetime.ts';
  import { billingStateKeys, planLabel, planTermsText } from '../plan-terms.ts';
  import { t } from '../vocabulary.svelte.ts';
  import Icon from './Icon.svelte';

  // 請求画面の「契約と使用量」（design/billing.html の summary）。担当組織の契約、利用の状態、人数と容量の使用量を上限と並べて出す。
  // 使用量は組織全体の合計の2値だけで、内訳やワークスペースの名前は受け取らない（docs/requirements.md の「請求管理者（#1241）」）。
  // 契約の語は組織の管理のプランの節（PlanDetails.svelte）と同じ。個別契約は人数と標準容量も添える（planTermsText）。
  // チーム用の組織は、定額プランと支払いの周期を「プランを変える」で自分で変えられる（onchange。docs/requirements.md の「請求管理者」）。
  // 追加容量と個別の契約は運用者が変えるので、問い合わせの案内を出す（組織の管理のプランの節と同じ）。
  // 請求を始めている間（checkout_enabled）は、ベータの間は無料である案内を出さない（変えるときは Stripe の支払いの画面へ移る）。
  // 解約かお試しの期限切れで止まった組織（repurchase）は、停止中の案内の下に「プランを買い直す」を置き、同じ Checkout のダイアログを開く
  // （支払いが済むと自動で再開する。運用者の停止と、消す予定日のある停止には出さない）。
  // Stripe の顧客が結ばれた組織（portal）は、「支払いを管理する」でカスタマーポータル（支払い方法、請求書と領収書、解約）を開く（onportal。Issue #1903）。
  // サブスクリプションの記録がある組織（subscribed）は、プランの変更もポータルで行うので、「プランを変える」（Checkout）を出さない。
  // ポータルは停止中の組織でも開ける（請求書を見る、解約で止まった後の支払いの確かめ）。送っている間（portalBusy）は押し直せない。
  // 請求のメールの送り先も、引き継いだ担当者がポータルで自分のものに変える（アプリはメールを持たない。Issue #1904）
  type Summary = OutputOf<typeof billingOrganizationSummary>;
  let {
    summary,
    onchange,
    onportal,
    portalBusy = false,
  }: {
    summary: Summary;
    onchange?: (trigger: HTMLElement) => void;
    onportal?: (trigger: HTMLElement) => void;
    portalBusy?: boolean;
  } = $props();

  const contract = $derived(summary.contract);
  const custom = $derived(contract?.plan === 'custom');
  // 停止中は変えられない（サーバーも 403 で断る）
  const changeable = $derived(
    summary.kind === 'team' && !custom && summary.state === 'active' && !summary.subscribed && onchange !== undefined,
  );
  const portalShown = $derived(summary.portal && onportal !== undefined);
  const repurchasable = $derived(summary.repurchase && summary.state === 'suspended' && onchange !== undefined);
  const extras = $derived(
    contract === null
      ? []
      : [
          { size: 10, units: contract.extra_10gb_units },
          { size: 50, units: contract.extra_50gb_units },
        ].filter((extra) => extra.units > 0),
  );
  // お試しの期限は、組織の管理の画面のお試しの節（TrialSetting.svelte）と同じく、止まる日時を出し、期限（UTC の日付）が
  // 今日（UTC）より前なら期限を過ぎた印を添える（運用者の一覧の trial_expired と同じ比べ方だが、今日はブラウザの時計で決める。
  // 応答に項目を足すと応答の鍵の集合を固定したテストを変えるため。期限切れで止まった組織も、
  // 再開するまで trial_ends_on が残る）。契約を付けるとお試しは終わる（期限を空にする）ので、契約のある組織には出さない
  const showTrial = $derived(summary.trial_ends_on !== null && contract === null);
  const trialExpired = $derived(
    summary.trial_ends_on !== null && summary.trial_ends_on < new Date().toISOString().slice(0, 10),
  );
  function limitText(bytes: number): string {
    const quota = quotaSize(bytes);
    return t(quota.unit === 'gb' ? 'operatorQuotaSize' : 'operatorQuotaSizeMb', { size: quota.size });
  }
  // 使った量は、上限の直前を上限と同じ値に丸めて満杯と見間違えないよう、容量の節（StorageSetting.svelte）と同じく小数1桁で切り捨てる。
  // 単位は2の冪なので、掛けてから割っても割ってから掛けても値は同じ（整数の掛け算を先にして、読み手が誤差を気にせずに済むようにした）
  function usedText(bytes: number): string {
    if (bytes < 1024 ** 2) return t('storageByteSize', { size: formatCount(bytes) });
    const unit = bytes >= 1024 ** 3 ? 1024 ** 3 : 1024 ** 2;
    return t(unit === 1024 ** 3 ? 'operatorQuotaSize' : 'operatorQuotaSizeMb', {
      size: formatCount(Math.floor((bytes * 10) / unit) / 10),
    });
  }
</script>

<!-- 読み直しが成功したら、画面がこの表へフォーカスを移す（+page.svelte の retrySummary） -->
<dl class="props" id="billing-summary-body" tabindex="-1">
  <div>
    <dt>{t('billingStateLabel')}</dt>
    <dd>
      <span class="chip" class:is-warn={summary.state !== 'active'}>{t(billingStateKeys[summary.state])}</span>
      {#if summary.purge_on !== null && summary.purge_due}<span class="chip is-danger is-name">
          <Icon name="alert" />{t('billingPurgeDue', { date: summary.purge_on })}
        </span>
      {:else if summary.purge_on !== null}<span class="props-note">
          {t('billingPurgeOn', { date: summary.purge_on })}
        </span>{/if}
    </dd>
  </div>
  {#if showTrial && summary.trial_ends_on !== null}
    <div>
      <dt>{t('billingTrialLabel')}</dt>
      <dd>
        <span class="mono">{t('orgTrialEndsOn', { datetime: formatTrialStopDateTime(summary.trial_ends_on) })}</span>
        {#if trialExpired}<span class="chip is-danger is-name"><Icon name="alert" />{t('trialExpired')}</span>{/if}
      </dd>
    </div>
  {/if}
  <div>
    <dt>{t('orgPlanTermsLabel')}</dt>
    <dd>
      {#if contract === null && summary.kind === 'team'}<span class="chip">{t('operatorPlanNone')}</span>
      {:else if contract !== null}{planTermsText(contract, t)}
      {:else}{planLabel({ kind: summary.kind, contract }, t)}{/if}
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
    <dt>{t('billingUsageSeatsLabel')}</dt>
    <dd class="mono">
      {t('billingUsageSeats', {
        used: formatCount(summary.usage.seats_used),
        limit: formatCount(summary.member_limit),
      })}
    </dd>
  </div>
  <div>
    <dt>{t('billingUsageStorageLabel')}</dt>
    <dd class="mono">
      {t('billingUsageStorage', {
        used: usedText(summary.usage.attachment_used_bytes),
        quota: limitText(summary.attachment_quota_bytes),
      })}
    </dd>
  </div>
</dl>
{#if summary.kind === 'personal'}<p class="props-note">
    {t('orgPlanPersonalNote', { organization: t('organization') })}
  </p>
{:else if contract === null}<p class="props-note">{t('orgPlanNoneNote')}</p>{/if}
<p class="props-note">{t('billingUsageNote', { organization: t('organization') })}</p>
{#if changeable}
  {#if !summary.checkout_enabled}<p class="props-note">{t('orgPlanBetaFree')}</p>{/if}
  <div class="form-actions">
    <button class="btn" type="button" onclick={(event) => onchange?.(event.currentTarget)}>
      {t('orgPlanChangeAction')}
    </button>
  </div>
{/if}
{#if portalShown}
  {#if summary.subscribed}<p class="props-note">{t('billingPortalPlanNote')}</p>{/if}
  <div class="form-actions">
    <button
      class="btn"
      type="button"
      aria-disabled={portalBusy}
      aria-busy={portalBusy}
      aria-describedby="billing-portal-note"
      onclick={(event) => {
        if (!portalBusy) onportal?.(event.currentTarget);
      }}
    >
      {t('billingPortalAction')}
    </button>
  </div>
  <p class="props-note" id="billing-portal-note">{t('billingPortalNote')}</p>
  <p class="props-note">{t('billingPortalEmailNote')}</p>
{/if}
<div class="callout is-info">
  <Icon name="mail" /><span>
    {t(
      summary.kind === 'personal'
        ? 'orgPlanContactPersonal'
        : custom
          ? 'orgPlanContactCustom'
          : summary.state === 'active'
            ? 'orgPlanContactExtra'
            : 'orgPlanContact',
    )}
  </span>
</div>
{#if repurchasable}
  <div class="form-actions">
    <button
      class="btn"
      type="button"
      aria-describedby="billing-repurchase-note"
      onclick={(event) => onchange?.(event.currentTarget)}
    >
      {t('billingRepurchaseAction')}
    </button>
  </div>
  <p class="props-note" id="billing-repurchase-note">
    {t('billingRepurchaseNote', { organization: t('organization') })}
  </p>
{/if}
