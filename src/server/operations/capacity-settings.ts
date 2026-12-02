import {
  capacityOverrideDelete,
  capacityOverrideSet,
  capacityPeriodUpdate,
  capacitySettings,
  capacitySettingsUpdate,
} from '../../shared/operations/organization/capacity-settings.ts';
import { implement } from './implement.ts';

async function unimplemented(): Promise<never> {
  throw new Error('未実装');
}

export const capacitySettingsOperation = implement(capacitySettings, unimplemented);
export const capacitySettingsUpdateOperation = implement(capacitySettingsUpdate, unimplemented);
export const capacityPeriodUpdateOperation = implement(capacityPeriodUpdate, unimplemented);
export const capacityOverrideSetOperation = implement(capacityOverrideSet, unimplemented);
export const capacityOverrideDeleteOperation = implement(capacityOverrideDelete, unimplemented);
