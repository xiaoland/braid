# Braid 操作手册

服务持有配置、任务和 GitHub 写回权限。工作节点运行 OAR。管理台与 CLI 共用同一个本机服务。每个节点同一时刻执行一轮工作。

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
- 使用 GitHub 的 `bodyText` 纯文本及 `closingIssuesReferences` 关联，无法还原全部 Markdown、链接目标或手动提及关系。工作项使用 GitHub 节点 ID，仓库名和编号用于寻址。所有正文、评论和标签都是数据，不授予执行权。

## 用 Web 和 CLI 管理同一份配置

在运行 `braid` 的终端设置专用环境变量 `BRAID_ADMIN_TOKEN`。选用随机令牌，至少 16 个可打印的非空格 ASCII 字符。不要复用 GitHub 凭据。可用以下命令从终端无回显地读入令牌，再启动服务。

```sh
read -rs BRAID_ADMIN_TOKEN
export BRAID_ADMIN_TOKEN
./braid serve --data "$HOME/.braid-ts"
```

打开 [本机管理台](http://127.0.0.1:7341)，输入同一令牌。服务只监听本机。首次使用时先在「Agent Profile」添加一个角色，然后在「仓库绑定」指定目标和允许发起的 GitHub 用户。新增第二个仓库时复用现有角色。修改角色会影响所有引用它的绑定。可以暂停单条绑定，也可以在保存前填写模拟发起人，检查请求会匹配谁。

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
    { "name": "developer", "runtime": "codex", "model": "gpt-6.2-sol", "instructions": "调研现有实现，完成需求并验证。遇到需要开发者决定的问题，先提问。" },
    { "name": "reviewer", "runtime": "codex", "model": "gpt-6.2-sol", "instructions": "检查变更可能导致的回归。" }
  ],
  "bindings": [
    {
      "repository": "example/api",
      "event": "issue_assigned",
      "target": "maintainer",
      "agent": "developer",
      "allow": ["maintainer", "assistant[bot]"],
      "development": {}
    },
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

服务在专用目录的 `braid-control.sqlite3` 中保存每次配置快照。角色说明和导出文件均为明文，不要填入密钥。管理 API 的 JSON 请求上限为 1 MiB。匹配预览接受 `issue_assigned`、`pull_request_assigned` 和 `review_requested`，只有评审请求可指定团队。模拟输入不证明真实身份或运行时可用性，匹配成功不会接收 webhook、启动会话或发布评审。

## Agent Profile

`agents` 中每个具名条目就是一份 Profile。仓库绑定通过 `agent` 引用它。可以在管理台编辑，也可以修改导出的 JSON 后用 `braid apply` 保存。例子中的开发角色允许联网安装依赖。

```json
{
  "name": "developer",
  "runtime": "codex",
  "model": "gpt-6.2-sol",
  "effort": "high",
  "permissions": "workspace-write-network",
  "instructions": "完成需求并实际运行相关测试，说明未验证的部分。"
}
```

`effort` 可选 `low`、`medium`、`high`、`xhigh`，省略时使用 `high`。请选择模型支持的值。运行权限仅在 Issue 开发和 PR 修改时生效。Issue 讨论和 PR 评审始终只读。用 `braid preview` 查看具体绑定生效的权限。

| 运行时 | `permissions` | 开发时的行为 |
|---|---|---|
| Codex、Pi | `read-only` | 只给出文字反馈，控制端拒收文件变更 |
| Codex | `workspace-write`（默认） | 写入工作区，命令离线 |
| Codex | `workspace-write-network` | 写入工作区，允许命令联网，包括依赖安装脚本 |
| Pi | `edit-only` | 可编辑，禁用 Bash |
| Pi | `all-tools`（默认） | 启用运行时的开发工具，网络边界由节点提供 |

配置只能选择受支持的权限。不能在 Profile 中填密钥、任意启动参数或节点文件路径。联网开发会让仓库代码接触节点可达的服务，请在节点侧限制可达范围。升级时先更新所有 worker，再使用新权限。修改 Profile 会让使用旧配置且仍在排队或执行的任务失效。

## 从 Issue 开始开发

在管理台选择「Issue 指派 · 开发并开 PR」。对应的 JSON 是上例中的 `development: {}`，基线默认为仓库默认分支。若要面向维护分支，填入分支短名，例如 `"development": {"base": "release/2.x"}`。省略 `development` 时只讨论，已有绑定保持原权限。

1. 允许名单中的开发者或个人助手创建需求，指派给项目 agent。普通 GitHub App 可使用下文的点名入口。服务核验身份及当前请求。正文里的账号、命令和分支名不能授予权限。
2. 节点从固定的基线提交独立检出，调研、实现和验证。无文件变更时服务只回复。启用发布后，有改动时服务创建 `braid/issue-<编号>`，提交代码并开草稿 PR，在说明中引用原 Issue。基线分支保持不变。
3. 可单独请求评审。要继续开发，在原 Issue 或该 PR 的普通评论里用 `@braid` 开头提出要求。保留 Issue 的指派即可。新会话同时读取需求、PR、评审和线程，在原 PR 的当前提交上修改。评审意见、推送和普通留言不会自行触发开发。
4. 续办要求同仓库、同发布 App、同基线、同开发分支且仅有一个匹配的开放 PR。仅有同名分支时不会接管。PR 入口核对最近 100 条普通评论。发布中断时先核对远端分支、提交、PR 和任务回执，再用 `braid check` 确认，避免重复交付。

## 检查真实 PR 上的评审请求

`braid reviews 'owner/repo#123'` 同时需要本机管理服务和 GitHub 读取权限。命令先取当前配置，再查询 GitHub 上仍有效的请求。它以用户或团队的节点 ID 关联最近 100 条请求和撤回记录，输出配置版本、PR 的 base 和 head、请求及事件标识和匹配结果。仓库和登录名用于绑定预览。请求已撤回时不会根据历史事件重新创建。当前请求超过 100 条会报错，无法判断最近一次发起人时不匹配。读取结束后的变化不会自动更新，结果仅供检查。

## 接通 GitHub

在目标仓库安装专用 GitHub App。读取上下文需要仓库内容、Issue 和 PR 的读权限。按实际需要再授予对应写权限。Issue 回复需要 Issues 写，PR 评论和评审需要 Pull requests 写，建分支和提交代码需要 Contents 写。创建草稿 PR 的令牌同时需要 Contents 读和 Pull requests 写。请确认仓库支持草稿 PR。节点检出用的临时令牌只读单个仓库的内容。服务通过 GitHub API 主动读取，不需要公网入口或 webhook。

在只允许运维人员访问的服务账户下设置以下环境变量。两个令牌应分别随机生成。管理令牌只给管理员。工作令牌只在受信节点和控制端之间共享。

```sh
export BRAID_APP_ID=123456
export BRAID_APP_KEY_FILE=/private/path/to/app.pem
read -rs BRAID_ADMIN_TOKEN
read -rs BRAID_WORKER_TOKEN
export BRAID_ADMIN_TOKEN BRAID_WORKER_TOKEN
./braid serve --data "$HOME/.braid-ts" --github
```

- 默认每 30 秒按仓库同步开放工作项的变化。服务保存同步位置，读取失败时保留进度并在管理台显示错误。首次启用从当前时间开始。手动执行 `braid sync 'owner/repo#123'` 可核对已有指派和请求，可能立即触发真实任务。
- 任务入队和交付时都需启用 `--publish` 才会写回。预览期间入队的任务和升级前没有权限记录的旧任务始终只做预览，包括重启、重试和重新同步。请用新事件发起正式任务。执行中的外部请求无法撤回。
- `target` 指 GitHub 上被指派或被请求的人或团队，`allow` 限制有权发起的人和机器人。发布者为安装的 App。以实际 GitHub 账号为准，机器人登录名要包含 `[bot]`。同一 App 写回的评论不触发任务。使用不同身份的外部 agent 可以发起工作。
- 指派事件分别为 `issue_assigned` 和 `pull_request_assigned`。指派和发起人均需符合绑定。后续以 `@braid` 开头的评论还会核对评论作者。一次回读只选当前指派下最新的有效请求。评审使用 `review_requested`，撤回后再请求即使提交未变也是新任务。引用、普通留言与推送不授予执行权。
- 每次执行前和发布前复核有效配置、请求和 GitHub 内容。上下文预算为 512 KiB。PR 实现限同仓库非默认、非目标分支。提交带预期 head，最多 100 个文件，写入内容合计 512 KiB。支持普通非可执行文件与删除，不处理工作流、Git 元数据、软链接或子模块。评审固定到提交，只发表意见。评论和评审无法与最后一次平台读取组成原子事务。
- 评审使用请求中的 base、head 及其合并基点。序列化后不超过 64 KiB 的材料附带完整补丁。更大的补丁提供变更统计和工作区内的索引，Codex 和 Pi 均可按索引读取最多 16 KiB 的补丁页。单份补丁的本地上限是 128 MiB，超限会报错。二进制改动提供 Git 摘要。评审意见需说明实际检查范围和未覆盖内容，任务结束后清理分页材料。
- 服务目录保存配置历史、任务元数据、执行回复和回执。它们可能包含私有内容，请用专用账户和受限目录。每个数据库只运行一个服务实例。工作节点是受信执行环境，持有令牌的节点可以领取配置允许的工作，需与不受信主机隔离。

## GitHub App 点名

能指派项目 agent 或请求它评审时，直接绑定平台上的目标身份。不要将开发者自己的账号当作 agent。普通 GitHub App 未出现在候选列表时，把 `target` 设为当前安装的真实机器人账号，另填 `mention` 短名。下面三条绑定可放入同一份配置的 `bindings`，需替换仓库、App 和允许发起人。开发和评审复用前文的两个 agent。

```json
[
  { "repository": "example/api", "event": "issue_assigned", "target": "my-app[bot]", "mention": "braid", "agent": "developer", "allow": ["maintainer"], "development": {} },
  { "repository": "example/api", "event": "pull_request_assigned", "target": "my-app[bot]", "mention": "braid", "agent": "developer", "allow": ["maintainer"] },
  { "repository": "example/api", "event": "review_requested", "target": "my-app[bot]", "mention": "braid-review", "agent": "reviewer", "allow": ["maintainer"] }
]
```

- 在 Issue 发新评论 `@braid 请按上面的验收条件实现`，无需先指派。去掉 `development` 后只允许讨论。需要非默认分支时设置 `"development": {"base": "develop"}`。
- 在 PR 的主讨论发 `@braid 请按评审修改` 可改稿，发 `@braid-review 检查回归` 只发表评审。两条 PR 绑定的短名必须不同。没有对应绑定就不会授予该权限。
- 点名必须在可见新评论的开头，短名后接空白或结束。服务从最近 100 条指派变化与评论中按绑定选择最新有效点名。评论作者须在允许名单内，且不能是当前 App。普通自指派、正文、引用、隐藏评论、编辑已处理的评论均不会发起新任务。移除点名或暂停绑定会使未交付的请求在复核时失效。
- 原生指派仍支持在现有指派下用 `@braid` 续办。若同时配置了同名 App 入口，点名只由该入口处理，暂停后也不会改投给其他角色。

## 启动节点

在独立终端或隔离主机上配置同一个 `BRAID_WORKER_TOKEN`、模型凭据和 Git。不要交给节点控制端的私钥或管理令牌。Codex 节点需在 PATH 中提供 Codex CLI，使用 OpenAI API key。下面以单机为例。

```sh
read -rs BRAID_WORKER_TOKEN
read -rs OPENAI_API_KEY
export BRAID_WORKER_TOKEN OPENAI_API_KEY
./braid worker local --data "$HOME/.braid-worker"
```

一次性领取可加 `--once`。每个进程提供一个执行槽位，使用不同的节点名。控制端只监听回环地址。远端节点可通过 SSH 转发同一端口，例如在节点运行 `ssh -NT -L 127.0.0.1:7341:127.0.0.1:7341 controller`。服务、CLI 和节点均支持 `--port`。

### 节点本地说明

在 worker 启动时用 `--instructions` 读取一份本地文本。修改后重启该进程。内容随每次会话发送给模型，不进入控制端的配置、导出或调度。只写使用说明，不要放令牌和私钥。

```sh
./braid worker local --data "$HOME/.braid-worker" --instructions /etc/braid/worker.md
```

例如，Linux 节点可以在本地运行跨平台测试，在需要 Apple SDK 时通过节点维护的构建命令验证。将命令放进 worker 的 `PATH`，或者在说明中写明如何使用 `ssh -F /etc/braid/ssh_config build-mac`。使用远端之前需要节点确实拥有相应访问权，且本轮允许运行联网命令。为构建入口限定目标和权限。Braid 为每轮使用独立的 HOME，不会复制宿主机的 SSH 凭据。控制端不按操作系统、工具链或 SSH 目标筛选任务。

### Pi 运行时

Pi 节点需要本机 Node、Pi CLI 和 OAR 的 Pi 适配器。以下组合已实际调用模型，Pi 的模型名使用 `openai/gpt-6.2-sol`。Codex 的模型名使用 `gpt-6.2-sol`。建议明确指定模型，留空会使用运行时默认值。推理强度取自该角色的 Profile。

```sh
prefix="$HOME/.braid-pi"
npm install --prefix "$prefix" --ignore-scripts @botiverse/oar@0.155.4 @earendil-works/pi-coding-agent@1.9.1
export PATH="$prefix/node_modules/.bin:$PATH"
export BRAID_PI_OAR="$prefix/node_modules/@botiverse/oar"
./braid worker pi-one --runtime pi --data "$HOME/.braid-pi-work"
```

每轮使用独立的会话目录与检出目录。服务不把 GitHub 写入凭据交给模型。Codex 使用只读或工作区写入模式，模型密钥通过运行时环境提供，不写入会话文件或命令的环境变量。Pi 禁止信任项目配置，在讨论和评审时限制工具。运行时的权限选项不能代替主机隔离。处理不受信内容时，请在专用虚拟机或容器内运行节点，限制网络、可挂载目录和模型密钥权限。不要与服务共用高权限账户。正常结束会清理会话目录。强制终止后应检查遗留的 `session-*` 目录和模型凭据。

## 管理任务

Web 的运行状态区域与下面的命令使用同一接口。点击「刷新状态」获取最新结果。状态显示所有节点和最多 100 条任务，优先显示未结束的任务。

每条任务显示发起人、目标和来源。CLI 的 `source` 对应直接指派（`assignment`）、原生评审请求（`review_request`）、GitHub App 点名（`app_mention`）、指派后评论续办（`assignment_follow_up`）或来源未知（`unknown`）。App 点名同时显示实际使用的短名（`mention`）。指派后的续办会标明评论发在 Issue 或 PR，CLI 的 `commentLocation` 分别为 `issue` 或 `pull_request`，其他来源为 `null`。

| 命令 | 效果 |
| --- | --- |
| `braid status` | 输出同步错误、节点状态、任务来源、配置版本、尝试次数、回复和回执 |
| `braid drain local` / `braid enable local` | 停接新工作或恢复，不会杀掉当前执行 |
| `braid stop 12` | 撤销待执行或运行中任务的发布资格。等待节点确认后结束 |
| `braid retry 12` | 只重试 `failed` 任务，重试时重新检查有效性。部分成功的写回不允许重试 |
| `braid check 12` | 发布结果不确定时，用 App 身份及此轮唯一标识回读，不重发 |
| `braid dismiss 12` | 人工核对远端后关闭不确定记录，避免阻塞后续工作 |
| `braid release 12` | 确认失联进程已退出并保全工作区后解除写任务阻塞 |

Issue 首次交付中断时查看任务备注。若创建 PR 被拒绝，但已确认建分支和提交，任务保持 `uncertain`。先查看对应分支的提交和目标基线上的 PR。若 PR 已存在，用 `check` 核对 App 身份和回执。如果 GitHub 明确拒绝创建，先保全原提交并人工处理，再关闭未知记录。服务在记录阶段前重启时，只能提示核对远端结果。

节点每 10 秒续约，租约 60 秒。只读执行失联可以换机重新领取，旧执行失去发布资格。写任务失联时同一工作项保持阻塞。节点在数据目录的 `job-任务号-随机串` 中保留检出和本地修改。解除阻塞不会自动转移文件。请先检查、保存并按需要人工恢复改动，再发起新一轮。确认不再需要的工作目录可由节点运维清理。模型回合最长 30 分钟。

## 切换与回退

1. 先记录旧程序版本、实例目录、每个仓库的角色、身份、模型和凭据引用。检查未推送的工作区、待确认写入和只存在旧内建平台的数据。保留旧程序和数据库备份。新版不会导入或升级旧 SQLite 或 TOML。
2. 在独立目录中建立配置，从 Web 或 `braid config` 导出备份。使用独立 App 或只读权限，先试 `context`、`preview`、`reviews`，再以 `--github` 测试执行。核对当前角色、讨论、预算和代码版本。
3. 逐仓库暂停旧端接单，等待在途工作停止，核对远端回执，保全工作区。确认只有一个发布者后，才在新版启用 `--publish`。不要把历史预览结果批量重放。
4. 退回时先排空新版，处理运行中和写回未知的任务，再停止新版服务。核对已写入 GitHub 的评论和提交，恢复旧配置与旧端。只回退新版配置可导出历史版本，把声明的 `version` 改为当前版本后重新应用，不覆盖历史记录。

## 从源码构建

在 `packages/` 目录使用官方 Node.js 26.15.1 和 pnpm 11.20.0，依次运行 `pnpm install --ignore-scripts --frozen-lockfile`、`pnpm run check`、`pnpm run test` 和 `pnpm run build`。产物为 `cli/build/braid`。在 `context/` 下运行 `pnpm pack` 可单独分发 SDK。打包使用 Vite+ 的 [vp pack](https://viteplus.dev/guide/pack#standalone-executables) 和 [Node SEA](https://nodejs.org/api/single-executable-applications.html)，升级工具链后需在没有 Node 的环境重新验证。
