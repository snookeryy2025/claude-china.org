import fs from 'node:fs';
import path from 'node:path';
import matter from 'gray-matter';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkMdx from 'remark-mdx';
import remarkGfm from 'remark-gfm';

const parser = unified().use(remarkParse).use(remarkMdx).use(remarkGfm);

export function validateMarkdown(source, slug) {
  if (!/^---\r?\n/.test(source) || /^\s*(?:<!doctype|<html)/i.test(source)) throw new Error(`${slug}: 返回的不是文档 Markdown`);
  const { data, content } = matter(source);
  if (typeof data.title !== 'string' || !data.title.trim() || !content.trim()) throw new Error(`${slug}: 文档标题或正文为空`);
  if (/app unavailable|access denied|just a moment/i.test(data.title)) throw new Error(`${slug}: 返回了访问限制页面`);
  if (data.url) {
    const pathname = new URL(data.url, 'https://platform.claude.com').pathname;
    if (pathname.replace(/^\/docs\/(?:zh-CN\/)?/, '').replace(/\/$/, '') !== slug) throw new Error(`${slug}: 文档 URL 与请求不一致：${data.url}`);
  }
  return { data, content };
}

// Links and media in code examples must remain verbatim, including nested fences.
export function outsideCode(source, transform) {
  let fence;
  return source.split(/(?<=\n)/).map(line => {
    const match = line.match(/^\s*(`{3,}|~{3,})/);
    if (match && !fence) { fence = match[1]; return line; }
    if (fence) {
      if (match && match[1][0] === fence[0] && match[1].length >= fence.length && /^\s*(?:`+|~+)\s*$/.test(line)) fence = undefined;
      return line;
    }
    return transform(line);
  }).join('');
}

export function normalizeMarkdown(source) {
  const frontmatter = source.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/)?.[0];
  if (!frontmatter) throw new Error('缺少文档元信息');
  const rewrite = text => text
    .replace(/https:\/\/platform\.claude\.com\/docs\/(?:zh-CN|en)\//g, '/docs/')
    .replace(/(\b(?:href|src|image|imageDark|poster)=["']|\]\()\/docs\/(?:zh-CN|en)\//g, '$1/docs/')
    .replace(/(\/docs\/[\w\-/]+)\.md(?=[)#"'])/g, '$1');
  return rewrite(frontmatter.replace(/^source:.*(?:\r?\n|$)/m, '')) + outsideCode(source.slice(frontmatter.length), rewrite);
}

// Ignore export-only formatting changes when preserving local translations.
export function fingerprint(source) {
  const { data, content } = matter(source);
  delete data.source;
  return JSON.stringify({ metadata: data, tree: parser.parse(content) }, (key, value) =>
    key === 'position' || key === 'data' && value?.estree ? undefined : value);
}

export function localizeExistingAssets(source, publicRoot) {
  return outsideCode(source, line => line.replace(/https:\/\/(?:media\.)?platform\.claude\.com(\/docs\/[^\s)"'>]+)/g, (url, pathname) => {
    if (!/\.(?:svg|png|jpe?g|gif|webp|avif|mp4|webm|pdf)(?:\?.*)?$/i.test(pathname)) return url;
    return fs.existsSync(path.join(publicRoot, pathname.split('?')[0])) ? pathname : url;
  }));
}

export function preserveModelCards(incoming, current) {
  const cards = current.match(/<ModelCards>[\s\S]*?<\/ModelCards>/)?.[0];
  if (!cards) return incoming;
  const list = incoming.match(/(?:^\* \[Claude [^\n]+\n)+/m)?.[0];
  if (list) {
    const hrefs = [...list.matchAll(/\]\(([^)]+)\)/g)].map(m => m[1]);
    if (hrefs.length && hrefs.every(href => cards.includes(`href="${href}"`))) incoming = incoming.replace(list, `${cards}\n`);
  }
  return incoming;
}
