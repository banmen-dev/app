import { render } from 'svelte/server';
import { expect, test } from 'vitest';
import AttrChip from './AttrChip.svelte';

const html = (props: { iconOnly?: boolean; locked?: string }) =>
  render(AttrChip, {
    props: { attr: '担当', text: 'ミナト', options: [], current: 'minato', onselect: () => {}, ...props },
  }).body;

test('アイコンだけのボタンで押せないときは、title を「名前 — 理由」にする', () => {
  expect(html({ iconOnly: true, locked: '完了したタスク' })).toContain('title="ミナト — 完了したタスク"');
});

test('名前が見えるチップで押せないときは、title を理由だけにする', () => {
  expect(html({ locked: '完了したタスク' })).toContain('title="完了したタスク"');
});

test('押せるときは、title を名前にする', () => {
  expect(html({ iconOnly: true })).toContain('title="ミナト"');
});
