<script lang="ts">
  import MeAvatarSetting from '../../../lib/components/MeAvatarSetting.svelte';
  import { page } from '$app/state';
  import ApiTokensSetting from '../../../lib/components/ApiTokensSetting.svelte';
  import MeCapacitySettings from '../../../lib/components/MeCapacitySettings.svelte';
  import MeInvitations from '../../../lib/components/MeInvitations.svelte';
  import MePasswordSetting from '../../../lib/components/MePasswordSetting.svelte';
  import MeTimeOffSetting from '../../../lib/components/MeTimeOffSetting.svelte';
  import MeThemeSetting from '../../../lib/components/MeThemeSetting.svelte';
  import PageHead from '../../../lib/components/PageHead.svelte';
  import { previewWithoutAttachments } from '../../../lib/preview-without-attachments.ts';
  import { t } from '../../../lib/vocabulary.svelte.ts';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();

  const slug = $derived(page.params.slug ?? '');
  const me = $derived(data.organization?.me ?? null);
</script>

<svelte:head>
  <title>{t('pageTitle', { page: t('pageMe'), app: t('appName') })}</title>
</svelte:head>

<PageHead title={t('pageMe')} eyebrow={me?.name} />

<!-- 届いた招待（この組織のワークスペースへの承諾待ち）。招待が無ければ何も出さない -->
<MeInvitations {slug} list={data.invitations} />

{#if data.organization}
  <div class="settings">
    {#key slug}
      <MeCapacitySettings {slug} initial={data.capacity} />
      <MeTimeOffSetting {slug} initial={data.timeOff} />
    {/key}
    {#if !previewWithoutAttachments}
      {#key slug}
        <MeAvatarSetting
          {slug}
          userId={data.organization.me.id}
          name={data.organization.me.name}
          image={data.organization.me.avatar_url}
        />
      {/key}
    {/if}
    <MeThemeSetting {slug} theme={data.organization.me.theme} />
  </div>
{/if}

{#if data.loginProvider === 'password'}
  <MePasswordSetting />
{/if}

<ApiTokensSetting
  initial={data.tokens}
  canCreate={data.canCreateToken}
  loginProvider={data.loginProvider}
  slug={data.slug}
/>
