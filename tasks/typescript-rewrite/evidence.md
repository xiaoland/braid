# 重写依据和验证范围

## 2026-12-20 从真实需求开发到评审改稿

[Issue 开发与 Xenix 发版回放](delivery/README.md)覆盖从需求起步、交付草稿 PR、独立评审、在同一 PR 续办和修复部分写回诊断。#62 首次开 PR 经人工恢复，#64 用修复后的服务独立完成。此前 #61 验收只覆盖已有 PR 的实现。Xenix 是历史只读回放，GitHub 真实写回只发生在专用验收仓库。

## 2026-12-20 业务验收与在途改稿

[PR #61 的验收记录、需求和独立脚本](production/README.md)保留首次失败、修复后复验和机器可读结果。验收从没有业务实现的 PR 开始，应用需求只放在关联 Issue。通过固定提交复查实际行为，再修改需求，检查过期结果拦截、跨版本数据、评审定位和主动停止。使用独立的测试库，任务号从 1 重新开始。

## 2026-12-20 事件和调度验收

下面 PR #59 的两次修改在角色指令里写明了目标路径和预期文本。它们能证明指派、检出、执行和写回可用，无法据此判断模型是否读懂关联需求或能交付应用。

使用独立临时库，在私有仓库 `xiaoland/braid-poc-test` 运行。控制端为 macOS arm64 单文件，工作节点通过本地回环或 SSH 转发访问。Pi 1.9.1 和 Codex CLI 0.179.0 通过 OAR 0.155.4 调用 `gpt-6.2-sol` high。GitHub 使用已装 App，未改变 webhook 地址。

| 任务 | 平台证据 | 实际结果 |
| --- | --- | --- |
| 1 | [Issue #58](https://github.com/xiaoland/braid-poc-test/issues/58#issuecomment-7883639278) | 手动同步已有指派。Mac 上的 Pi 以 App 身份回复 |
| 2 | [PR #59 的首次实现](https://github.com/xiaoland/braid-poc-test/commit/abf1740e6675a50a3579aee6dabbf8f7d3a18bad) | 后台发现 GitHub 指派。WSL 检出原提交，写入 `BRAID_TS_VERIFIED`。回读仅一处预期文件修改，父提交匹配 |
| 3 | [首次评审](https://github.com/xiaoland/braid-poc-test/pull/59#pullrequestreview-6429269968) | 排空 WSL 后无法领取。Surface 领取后连接中断，节点记录模型停止，回读无评审。60 秒租约到期后，WSL 以第二个租约接管。平台只出现一条 COMMENTED，绑定到任务 2 的提交。Surface 当时出现系统内存不足，无法证明是断线原因 |
| 4 | [追问回复](https://github.com/xiaoland/braid-poc-test/issues/58#issuecomment-7883755234) | 新的受信 `@braid` 评论触发一轮 Pi 讨论。重复同步未重复回复 |
| 5 | [同提交重请](https://github.com/xiaoland/braid-poc-test/pull/59#pullrequestreview-6429288029) | 撤回期间同步得到 0 项，重请得到新任务。首次评审混入了过程说明，改为只选最终答复后在同一提交复验通过 |
| 6 | [第二次实现](https://github.com/xiaoland/braid-poc-test/commit/318556ad4026f091d35bd8970b20fcdb894d3dbe) | 改用 v2 的角色配置。新的授权评论触发 PR 修改，只追加 `round=2`，父提交为任务 2 的结果。随后同步没有新增任务 |

重新按发布者及唯一标记查询，两条 Issue 回复与两条 PR 评审均命中原 URL。验收后关闭 Issue 和 PR，未合并，删除临时分支。回读确认临时 OpenAI 服务账户已移除，原密钥返回 HTTP 401。两台远端的验收目录已清理。

## 本地回归与边界

- 从 Git 暂存树导出干净目录，用官方 Node.js 26.15.1 和 pnpm 11.20.0 冻结锁文件安装。静态检查无警告。两端归档均通过校验。macOS 签名通过本机验证，动态链接只有系统库。单独解开 SDK 包，用外部消费者验证离线构建、差异和预算。
- 共 31 项测试，覆盖 SDK 6 项与 CLI 25 项。含重放、双领竞争、撤销配置、过期回执、读写节点失联、写回结果未知、长讨论、授权发起人和跨角色权限。模拟断网与竞态回归不能证明任意故障下的远端恰好一次语义。
- 使用隔离 Helium 检查真实打包管理台。网页排空 WSL，CLI 看到 drain 状态并恢复。命令行修改配置后，网页看到 v2 和六条有回执的任务。1272 与 390 像素宽的页面均无整体横向溢出。
- 在验收数据库副本以关闭 GitHub 的服务重启，拒绝旧版本直接覆盖，用 v2 作为前提把 v1 内容恢复为 v3。再次启动验证角色、历史和六条回执。没有在生产库上执行迁移。
- Linux x64 由 WSL 的官方 Node 26.15.1 把同一份 ESM 与 Web 资源制成 SEA，在 PATH 无 Node 环境运行，并核对归档 SHA-256。macOS arm64 使用 Vite+ 原生单文件构建。GitHub Actions 仅本地静态检查，未触发发布或公证。
- 真实验收覆盖一个私有仓库、人类发起者和三个工作节点。团队、多仓库、独立 bot 发起、超长分页和丢失写回响应的边界主要依赖本地回归。首版为单控制端，节点属于同一信任域，未验证控制端高可用、非受信租户隔离或旧插件兼容。

---

以下是重写过程中各个独立切片的早期实验。各节限制只适用于相应实验。

## 为什么要重划边界

基于本地提交 `937b6ea`，不包含主工作区未提交的改动。Rust 代码量约 5.1 万行，含测试。行数只能说明迁移规模。下面的耦合在逐文件翻译后仍然存在。

| 观察 | 对重写的影响 |
| --- | --- |
| [context.rs](https://github.com/xiaoland/braid/blob/937b6ea/src/context.rs) 同时负责 GitHub 分页与漂移检查、和 Store 对账、上下文渲染。每轮在 [group/input.rs](https://github.com/xiaoland/braid/blob/937b6ea/src/group/input.rs) 加入完整上下文 | 将「有哪些事实」「哪些可见」「是否执行」分开。SDK 只处理已经规范化的事实 |
| [webhook.rs](https://github.com/xiaoland/braid/blob/937b6ea/src/webhook.rs) 把 `review_requested` 归为通用 Wake。它和 [reconcile.rs](https://github.com/xiaoland/braid/blob/937b6ea/src/producer/reconcile.rs) 都可能把配置中的 agent 身份当作自己的回声 | 评审需要明确对象和权限。实时投递与补偿必须共用归因规则，区分自身写回与其他 agent 的请求 |
| [config.rs](https://github.com/xiaoland/braid/blob/937b6ea/src/config.rs) 按仓库选第一个 Issue Profile，多个 PR Profile 由默认项消歧。[配置手册](https://github.com/xiaoland/braid/blob/937b6ea/docs/user-manual/profiles.md) 要求多仓库模式为 Profile 声明工作区 | 改为复用 agent 定义，仓库绑定显示实际目标和冲突，节点自行提供本机路径 |
| [group/provider.rs](https://github.com/xiaoland/braid/blob/937b6ea/src/group/provider.rs) 在角色提示里写入 root 拆分、分派、整合和交付条件。[run](https://github.com/xiaoland/braid/blob/937b6ea/docs/user-manual/run.md) 依赖内建平台 | 新版一并移出这两项，旧数据继续通过旧版读取 |
| [已有 Console](https://github.com/xiaoland/braid/blob/937b6ea/docs/user-manual/console.md) 同时承载平台对象编辑、OTLP 收集和运行控制 | 保留管理和诊断需求，单独评估内置存储及编辑功能是否仍需交付 |

## 本地验证

2026-12-20 在 Node 24.22.1、pnpm 11.20.0、TypeScript 7.1.2、Vite+ 1.11.1 下执行。Vite+ 报告 Oxlint 1.98.0、Oxfmt 0.83.0。显式运行 TypeScript 编译器检查和生成类型声明。

- [SDK 测试](../../packages/context/test/context.test.ts) 通过 6 项。包含关联 Issue 改稿、关闭与隐藏、折叠后内容变化、跨来源同号和无序元数据、讨论顺序与 head 变化、精确 UTF-8 预算。静态检查和构建通过。
- [独立消费者](oar-example.ts) 从打包产物导入 SDK，连接 `@botiverse/oar@0.155.4` 的 `scriptedRuntime`。三次会话 ID 各异，同一临时目录的文件保留，第二轮只有新描述，隐藏正文未进入提示。一次额外的超限输入在创建会话前失败。三次实际启动结果为两次 completed、一次故意触发的 failed，后者的外层状态也是 ended。
- 上述 SDK 和脚本运行时测试使用手工构造的规范化快照与普通目录。未验证真实 Git worktree、付费模型、外部写回、多节点或所有旧字段和插件的等价性。脚本运行时不能证明原生进程已停止、权限隔离有效或模型遵守规则。

在仓库根目录可重做上述隔离操作，安装和打包均只在本地进行。

```sh
set -e
root=$(pwd)
scratch=$(mktemp -d "${TMPDIR:-/tmp}/braid-context.XXXXXXXX")
trap 'rm -rf "$scratch"' EXIT
cd "$root/packages/context"
pnpm install --ignore-scripts --frozen-lockfile
pnpm run check
pnpm run test
pnpm run build
npm pack --ignore-scripts --pack-destination "$scratch"
cd "$scratch"
mkdir work
cp "$root/tasks/typescript-rewrite/oar-example.ts" .
printf '%s\n' '{"type":"module","private":true}' > package.json
pnpm add --ignore-scripts ./braid-context-0.0.0.tgz @botiverse/oar@0.155.4
node oar-example.ts
```

## 单文件验证

2026-12-20 在 macOS arm64 重做 SDK、CLI 和打包验证，使用官方 Node 26.15.1、pnpm 11.20.0 和 OAR 0.155.4。

| 实验 | 结果 |
| --- | --- |
| [Vercel Labs scriptc](https://github.com/vercel-labs/scriptc) 0.6.0 编译上述独立消费者 | 约 5.5 MiB。单独运行时通过三轮脚本会话和超限测试。使用显式分支收窄类型，编译器不能从原示例的 `assert.equal` 推断类型 |
| 同一编译器执行下方 Codex 探测 | 编译成功，但有 28 处语句可能在执行时抛错。实际在 OAR 的 `dist/shared/installation-cache.js` 调用 `localeCompare(b, "en")` 时触发 SC2020。相同代码在 Node 下识别 Codex CLI 0.159.3 |
| [Vite+ 打包](../../packages/cli/vite.config.ts) | `pnpm run check`、`test`、`build` 通过。将生成的 `cli/build/braid` 单独放入空目录，确认上级没有 node_modules，PATH 仅含 /usr/bin 和 /bin。约 141 MiB，`codesign --verify` 通过，`otool -L` 仅列出系统库。用 `OAR_CODEX_BIN` 指向本机程序，`doctor` 得到同一版本。此为本地签名，未做发行签名和公证 |
| 真实 GitHub 只读 | 上述单文件用 GH_TOKEN 读取 `xiaoland/braid#64`（Issue，789 字节）和 `#65`（PR，1703 字节，含关联 Issue、评论、评审及行内线程）。核对字节数、SHA-256 和逐行内容。无凭据、1 字节预算、旧命令 `run`、`platform`、`object` 均非零退出且无标准输出。未执行真实模型，也未写回 |
| [GitHub 适配器回归](../../packages/cli/test/github.test.ts) | 5 项通过，覆盖输入、可见性、未发布评审、关联项与行内线程换页、部分错误、空节点、重复游标和分页中改稿。真实读取只覆盖小样本。分页后再次完整读取能发现不一致，不能保证远端事务隔离 |

复现兼容性问题时，将以下代码保存为上述临时消费者目录中的 `probe.ts`。分别用 `node probe.ts` 和 `scriptc build probe.ts -o probe && ./probe` 运行，保持同一环境。编译成功仍要检查实际运行结果。

```ts
import { codexRuntime } from "@botiverse/oar/runtimes/codex";
const result = await codexRuntime.installation?.();
console.log(JSON.stringify(result));
if (result?.kind !== "available") process.exitCode = 1;
```

## 本机管理验收

在没有项目依赖和 Node 命令的目录中启动同一个 macOS arm64 文件，使用临时数据目录、测试令牌和独立的 Helium 浏览器配置。只监听 127.0.0.1。

- Web 创建 reviewer 和第一个仓库绑定，CLI 追加第二个仓库。旧页面再保存收到版本冲突。两个仓库仍只引用同一个 agent。
- 用允许名单内外的模拟发起人检查匹配，用重复规则确认冲突。Web 暂停后，CLI 预览同一条请求得到拒绝。重新启用后恢复匹配。
- Web 导出与 CLI 同一版本的 JSON 逐字节相同。通过 Web 导入更改后的模型名，服务重启后仍读到 v6 和新模型，历史 v2 与先前导出内容一致。320、390、768、1280 像素视口下检查控件溢出和页面宽度。
- [管理服务测试](../../packages/cli/test/control.test.ts)验证凭据、跨来源请求、大小限制、无效声明、预览不落库、并发保存冲突和重启。连同 SDK 及 GitHub 适配器共 15 项本地测试。

以上只验证配置和模拟匹配。管理令牌和 GitHub 凭据相互独立，声明文件中不设计凭据字段。

## 评审请求的只读验证

- macOS arm64 单文件运行 `braid reviews`。当时 `xiaoland/braid#65` 已关闭且没有当前请求。公开 PR `nodejs/node#68407` 有一条当前请求。只在临时本机服务中改一条绑定，再读同一 PR，head 和事件 ID 相同，匹配从否变为是。随后恢复临时配置。未向任一仓库写入。真实请求随时间变化，以上是一次观察。
- [评审请求回归](../../packages/cli/test/reviews.test.ts)新增 2 项，包含同一 head 撤回后重请、不同对象的新事件、缺失或不允许的发起人、已合并 PR 和读取不全。当前共 17 项本地测试通过。
- 仅用当前请求和最近 100 条请求变更做显式查询。没有验证 webhook 投递、稳定身份授权、自动接单、真实模型会话、写回或节点接管。

## 会改变方案的上游约束

- [GitHub 的评审请求](https://docs.github.com/en/rest/pulls/review-requests)提供当前请求列表，[GraphQL 的 ReviewRequestedEvent](https://docs.github.com/en/graphql/reference/pulls#reviewrequestedevent)有独立事件 ID。当前列表不足以识别同一提交的撤回重请。[失败的 webhook 不会自动重投](https://docs.github.com/en/webhooks/using-webhooks/handling-failed-webhook-deliveries)，需要设计补偿路径。
- [OAR](https://github.com/botiverse/oar) 本轮以实际安装包 0.155.4 为准。公开的 Pi SDK 与 Pi 子进程模式有不同的隔离、资源装载和停止能力。检查 `refusedSessionOptions` 发现两种 Pi 路线均拒绝 `nativePermissions` 和 `endTurnProcessesOnAbort`，子进程路线还拒绝 `userConfiguration`。对比 [runtime 能力表](https://github.com/botiverse/oar/blob/main/docs/spec/runtime-matrix.md)，这些约束应在应用配置前暴露，不能静默撤掉用户要求的限制。先消费现成 runtime，每次由 Braid 准入后提交一次输入，不用 OAR 原生队列替代持久调度。
- [Vite+ 独立可执行文件](https://viteplus.dev/guide/pack#standalone-executables)基于 [Node SEA](https://nodejs.org/api/single-executable-applications.html)，构建需要 Node 25.7.0 及以上。使用官方 26.x，避免引入开发机额外的动态库依赖。
- [TypeScript 7](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/) 与 [Vite+ 检查命令](https://viteplus.dev/guide/check)在 SDK 原型中分别承担实际编译和组合检查。
