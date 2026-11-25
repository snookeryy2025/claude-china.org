import fs from 'node:fs/promises';
import path from 'node:path';
import { compile } from '@mdx-js/mdx';
import matter from 'gray-matter';
import remarkGfm from 'remark-gfm';
import remarkDocLiterals from '../lib/remark-doc-literals.js';
import { validateMarkdown, normalizeMarkdown, fingerprint, localizeExistingAssets, preserveModelCards } from './doc-sync-utils.mjs';

const origin = 'https://platform.claude.com';
const docsRoot = path.resolve('docs');
const cacheRoot = path.resolve('.docs-sync-staging');
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
if (args.includes('--from-dir') && !args[args.indexOf('--from-dir') + 1]) throw new Error('--from-dir 缺少目录');
const from = args.includes('--from-dir') ? path.resolve(args[args.indexOf('--from-dir') + 1]) : null;
const metadataDir = from && path.dirname(from);

async function read(file) { try { return await fs.readFile(file, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return null; throw error; } }
async function files(dir, prefix = '') {
  const result = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const name = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) result.push(...await files(path.join(dir, entry.name), name));
    else if (entry.name === 'index.mdx') result.push(name);
  }
  return result.sort();
}
async function getText(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(45000), headers: { 'user-agent': 'ClaudeDocsMirror/1.0' } });
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${url}`);
  if (new URL(response.url).hostname !== 'platform.claude.com' || /text\/html/i.test(response.headers.get('content-type') || '')) throw new Error(`文档接口重定向或返回了 HTML：${response.url}`);
  return response.text();
}

await fs.mkdir(cacheRoot, { recursive: true });
// A fresh directory prevents old staging files from entering a new sync.
const runRoot = await fs.mkdtemp(path.join(cacheRoot, 'run-'));
let targets;
if (from) {
  const inventory = await read(path.join(metadataDir, 'targets.json'));
  if (!inventory) throw new Error('--from-dir 需要同级 targets.json，以检查导出是否完整');
  targets = JSON.parse(inventory);
} else {
  const index = await getText(`${origin}/llms.txt`);
  // Generated English API reference pages have no Chinese export.
  const sections = [...index.matchAll(/### ([^\n]+)\n([\s\S]*?)(?=\n### |$)/g)].filter(m => m[1] !== 'API Reference');
  targets = [...new Set(sections.flatMap(m => [...m[2].matchAll(/https:\/\/platform\.claude\.com\/docs\/en\/([^\s)]+)\.md/g)].map(match => match[0].replace('/en/', '/zh-CN/'))))];
}
if (!Array.isArray(targets) || !targets.length) throw new Error('官方文档清单为空');
const queue = [...new Set(targets)];
const downloaded = new Map();
const failures = [];
async function worker() {
  while (queue.length) {
    const url = queue.shift();
    try {
      const parsed = new URL(url);
      if (parsed.origin !== origin || !/^\/docs\/zh-CN\/[\w/-]+\.md$/.test(parsed.pathname)) throw new Error(`不支持的文档路径：${url}`);
      const slug = parsed.pathname.replace('/docs/zh-CN/', '').replace(/\.md$/, '');
      const relative = `${slug}/index.mdx`;
      const source = from ? await fs.readFile(path.join(from, relative), 'utf8') : await getText(url);
      validateMarkdown(source, slug);
      const normalized = normalizeMarkdown(source);
      downloaded.set(relative, normalized);
      const destination = path.join(runRoot, relative);
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await fs.writeFile(destination, normalized);
      if (downloaded.size % 25 === 0) console.log(`已读取 ${downloaded.size}/${targets.length}`);
    } catch (error) { failures.push({ url, error: error.message }); }
  }
}
await Promise.all(Array.from({ length: from ? 1 : 6 }, worker));
if (failures.length) {
  await fs.writeFile(path.join(runRoot, 'failures.json'), JSON.stringify(failures, null, 2) + '\n');
  throw new Error(`${failures.length} 篇文章读取失败，本地文档未修改。详情：${path.join(runRoot, 'failures.json')}\n${failures.slice(0, 4).map(f => `${f.url}: ${f.error}`).join('\n')}`);
}

const report = { checked: downloaded.size, added: [], updated: [], unchanged: [], retained: [] };
const writes = new Map();
for (const [relative, incoming] of downloaded) {
  const current = await read(path.join(docsRoot, relative));
  const baseline = await read(path.join(cacheRoot, 'baseline', relative)) || await read(path.join(cacheRoot, relative));
  let next = localizeExistingAssets(preserveModelCards(incoming, current || ''), path.resolve('public'));
  let unchanged = next === current;
  if (current && !unchanged) {
    try { unchanged = fingerprint(next) === fingerprint(current) || baseline && fingerprint(incoming) === fingerprint(normalizeMarkdown(baseline)); } catch { /* Compilation below reports invalid MDX. */ }
  }
  if (unchanged) { report.unchanged.push(relative); next = current; }
  else { (current ? report.updated : report.added).push(relative); writes.set(relative, next); }
  // Validate every page before changing any live document.
  await compile(matter(next).content, { remarkPlugins: [remarkGfm, remarkDocLiterals] });
}
const existing = await files(docsRoot);
report.retained = existing.filter(file => !downloaded.has(file));
await fs.writeFile(path.join(runRoot, 'report.json'), JSON.stringify(report, null, 2) + '\n');
console.log(`检查 ${report.checked} 篇，新增 ${report.added.length} 篇，更新 ${report.updated.length} 篇，保留 ${report.unchanged.length} 篇。`);
if (report.retained.length) console.log(`另保留 ${report.retained.length} 篇旧文章，避免破坏旧链接。`);
console.log(`同步报告：${path.join(runRoot, 'report.json')}`);
if (!dryRun) {
  for (const [relative, source] of writes) {
    await fs.mkdir(path.dirname(path.join(docsRoot, relative)), { recursive: true });
    await fs.writeFile(path.join(docsRoot, relative), source);
  }
  const pages = [...new Set([...existing, ...downloaded.keys()])].sort();
  await fs.writeFile(path.join(docsRoot, 'index.json'), JSON.stringify({ language: 'zh-CN', pages, updatedAt: new Date().toISOString() }, null, 2) + '\n');
  if (metadataDir) {
    for (const [name, destination] of [['headings.json', 'lib/official-headings.json'], ['navigation.json', 'lib/official-navigation.json']]) {
      const update = await read(path.join(metadataDir, name));
      if (!update) continue;
      const previous = JSON.parse(await fs.readFile(destination, 'utf8'));
      await fs.writeFile(destination, JSON.stringify({ ...previous, ...JSON.parse(update) }, null, 2) + '\n');
    }
  }
  for (const [relative, source] of downloaded) {
    const destination = path.join(cacheRoot, 'baseline', relative);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(destination, source);
  }
  console.log('本地中文文档及索引已更新。请继续运行 npm run sync:assets 和 npm run build。');
}
