# Braid · TypeScript 预览版

当前可在本机管理 agent 和仓库绑定、模拟事件匹配、只读查看 GitHub 工作记忆，或让 OAR 检查 Codex 安装。新版不包含内建协作平台、`braid run` 或自主编排。现有 Rust 服务、数据库和配置不会被读取或改写。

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

## 用 Web 和 CLI 管理同一份配置

在运行 `braid` 的终端设置专用环境变量 `BRAID_ADMIN_TOKEN`。选用随机令牌，至少 16 个可打印的非空格 ASCII 字符。不要复用 GitHub 凭据。可用以下命令从终端无回显地读入令牌，再启动服务。

```sh
read -rs BRAID_ADMIN_TOKEN
export BRAID_ADMIN_TOKEN
./braid serve --data "$HOME/.braid-preview"
```

打开 [本机管理台](http://127.0.0.1:7341)，输入同一令牌。服务只监听本机。首次使用时先在「Agent 定义」添加一个角色，然后在「仓库绑定」指定目标和允许发起的 GitHub 用户。新增第二个仓库时复用现有角色。修改角色会影响所有引用它的绑定。可以暂停单条绑定，也可以在保存前填写模拟发起人，检查请求会匹配谁。

另开终端，设置相同的环境变量。若需更换端口，服务与管理命令均传入 `--port`。Web 可导入和导出相同的 JSON 文件。

```sh
./braid config > config.json
./braid preview event.json --config config.json
./braid apply config.json
./braid preview event.json
./braid config 0
./braid reviews 'xiaoland/braid#65'
```

例如全新服务可将下列内容写入 `config.json`。已有配置时应先导出当前版本，在该文件上修改。每次应用都完整替换配置，版本号由服务递增。历史版本仍可通过 `braid config <版本号>` 导出。发生冲突时先读取最新版再合并修改。

```json
{
  "version": 0,
  "agents": [
    { "name": "reviewer", "runtime": "codex", "instructions": "检查变更可能导致的回归。" }
  ],
  "bindings": [
    {
      "repository": "example/api",
      "event": "review_requested",
      "target": "example/reviewers",
      "agent": "reviewer",
      "allow": ["planner"]
    }
  ]
}
```

把以下示例保存为 `event.json`。将 `actor` 改为不在允许名单中的用户可验证拒绝路径。

```json
{
  "repository": "example/api",
  "event": "review_requested",
  "target": "example/reviewers",
  "actor": "planner"
}
```

服务在专用目录的 `braid-control.sqlite3` 中保存每次配置快照。角色说明和导出文件均为明文，不要填入密钥。管理 API 的 JSON 请求上限为 1 MiB。匹配预览接受 `issue_assigned`、`pull_request_assigned` 和 `review_requested`，只有评审请求可指定团队。Codex 和 Pi 只是可选的运行时名称。模拟输入不证明真实身份或运行时可用性，匹配成功不会接收 webhook、启动会话或发布评审。

## 检查真实 PR 上的评审请求

`braid reviews 'owner/repo#123'` 同时需要本机管理服务和 GitHub 读取权限。命令先取当前配置，再查询 GitHub 上仍有效的请求。它以用户或团队的节点 ID 关联最近 100 条请求和撤回记录，输出配置版本、PR 的 base 和 head、请求及事件标识和匹配结果。仓库和登录名用于绑定预览。请求已撤回时不会根据历史事件重新创建。当前请求超过 100 条会报错，无法判断最近一次发起人时不匹配。读取结束后的变化不会自动更新，结果仅供检查。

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
