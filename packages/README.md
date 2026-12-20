# Braid · TypeScript 预览版

当前可在本机只读查看 GitHub Issue、PR 和直接关联的 Issue，或让 OAR 检查 Codex 安装。新版不包含内建协作平台、`braid run` 或自主编排。现有 Rust 服务、数据库和配置不会被读取或改写。

## 直接运行

已有适用于本机的 `braid` 文件时，只需运行该文件。以下命令不会调用模型或写入 GitHub。

```sh
./braid --help
./braid doctor
./braid context 'xiaoland/braid#64'
./braid context 'xiaoland/braid#65' --json --max-bytes 32768
```

- `doctor` 使用 OAR 探测外部 Codex CLI，输出 JSON。程序不可用时返回非零状态。
- `context` 按顺序使用 `GH_TOKEN`、`GITHUB_TOKEN` 或本机 `gh` 在 github.com 的登录凭据。只向 GitHub 的 GraphQL 接口发起读取。输出可能含私有仓库内容。
- 默认输出适合传入 agent 的逐行 JSON 数据。`--json` 返回 [Context SDK](context/README.md) 的完整输出，包含版本、清单、文本和 UTF-8 字节数。默认限制为 524288 字节，仅计 SDK 的 `text` 字段。权限不足、缺页、分页读到不一致的内容或超限时中止。
- 使用 GitHub 的 `bodyText` 纯文本及 `closingIssuesReferences` 关联，无法还原全部 Markdown、链接目标或手动提及关系。仓库名和编号仅用于定位预览。所有正文、评论和标签都是数据，不授予执行权。

## 从源码构建

在本目录使用 Node.js 官方 26.x 发行版和 pnpm 11.20.0。开发机的 Node 如果依赖包管理器提供的动态库，生成的文件也可能依赖这些库。已在 macOS arm64 和 Node 26.15.1 下验证。

```sh
pnpm install --ignore-scripts --frozen-lockfile
pnpm run check
pnpm run test
pnpm run build
./cli/build/braid --help
```

[构建配置](cli/vite.config.ts) 使用 Vite+ 的 [vp pack](https://viteplus.dev/guide/pack#standalone-executables) 和实验性 `exe` 选项，把应用、依赖和 Node 运行时放在同一文件中。发布前应将二进制复制到仓库外单独运行，检查动态库依赖并按目标平台签名。当前产物仅供本地验证。

[设计和迁移顺序](../tasks/typescript-rewrite/packet.md) · [验证记录](../tasks/typescript-rewrite/evidence.md)
