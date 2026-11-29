import { redirect } from '@sveltejs/kit';
import { callOperation } from '../../../../../lib/api.ts';
import { isUnauthenticated, loginUrl } from '../../../../../lib/login-redirect.ts';
import { archiveList } from '../../../../../shared/operations/task/index.ts';
import type { PageLoad } from './$types';

// アーカイブの画面が使う値。読めなかったとき（通信、5xx）は archive が null で、画面は読み込みの失敗を出す。
// ワークスペースが見つからないとき（404、403）は枠が先に「見つからない」を出すので、ここでは同じ null にする。
// `app:archive` は、受信箱へ戻した後に、この画面の値だけを読み直す印（枠の load を走らせない）
export const load: PageLoad = async ({ params, fetch, url, depends }) => {
  depends('app:archive');
  const result = await callOperation(archiveList, { workspace_id: params.id }, { slug: params.slug, fetcher: fetch });
  if (isUnauthenticated(result)) redirect(307, loginUrl(url));
  return { archive: result.ok ? result.data : null };
};
