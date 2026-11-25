import test from 'node:test';
import assert from 'node:assert/strict';
import { validateMarkdown, normalizeMarkdown, fingerprint } from './doc-sync-utils.mjs';

test('rejects successful HTTP responses containing a region block or the wrong article', () => {
  assert.throws(() => validateMarkdown('<!DOCTYPE html><title>App unavailable</title>', 'intro'));
  assert.throws(() => validateMarkdown('---\ntitle: App unavailable\n---\nBlocked', 'intro'));
  assert.throws(() => validateMarkdown('---\ntitle: 简介\nurl: /docs/get-started\n---\n正文', 'intro'));
  assert.equal(validateMarkdown('---\ntitle: 简介\nurl: /docs/intro\n---\n正文', 'intro').data.title, '简介');
});

test('removes only source metadata and preserves fenced examples verbatim', () => {
  const sample = '---\ntitle: 文档\nsource: upstream\nurl: https://platform.claude.com/docs/zh-CN/intro\n---\n[指南](https://platform.claude.com/docs/en/get-started.md)\n````markdown\nsource: preserve\n```text\nhttps://platform.claude.com/docs/en/home\n```\n````\n[简介](/docs/zh-CN/intro)\n';
  const normalized = normalizeMarkdown(sample);
  assert.ok(!normalized.includes('source: upstream'));
  assert.ok(normalized.includes('url: /docs/intro'));
  assert.ok(normalized.includes('[指南](/docs/get-started)'));
  assert.ok(normalized.includes('source: preserve\n```text\nhttps://platform.claude.com/docs/en/home\n```'));
  assert.ok(normalized.includes('[简介](/docs/intro)'));
});

test('ignores table padding but detects actual content, code, and metadata updates', () => {
  const before = '---\ntitle: 文档\n---\n| 参数 | 值 |\n| --- | --- |\n| key | value |\n';
  const formatted = '---\ntitle: 文档\n---\n| 参数    | 值     |\n| ------- | ------ |\n| key     | value  |\n';
  assert.equal(fingerprint(before), fingerprint(formatted));
  assert.notEqual(fingerprint(before), fingerprint(before.replace('value', 'updated')));
  assert.notEqual(fingerprint(before), fingerprint(before.replace('title: 文档', 'title: 新文档')));
  assert.notEqual(fingerprint(before + '\n```js\nversion=1\n```'), fingerprint(before + '\n```js\nversion=2\n```'));
});
