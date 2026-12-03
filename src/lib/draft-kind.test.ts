import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backlogDraftKinds, draftKindKey, readBacklogDraftKind, writeDraftKind } from './draft-kind.ts';

function fakeStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => [...map.keys()][index] ?? null,
    removeItem: (key) => void map.delete(key),
    setItem: (key, value) => void map.set(key, value),
  };
}

describe('draft-kind', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', fakeStorage());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('初めて開いたときはタスク', () => {
    expect(readBacklogDraftKind()).toBe('task');
  });

  it.each(backlogDraftKinds)('種類 %s を覚えて、読み直しても返す', (kind) => {
    writeDraftKind(kind);
    expect(readBacklogDraftKind()).toBe(kind);
  });

  it('知らない値はタスクに戻す', () => {
    vi.stubGlobal('localStorage', fakeStorage({ [draftKindKey]: 'sprint' }));
    expect(readBacklogDraftKind()).toBe('task');
  });

  it('localStorage に触れない端末でも、読むとタスク、書いても落ちない', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    });
    expect(readBacklogDraftKind()).toBe('task');
    expect(() => writeDraftKind('story')).not.toThrow();
  });

  it('並びはエピック、ストーリー、バグ、タスク、サブタスク', () => {
    expect([...backlogDraftKinds]).toEqual(['epic', 'story', 'bug', 'issueTask', 'task']);
  });
});
