// pnpm e2e のサーバーの決め方。e2e が、この実行で build したサーバーにだけ当たるようにする（#132）。
// 前の実行のサーバーが残っていると、Playwright は build し直さずにそれを使うか、build の間に答えたそれを使って先へ進む。
// そこで、手元ではこの実行だけの版で build し、e2e/global-setup.ts が /api/health の版と比べる
import { devPorts } from './dev-ports.ts';

type Env = Record<string, string | undefined>;

// サーバーの土台は package.json の preview と同じ。e2eServerCommand が架空鍵と seed 運用者の専用フラグを足す。
// pnpm のスクリプトを通さずに動かす。
// pnpm を通すと、pnpm がスクリプトを別のプロセスグループで動かし、終わりに Playwright がグループへ送る SIGKILL が
// wrangler と workerd に届かず、サーバーが残ることがある
export const E2E_SERVER_COMMAND = 'pnpm build && node scripts/dev.ts --preview';

// E2E_DEV_BUILD=1 のときは、Svelte と SvelteKit の開発時の警告が出る build にする（#375。e2e/fixtures.ts が警告で落とす）。
// vite build --mode development では警告のコードが入らない（mode は変わるが NODE_ENV は production のまま）。
// NODE_ENV は build にだけ付け、wrangler には渡さない
export function isDevBuild(env: Env): boolean {
  return env.E2E_DEV_BUILD === '1';
}

export function e2eServerCommand(env: Env): string {
  const command = `${E2E_SERVER_COMMAND} --test-credentials`;
  return isDevBuild(env) ? `NODE_ENV=development ${command}` : command;
}

// 立てたままのサーバーを使い回すのは、手元で E2E_REUSE_SERVER=1 を付けたときだけ。CI では必ずこのコミットで build する
export function reuseExistingServer(env: Env): boolean {
  return !env.CI && env.E2E_REUSE_SERVER === '1';
}

// build と wrangler dev に渡す版。CI は渡された PR の head の SHA をそのまま使う。
// 手元で使い回さないときは、この実行だけの値にする。渡された版があれば、その後ろに足す（同じ版で立てた前のサーバーを見分けるため）。
// 使い回すときは、渡された版か、版を渡さずに立てた preview と同じ dev
export function e2eServerVersion(env: Env, now: number): string {
  if (env.CI || reuseExistingServer(env)) return env.APP_VERSION || 'dev';
  const run = `e2e-${now.toString(36)}`;
  return env.APP_VERSION ? `${env.APP_VERSION}-${run}` : run;
}

// 版を決めて env に置く。playwright.config.ts はワーカーでも読み直されるので、決めた版を E2E_SERVER_VERSION に残し、
// 読み直しでは足し直さない。ワーカーは起動した側の env を受け継ぐので、同じ実行の中では1つの値になる
export function applyE2eServerVersion(env: Env, now: number): string {
  env.E2E_SERVER_VERSION ||= e2eServerVersion(env, now);
  env.APP_VERSION = env.E2E_SERVER_VERSION;
  return env.APP_VERSION;
}

export function e2eHealthURL(env: Env): string {
  return `http://localhost:${devPorts(env).api}/api/health`;
}

// 前のサーバーが答えないまま接続だけ受けると、globalSetup はいつまでも待つので上限を置く
export const HEALTH_TIMEOUT_MS = 10_000;

export function healthUnreachable(env: Env, cause: unknown): string {
  const port = devPorts(env).api;
  const reason = cause instanceof Error ? cause.message : String(cause);
  return `/api/health に問い合わせられない（${reason}）。ポート ${port} で前のサーバーが固まっていないかを確かめ、止めてからやり直す（lsof -i :${port} で探す）`;
}

// /api/health の版が期待と違えば、止める理由を返す
export function serverVersionMismatch(expected: string, actual: unknown, env: Env): string | undefined {
  if (actual === expected) return undefined;
  const port = devPorts(env).api;
  const hint = reuseExistingServer(env)
    ? `E2E_REUSE_SERVER=1 で使い回したサーバーが、APP_VERSION（${expected}）と違う版で立っている。版をそろえて立て直すか、E2E_REUSE_SERVER を外す`
    : `この実行で build したサーバーでなく、前の e2e か pnpm preview のサーバーがポート ${port} で答えている。そのプロセスを止めてからやり直す（lsof -i :${port} で探す）`;
  return `/api/health の版が ${JSON.stringify(actual)} で、期待した ${expected} と違う。${hint}`;
}

export type HealthResponse = { ok: boolean; status: number; json(): Promise<unknown> };

export type E2eGlobalSetupDeps = {
  fetchHealth: (url: string, signal: AbortSignal) => Promise<HealthResponse>;
  seed: () => void;
  // build した画面の JS に、開発時の警告を出すコード（DEV_WARNING_CODE）があるか
  hasDevWarningCode: () => boolean;
};

// 開発時の警告を出すコードの印。開発モードの build の JS にだけある（本番の build の警告は https://svelte.dev/e/<名前> だけを出す）
export const DEV_WARNING_CODE = /%c\[(?:svelte|sveltekit)\] /;

// e2e/global-setup.ts の中身。答えたサーバーがこの実行で build したものかを確かめてから seed を入れる。
// 違えば seed を入れずに止める（前のサーバーの D1 に入れても、そのサーバーで走らせないため）。
// E2E_DEV_BUILD=1 のときは、build が本当に開発モードかも確かめる。開発時のコードが入らない build（Vite や Svelte の
// 更新で NODE_ENV の効き方が変わる、本番の build のサーバーを使い回す）では、警告が出ないまま全件が通ってしまうため
export async function e2eGlobalSetup(env: Env, deps: E2eGlobalSetupDeps): Promise<void> {
  const reason = await e2eServerProblem(env, deps.fetchHealth);
  if (reason) throw new Error(reason);
  if (isDevBuild(env) && !deps.hasDevWarningCode()) {
    throw new Error(
      'E2E_DEV_BUILD=1 なのに、build した画面の JS に開発時の警告のコードが無い。開発モードの build になっていない（NODE_ENV=development で build したか、本番の build のサーバーを使い回していないかを確かめる）',
    );
  }
  deps.seed();
}

async function e2eServerProblem(env: Env, fetchHealth: E2eGlobalSetupDeps['fetchHealth']): Promise<string | undefined> {
  let res: HealthResponse;
  try {
    res = await fetchHealth(e2eHealthURL(env), AbortSignal.timeout(HEALTH_TIMEOUT_MS));
  } catch (error) {
    return healthUnreachable(env, error);
  }
  const port = devPorts(env).api;
  // サーバーは答えたが、設定の誤りなどで正しく動いていない。前のサーバーとは限らないので、ログを見る案内にする
  if (!res.ok) {
    return `/api/health が ${res.status} を返した。立てたサーバーの出力（[WebServer] の行）か、ポート ${port} で答えているサーバーを確かめる（lsof -i :${port} で探す）`;
  }
  const body = await res.json().catch(() => undefined);
  if (typeof body !== 'object' || body === null || !('version' in body)) {
    return `/api/health の応答に版が無い。このリポジトリでないサーバーがポート ${port} で答えていないかを確かめる（lsof -i :${port} で探す）`;
  }
  return serverVersionMismatch(env.APP_VERSION ?? '', body.version, env);
}
