import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { dictionary, format, word } from '../src/shared/vocabulary.ts';

describe('言葉の辞書', () => {
  test('項目はキーごとに空でない文字列1つ', () => {
    for (const [key, text] of Object.entries(dictionary)) {
      assert.equal(typeof text, 'string', key);
      assert.notEqual(text, '', key);
    }
  });

  test('言葉づかいを選ぶ項目を持たない（選べないため）', () => {
    for (const [key, text] of Object.entries(dictionary)) {
      assert.doesNotMatch(key, /vocab/i, key);
      for (const name of ['言葉づかい', 'ゲームの言葉', 'スクラムの言葉'])
        assert.ok(!text.includes(name), `${key}: ${name}`);
    }
  });

  test('列の節の説明は、切り替えを前提にした「言葉づかい」を含まない', () => {
    assert.ok(!dictionary.columnsDesc.includes('言葉づかい'));
    assert.ok(dictionary.columnsDesc.includes('名前は付けたままで、訳しません。'));
  });

  test('format は名前を埋め、params に無い名前はそのまま残す', () => {
    assert.equal(format('{page} - {app}', { page: '今日やること', app: 'Banmen' }), '今日やること - Banmen');
    assert.equal(format('API: {status}（版 {version}）', { status: 'ok' }), 'API: ok（版 {version}）');
    assert.equal(format('{count} 件', { count: 0 }), '0 件');
    assert.equal(format('置き換えなし'), '置き換えなし');
  });

  test('word はスクラムの言葉を引く', () => {
    assert.equal(word('task'), 'サブタスク');
    assert.equal(word('organization'), '組織');
  });

  test('作業の最小単位をサブタスクと呼ぶ', () => {
    for (const [key, text] of Object.entries(dictionary)) {
      if (key === 'issueTask') assert.equal(text, 'タスク');
      else assert.doesNotMatch(text, /(?<!サブ)タスク/, key);
    }
    assert.match(word('taskTemplateDescription'), /ストーリーとサブタスクの並び/);
  });

  test('題名の組み立ては辞書の1項目で、画面の既定の題名は辞書の名前と同じ', () => {
    const html = readFileSync(new URL('../src/app.html', import.meta.url), 'utf8');
    assert.equal(/<title>([^<]*)<\/title>/.exec(html)?.[1], dictionary.appName);
    assert.equal(word('pageTitle', { page: word('pageToday'), app: word('appName') }), '今日やること - Banmen');
  });

  test('最初の読み込みで出す文（src/app.html の #boot-loading）は辞書と同じ', () => {
    const html = readFileSync(new URL('../src/app.html', import.meta.url), 'utf8');
    const text = (selector: string) => new RegExp(`<span class="${selector}">([^<]*)`).exec(html)?.[1]?.trim();
    assert.equal(text('boot-failed'), dictionary.loadFailedTitle);
    assert.equal(/<span class="boot-failed">[^<]*<a href="">([^<]*)<\/a>/.exec(html)?.[1], dictionary.retry);
  });

  test('ホーム画面に出る名前（iOS の追加時の名前とマニフェスト）は辞書の名前と同じ', () => {
    const html = readFileSync(new URL('../src/app.html', import.meta.url), 'utf8');
    const iosTitle = /<meta\s[^>]*name="apple-mobile-web-app-title"[^>]*content="([^"]*)"/.exec(html)?.[1];
    assert.equal(iosTitle, dictionary.appName);
    const manifest = JSON.parse(readFileSync(new URL('../static/manifest.webmanifest', import.meta.url), 'utf8')) as {
      name: string;
      short_name: string;
    };
    assert.equal(manifest.name, dictionary.appName);
    assert.equal(manifest.short_name, dictionary.appName);
  });

  // ロゴの見える文字（brandName）と読み上げの名前（appName）が食い違うと WCAG 2.5.3 に反する（docs/design.md の「ロゴ」）
  test('ロゴの横の文字はサービス名と同じ', () => {
    assert.equal(dictionary.brandName, dictionary.appName);
  });
});
