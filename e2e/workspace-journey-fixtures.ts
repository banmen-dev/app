import type { BrowserContext } from '@playwright/test';
import { z } from 'zod';
import { tokenHash } from '../scripts/seed.ts';
import { operationPath } from '../src/shared/operations/define.ts';
import { invitationAccept, invitationCreate, workspaceCreate } from '../src/shared/operations/workspace/index.ts';
import { expect } from './fixtures.ts';
import { executeLocalD1 } from './local-d1.ts';

// seed/data.sql の、ワークスペースの流れ専用の組織と、組織の管理者ではないリーダー。
export const JOURNEY_ORG = 'workspace-journey';
const LEADER_USER_ID = '019a0000-0000-7000-8000-000000000319';

export const JOURNEY_ADMIN = { name: 'エマ', email: 'ema@example.test', subject: '9000000000000118' } as const;
export const JOURNEY_MEMBER = { name: 'ユナ', email: 'yuna@example.test', subject: '9000000000000120' } as const;

type Invitee = typeof JOURNEY_ADMIN | typeof JOURNEY_MEMBER;

export async function createJourneyWorkspace(admin: BrowserContext, origin: string, name: string) {
  const response = await admin.request.post(operationPath(workspaceCreate, JOURNEY_ORG), {
    headers: { Origin: origin },
    data: { name, timezone: 'Asia/Tokyo', leader_user_id: LEADER_USER_ID },
  });
  expect(response.status()).toBe(200);
  return workspaceCreate.output.parse(await response.json()).workspace_id;
}

// Google OAuth の後から始めるための seed 補助。操作で作った今回の招待だけを、seed の本人と結ぶ。
// Google のコールバックが本人を検証して招待を結ぶ動作は test/invite-google.test.ts で確かめる。
export async function prepareSignedInInvitee(workspaceId: string, invitationId: string, invitee: Invitee, url: URL) {
  const workspace = z.uuid().parse(workspaceId);
  const invitation = z.uuid().parse(invitationId);
  await executeLocalD1([
    `UPDATE invitations
     SET login_subject = '${invitee.subject}', login_email = NULL, claim_token_hash = NULL, claim_expires_at = NULL
     WHERE workspace_id = '${workspace}' AND id = '${invitation}'
       AND status = 'pending' AND login_provider = 'google' AND login_email = '${invitee.email}'
       AND claim_token_hash = '${tokenHash(url.hash.slice(1))}';`,
  ]);
}

// メンバー管理の前提となる所属を実 API で作る。
export async function joinJourneyWorkspace(
  leader: BrowserContext,
  member: BrowserContext,
  origin: string,
  workspaceId: string,
  invitee: Invitee,
) {
  const headers = { Origin: origin };
  const created = await leader.request.post(operationPath(invitationCreate, JOURNEY_ORG), {
    headers,
    data: { workspace_id: workspaceId, provider: 'google', email: invitee.email, role: 'member' },
  });
  expect(created.status()).toBe(200);
  const { invitation_id, invite } = invitationCreate.output.parse(await created.json());
  if (invite === null) throw new Error('Google の招待 URL が無い');
  await prepareSignedInInvitee(workspaceId, invitation_id, invitee, new URL(invite.url));

  const accepted = await member.request.post(operationPath(invitationAccept, JOURNEY_ORG), {
    headers,
    data: { invitation_id },
  });
  expect(accepted.status()).toBe(200);
}
