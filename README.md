# Claude 中文文档

基于 Next.js、MDX 和定制文档组件的 Claude Platform 简体中文文档镜像。

## 本地运行

```bash
npm install
npm run dev
```

打开 `http://localhost:3000`。

开发启动脚本会为每个进程分配独立的 `.next-dev/session-*` 编译目录，避免同时启动多个开发服务时相互覆盖 HTML、RSC 数据和客户端脚本而引发 hydration 错误。请通过 `npm run dev` 启动；指定端口可用 `npm run dev -- --port 3001`。生产构建仍使用 `.next`，可与开发服务同时运行。

## 同步官方中文文档

```bash
npm run sync:docs
```

同步脚本读取 `https://platform.claude.com/docs/zh-CN/` 的官方 Markdown 页面，并写入 `docs/`。页面中的 `source` 元字段会被移除，站内链接会转换为本地 `/docs/` 路径。

脚本使用官方 `llms.txt` 获取中文文档范围，下载至独立临时目录，并在所有文章下载、MDX 编译检查成功后才写入。地区限制 HTML、错误页、空正文和不匹配的文章 URL 都会中止同步，保留原网站。未发生内容变化的文章会保留已有翻译和排版，旧文章也会保留以避免旧链接失效。

```bash
npm run sync:docs -- --dry-run  # 仅检查并输出差异报告
npm run sync:assets            # 同步文章引用的图片等资源
npm run build                 # 检查全站生产构建
node --test scripts/doc-sync-utils.test.mjs
```

如果命令行接口受地区限制，但已通过官方网页的「Open Markdown」导出文章，也可运行 `npm run sync:docs -- --from-dir /absolute/path/raw`。该目录须按 `slug/index.mdx` 存放原文，同级须有包含完整官方中文 Markdown URL 清单的 `targets.json`；缺少任何一篇都会中止写入。同级可选的 `headings.json`、`navigation.json` 用于一并更新官方目录锚点和分类导航。原文基线与每次同步报告保存在被 Git 忽略的 `.docs-sync-staging/` 内。

## Vercel

项目使用 Next.js App Router，可直接导入 Vercel。构建命令为 `npm run build`。
