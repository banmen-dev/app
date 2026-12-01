import {
  sourcePayloadSetting,
  sourcePayloadSettingUpdate,
} from '../../shared/operations/organization/source-payload-setting.ts';
import { implement } from './implement.ts';

export const sourcePayloadSettingOperation = implement(sourcePayloadSetting, async ({ tools }) => ({
  stores_source_payload: await tools.readSourcePayloadSetting(),
}));

export const sourcePayloadSettingUpdateOperation = implement(sourcePayloadSettingUpdate, async ({ tools, input }) => {
  await tools.updateSourcePayloadSetting(input.stores_source_payload);
  return input;
});
