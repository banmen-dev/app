// 認証情報の指紋。同期の続きの状態（sync_state_json の credential）が、今の認証情報で作ったものかを見分ける。
// 平文も暗号文も状態には保存せず、鍵の版と暗号文の SHA-256 だけを残す。
// 鍵の入れ替えの書き直し（scheduled/rotate-credential-keys.ts）は、同じ関数で新しい指紋を作って状態に写し、続きの位置を捨てさせない
export async function credentialStampOf(keyVersion: number | null, ciphertext: string | null): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${keyVersion}:${ciphertext}`));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
