<script lang="ts">
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { onMount } from 'svelte';
  import Gate from '../../lib/components/Gate.svelte';
  import GateSheet from '../../lib/components/GateSheet.svelte';
  import LogoutButton from '../../lib/components/LogoutButton.svelte';
  import { callOperation } from '../../lib/api.ts';
  import Icon from '../../lib/components/Icon.svelte';
  import { revisedDocuments } from '../../lib/consent-revision.ts';
  import { formatDateTime } from '../../lib/format-datetime.ts';
  import { PRIVACY_VERSION, TERMS_VERSION } from '../../lib/legal/versions.ts';
  import { isUnauthenticated, loginUrl } from '../../lib/login-redirect.ts';
  import { t } from '../../lib/vocabulary.svelte.ts';
  import type { OutputOf } from '../../shared/operations/define.ts';
  import { consentRecord, consentStatus } from '../../shared/operations/session/consent.ts';
  import { safeReturnTo } from '../../shared/return-to.ts';

  let status = $state<OutputOf<typeof consentStatus>>();
  let checked = $state(false);
  let busy = $state(false);
  let error = $state<'load' | 'record' | 'updated' | undefined>();
  const returnTo = $derived(safeReturnTo(page.url.searchParams.get('return_to')));
  // 前の同意と版が違う文書。初めて同意する人と、今の版に同意済みの人では空（案内を出さない）
  const revised = $derived(status === undefined ? [] : revisedDocuments(status));
  const revisedHeading = $derived(
    revised.length === 2
      ? 'consentRevisedBoth'
      : revised[0]?.kind === 'terms'
        ? 'consentRevisedTerms'
        : 'consentRevisedPrivacy',
  );

  // 同意する2つの文書のリンク（新しいタブで開く）
  function legalDocuments(termsVersion: string, privacyVersion: string) {
    return [
      { href: resolve('/terms'), title: t('termsTitle'), version: termsVersion },
      { href: resolve('/privacy'), title: t('privacyTitle'), version: privacyVersion },
    ];
  }

  async function loadStatus() {
    const result = await callOperation(consentStatus, {});
    if (isUnauthenticated(result)) {
      location.replace(loginUrl(page.url));
      return result;
    }
    if (result.ok) {
      status = result.data;
    } else {
      error = 'load';
    }
    return result;
  }

  async function submit(): Promise<void> {
    if (busy || !checked || status === undefined) return;
    busy = true;
    error = undefined;
    const result = await callOperation(consentRecord, {
      terms_version: status.terms_version,
      privacy_version: status.privacy_version,
    });
    if (result.ok) {
      location.replace(returnTo);
      return;
    }
    if (isUnauthenticated(result)) {
      location.replace(loginUrl(page.url));
      return;
    }
    if (result.status === 409) {
      checked = false;
      const reloaded = await loadStatus();
      // 読み直せなければ、古い版のフォームを残さず、読み込み失敗の画面（もう一度試す）に入れる
      if (!reloaded.ok) status = undefined;
      // 別のタブで同意済みなら、読み直した画面が同意済みを出すので、更新の知らせは添えない
      else if (!reloaded.data.current) error = 'updated';
    } else {
      error = 'record';
    }
    busy = false;
  }

  async function retryLoad(): Promise<void> {
    if (busy) return;
    busy = true;
    // 読み直している間も、押したボタンとログアウトを残す（外すとフォーカスが失われ、出口も消える）。成功したときだけ警告を消す
    const result = await loadStatus();
    if (result.ok) error = undefined;
    busy = false;
  }

  onMount(loadStatus);
</script>

<svelte:head>
  <title>{t('pageTitle', { page: t('consentTitle'), app: t('appName') })}</title>
</svelte:head>

<Gate>
  <GateSheet brand title={t('consentTitle')}>
    {#if error}
      <div class="callout is-warn" role="alert">
        <Icon name="alert" /><span>
          {error === 'load'
            ? t('consentLoadFailed')
            : error === 'record'
              ? t('consentRecordFailed')
              : t('consentUpdated')}
        </span>
      </div>
    {/if}
    {#if status === undefined}
      {#if error === 'load'}
        <div class="form-actions">
          <button class="btn is-sm" type="button" aria-disabled={busy} onclick={retryLoad}>{t('retry')}</button>
          <LogoutButton />
          <span class="field-hint" role="status">{busy ? t('retrying') : ''}</span>
        </div>
      {:else}
        <!-- 読み込み中は、読み込んだ後の未同意のフォームを、この画面が持つ今の版で見えないまま置いて高さを取り、
             読み込みの文をその上端に重ねる。縦中央の紙が読み込み後に伸びて、ロゴと見出しが動かないようにする -->
        <div class="gate-pending">
          <p role="status">{t('loading')}</p>
          <div class="gate-pending-body" aria-hidden="true" inert>
            {@render consentForm(TERMS_VERSION, PRIVACY_VERSION)}
          </div>
        </div>
      {/if}
    {:else if status.current}
      <p>{t('consentCurrent')}</p>
      {#if status.latest}<p class="panel-note">
          {t('consentRecordedAt')} <span class="mono">{formatDateTime(status.latest.consented_at)}</span>
        </p>{/if}
      <div class="form-actions">
        <button class="btn is-primary" type="button" onclick={() => location.replace(returnTo)}>
          {t('consentContinue')}
        </button>
        <LogoutButton />
      </div>
    {:else}
      {#if revised.length > 0}
        <div class="callout is-info">
          <Icon name="file" /><span>
            <b>{t(revisedHeading)}</b>
            {#each revised as doc (doc.kind)}
              {@const title = t(doc.kind === 'terms' ? 'termsTitle' : 'privacyTitle')}
              <br />{title}
              <span class="mono keep-together">{t('legalRevised', { date: doc.version })}</span>
            {/each}
          </span>
        </div>
      {/if}
      {@render consentForm(status.terms_version, status.privacy_version)}
    {/if}
  </GateSheet>
</Gate>

<!-- 未同意のフォーム。読み込み中の高さを取る見えない骨組みと、読み込んだ後の本物で同じ組みを使う（ずれると紙が動く） -->
{#snippet consentForm(termsVersion: string, privacyVersion: string)}
  <p>{t('consentLead', { app: t('appName') })}</p>
  <div class="choice-list">
    {#each legalDocuments(termsVersion, privacyVersion) as doc (doc.href)}
      <!-- 新しいタブで開くリンク。行末の印（external のアイコン。外へ出る矢印）で、文字を読まなくても別の画面が開くと分かるようにする -->
      <a class="choice" href={doc.href} target="_blank" rel="noopener noreferrer">
        <div>
          <b>{doc.title}</b><span class="mono">{t('consentVersion', { version: doc.version })}</span>
        </div>
        <Icon name="external" />
        <span class="visually-hidden"> {t('markdownNewTab')}</span>
      </a>
    {/each}
  </div>
  <label class="choice is-static is-consent">
    <input type="checkbox" bind:checked disabled={busy} />
    <span>{t('consentCheckLabel')}</span>
  </label>
  <div class="form-actions">
    <button
      class="btn is-primary"
      type="button"
      aria-disabled={!checked || busy}
      aria-describedby={checked ? undefined : 'consent-submit-hint'}
      onclick={submit}
    >
      {busy ? t('consentSubmitting') : t('consentSubmit')}
    </button>
    <LogoutButton />
  </div>
  <span class="field-hint is-reserved" id="consent-submit-hint" aria-hidden={checked}>{t('consentSubmitHint')}</span>
{/snippet}
