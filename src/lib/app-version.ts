import { readonly, writable } from 'svelte/store';
import { APP_VERSION_HEADER, DEVELOPMENT_VERSION } from '../shared/app-version.ts';

const mismatch = writable(false);
export const appVersionMismatch = readonly(mismatch);

let pageVersion = DEVELOPMENT_VERSION;

export function initAppVersion(version: string): void {
  pageVersion = version;
  mismatch.set(false);
}

export function observeApiResponse(response: Response): void {
  observeApiVersion(response.headers.get(APP_VERSION_HEADER));
}

export function observeApiVersion(apiVersion: string | null): void {
  // デプロイの途中で元と同じ版からも答えが来るため、一度出した案内はタブを読み直すまで残す。
  if (
    pageVersion !== DEVELOPMENT_VERSION &&
    apiVersion &&
    apiVersion !== DEVELOPMENT_VERSION &&
    apiVersion !== pageVersion
  ) {
    mismatch.set(true);
  }
}
