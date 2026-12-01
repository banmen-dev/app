import { createContext } from 'svelte';

export class NotificationCount {
  #count = $state<number | null>(null);
  #pendingWrite = $state.raw<Promise<void> | null>(null);
  #issued = 0;
  #applied = 0;

  get count(): number | null {
    return this.#count;
  }

  get pendingWrite(): Promise<void> | null {
    return this.#pendingWrite;
  }

  // 絞り込みや同じ組織内の画面移動をまたいでも、既読操作は1件ずつ送る。
  beginWrite(): (() => void) | null {
    if (this.#pendingWrite) return null;
    let resolve!: () => void;
    this.#pendingWrite = new Promise<void>((finish) => {
      resolve = finish;
    });
    return () => {
      this.#pendingWrite = null;
      resolve();
    };
  }

  // 枠の取得が遅れても、一覧や既読操作から受け取った新しい件数を上書きしない。
  observe(): (count: number) => void {
    const revision = ++this.#issued;
    return (count) => {
      if (revision < this.#applied) return;
      this.#applied = revision;
      this.#count = count;
    };
  }

  afterWrite(count: number | undefined): void {
    // Worker を旧版に切り戻すと、既読の応答には件数がない。
    const next = count ?? (this.#count === null ? null : Math.max(0, this.#count - 1));
    if (next !== null) this.observe()(next);
  }
}

export const [getNotificationCount, provideNotificationCount] = createContext<() => NotificationCount | null>();
