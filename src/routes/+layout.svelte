<script lang="ts">
  import '@fontsource-variable/noto-sans-jp';
  import '../../design/tokens.css';
  import '../../design/components.css';
  import { onMount, type Snippet } from 'svelte';
  import { prefersReducedMotion } from '../lib/reduced-motion.ts';
  import { version } from '$app/env';
  import AppVersionNotice from '../lib/components/AppVersionNotice.svelte';
  import ArtSprite from '../lib/components/ArtSprite.svelte';
  import IconSprite from '../lib/components/IconSprite.svelte';
  import ShortcutHelp from '../lib/components/ShortcutHelp.svelte';
  import ShortcutHints from '../lib/components/ShortcutHints.svelte';
  import ToastRegion from '../lib/components/ToastRegion.svelte';
  import { shortcuts } from '../lib/shortcuts.svelte.ts';
  import { t } from '../lib/vocabulary.svelte.ts';

  let { children }: { children: Snippet } = $props();

  // URL を直接開いて15秒たっても描けないときの失敗の表示（src/app.html の #boot-loading）は、画面が描かれたら要らない
  onMount(() => {
    const boot = document.getElementById('boot-loading');
    const removeBoot = () => {
      boot?.remove();
    };
    if (!boot) {
      removeBoot();
      return;
    }
    // 15秒より前に終わったときは、隠れたまま取り除く。
    if (prefersReducedMotion() || getComputedStyle(boot).visibility !== 'visible') {
      removeBoot();
      return;
    }
    const remove = () => {
      clearTimeout(timer);
      boot.removeEventListener('transitionend', ended);
      removeBoot();
    };
    const ended = (event: TransitionEvent) => {
      if (event.target === boot && event.propertyName === 'opacity') remove();
    };
    boot.inert = true;
    boot.setAttribute('aria-hidden', 'true');
    boot.addEventListener('transitionend', ended);
    // 通常は120msの transitionend で外す。描画の遅れに余裕を取り、届かなくても残さない。
    const timer = setTimeout(remove, 400);
    boot.classList.add('is-leaving');
    return remove;
  });
</script>

<!-- キーボードのショートカットは、ここで keydown を1つだけ受けて shortcuts.svelte.ts が振り分ける。
     bfcache から戻った画面（ログアウトの前の組織の画面など）は、メモリに残った前の人のデータと busy のまま止まった状態ごと戻る。
     読み直して、今のセッションで作り直す -->
<svelte:window onpageshow={(event) => event.persisted && location.reload()} onkeydown={shortcuts.handle} />

<!-- 全画面に共通のものだけを置く。左のメニューと上の帯の枠は /[slug] のレイアウト（ログインと組織の選択には枠を出さない） -->
<IconSprite />
<ShortcutHints />
<ShortcutHelp />
<ArtSprite />
{@render children()}
<AppVersionNotice />
<!-- 本番に出ている版を画面で確かめるため、全画面の右下に出す。出すのはこのタブが読み込んだ画面の build の版で、
     API の応答ヘッダーの版とずれたときは版のずれの案内が受け持つ -->
<!-- 要素の末尾の空白はコンパイラが除くため、読み上げの区切りを文字列に含める -->
<p class="app-version"><span class="visually-hidden">{`${t('appVersionLabel')} `}</span>{version}</p>
<ToastRegion />
