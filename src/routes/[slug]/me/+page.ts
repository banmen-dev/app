import { redirect } from '@sveltejs/kit';
import { callOperation } from '../../../lib/api.ts';
import { isUnauthenticated, loginUrl } from '../../../lib/login-redirect.ts';
import { capacitySettings, userTimeOffList } from '../../../shared/operations/organization/index.ts';
import { me, tokenList } from '../../../shared/operations/session/index.ts';
import { invitationList } from '../../../shared/operations/workspace/index.ts';
import type { PageLoad } from './$types';

// API トークン、届いた招待、稼働の基準、休み、再ログインの手段を並べて読み、
// 読めなかったものだけを null にする（画面は、その節にだけ失敗を出す）。
// url は 401 のときだけ読む（読むと、移るたびにこの load が走り直る）
export const load: PageLoad = async ({ params, fetch, url }) => {
  const [tokens, invitations, myself, capacity, timeOff] = await Promise.all([
    callOperation(tokenList, {}, { fetcher: fetch }),
    callOperation(invitationList, {}, { slug: params.slug, fetcher: fetch }),
    callOperation(me, {}, { fetcher: fetch }),
    callOperation(capacitySettings, {}, { slug: params.slug, fetcher: fetch }),
    callOperation(userTimeOffList, {}, { slug: params.slug, fetcher: fetch }),
  ]);
  if ([tokens, invitations, myself, capacity, timeOff].some(isUnauthenticated)) {
    redirect(307, loginUrl(url));
  }
  return {
    tokens: tokens.ok ? tokens.data.tokens : null,
    canCreateToken: tokens.ok ? tokens.data.can_create : true,
    loginProvider: myself.ok ? myself.data.login_provider : null,
    invitations: invitations.ok ? invitations.data : null,
    capacity: capacity.ok ? capacity.data : null,
    timeOff: timeOff.ok ? timeOff.data : null,
  };
};
