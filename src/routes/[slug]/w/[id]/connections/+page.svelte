<script lang="ts">
  import { tick } from 'svelte';
  import { invalidate } from '$app/navigation';
  import { page } from '$app/state';
  import { callOperation } from '../../../../../lib/api.ts';
  import Avatar from '../../../../../lib/components/Avatar.svelte';
  import ConfirmDialog from '../../../../../lib/components/ConfirmDialog.svelte';
  import EmptyState from '../../../../../lib/components/EmptyState.svelte';
  import Icon from '../../../../../lib/components/Icon.svelte';
  import LoadFailed from '../../../../../lib/components/LoadFailed.svelte';
  import PageHead from '../../../../../lib/components/PageHead.svelte';
  import Section from '../../../../../lib/components/Section.svelte';
  import {
    connectionCreateFailure,
    connectionManageFailure,
    connectionMappingFailure,
    connectionScopeFailure,
    connectionSyncFailure,
    connectionSyncOutcome,
    connectionUpdateFailure,
    validateConnectionInput,
    type ConnectionFailure,
  } from '../../../../../lib/connection-form.ts';
  import { formatLocalDateTime } from '../../../../../lib/format.ts';
  import { isUnauthenticated, loginUrl } from '../../../../../lib/login-redirect.ts';
  import { showToast } from '../../../../../lib/toast.svelte.ts';
  import { t } from '../../../../../lib/vocabulary.svelte.ts';
  import type { Column } from '../../../../../shared/operations/column/index.ts';
  import {
    CONNECTION_SCOPES_MAX,
    connectionCreate,
    connectionDelete,
    connectionMappingSave,
    connectionScopeCandidates,
    connectionScopesSave,
    connectionStop,
    connectionSync,
    connectionUpdate,
    isScopeBlockedStop,
    resumesOnCredential,
    type Connection,
  } from '../../../../../shared/operations/connection/index.ts';
  import type { DictionaryKey } from '../../../../../shared/vocabulary.ts';
  import type { PageProps } from './$types';

  // 接続の画面（design/connections.html）。ワークスペースの接続を、状態、登録した人、取り込み元、範囲、最後に成功した日時、
  // 認証情報の末尾4文字で並べる（ワークスペースの全員が見られる）。終了していないワークスペースでは、メンバーが新しい接続を
  // 登録できる。登録は2段で、1段目は表示名と認証情報（GitHub の fine-grained PAT）を送って登録する。形の違うトークンと
  // GitHub が受け付けないトークンは、理由を欄の下に出して登録しない。登録できたら同じ画面で続けて範囲の候補を読み、選んで保存する
  // （2段目。選ばずに閉じてもよく、範囲を選ぶまで何も取り込まない。登録した本人の接続で範囲がまだ無いものからも開ける）。
  // 公開範囲（取り込んだ内容は private を含めてワークスペースの全員に見える）と、組織の承認制の案内は登録の欄に出す。
  // 認証情報は送った直後に欄から消し、画面の状態にも残さない
  let { data }: PageProps = $props();

  const workspace = $derived(data.workspace);
  const connections = $derived(data.connections);
  const slug = $derived(page.params.slug ?? '');
  const canWrite = $derived(workspace !== null && workspace.closedAt === null);
  const meId = $derived(data.organization?.me.id ?? null);
  // 見ている人がこのワークスペースの今のメンバーか（所属していない管理者は role が null）。本人の接続では持ち主の所属と同じで、
  // 止まった接続の再開（PAT の更新）と範囲の選び直しは、持ち主が今のメンバーのときだけ通る
  const isMember = $derived(workspace?.role != null);
  // 他のメンバーの接続を止めて消せる人（リーダーと管理者）。本人は自分の接続を止めて消せる
  const managesOthers = $derived(workspace?.role === 'leader' || data.organization?.me.is_admin === true);

  // 停止と削除の確認。ダイアログは1つで、押した行の接続と操作を持つ
  let confirmDialog = $state<ReturnType<typeof ConfirmDialog>>();
  let managing = $state<{
    kind: 'stop' | 'delete';
    connection: Connection;
    resumable: boolean;
    discards: boolean;
  } | null>(null);
  let managingId = $state<string | null>(null);

  const STATE: Record<Connection['status'], { cls: string; key: DictionaryKey }> = {
    active: { cls: 'is-ok', key: 'connectionStateActive' },
    error: { cls: 'is-error', key: 'connectionStateError' },
    stopped: { cls: 'is-stopped', key: 'connectionStateStopped' },
  };

  const tallies = $derived.by(() => {
    const list = connections ?? [];
    const count = (status: Connection['status']) => list.filter((c) => c.status === status).length;
    return [
      { icon: 'check' as const, label: t('connectionTallyActive'), count: count('active'), tone: 'ok' as const },
      { icon: 'alert' as const, label: t('connectionTallyError'), count: count('error'), tone: 'warn' as const },
      { icon: 'alert' as const, label: t('connectionTallyStopped'), count: count('stopped'), tone: 'danger' as const },
    ];
  });

  // 1段目の入力と状態。認証情報は送ったらすぐ空にする
  let name = $state('');
  let credential = $state('');
  let creating = $state(false);
  let failure = $state<ConnectionFailure | null>(null);

  let editingId = $state<string | null>(null);
  let editName = $state('');
  let editFailure = $state<ConnectionFailure | null>(null);
  let updating = $state(false);
  const editNameFailure = $derived(editFailure?.field === 'name' ? editFailure.key : null);
  const editCredentialFailure = $derived(editFailure?.field === 'credential' ? editFailure.key : null);
  const editFormFailure = $derived(editFailure?.field === 'form' ? editFailure.key : null);

  // 2段目: 範囲を選んでいる接続の ID と、その候補。candidates が null の間は読み込み中か失敗
  let choosing = $state<{ id: string; name: string } | null>(null);
  let candidates = $state<{ id: string; name: string }[] | null>(null);
  let chosen = $state<string[]>([]);
  let scopeFailure = $state<DictionaryKey | null>(null);
  let loadingCandidates = $state(false);
  let saving = $state(false);
  // 同期中の接続の ID（同時に1つだけ）
  let syncingId = $state<string | null>(null);
  // 状態から列への対応と、取り込み元の期限を無視する設定。開いている接続の ID と、選べる列（完了の列を除く）、
  // 状態ごとの選び（空は先頭の列）、保存の間の印
  let mappingId = $state<string | null>(null);
  // 選べる列（完了の列を除く）。読めなかったときは null
  const mappingColumns = $derived<Column[] | null>(data.columns?.filter((column) => !column.is_done) ?? null);
  const columnNames = $derived(new Map((data.columns ?? []).map((column) => [column.id, column.name])));
  let mappingDraft = $state<Record<string, string>>({});
  let mappingIgnoreDue = $state(false);
  let mappingFailure = $state<DictionaryKey | null>(null);
  let mappingSaving = $state(false);

  // 止める、削除、同期、編集の保存、範囲の保存のどれかが進んでいる間は、行の操作を重ねない（ガードとボタンの aria-disabled が同じ式を使う）
  const busyElsewhere = $derived(managingId !== null || syncingId !== null || updating || saving || mappingSaving);

  const overLimit = $derived(chosen.length > CONNECTION_SCOPES_MAX);

  function unauthenticated(result: Parameters<typeof isUnauthenticated>[0]): boolean {
    if (!isUnauthenticated(result)) return false;
    window.location.assign(loginUrl(page.url));
    return true;
  }

  async function reload(): Promise<void> {
    await invalidate('app:connections');
  }

  async function openEdit(target: Connection): Promise<void> {
    if (updating) return;
    if (editingId === target.id) {
      await closeEdit(target.id);
      return;
    }
    if (mappingId !== null && !mappingSaving) mappingId = null;
    editName = target.name;
    editFailure = null;
    editingId = target.id;
    await tick();
    document.getElementById('connection-edit-name')?.focus();
  }

  async function closeEdit(id: string): Promise<void> {
    editingId = null;
    editName = '';
    editFailure = null;
    await tick();
    const target = document.getElementById(`connection-edit-${id}`) ?? document.querySelector<HTMLElement>('main h1');
    target?.focus();
  }

  async function focusEditFailure(): Promise<void> {
    const field = editFailure?.refocus ?? editFailure?.field;
    await tick();
    if (field === 'name' || field === 'credential') {
      document.getElementById(`connection-edit-${field}`)?.focus();
    } else {
      document.getElementById('connection-edit-error')?.focus();
    }
  }

  async function saveEdit(event: SubmitEvent & { currentTarget: HTMLFormElement }, id: string): Promise<void> {
    event.preventDefault();
    if (updating || workspace === null || !canWrite || editingId !== id || (saving && choosing?.id === id)) return;
    const field = event.currentTarget.elements.namedItem('connection-edit-credential') as HTMLInputElement;
    const secret = field.value || undefined;
    editFailure = validateConnectionInput({ name: editName, credential: secret });
    if (editFailure !== null) {
      await focusEditFailure();
      return;
    }

    const sentCredential = secret !== undefined;
    field.value = '';
    updating = true;
    try {
      const result = await callOperation(
        connectionUpdate,
        { workspace_id: workspace.id, connection_id: id, name: editName.trim(), credential: secret },
        { slug },
      );
      if (!result.ok && unauthenticated(result)) return;
      if (result.ok) {
        showToast(t('connectionEditSaved', { name: result.data.connection.name }), 'check');
        if (choosing?.id === id) {
          choosing.name = result.data.connection.name;
          if (sentCredential) void loadCandidates();
        }
        await reload();
        await closeEdit(id);
      } else if (result.error?.code === 'workspace_closed' || result.status === 403 || result.status === 404) {
        const key = result.error?.code === 'workspace_closed' ? 'connectionWorkspaceClosed' : 'connectionSyncGone';
        showToast(t(key, { connection: t('connection'), workspace: t('workspace') }), 'alert');
        if (result.error?.code === 'workspace_closed') await invalidate('app:workspace');
        else await reload();
        await closeEdit(id);
      } else {
        editFailure = connectionUpdateFailure(result, sentCredential);
        // 応答だけが途切れた場合にも、保存された状態を一覧で確かめられるようにする。
        if (result.status === 0) await reload();
        await focusEditFailure();
      }
    } finally {
      updating = false;
    }
  }

  // 範囲の候補を読んだ回数。応答が着いたとき、読み始めた回と同じでなければ（別の接続を開いた、閉じた）捨てる
  let candidatesRun = 0;

  async function openScope(target: Connection | { id: string; name: string }): Promise<void> {
    // 範囲を保存している間は、別の接続を開かない（保存の完了が新しく開いた段を閉じるため）
    if (saving) return;
    choosing = { id: target.id, name: target.name };
    chosen = 'scopes' in target ? target.scopes.map((scope) => scope.id) : [];
    // 前の接続の候補と失敗を、読み込みの前に消す
    candidates = null;
    scopeFailure = null;
    // 段のタイトルへ先にフォーカスを移す（押したボタンが消えるので、読み込みを待つとフォーカスが body に落ちる）
    await tick();
    document.getElementById('connection-scope')?.focus();
    await loadCandidates();
  }

  async function loadCandidates(): Promise<void> {
    if (choosing === null || workspace === null) return;
    candidatesRun += 1;
    const run = candidatesRun;
    const connectionId = choosing.id;
    loadingCandidates = true;
    scopeFailure = null;
    candidates = null;
    const result = await callOperation(
      connectionScopeCandidates,
      { workspace_id: workspace.id, connection_id: connectionId },
      { slug },
    );
    if (run !== candidatesRun) return;
    loadingCandidates = false;
    if (!result.ok && unauthenticated(result)) return;
    if (result.ok) {
      candidates = result.data.candidates;
      // 候補に無くなった選びは捨てる
      const live = new Set(candidates.map((candidate) => candidate.id));
      chosen = chosen.filter((id) => live.has(id));
    } else {
      const key = connectionScopeFailure(result);
      if (key === 'connectionScopeStopped') await scopeStopped();
      else {
        scopeFailure = key;
        if (result.status === 403 || result.status === 404) await reload();
      }
    }
  }

  // 止めた接続（読んだ後に止まったものを含む）は、読み直しても選べないので段を閉じ、止まった理由が出る一覧を読み直す
  async function scopeStopped(): Promise<void> {
    showToast(t('connectionScopeStopped', { connection: t('connection') }), 'alert');
    closeScope(true);
    await reload();
    // 押したボタンが消えるので、フォーカスを段のタイトルへ戻す（保存できたときと同じ）
    await tick();
    document.getElementById('connection-scope')?.focus();
  }

  function toggle(id: string, on: boolean): void {
    chosen = on ? [...chosen.filter((item) => item !== id), id] : chosen.filter((item) => item !== id);
  }

  async function register(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    // 範囲を保存している間は登録しない（登録の後の範囲の段が、保存の間は開かないため）
    if (creating || saving || workspace === null || !canWrite) return;
    const invalid = validateConnectionInput({ name, credential });
    if (invalid !== null) {
      failure = invalid;
      await focusFailure();
      return;
    }
    failure = null;
    creating = true;
    // 認証情報は送る分だけ取り出して、欄はすぐ空にする
    const secret = credential;
    credential = '';
    try {
      const result = await callOperation(
        connectionCreate,
        { workspace_id: workspace.id, provider: 'github', name: name.trim(), credential: secret },
        { slug },
      );
      if (!result.ok && unauthenticated(result)) return;
      if (result.ok) {
        const created = result.data.connection;
        showToast(t('connectionRegistered', { name: created.name }), 'check');
        name = '';
        await reload();
        await openScope(created);
      } else {
        failure = connectionCreateFailure(result);
        if (result.error?.code === 'workspace_closed') {
          showToast(t('connectionWorkspaceClosed', { workspace: t('workspace') }), 'alert');
          await invalidate('app:workspace');
        } else await focusFailure();
      }
    } finally {
      creating = false;
    }
  }

  // 失敗した欄へフォーカスを移す。認証情報の欄は送った直後に空になっているので、入れ直す場所に戻す
  async function focusFailure(): Promise<void> {
    await tick();
    const id =
      failure?.field === 'name'
        ? 'connection-name'
        : failure?.field === 'credential' || failure?.refocus === 'credential'
          ? 'connection-credential'
          : failure?.refocus === 'name'
            ? 'connection-name'
            : null;
    if (id !== null) document.getElementById(id)?.focus();
  }

  async function saveScope(): Promise<void> {
    if (choosing === null || workspace === null || saving || overLimit || candidates === null) return;
    if (updating && editingId === choosing.id) return;
    saving = true;
    scopeFailure = null;
    const connectionId = choosing.id;
    try {
      const result = await callOperation(
        connectionScopesSave,
        { workspace_id: workspace.id, connection_id: connectionId, source_ids: chosen },
        { slug },
      );
      if (!result.ok && unauthenticated(result)) return;
      if (result.ok) {
        showToast(t('connectionScopeSaved', { name: result.data.connection.name }), 'check');
        closeScope(true);
        await reload();
        // 押したボタンが消えるので、フォーカスを段のタイトルへ戻す
        await tick();
        document.getElementById('connection-scope')?.focus();
      } else {
        const key = connectionScopeFailure(result);
        if (key === 'connectionScopeStopped') {
          await scopeStopped();
          return;
        }
        scopeFailure = key;
        if (result.error?.code === 'workspace_closed') {
          showToast(t('connectionWorkspaceClosed', { workspace: t('workspace') }), 'alert');
          await invalidate('app:workspace');
        } else if (result.status === 403 || result.status === 404) await reload();
      }
    } finally {
      saving = false;
    }
  }

  // 開いている接続の保存済みの対応から、下書きを作る。今は選べない列を指す対応は、先頭の列（既定）として開く
  function draftOf(target: Connection): Record<string, string> {
    const liveIds = new Set((mappingColumns ?? []).map((column) => column.id));
    return Object.fromEntries(
      target.status_mappings.filter((m) => liveIds.has(m.column_id)).map((m) => [m.source_status, m.column_id]),
    );
  }

  async function retryMappingColumns(): Promise<void> {
    mappingFailure = null;
    await reload();
    if (data.columns === null) {
      mappingFailure = 'connectionMappingColumnsFailed';
      return;
    }
    // 列を読めなかった間は下書きが空なので、読めた時点で保存済みの対応から作り直す（空のまま保存して対応を消さない）
    const target = connections?.find((connection) => connection.id === mappingId);
    if (target !== undefined) mappingDraft = draftOf(target);
  }

  async function openMapping(target: Connection): Promise<void> {
    if (mappingSaving) return;
    if (mappingId === target.id) {
      closeMapping();
      return;
    }
    if (editingId !== null && !updating) editingId = null;
    mappingId = target.id;
    mappingDraft = draftOf(target);
    mappingIgnoreDue = target.ignore_source_due;
    mappingFailure = mappingColumns === null ? 'connectionMappingColumnsFailed' : null;
    await tick();
    document.getElementById('connection-mapping-title')?.focus();
  }

  function closeMapping(): void {
    if (mappingSaving) return;
    const id = mappingId;
    mappingId = null;
    mappingFailure = null;
    void tick().then(() => document.getElementById(`connection-mapping-${id}`)?.focus());
  }

  async function saveMapping(event: SubmitEvent, target: Connection): Promise<void> {
    event.preventDefault();
    if (mappingSaving || workspace === null || !canWrite || mappingId !== target.id || mappingColumns === null) return;
    const live = new Set(mappingColumns.map((column) => column.id));
    // 状態の一覧に無くなった状態と、列の一覧に無い選びは送らない
    const mappings = target.source_statuses
      .filter((status) => (mappingDraft[status] ?? '') !== '' && live.has(mappingDraft[status]!))
      .map((status) => ({ source_status: status, column_id: mappingDraft[status]! }));
    mappingSaving = true;
    mappingFailure = null;
    try {
      const result = await callOperation(
        connectionMappingSave,
        { workspace_id: workspace.id, connection_id: target.id, mappings, ignore_source_due: mappingIgnoreDue },
        { slug },
      );
      if (!result.ok && unauthenticated(result)) return;
      if (result.ok) {
        showToast(t('connectionMappingSaved', { name: result.data.connection.name }), 'check');
        mappingSaving = false;
        closeMapping();
        await reload();
      } else {
        mappingFailure = connectionMappingFailure(result);
        if (result.status === 400 || result.status === 409) await reload();
        else if (result.error?.code === 'workspace_closed') await invalidate('app:workspace');
        else if (result.status === 403 || result.status === 404) await reload();
      }
    } finally {
      mappingSaving = false;
    }
  }

  async function manage(kind: 'stop' | 'delete', target: Connection, trigger: HTMLElement | null): Promise<void> {
    if (busyElsewhere || workspace === null || !canWrite) return;
    managing = {
      kind,
      connection: target,
      // 再開できる理由で止まった接続を止めると、再開できなくなる。開いている編集と範囲の段は、続けると入力が消える
      resumable: kind === 'stop' && target.status === 'stopped' && resumesOnCredential(target),
      discards: editingId === target.id || choosing?.id === target.id,
    };
    if (!(await confirmDialog?.ask(trigger))) return;
    // 確認している間に、同期、編集、範囲の保存が始まっていたら、重ねずに知らせる
    if (busyElsewhere) {
      showToast(t('connectionManageBusy', { connection: t('connection') }), 'alert');
      return;
    }
    managingId = target.id;
    try {
      const input = { workspace_id: workspace.id, connection_id: target.id };
      const result =
        kind === 'stop'
          ? await callOperation(connectionStop, input, { slug })
          : await callOperation(connectionDelete, input, { slug });
      if (!result.ok && unauthenticated(result)) return;
      if (result.ok) {
        showToast(t(kind === 'stop' ? 'connectionStopDone' : 'connectionDeleteDone', { name: target.name }), 'check');
        // 止めた接続にも、消した接続にも、開いている編集と範囲の段は閉じる
        if (editingId === target.id) await closeEdit(target.id);
        if (mappingId === target.id) mappingId = null;
        if (choosing?.id === target.id) closeScope(true);
      } else {
        showToast(
          t(connectionManageFailure(result), { connection: t('connection'), workspace: t('workspace') }),
          'alert',
        );
        if (result.error?.code === 'workspace_closed') await invalidate('app:workspace');
      }
      await reload();
      // 成功すると押したボタンが消える（止めた行は「止める」、消した行は行ごと）ので、見出しへ戻す。失敗してボタンが残るなら、そこへ戻す
      await tick();
      if (!result.ok && trigger?.isConnected) trigger.focus();
      else document.querySelector<HTMLElement>('main h1')?.focus();
    } finally {
      managingId = null;
    }
  }

  async function syncNow(target: Connection): Promise<void> {
    if (busyElsewhere || workspace === null || !canWrite) return;
    syncingId = target.id;
    try {
      const result = await callOperation(
        connectionSync,
        { workspace_id: workspace.id, connection_id: target.id },
        { slug },
      );
      if (!result.ok && unauthenticated(result)) return;
      if (result.ok) {
        const outcome = connectionSyncOutcome(result.data);
        showToast(t(outcome.key, { count: result.data.imported, connection: t('connection') }), outcome.icon);
      } else {
        showToast(
          t(connectionSyncFailure(result), { connection: t('connection'), workspace: t('workspace') }),
          'alert',
        );
        if (result.error?.code === 'workspace_closed') await invalidate('app:workspace');
      }
      // 結果にかかわらず、最後に成功した日時と状態、理由を読み直す
      await reload();
    } finally {
      syncingId = null;
    }
  }

  // 保存の間は閉じない（完了の応答が、閉じた後に開いた別の接続の段を書き換えないように）。保存が成功したときだけ、保存の中から閉じる
  function closeScope(afterSave = false): void {
    if (saving && !afterSave) return;
    candidatesRun += 1;
    loadingCandidates = false;
    choosing = null;
    candidates = null;
    chosen = [];
    scopeFailure = null;
  }

  const nameFailure = $derived(failure?.field === 'name' ? failure.key : null);
  const credentialFailure = $derived(failure?.field === 'credential' ? failure.key : null);
  const formFailure = $derived(failure?.field === 'form' ? failure.key : null);
</script>

<svelte:head>
  {#if workspace && connections !== null}
    <title>
      {t('pageTitle', {
        page: t('connectionPageName', { connection: t('connection'), name: workspace.name }),
        app: t('appName'),
      })}
    </title>
  {/if}
</svelte:head>

{#if workspace && connections === null}
  <LoadFailed inShell />
{:else if workspace && connections !== null}
  <PageHead title={t('connection')} narrowEyebrow={workspace.name} {tallies} focusable />

  <p class="action-note">{t('connectionNote', { connection: t('connection'), workspace: t('workspace') })}</p>
  {#if !canWrite && connections.length > 0}
    <p class="action-note">
      {t('connectionReadonlyNote', { connection: t('connection'), workspace: t('workspace') })}
    </p>
  {/if}

  {#if connections.length === 0}
    <EmptyState
      icon="link"
      title={t('connectionEmptyTitle', { connection: t('connection') })}
      text={canWrite
        ? t('connectionEmptyText', { connection: t('connection'), inbox: t('inbox') })
        : t('connectionEmptyReadonly', { connection: t('connection'), workspace: t('workspace') })}
    />
  {:else}
    <div role="list" aria-label={t('connectionListLabel', { connection: t('connection') })}>
      {#each connections as connection (connection.id)}
        {@const state = STATE[connection.status]}
        {@const mine = meId !== null && connection.owner_user_id === meId}
        {@const staysStopped = connection.status === 'stopped' && !(resumesOnCredential(connection) && isMember)}
        {@const scopeBlocked = isScopeBlockedStop(connection) || (mine && connection.status === 'stopped' && !isMember)}
        {@const who =
          mine ||
          !connection.owner_name ||
          connection.stopped_reason === 'member_left' ||
          connection.stopped_reason === 'user_disabled'
            ? t('connectionNextWhoLeader', { leader: t('leader') })
            : t('connectionNextWhoOwner', { owner: connection.owner_name, leader: t('leader') })}
        <section class="panel conn" role="listitem" data-connection-id={connection.id}>
          <div class="conn-head">
            <span class="kind is-story"><Icon name="git" /></span>
            <h2 class="conn-name" id={`connection-name-${connection.id}`}>{connection.name}</h2>
            <span class="state-badge {state.cls}">{t(state.key)}</span>
            {#if canWrite && (mine || managesOthers)}
              <span class="conn-actions">
                {#if mine && connection.status !== 'stopped' && connection.scopes.length === 0 && choosing?.id !== connection.id && !scopeBlocked}
                  <button
                    class="btn is-sm"
                    type="button"
                    aria-disabled={saving}
                    aria-describedby={`connection-name-${connection.id}`}
                    onclick={() => openScope(connection)}
                  >
                    {t('connectionChooseScope')}
                  </button>
                {:else if mine && connection.status !== 'stopped' && connection.scopes.length > 0}
                  <button
                    class="btn is-sm"
                    type="button"
                    aria-disabled={busyElsewhere}
                    aria-busy={syncingId === connection.id}
                    aria-describedby={`connection-name-${connection.id}`}
                    onclick={() => syncNow(connection)}
                  >
                    <Icon name="refresh" />{syncingId === connection.id
                      ? t('connectionSyncing')
                      : t('connectionSyncNow')}
                  </button>
                {/if}
                {#if mine && !scopeBlocked}
                  <button
                    class="btn is-sm is-quiet"
                    type="button"
                    id={`connection-mapping-${connection.id}`}
                    aria-expanded={mappingId === connection.id}
                    aria-disabled={mappingSaving}
                    onclick={() => openMapping(connection)}
                  >
                    {t('connectionMappingOpen', { column: t('column') })}
                  </button>
                {/if}
                {#if mine}
                  <button
                    class="btn is-sm is-quiet"
                    type="button"
                    id={`connection-edit-${connection.id}`}
                    aria-expanded={editingId === connection.id}
                    aria-describedby={`connection-name-${connection.id}`}
                    aria-disabled={updating}
                    onclick={() => openEdit(connection)}
                  >
                    {t('connectionEdit')}
                  </button>
                {/if}
                {#if connection.status !== 'stopped' || resumesOnCredential(connection)}
                  <button
                    class="btn is-sm is-quiet"
                    type="button"
                    data-action="connection-stop"
                    aria-disabled={busyElsewhere}
                    aria-describedby={`connection-name-${connection.id}`}
                    onclick={(event) => manage('stop', connection, event.currentTarget)}
                  >
                    {t('connectionStop')}
                  </button>
                {/if}
                <button
                  class="btn is-sm is-quiet is-danger"
                  type="button"
                  data-action="connection-delete"
                  aria-disabled={busyElsewhere}
                  aria-describedby={`connection-name-${connection.id}`}
                  onclick={(event) => manage('delete', connection, event.currentTarget)}
                >
                  {t('connectionDelete')}
                </button>
              </span>
            {/if}
          </div>
          {#if connection.last_error_message && !(connection.stopped_reason === 'owner' || connection.stopped_reason === 'leader')}
            <div class="callout is-warn">
              <Icon name="alert" /><span>
                {connection.last_error_at === null || connection.consecutive_failures === 0
                  ? t('connectionErrorCalloutPlain', { message: connection.last_error_message })
                  : t('connectionErrorCallout', {
                      message: connection.last_error_message,
                      at: formatLocalDateTime(connection.last_error_at),
                      count: connection.consecutive_failures,
                    })}{connection.status === 'error' ? ' ' + t('connectionNextError', { who }) : ''}
              </span>
            </div>
          {/if}
          {#if connection.status === 'stopped'}
            <div class="callout is-danger">
              <Icon name="alert" /><span>
                {#if connection.stopped_reason === 'owner'}
                  {t('connectionStoppedOwner')}
                {:else if connection.stopped_reason === 'leader'}
                  {t('connectionStoppedLeader', { leader: t('leader') })}
                {:else}
                  {connection.stopped_reason === 'auth_failed'
                    ? t('connectionStoppedAuthFailed')
                    : connection.stopped_reason === 'member_left'
                      ? t('connectionStoppedMemberLeft', { workspace: t('workspace') })
                      : connection.stopped_reason === 'user_disabled'
                        ? t('connectionStoppedUserDisabled')
                        : connection.stopped_reason === 'workspace_closed'
                          ? t('connectionStoppedWorkspaceClosed', { workspace: t('workspace') })
                          : t('connectionStoppedOther')}{mine && canWrite && isMember && resumesOnCredential(connection)
                    ? t('connectionStoppedEditHint')
                    : t('connectionNextStopped', { who })}
                {/if}
              </span>
            </div>
          {/if}
          <dl class="facts">
            <div>
              <dt>{t('connectionFactOwner')}</dt>
              <dd>
                <Avatar userId={connection.owner_user_id} name={connection.owner_name ?? ''} />
                {connection.owner_name ?? t('connectionOwnerUnknown')}
              </dd>
            </div>
            <div>
              <dt>{t('connectionFactSource')}</dt>
              <dd>{t('connectionSourceGithub')}</dd>
            </div>
            <div>
              <dt>{t('connectionFactScope')}</dt>
              <dd>
                {#each connection.scopes as scope (scope.id)}
                  <span class="tag">{scope.name}</span>
                {:else}
                  {t('connectionFactScopeNone')}
                {/each}
              </dd>
            </div>
            <div>
              <dt>{t('connectionFactMapping', { column: t('column') })}</dt>
              <dd>
                {#each connection.status_mappings as mapping (mapping.source_status)}
                  <span class="tag">
                    {t('connectionFactMappingArrow', {
                      status: mapping.source_status,
                      column: columnNames.get(mapping.column_id) ?? '—',
                    })}
                  </span>
                {:else}
                  {t('connectionFactMappingNone', { sprint: t('sprint'), column: t('column') })}
                {/each}
              </dd>
            </div>
            <div>
              <dt>{t('connectionFactDue')}</dt>
              <dd>{connection.ignore_source_due ? t('connectionFactDueIgnored') : t('connectionFactDueShown')}</dd>
            </div>
            <div>
              <dt>{t('connectionFactLastSuccess')}</dt>
              <dd class="mono">
                {connection.last_success_at === null
                  ? t('connectionFactLastSuccessNone')
                  : formatLocalDateTime(connection.last_success_at)}
              </dd>
            </div>
            <div>
              <dt>{t('connectionFactCredential')}</dt>
              <dd class="mono">
                {#if connection.credential_last4 === null}
                  —
                {:else}
                  <span aria-hidden="true">••••</span><span class="visually-hidden">
                    {t('connectionCredentialLast4')}
                  </span>{connection.credential_last4}
                {/if}
              </dd>
            </div>
          </dl>
          {#if canWrite && mine && editingId === connection.id}
            <form
              class="form"
              method="post"
              aria-label={t('connectionEditTitle', { connection: t('connection') })}
              onsubmit={(event) => saveEdit(event, connection.id)}
              novalidate
            >
              <fieldset class="form-fields">
                <legend class="step-title">{t('connectionEditTitle', { connection: t('connection') })}</legend>
                <div class="form-row is-start">
                  <div class="field">
                    <label class="field-label" for="connection-edit-name">{t('connectionNameLabel')}</label>
                    <input
                      class="input"
                      id="connection-edit-name"
                      bind:value={editName}
                      readonly={updating}
                      autocomplete="off"
                      aria-invalid={editNameFailure !== null}
                      aria-describedby={editNameFailure !== null ? 'connection-edit-name-error' : undefined}
                    />
                    {#if editNameFailure !== null}
                      <span class="field-error" id="connection-edit-name-error" role="alert">
                        <Icon name="alert" />{t(editNameFailure)}
                      </span>
                    {/if}
                  </div>
                  <div class="field">
                    <label class="field-label" for="connection-edit-credential">
                      {t('connectionEditCredentialLabel')}
                    </label>
                    <input
                      class="input"
                      id="connection-edit-credential"
                      type="password"
                      readonly={updating}
                      autocomplete="off"
                      data-1p-ignore
                      data-lpignore="true"
                      data-bwignore
                      data-form-type="other"
                      spellcheck="false"
                      aria-invalid={editCredentialFailure !== null}
                      aria-describedby={[
                        editCredentialFailure !== null ? 'connection-edit-credential-error' : null,
                        'connection-edit-credential-hint',
                        staysStopped ? 'connection-edit-still-stopped' : null,
                      ]
                        .filter(Boolean)
                        .join(' ')}
                    />
                    {#if editCredentialFailure !== null}
                      <span class="field-error" id="connection-edit-credential-error" role="alert">
                        <Icon name="alert" />{t(editCredentialFailure)}
                      </span>
                    {/if}
                    <span class="field-hint" id="connection-edit-credential-hint">
                      {connection.status === 'stopped' && !staysStopped
                        ? t('connectionEditResumeHint', { connection: t('connection') })
                        : t('connectionEditCredentialHint')}
                    </span>
                    {#if staysStopped}
                      <span class="field-hint" id="connection-edit-still-stopped">
                        {t('connectionEditStillStopped', { connection: t('connection') })}
                      </span>
                    {/if}
                  </div>
                </div>
                {#if editFormFailure !== null}
                  <div class="callout is-warn" id="connection-edit-error" role="alert" tabindex="-1">
                    <Icon name="alert" /><span>{t(editFormFailure)}</span>
                  </div>
                {/if}
              </fieldset>
              <div class="form-actions">
                <button
                  class="btn is-primary"
                  type="submit"
                  aria-disabled={updating || (saving && choosing?.id === connection.id)}
                  aria-busy={updating}
                >
                  {updating ? t('connectionEditSaving') : t('connectionEditSave')}
                </button>
                <button
                  class="btn is-quiet"
                  type="button"
                  aria-disabled={updating}
                  onclick={() => !updating && closeEdit(connection.id)}
                >
                  {t('cancel')}
                </button>
              </div>
            </form>
          {/if}
          {#if canWrite && mine && !scopeBlocked && mappingId === connection.id}
            <form
              class="form"
              method="post"
              aria-labelledby="connection-mapping-title"
              onsubmit={(event) => saveMapping(event, connection)}
              novalidate
            >
              <fieldset class="form-fields">
                <legend class="step-title" id="connection-mapping-title" tabindex="-1">
                  {t('connectionMappingTitle', { column: t('column') })}
                </legend>
                <span class="field-hint">
                  {t('connectionMappingHint', { task: t('task'), sprint: t('sprint'), column: t('column') })}
                </span>
                {#if mappingColumns !== null}
                  {#if connection.source_statuses.length === 0}
                    <span class="field-hint" role="status">{t('connectionMappingNoStatus', { task: t('task') })}</span>
                  {/if}
                  {#each connection.source_statuses as status, index (status)}
                    <div class="field">
                      <label class="field-label" for={`connection-mapping-select-${index}`}>
                        {t('connectionMappingColumnLabel', { status, column: t('column') })}
                      </label>
                      <select
                        class="select"
                        id={`connection-mapping-select-${index}`}
                        bind:value={mappingDraft[status]}
                      >
                        <option value="">{t('connectionMappingDefault', { column: t('column') })}</option>
                        {#each mappingColumns as column (column.id)}
                          <option value={column.id}>{column.name}</option>
                        {/each}
                      </select>
                    </div>
                  {/each}
                {/if}
                <label class="toggle">
                  <input type="checkbox" bind:checked={mappingIgnoreDue} /><span>
                    {t('connectionMappingIgnoreDue')}
                  </span>
                </label>
                <span class="field-hint">{t('connectionMappingIgnoreDueHint', { task: t('task') })}</span>
                {#if mappingFailure !== null}
                  <div class="callout is-warn" role="alert">
                    <Icon name="alert" /><span>
                      {t(mappingFailure, {
                        connection: t('connection'),
                        workspace: t('workspace'),
                        column: t('column'),
                      })}
                    </span>
                  </div>
                {/if}
              </fieldset>
              <div class="form-actions">
                {#if mappingColumns !== null}
                  <button class="btn is-primary" type="submit" aria-disabled={mappingSaving} aria-busy={mappingSaving}>
                    {mappingSaving ? t('connectionMappingSaving') : t('connectionMappingSave')}
                  </button>
                {:else}
                  <button class="btn" type="button" onclick={retryMappingColumns}>
                    {t('connectionMappingRetry', { column: t('column') })}
                  </button>
                {/if}
                <button class="btn is-quiet" type="button" aria-disabled={mappingSaving} onclick={closeMapping}>
                  {t('connectionMappingCancel')}
                </button>
              </div>
            </form>
          {/if}
        </section>
      {/each}
    </div>
  {/if}

  {#if canWrite}
    <Section
      id="connection-new"
      title={t('connectionRegisterTitle', { connection: t('connection') })}
      hint={t('connectionRegisterHint')}
    >
      <div class="panel">
        <ol class="steps">
          <li class="step" class:is-done={choosing !== null}>
            <form class="step-body" onsubmit={register} novalidate>
              <span class="step-title">{t('connectionStepRegister')}</span>
              <div class="choice-list">
                <div class="choice is-static">
                  <div>
                    <b>{t('connectionSourceGithub')}</b>
                    <span>{t('connectionSourceGithubHint')}</span>
                  </div>
                </div>
              </div>
              <div class="form-row">
                <div class="field">
                  <label class="field-label" for="connection-name">{t('connectionNameLabel')}</label>
                  <input
                    class="input"
                    id="connection-name"
                    bind:value={name}
                    autocomplete="off"
                    placeholder={t('connectionNamePlaceholder')}
                    aria-invalid={nameFailure !== null}
                    aria-describedby={nameFailure !== null ? 'connection-name-error' : undefined}
                  />
                  {#if nameFailure !== null}
                    <span class="field-error" id="connection-name-error" role="alert">
                      <Icon name="alert" />{t(nameFailure)}
                    </span>
                  {/if}
                </div>
                <div class="field">
                  <label class="field-label" for="connection-credential">{t('connectionCredentialLabel')}</label>
                  <!-- 伏せ字のために type="password" を使う。ブラウザのパスワード管理に保存されないことは保証できない（autocomplete="off" は無視されうる）ので、主な拡張の無視の印だけを付ける。docs/design.md の「接続の画面」 -->
                  <input
                    class="input"
                    id="connection-credential"
                    type="password"
                    bind:value={credential}
                    autocomplete="off"
                    data-1p-ignore
                    data-lpignore="true"
                    data-bwignore
                    data-form-type="other"
                    spellcheck="false"
                    placeholder={t('connectionCredentialPlaceholder')}
                    aria-invalid={credentialFailure !== null}
                    aria-describedby={credentialFailure !== null
                      ? 'connection-credential-error connection-credential-hint'
                      : 'connection-credential-hint'}
                  />
                  {#if credentialFailure !== null}
                    <span class="field-error" id="connection-credential-error" role="alert">
                      <Icon name="alert" />{t(credentialFailure)}
                    </span>
                  {/if}
                </div>
              </div>
              <span class="field-hint" id="connection-credential-hint">{t('connectionCredentialHint')}</span>
              <div class="callout is-warn">
                <Icon name="alert" /><span>{t('connectionPrivacyNotice', { workspace: t('workspace') })}</span>
              </div>
              <div class="callout is-info">
                <Icon name="shield" /><span>{t('connectionOrgApprovalNotice')}</span>
              </div>
              {#if formFailure !== null}
                <div class="callout is-warn" role="alert">
                  <Icon name="alert" /><span>
                    {t(formFailure, { workspace: t('workspace'), connection: t('connection') })}
                  </span>
                </div>
              {/if}
              <div class="form-actions">
                <button class="btn is-primary" type="submit" aria-disabled={creating}>
                  {creating ? t('connectionSubmitting') : t('connectionSubmit')}
                </button>
              </div>
            </form>
          </li>
          <li class="step">
            <div class="step-body">
              <span class="step-title" id="connection-scope" tabindex="-1">{t('connectionStepScope')}</span>
              {#if choosing === null}
                <span class="field-hint">{t('connectionStepScopeLocked')}</span>
              {:else}
                <p class="field-hint">
                  {t('connectionScopeTarget', { connection: t('connection'), name: choosing.name })}
                </p>
                {#if loadingCandidates}
                  <span class="field-hint" role="status">{t('connectionScopeLoading')}</span>
                {:else if candidates !== null}
                  {#if candidates.length === 0}
                    <span class="field-hint" role="status">{t('connectionScopeEmpty')}</span>
                  {:else}
                    <fieldset class="choice-list">
                      <legend class="field-label">{t('connectionScopeLegend')}</legend>
                      {#each candidates as candidate (candidate.id)}
                        <label class="toggle">
                          <input
                            type="checkbox"
                            checked={chosen.includes(candidate.id)}
                            onchange={(event) => toggle(candidate.id, event.currentTarget.checked)}
                          /><span>{candidate.name}</span>
                        </label>
                      {/each}
                    </fieldset>
                    <span class="field-hint" role="status">
                      {overLimit
                        ? t('connectionScopeLimit', { limit: CONNECTION_SCOPES_MAX })
                        : t('connectionScopeCount', { count: chosen.length })}
                    </span>
                  {/if}
                  <span class="field-hint">{t('connectionScopeHint')}</span>
                {/if}
                {#if scopeFailure !== null}
                  <div class="callout is-warn" role="alert">
                    <Icon name="alert" /><span>
                      {t(scopeFailure, { connection: t('connection'), workspace: t('workspace') })}
                    </span>
                  </div>
                {/if}
                <div class="form-actions">
                  {#if candidates !== null}
                    <button
                      class="btn is-primary"
                      type="button"
                      aria-disabled={saving || overLimit || (updating && editingId === choosing.id)}
                      onclick={saveScope}
                    >
                      {saving ? t('connectionScopeSaving') : t('connectionScopeSave')}
                    </button>
                  {:else if !loadingCandidates}
                    <button class="btn" type="button" onclick={loadCandidates}>{t('connectionScopeRetry')}</button>
                  {/if}
                  <button class="btn is-quiet" type="button" aria-disabled={saving} onclick={() => closeScope()}>
                    {t('connectionScopeCancel')}
                  </button>
                </div>
              {/if}
            </div>
          </li>
        </ol>
      </div>
    </Section>
  {/if}

  <ConfirmDialog
    bind:this={confirmDialog}
    title={managing?.kind === 'delete'
      ? t('connectionDeleteTitle', { name: managing.connection.name })
      : t('connectionStopTitle', { name: managing?.connection.name ?? '' })}
    confirmLabel={managing?.kind === 'delete' ? t('connectionDeleteConfirm') : t('connectionStopConfirm')}
    cancelLabel={t('cancel')}
    danger
  >
    <p>
      {managing?.kind === 'delete'
        ? t('connectionDeleteBody', { task: t('task') })
        : managing?.resumable
          ? t('connectionStopBodyResumable', { connection: t('connection'), task: t('task') })
          : t('connectionStopBody', { connection: t('connection'), task: t('task') })}
    </p>
    {#if managing?.discards}
      <p>{t('connectionManageBodyDiscards')}</p>
    {/if}
  </ConfirmDialog>
{/if}
