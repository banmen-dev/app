import { redirect } from '@sveltejs/kit';
import { callOperation } from '../../../../../lib/api.ts';
import { isUnauthenticated, loginUrl } from '../../../../../lib/login-redirect.ts';
import {
  completionList,
  completionMonth,
  completionMonthKind,
  completionPage,
} from '../../../../../shared/operations/task/completion-list.ts';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ params, url, fetch }) => {
  const month = completionMonth.safeParse(url.searchParams.get('month'));
  const monthKind = completionMonthKind.safeParse(url.searchParams.get('by')).data ?? 'completed';
  const currentPage = completionPage.safeParse(Number(url.searchParams.get('page'))).data ?? 1;
  const category = url.searchParams.get('category');
  const result = await callOperation(
    completionList,
    {
      workspace_id: params.id,
      month: month.data,
      month_kind: monthKind,
      page: currentPage,
      category_id: category === 'none' ? null : category || undefined,
    },
    { slug: params.slug, fetcher: fetch },
  );
  if (isUnauthenticated(result)) redirect(307, loginUrl(url));
  return { completions: result.ok ? result.data : null, monthKind, category, currentPage };
};
