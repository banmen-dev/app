import { fileURLToPath } from 'node:url';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import { devPorts } from './scripts/dev-ports.ts';
import { devWatchIgnored } from './scripts/dev-watch.ts';
import { fontsourceWoff2Only } from './scripts/fontsource-woff2.ts';
import { clientOperationMetadata } from './scripts/client-operation-metadata.ts';
import { decodeNamedCharacterReferenceFile } from './scripts/markdown-worker-entities.ts';
import { pageCspDirectives } from './src/shared/security-headers.ts';

const ports = devPorts(process.env);
const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  plugins: [
    clientOperationMetadata(),
    fontsourceWoff2Only(),
    sveltekit({
      compilerOptions: {
        // Svelte 6 までは runes を明示する。依存のライブラリは各自の設定に任せる
        runes: ({ filename }) => (filename.split(/[/\\]/).includes('node_modules') ? undefined : true),
      },
      // SPA として書き出す。どのページも prerender せず、fallback の index.html がすべての画面を受ける
      adapter: adapter({ fallback: 'index.html' }),
      csp: { mode: 'hash', directives: pageCspDirectives },
      // API の /api/health と同じ値（ビルドで埋めたコミットの SHA）。手元では dev
      version: { name: process.env.APP_VERSION || 'dev' },
    }),
  ],
  // 本文の変換の Worker（src/lib/markdown.worker.ts）が DOM を使わない版を読むようにする（理由は scripts/markdown-worker-entities.ts）
  resolve: { alias: { 'decode-named-character-reference': decodeNamedCharacterReferenceFile } },
  build: {
    // 小さい書体のファイルを data: URI にして CSS へ埋め込ませない。CSP の font-src（default-src 'self'）は data: を通さず、止まる
    assetsInlineLimit: 0,
  },
  environments: {
    // SvelteKit が fallback の生成にも使う ssr 環境には適用しない。
    client: {
      build: {
        rolldownOptions: {
          output: {
            codeSplitting: {
              groups: [
                // 画面の entry は分けたまま、初回にも使う実行コード・操作定義・基本部品をまとめる。
                // 全 node_modules や全 components をまとめると、Wiki や DnD まで初回に届く。
                { name: 'svelte', test: /node_modules[\\/]svelte[\\/]/ },
                {
                  name: 'operations',
                  // 最初の画面の小さな補助もまとめ、分離した検証コードを
                  // 読まなくなった分の代わりに、小さい要求が増えるのを避ける。
                  test: (id) =>
                    /src[\\/]shared[\\/]operations[\\/](attachment|column|definition|epic|operator|organization|session|story|task|workspace)[\\/]/.test(
                      id,
                    ) ||
                    /src[\\/]shared[\\/]operations[\\/]notification\.ts$/.test(id) ||
                    /src[\\/]shared[\\/](backlog-filter|workspace|organization-slug|errors|return-to)\.ts$/.test(id) ||
                    /src[\\/]lib[\\/](notification-count\.svelte|workspace)\.ts$/.test(id),
                },
                {
                  name: 'controls',
                  // 版の案内は、ずれを検知した時点で持っているコードだけで出す。初回の要求を増やさないよう共通部品と同じ束に置く。
                  // $app/navigation を読む LoadFailed は含めない。Kit の payload と env が
                  // 同じ束に入ると、init 前に version や base が空の値で固定されてしまう。
                  test: (id) =>
                    /src[\\/]lib[\\/]components[\\/](Icon|Avatar|AttrChip|DefinitionChip|DueChip|RowMenu|Dialog|EmptyState|Section|PageHead|TodayMarkButton|AppVersionNotice|ConfirmDialog|IssueKey|IssueTypeIcon)\.svelte$/.test(
                      id,
                    ) || /src[\\/](lib|shared)[\\/]app-version\.ts$/.test(id),
                },
              ],
            },
          },
        },
      },
    },
  },
  server: {
    port: ports.app,
    // ずれた vite が別のワークツリーの API につながらないよう、ぶつかったら落とす
    strictPort: true,
    // 本番の run_worker_first と同じく /api と /api/ の下だけを送る（'/api' は前方一致で /api-keys まで拾う）
    proxy: { '^/api(/|$)': `http://localhost:${ports.api}` },
    // 根の worktrees/、playwright-report/、build/ を監視しない（理由は scripts/dev-watch.ts）
    watch: { ignored: [devWatchIgnored(root)] },
  },
});
