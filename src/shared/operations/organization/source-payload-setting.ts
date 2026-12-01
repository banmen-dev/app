import { z } from 'zod';
import { defineOperation } from '../define.ts';

const setting = z.object({ stores_source_payload: z.boolean() });

export const sourcePayloadSetting = defineOperation({
  name: 'source-payload-setting',
  description: '組織が取り込み元の応答を保存するかを返す',
  mode: 'read',
  permission: 'admin',
  input: z.object({}),
  output: setting,
});

export const sourcePayloadSettingUpdate = defineOperation({
  name: 'source-payload-setting-update',
  description: '組織が取り込み元の応答を保存するかを変更する。保存を止めると次の定期処理から保存済みの応答を消す',
  mode: 'write',
  permission: 'admin',
  input: setting,
  output: setting,
});
