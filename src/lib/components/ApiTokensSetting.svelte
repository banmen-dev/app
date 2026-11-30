<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { page } from '$app/state';
  import type { OutputOf } from '../../shared/operations/define.ts';
  import { credentialsRevokeAll, tokenCreate, tokenList, tokenRevoke } from '../../shared/operations/session/index.ts';
  import { API_TOKEN_NAME_MAX_LENGTH } from '../../shared/operations/session/token.ts';
  import {
    API_TOKEN_LIMIT_REASON,
    API_TOKEN_MAX_ACTIVE,
    API_TOKEN_MAX_LIFETIME_DAYS,
    API_TOKEN_REAUTH_MINUTES,
    type ApiTokenScope,
  } from '../../shared/api-token.ts';
  import { safeReturnTo } from '../../shared/return-to.ts';
  import { callOperation, type ApiResult } from '../api.ts';
  import { formatDateTime } from '../format-datetime.ts';
  import { formatLocalDate } from '../format.ts';
  import { consentUrl, isTermsRequired, isUnauthenticated, loginUrl } from '../login-redirect.ts';
  import { showToast } from '../toast.svelte.ts';
  import { t } from '../vocabulary.svelte.ts';
  import ConfirmDialog from './ConfirmDialog.svelte';
  import Dialog from './Dialog.svelte';
  import EmptyState from './EmptyState.svelte';
  import Icon from './Icon.svelte';
  import Section from './Section.svelte';

  // マイプロフィールの画面の「API トークン」の節（見本は design/me.html）。CLI や MCP に渡す鍵を、自分で発行して取り消す。
  // - 発行: 名前、範囲（読み取り／書き込み）、有効日数（1〜90、既定 90）。通ったら、生の値をダイアログに出す。
  //   値は応答の本文にだけあり、ダイアログを閉じると画面からも消える（再び出す手段は無い）。Esc と背景では閉じず
  //   （うっかり閉じて値を失わないため）、「閉じる」と × だけで閉じる。開いた直後は値の欄でなく、
  //   「二度と見られません」の知らせへフォーカスを移す（先に読み上げる）。
  //   有効なトークンが上限（API_TOKEN_MAX_ACTIVE）に達していたら 409 が返り、取り消しを促す
  // - 一覧: 名前、範囲、期限、最後に使った日。値は出さない。各行の「取り消す」は確認のダイアログを経る（元に戻せない）。
  //   取り消せて一覧も読み直せたら、フォーカスを次の操作へ移す（押した行が消えるため）。失敗したら、押したボタンに残す。
  //   取消の 404 は、ほかで取り消されたか期限が来て消えた行なので、取り消された扱いにして読み直す
  // - 発行できないとき: 発行の欄を再認証の案内に替える。発行中に reauth_required を受けたときも同じ案内に替え、
  //   本文を aria-describedby で結んだ「ログインし直す」へフォーカスを移す。取り消した後と発行直後のダイアログを閉じた後は、
  //   allowedToCreate が true なら nameInput、false なら reauthLink にフォーカスを戻す
  // - 一覧が読めなければ、この節にだけ失敗と「もう一度試す」を出す（画面のほかの節は生かす）。読み直せたら節の題へフォーカスを移す。
  //   読み直しの失敗は、今の一覧を残して知らせる
  // - 節の末尾の「ほかの端末とトークンを締め出す」（危険な操作。見本は design/me.html）は、確認のダイアログを経て、今のセッションと
  //   同時刻以前のほかのセッションと、取り消していないすべてのトークンを無効にする。今の画面は使い続けられる（移動しない）。
  //   できたら、消した数と取り消した数をトーストで知らせ、一覧を読み直す（空になる）。失敗したら知らせて、一覧も読み直す。
  //   ただし 401 はログインの画面へ、403 の terms_required は同意の画面へ、知らせずに移す（#770）
  // 操作は1件ずつ送り、送っている間はどの操作も aria-disabled にして押しても無視する
  type Token = OutputOf<typeof tokenList>['tokens'][number];
  type FieldName = 'name' | 'lifetime';
  type RetryState = 'idle' | 'retrying' | 'failed';
  // stale は、待つ間に新しい読み込みが始まったので、この応答を捨てたこと
  type ReloadOutcome = 'ok' | 'failed' | 'stale';

  // initial は画面の load が読んだ一覧。読めなかったときは null
  let {
    initial,
    canCreate,
    loginProvider,
    slug,
  }: {
    initial: Token[] | null;
    canCreate: boolean;
    loginProvider: string | null;
    slug: string;
  } = $props();

  let allowedToCreate = $state(untrack(() => canCreate));
  const returnTo = $derived(safeReturnTo(`/${slug}/me`));
  // me が読めない場合は手段を推測せず、ログインの画面で選んでもらう。
  const reauthUrl = $derived(
    loginProvider === 'github' || loginProvider === 'google'
      ? `/api/auth/${loginProvider}/start?return_to=${encodeURIComponent(returnTo)}`
      : loginUrl({ pathname: returnTo, search: '' }),
  );
  let reauthLink = $state<HTMLAnchorElement>();

  const ids = $props.id();
  // 節の見出し（h2）の id。Section が見出しと節を結ぶ。読み直せた後にここへフォーカスを移す
  const sectionId = 'api-tokens';
  const nameId = `${ids}-name`;
  const reauthHintId = `${ids}-reauth-hint`;
  const revokeAllHintId = `${ids}-revoke-all-hint`;
  const nameHintId = `${ids}-name-hint`;
  const nameErrorId = `${ids}-name-error`;
  const scopeLabelId = `${ids}-scope-label`;
  const scopeHintId = `${ids}-scope-hint`;
  const lifetimeId = `${ids}-lifetime`;
  const lifetimeHintId = `${ids}-lifetime-hint`;
  const lifetimeErrorId = `${ids}-lifetime-error`;

  let tokens = $state<Token[] | null>(untrack(() => initial));
  // 一覧を読み直せなかった（今の一覧は残す）
  let refreshFailed = $state(false);
  let retry = $state<RetryState>('idle');
  // 古い応答を捨てるための番号。一覧を読むたびと、画面の load が替わったときに進める（リアクティブにしない）
  let loadSeq = 0;
  $effect.pre(() => {
    const next = initial;
    const nextCanCreate = canCreate;
    untrack(() => {
      tokens = next;
      allowedToCreate = nextCanCreate;
      refreshFailed = false;
      retry = 'idle';
      loadSeq++;
    });
  });

  let name = $state('');
  let scope = $state<ApiTokenScope>('read');
  let lifetime = $state<number | null>(API_TOKEN_MAX_LIFETIME_DAYS);
  let fieldError = $state<{ field: FieldName | 'form'; text: string } | null>(null);
  let busy = $state<'create' | 'revoke' | null>(null);
  // 読み上げの領域に入れる文（発行中、取消中、読み直せた）
  let status = $state('');

  let nameInput = $state<HTMLInputElement>();
  let lifetimeInput = $state<HTMLInputElement>();
  let formError = $state<HTMLElement>();

  // 発行した直後だけ持つ生の値。ダイアログを閉じると捨てる
  let issued = $state<{ name: string; token: string; expiresAt: string } | null>(null);
  let issuedDialog = $state<ReturnType<typeof Dialog>>();
  let issuedOpen = $state(false);
  let issuedLead = $state<HTMLElement>();
  let valueInput = $state<HTMLInputElement>();

  let revokeDialog = $state<ReturnType<typeof ConfirmDialog>>();
  let revokeTarget = $state<Token | null>(null);
  let revokeAllDialog = $state<ReturnType<typeof ConfirmDialog>>();

  function toLogin(): void {
    window.location.assign(loginUrl(page.url));
  }

  async function reload(): Promise<ReloadOutcome> {
    const mine = ++loadSeq;
    const result = await callOperation(tokenList, {});
    if (mine !== loadSeq) return 'stale';
    if (!result.ok && isUnauthenticated(result)) {
      toLogin();
      return 'failed';
    }
    if (!result.ok) {
      if (tokens !== null) refreshFailed = true;
      return 'failed';
    }
    tokens = result.data.tokens;
    allowedToCreate = result.data.can_create;
    // 発行の欄が消えるとき、前の失敗（上限の 409 など）の囲みも消す。フォームが戻ったときに古い失敗を出さない
    if (!allowedToCreate) fieldError = null;
    refreshFailed = false;
    return 'ok';
  }

  async function retryLoad(): Promise<void> {
    if (retry === 'retrying') return;
    retry = 'retrying';
    const outcome = await reload();
    // 捨てた応答は失敗ではない。新しい読み込みが、この節の表示を決める
    retry = outcome === 'failed' ? 'failed' : 'idle';
    if (outcome !== 'ok') return;
    // 押したボタンが消えるので、節の題へフォーカスを移し、読めたことを読み上げに伝える
    status = t('apiTokenLoaded');
    await tick();
    // 見出しは Tab の順に入れず、プログラムからだけフォーカスを置く
    const heading = document.getElementById(sectionId);
    heading?.setAttribute('tabindex', '-1');
    heading?.focus();
  }

  // 入力欄の誤り。送る前に画面で見つけて、その欄へフォーカスを移す（API は同じ範囲で 400 を返す）
  function problem(): { field: FieldName; text: string } | null {
    const trimmed = name.trim();
    if (trimmed.length === 0) return { field: 'name', text: t('apiTokenNameRequired') };
    // API と DB は文字数（コードポイント）で数える。length は UTF-16 の単位なので、絵文字が多い名前を誤って断る
    if ([...trimmed].length > API_TOKEN_NAME_MAX_LENGTH) {
      return { field: 'name', text: t('apiTokenNameTooLong', { max: String(API_TOKEN_NAME_MAX_LENGTH) }) };
    }
    if (lifetime === null || !Number.isInteger(lifetime) || lifetime < 1 || lifetime > API_TOKEN_MAX_LIFETIME_DAYS) {
      return { field: 'lifetime', text: t('apiTokenLifetimeInvalid', { max: String(API_TOKEN_MAX_LIFETIME_DAYS) }) };
    }
    return null;
  }

  // 発行の上限に達した 409（details.reason が limit）
  function isLimitReached(result: Exclude<ApiResult<unknown>, { ok: true }>): boolean {
    const details = result.error?.details;
    return (
      result.status === 409 &&
      result.error?.code === 'conflict' &&
      typeof details === 'object' &&
      details !== null &&
      'reason' in details &&
      details.reason === API_TOKEN_LIMIT_REASON
    );
  }

  async function create(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (busy !== null || !allowedToCreate) return;
    const found = problem();
    if (found !== null) {
      fieldError = found;
      (found.field === 'name' ? nameInput : lifetimeInput)?.focus();
      return;
    }
    fieldError = null;
    busy = 'create';
    status = t('apiTokenCreating');
    try {
      const result = await callOperation(tokenCreate, {
        name: name.trim(),
        scope,
        // 90日は省略と同じ。API の既定に任せず、画面に見えている値をそのまま送る
        lifetime_days: lifetime ?? API_TOKEN_MAX_LIFETIME_DAYS,
      });
      if (result.ok) {
        issued = { name: result.data.name, token: result.data.token, expiresAt: result.data.expires_at };
        name = '';
        scope = 'read';
        lifetime = API_TOKEN_MAX_LIFETIME_DAYS;
        status = '';
        // 開いたら、値の欄でなく本文へフォーカスを移す。「二度と見られません」まで続けて読めるように
        issuedDialog?.show(allowedToCreate ? nameInput : reauthLink);
        await tick();
        issuedLead?.focus();
        void reload();
        return;
      }
      if (isUnauthenticated(result)) {
        toLogin();
        return;
      }
      if (result.status === 403 && result.error?.code === 'reauth_required') {
        // 入力中に猶予を過ぎた。消える送信ボタンから、次の操作へフォーカスを移す。
        loadSeq++;
        allowedToCreate = false;
        await tick();
        reauthLink?.focus();
        return;
      }
      // 400 は画面の検査を通った後なので、理由を決めつけず、ほかの失敗と同じ文にする。
      // 応答が届かなかっただけで、サーバーでは作れていることがあるので、一覧は読み直す
      const text = isLimitReached(result)
        ? t('apiTokenLimitReached', { max: String(API_TOKEN_MAX_ACTIVE) })
        : t('apiTokenCreateFailed');
      fieldError = { field: 'form', text };
      void reload();
      await tick();
      formError?.focus();
    } finally {
      busy = null;
      status = '';
    }
  }

  // ダイアログを閉じたら、生の値を捨てる。開いている間の reload で発行の欄が消えても、今の戻り先へ移す。
  $effect(() => {
    if (issuedOpen || issued === null) return;
    issued = null;
    void tick().then(() => {
      if (allowedToCreate) nameInput?.focus();
      else reauthLink?.focus();
    });
  });

  // 閉じた後の reload で発行できなくなると、フォーカスのあった発行の欄が消えて body に落ちる。
  // 発行できる状態から変わった瞬間にだけ、失われたフォーカスを案内のリンクへ移す（初めの描画では動かさない）
  // 移すのは、フォームの中にフォーカスがあったときだけ。DOM が替わる前に覚える（読み直しや組織の移動では動かさない）
  let formElement = $state<HTMLFormElement>();
  let focusWasInForm = false;
  $effect.pre(() => {
    void allowedToCreate;
    untrack(() => {
      focusWasInForm = formElement?.contains(document.activeElement) ?? false;
    });
  });
  let wasAllowedToCreate = untrack(() => allowedToCreate);
  $effect(() => {
    const allowed = allowedToCreate;
    const lostFocus = wasAllowedToCreate && !allowed && focusWasInForm;
    wasAllowedToCreate = allowed;
    if (!lostFocus) return;
    focusWasInForm = false;
    void tick().then(() => reauthLink?.focus());
  });

  async function copy(): Promise<void> {
    if (issued === null) return;
    try {
      await navigator.clipboard.writeText(issued.token);
      showToast(t('apiTokenCopied'), 'check');
    } catch {
      valueInput?.select();
      showToast(t('apiTokenCopyFailed'), 'alert');
    }
  }

  async function revoke(token: Token, trigger: HTMLElement): Promise<void> {
    if (busy !== null) return;
    revokeTarget = token;
    if (!((await revokeDialog?.ask(trigger)) ?? false)) return;
    busy = 'revoke';
    status = t('apiTokenRevoking');
    let rowGone: boolean;
    try {
      const result = await callOperation(tokenRevoke, { id: token.id });
      if (!result.ok && isUnauthenticated(result)) {
        toLogin();
        return;
      }
      // 404 は、ほかで取り消したか期限が来て消えた行。取り消された扱いにして、読み直して行を消す
      const revoked = result.ok || result.status === 404;
      if (revoked) showToast(t('apiTokenRevoked', { name: token.name }), 'check');
      else showToast(t('apiTokenRevokeFailed'), 'alert');
      // 上限の知らせは「取り消してください」と促すので、取り消せたら消す（発行の入力の誤りは、その欄を直すまで残す）
      if (revoked && fieldError?.field === 'form') fieldError = null;
      // 取り消せなかったときも、行の今の状態に合わせるために読み直す
      const reloaded = (await reload()) === 'ok';
      rowGone = revoked && reloaded;
    } finally {
      busy = null;
      status = '';
    }
    // 押した行が一覧から消えたときだけ、発行の欄へフォーカスを移す。残ったときは、確認のダイアログが戻した押したボタンのまま
    if (!rowGone) return;
    await tick();
    if (allowedToCreate) nameInput?.focus();
    else reauthLink?.focus();
  }

  // 今のセッションと同時刻以前のほかのセッションと、すべてのトークンを無効にする。今の画面は使い続けられるので、成功しても移動しない。
  // 押したボタンは残るので、確認のダイアログが戻したフォーカスのままにする。失敗しても、一覧は今の状態に合わせて読み直す
  async function revokeAll(trigger: HTMLElement): Promise<void> {
    if (busy !== null) return;
    if (!((await revokeAllDialog?.ask(trigger)) ?? false)) return;
    busy = 'revoke';
    status = t('apiTokenRevokingAll');
    try {
      const result = await callOperation(credentialsRevokeAll, {});
      if (!result.ok && isUnauthenticated(result)) {
        toLogin();
        return;
      }
      // 開いた後に規約の版が上がると、全失効も 403 の terms_required で断られる（同意の門の例外にしない。#770）。
      // 同意の画面へ移し、同意したらこの画面へ戻す。戻った後に全失効を自動で実行しない（もう一度押してもらう）
      if (isTermsRequired(result)) {
        window.location.assign(consentUrl(page.url));
        return;
      }
      if (result.ok) {
        showToast(
          t('apiTokenRevokedAll', {
            sessions: String(result.data.revoked_sessions),
            tokens: String(result.data.revoked_tokens),
          }),
          'check',
        );
        // 上限の知らせは「取り消してください」と促すので、全部取り消せたら消す
        if (fieldError?.field === 'form') fieldError = null;
      } else {
        showToast(t('apiTokenRevokeAllFailed'), 'alert');
      }
      await reload();
    } finally {
      busy = null;
      status = '';
    }
  }

  const scopeLabel = (value: ApiTokenScope): string => t(value === 'read' ? 'apiTokenScopeRead' : 'apiTokenScopeWrite');
  const describedBy = (...ids: (string | null)[]): string => ids.filter((id) => id !== null).join(' ');
</script>

{#snippet retryActions()}
  <button
    class="btn is-sm"
    type="button"
    aria-label={t('retrySection', { section: t('apiTokenTitle') })}
    aria-disabled={retry === 'retrying'}
    onclick={retryLoad}
  >
    {t('retry')}
  </button>
  <span class="field-hint" role="status">
    {retry === 'retrying' ? t('retrying') : retry === 'failed' ? t('retryFailed') : ''}
  </span>
{/snippet}

<!-- 5列の表を持つので、.setting（見出しの列 260px）には入れず、Section で全幅に出す -->
<Section id={sectionId} title={t('apiTokenTitle')}>
  <p class="action-note">{t('apiTokenDesc')}</p>
  {#if !allowedToCreate}
    <div class="callout is-info">
      <Icon name="lock" />
      <span id={reauthHintId}>{t('apiTokenReauthRequired', { minutes: String(API_TOKEN_REAUTH_MINUTES) })}</span>
      <div class="callout-actions">
        <!-- ログイン開始は Worker の GET。画面の経路として解決せず、直接開く（ログイン画面と同じ）。 -->
        <!-- eslint-disable svelte/no-navigation-without-resolve -->
        <a
          class="btn is-primary"
          href={reauthUrl}
          aria-describedby={reauthHintId}
          data-sveltekit-reload
          bind:this={reauthLink}
        >
          {t('apiTokenReauth')}
        </a>
        <!-- eslint-enable svelte/no-navigation-without-resolve -->
      </div>
    </div>
  {:else}
    <form class="form" aria-label={t('apiTokenFormLabel')} onsubmit={create} novalidate bind:this={formElement}>
      <div class="form-row is-start">
        <div class="field" class:is-invalid={fieldError?.field === 'name'}>
          <label class="field-label" for={nameId}>{t('apiTokenNameLabel')}</label>
          <input
            class="input"
            id={nameId}
            bind:this={nameInput}
            bind:value={name}
            autocomplete="off"
            readonly={busy === 'create'}
            aria-invalid={fieldError?.field === 'name'}
            aria-describedby={describedBy(nameHintId, fieldError?.field === 'name' ? nameErrorId : null)}
            oninput={() => (fieldError = fieldError?.field === 'name' ? null : fieldError)}
          />
          <span class="field-hint" id={nameHintId}>
            {t('apiTokenNameHint', { max: String(API_TOKEN_NAME_MAX_LENGTH) })}
          </span>
          {#if fieldError?.field === 'name'}
            <span class="field-error" id={nameErrorId} role="alert"><Icon name="alert" />{fieldError.text}</span>
          {/if}
        </div>
        <div class="field">
          <span class="field-label" id={scopeLabelId}>{t('apiTokenScopeLabel')}</span>
          <!-- 送っている間は disabled でなく aria-disabled にして、押しても選びを変えない（フォーカスを失わせないため） -->
          <div class="segmented" role="radiogroup" aria-labelledby={scopeLabelId} aria-describedby={scopeHintId}>
            <label>
              <input
                type="radio"
                name={`${ids}-scope`}
                value="read"
                bind:group={scope}
                aria-disabled={busy === 'create'}
                onclick={(event) => busy === 'create' && event.preventDefault()}
              />
              <span>{t('apiTokenScopeRead')}</span>
            </label>
            <label>
              <input
                type="radio"
                name={`${ids}-scope`}
                value="write"
                bind:group={scope}
                aria-disabled={busy === 'create'}
                onclick={(event) => busy === 'create' && event.preventDefault()}
              />
              <span>{t('apiTokenScopeWrite')}</span>
            </label>
          </div>
          <span class="field-hint" id={scopeHintId}>{t('apiTokenScopeHint')}</span>
        </div>
        <div class="field" class:is-invalid={fieldError?.field === 'lifetime'}>
          <label class="field-label" for={lifetimeId}>{t('apiTokenLifetimeLabel')}</label>
          <input
            class="input"
            id={lifetimeId}
            type="number"
            inputmode="numeric"
            min="1"
            max={API_TOKEN_MAX_LIFETIME_DAYS}
            step="1"
            bind:this={lifetimeInput}
            bind:value={lifetime}
            readonly={busy === 'create'}
            aria-invalid={fieldError?.field === 'lifetime'}
            aria-describedby={describedBy(lifetimeHintId, fieldError?.field === 'lifetime' ? lifetimeErrorId : null)}
            oninput={() => (fieldError = fieldError?.field === 'lifetime' ? null : fieldError)}
          />
          <span class="field-hint" id={lifetimeHintId}>
            {t('apiTokenLifetimeHint', { max: String(API_TOKEN_MAX_LIFETIME_DAYS) })}
          </span>
          {#if fieldError?.field === 'lifetime'}
            <span class="field-error" id={lifetimeErrorId} role="alert"><Icon name="alert" />{fieldError.text}</span>
          {/if}
        </div>
      </div>
      {#if fieldError?.field === 'form'}
        <div class="callout is-danger" role="alert" tabindex="-1" bind:this={formError}>
          <Icon name="alert" /><span>{fieldError.text}</span>
        </div>
      {/if}
      <div class="form-actions">
        <button class="btn is-primary" type="submit" aria-disabled={busy !== null}>
          {busy === 'create' ? t('apiTokenCreating') : t('apiTokenCreate')}
        </button>
      </div>
    </form>
  {/if}
  <!-- 発行中、取消中、読み直せたことの読み上げ。領域は常に置き、中の文字だけを替える（見える所には出さない） -->
  <span class="visually-hidden" role="status">{status}</span>

  {#if tokens === null}
    <EmptyState icon="alert" title={t('apiTokenLoadFailed')} text={t('loadFailedText')} actions={retryActions} />
  {:else}
    {#if refreshFailed}
      <div class="callout is-warn">
        <Icon name="alert" /><span role="alert">{t('apiTokenLoadFailed')}</span>
        <div class="callout-actions">{@render retryActions()}</div>
      </div>
    {/if}
    {#if tokens.length === 0}
      <EmptyState icon="inbox" title={t('apiTokenEmptyTitle')} text={t('apiTokenEmptyText')} />
    {:else}
      <div class="table-wrap">
        <!-- 行の操作（取り消す）を持つので、狭い幅で1行を縦に積む（is-stacked） -->
        <table class="table is-stacked" aria-label={t('apiTokenListLabel')}>
          <thead>
            <tr>
              <th class="is-name">{t('apiTokenNameLabel')}</th>
              <th>{t('apiTokenScopeLabel')}</th>
              <th>{t('apiTokenHeaderExpires')}</th>
              <th>{t('apiTokenHeaderLastUsed')}</th>
              <th class="is-actions"><span class="visually-hidden">{t('apiTokenActionsHeader')}</span></th>
            </tr>
          </thead>
          <tbody>
            {#each tokens as token (token.id)}
              <tr>
                <td class="is-name wrap-anywhere" data-label={t('apiTokenNameLabel')}>{token.name}</td>
                <td data-label={t('apiTokenScopeLabel')}><span class="tag">{scopeLabel(token.scope)}</span></td>
                <td class="mono" data-label={t('apiTokenHeaderExpires')}>{formatLocalDate(token.expires_at)}</td>
                <!-- 日付だけ等幅にする。「未使用」は文なので等幅にしない -->
                <td class:mono={token.last_used_at !== null} data-label={t('apiTokenHeaderLastUsed')}>
                  {token.last_used_at === null ? t('apiTokenNeverUsed') : formatLocalDate(token.last_used_at)}
                </td>
                <td class="is-actions">
                  <button
                    class="btn is-sm is-quiet is-danger"
                    type="button"
                    aria-disabled={busy !== null}
                    aria-label={t('apiTokenRevokeLabel', { name: token.name })}
                    onclick={(event) => void revoke(token, event.currentTarget)}
                  >
                    {t('apiTokenRevoke')}
                  </button>
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  {/if}

  <!-- 危険な操作。トークンの一覧の読み込みに失敗していても、セッションを締め出す側は使える -->
  <h3 class="field-label">{t('apiTokenRevokeAllTitle')}</h3>
  <p class="action-note">{t('apiTokenRevokeAllDesc')}</p>
  <div class="callout is-info">
    <Icon name="alert" />
    <span id={revokeAllHintId}>{t('apiTokenRevokeAllNotice')}</span>
    <div class="callout-actions">
      <!-- 全失効の注意からも、発行可否に関係なく同じ安全な戻り先でログインし直せる。 -->
      <!-- eslint-disable svelte/no-navigation-without-resolve -->
      <a class="btn" href={reauthUrl} aria-describedby={revokeAllHintId} data-sveltekit-reload>
        {t('apiTokenRevokeAllReauth')}
      </a>
      <!-- eslint-enable svelte/no-navigation-without-resolve -->
    </div>
  </div>
  <div class="form-actions">
    <button
      class="btn is-danger"
      type="button"
      aria-disabled={busy !== null}
      onclick={(event) => void revokeAll(event.currentTarget)}
    >
      {t('apiTokenRevokeAll')}
    </button>
  </div>
</Section>

<Dialog bind:this={issuedDialog} bind:open={issuedOpen} outsideDismiss={false} title={t('apiTokenIssuedTitle')}>
  {#if issued}
    <p tabindex="-1" bind:this={issuedLead}>{t('apiTokenIssuedLead', { name: issued.name })}</p>
    <div class="field">
      <label class="field-label" for={`${ids}-value`}>{t('apiTokenValueLabel')}</label>
      <div class="input-row">
        <input
          class="input mono"
          id={`${ids}-value`}
          value={issued.token}
          readonly
          autocomplete="off"
          spellcheck="false"
          bind:this={valueInput}
        />
        <button class="btn" type="button" onclick={copy}><Icon name="link" />{t('apiTokenCopy')}</button>
      </div>
    </div>
    <div class="callout is-warn">
      <Icon name="alert" /><span>{t('apiTokenOnce')}</span>
    </div>
    <p class="field-hint">{t('apiTokenIssuedExpires', { expires: formatDateTime(issued.expiresAt) })}</p>
  {/if}
  {#snippet footer(close)}
    <button class="btn is-primary" type="button" onclick={close}>{t('close')}</button>
  {/snippet}
</Dialog>

<ConfirmDialog
  bind:this={revokeDialog}
  title={t('apiTokenRevokeTitle', { name: revokeTarget?.name ?? '' })}
  confirmLabel={t('apiTokenRevoke')}
  cancelLabel={t('cancel')}
  danger
>
  <p>{t('apiTokenRevokeText')}</p>
</ConfirmDialog>

<ConfirmDialog
  bind:this={revokeAllDialog}
  title={t('apiTokenRevokeAllDialogTitle')}
  confirmLabel={t('apiTokenRevokeAllConfirm')}
  cancelLabel={t('cancel')}
  danger
>
  {#each t('apiTokenRevokeAllText').split('\n\n') as paragraph (paragraph)}
    <p>{paragraph}</p>
  {/each}
</ConfirmDialog>
