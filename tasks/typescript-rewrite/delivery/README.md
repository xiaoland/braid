# 从一条需求交付代码

2026-12-20 在专用私有仓库 `xiaoland/braid-poc-test` 验收。Braid 的开发 agent 负责查代码、实现、验证和改稿。开发者只在 GitHub 提需求、指派、请求评审和发出改稿指令。个人助手可以用独立身份代办这些操作。这次使用开发者账号，没有部署个人助手。

## 真实 GitHub 交付

维护者预先将待修改的 Braid 代码放在隔离的基线分支 `acceptance/issue-dev-kabi`，提交 `2aa55b9`。没有为开发任务准备分支或 PR。Mac 服务启用发布，WSL 的 Linux x64 节点用 `--once` 领取任务。OAR 0.155.4 调用 Codex CLI 0.179.0 和 `gpt-6.2-sol` high。服务使用同一个 v1 配置，只有 Issue 开发和评审请求两条绑定。开发角色要求独立调研和验证，没有指定解法、目标文件或测试答案。

| 请求 | 观察 |
| --- | --- |
| [Issue #62](https://github.com/xiaoland/braid-poc-test/issues/62) | Xenix 的真实发版差异超过旧缓冲上限。Braid 从基线检出、创建分支并[提交六个文件](https://github.com/xiaoland/braid-poc-test/commit/7e9b369fa2a95149639514fd03234dc8d67d23fb)。开 PR 未成功，任务保持待核对。 |
| 初次交付恢复 | 核实远端只有一个提交且没有 PR。重放创建请求时，只给 Pull requests 写权限得到 HTTP 422，提示无法读取所有引用。补上 Contents 读权限后，使用原 App、分支、提交及回执标识[补开 #63](https://github.com/xiaoland/braid-poc-test/pull/63)。`braid check 1` 回读确认，没有重跑开发。后续服务已修正授权。 |
| [独立评审](https://github.com/xiaoland/braid-poc-test/pull/63#pullrequestreview-6429974168) | 显式请求评审，另一轮只读会话针对 `7e9b369` 发布 COMMENTED。指出临时材料被链接到 GitHub 源码树、长重命名标题丢失新路径两个问题。 |
| [在 #63 改稿](https://github.com/xiaoland/braid-poc-test/pull/63#issuecomment-7886076244) | 没有指派 PR。评论只要求核实评审意见、修复并补验证。控制端回到 #62 的开发绑定，读取 #62、#63 和评审。[新提交](https://github.com/xiaoland/braid-poc-test/commit/ba38472747e103ccda15f357da8edbf9347bf8c9)的直接父提交是 `7e9b369`，修复两项并各加一项回归。 |
| [Issue #64](https://github.com/xiaoland/braid-poc-test/issues/64) | 首轮暴露出管理员看不出部分写回失败阶段的问题。修复授权后的 Braid 从独立需求直接建分支、[提交](https://github.com/xiaoland/braid-poc-test/commit/3846d794b2d4638bbb06e5193a10bc5e4c3451d0)并创建[草稿 PR #65](https://github.com/xiaoland/braid-poc-test/pull/65)，全程无需人工补开。 |

[任务及版本记录](observed.json)按任务号排序。四次执行均只领取一次。再次同步四个工作项未新增任务。升级后重启服务，Web 和 CLI 仍能读到原回执，管理台把第 4 轮显示为 #62 的开发任务，关联 PR #63。另在隔离服务验证 CLI 导入、Web 修改基线和预览、CLI 读回 v2。两条验收 PR 均已关闭且未合并，两个 Issue 已关闭，三个临时分支已清理。测试仓库 main 仍为 `4c49fff`。

## 采用代码前的复核

节点没有完整的仓库工具链。取回真实 Git 提交，检查父提交和文件差异后，把两份交付移入重写分支。集成时保留开 PR 令牌的内容读权限，补了授权断言，修正测试的 TypeScript 和 lint 问题。长路径用 Git 索引构造，避免 macOS 文件系统路径长度干扰。开发、评审和改稿在同一 App 下使用独立会话，未验证独立组织的权限治理。

本地 `pnpm --dir packages run check` 无告警，SDK 6 项、CLI 37 项测试通过。回归覆盖写入被拒、网络中断、回复不可解析、重启后保留待核对状态及禁重发。真实 GitHub 上只观测到开 PR 的权限拒绝。macOS arm64 和 Linux x64 单文件包均校验并在无 Node 的 PATH 下运行。未在生产实例切换，未运行远端 CI。

## 用 Xenix 历史提交验收实际功能

在 [#136](https://github.com/xiaoland/Xenix/pull/136) 的固定版本上，旧实现通过 1 MiB 缓冲区收集 Git 差异，模型启动前报 `ENOBUFS`。新实现读取 Git 输出流。对每份材料，独立执行三点差异比较，逐字节核对整个补丁，按顺序核对全部文件标题及索引指向的起始页。

| Xenix PR | Git 补丁字节 | 文件 | 材料 | 随提示附加的材料字节 |
| --- | ---: | ---: | --- | ---: |
| [#135](https://github.com/xiaoland/Xenix/pull/135) | 104,609 | 33 | 7 页补丁、1 页索引 | 287 |
| [#136](https://github.com/xiaoland/Xenix/pull/136) | 9,330,635 | 762 | 573 页补丁、4 页索引 | 294 |
| [#137](https://github.com/xiaoland/Xenix/pull/137) | 53,321 | 17 | 完整内联 | 55,354 |

材料字节不含工作项上下文、系统指令或后续工具读取。#136 的上下文为 1,579 字节。另用 Mac 上的 Codex 0.159.3 与 Pi 1.9.1 分别调用 OAR 的真实模型，输入只含 #136 快照和该轮评审材料。Pi 禁用 bash、edit 和 write。它报告读取了索引 1、4 等材料，核对页号后，发布脚本从第 3 页开始，检索入口在第 25 页，组件运行时在第 72 页，发布测试在第 570 页。

两者均指出已有索引首次检索路径缺少取消回调。抽查[检索入口](https://github.com/xiaoland/Xenix/blob/302e8ef23f20a33d4ac88b9fef784a2ef1dd0692/src/xenix/services/knowledge_semantic_service.py#L421-L428)和[下载逻辑](https://github.com/xiaoland/Xenix/blob/302e8ef23f20a33d4ac88b9fef784a2ef1dd0692/src/xenix/services/vector_runtime.py#L150-L168)可对应到源码。Codex 还指出本地 ZIP 冒烟无法独立证明新进程离线复用。[后续版本](https://github.com/xiaoland/Xenix/blob/d379a161e85dca9ffea42075642bef3b88bdee0c/scripts/verify_packaged_smoke.py#L240-L250)增加了这一检查。两份报告均说明只做了抽查。没有执行 Windows 安装、断网或取消操作，不能把这些意见当作实机缺陷确认。

Xenix 已合并的 PR 只做历史回放。未向 Xenix 写入，也没有伪造线上评审请求。当前正文可能包含事后修改。没有证明下一次实际发版会使用这些意见。

## 重放

使用 Node 26，按[操作手册](../../../packages/README.md)安装依赖并构建。在单独的临时目录中运行下列命令，`BRAID_SOURCE` 指向已构建的源码根目录。若已有验收时的三个 JSON 快照，可以跳过第一步。重新读取时先核对 [base 和 head](observed.json)。

```sh
for n in 135 136 137; do
  "$BRAID_SOURCE/packages/cli/build/braid" context "xiaoland/Xenix#$n" --json > "pr$n.json"
done
node "$BRAID_SOURCE/tasks/typescript-rewrite/delivery/replay.mjs"
```

[回放脚本](replay.mjs)默认通过公共 Git 只读检出，不调模型。首次检出后可加 `--reuse`。在已隔离并配置好凭据及运行时的节点上，加 `--reuse --review` 付费调用 Codex，或加 `--reuse --review --pi` 调用 Pi。脚本只对 #136 调用模型，不发布结果。

## 2026-12-20 · 普通 GitHub App 从点名开工

实际需求是让管理员能区分点名、原生指派、评审请求和续办，并从任务记录看到发起人。将重写分支的代码冻结在私有验收仓库的独立基线 `c577180`。控制端使用安装的普通 GitHub App，节点在 Linux 隔离目录运行 Codex 0.179.0，通过 OAR 调用 gpt-6.2-sol high。以下工作项没有指派给开发者或 App。

1. 创建 [Issue #66](https://github.com/xiaoland/braid-poc-test/issues/66) 后手动同步，新增 0 个任务。在主讨论新发 `@braid` 评论，节点调研和修改状态 API、Web、回归测试与手册，交付[草稿 PR #67](https://github.com/xiaoland/braid-poc-test/pull/67)，首个提交为 `2cfdf98`。
2. 在 PR 主讨论点名 `@braid-review`，独立只读节点针对该提交发表了 [COMMENTED 评审](https://github.com/xiaoland/braid-poc-test/pull/67#pullrequestreview-6430610145)，指出缺少身份记录的历史评审会被误归类，以及续办评论所在的工作项不清楚。评审自身没有触发改稿。
3. 新发 `@braid` 评论后，开发节点在同一 PR 交付 [第二个提交](https://github.com/xiaoland/braid-poc-test/commit/6b959838ea70faae499744b0aca2face139d9f9e)，父提交为 `2cfdf98`。复同步 Issue 与 PR 均新增 0 个任务。两次改动只涉及预期的四个文件。复核后将改动纳入 Braid。
4. 首次节点没有得到 pnpm 路径。修复 Codex 子进程环境后，改稿节点能识别 Node 和 pnpm，受限网络下仍无法获取依赖。节点的局部检查不能替代独立构建环境中的完整测试。真实业务仓库接入时也需按项目准备 SDK、依赖和测试条件。

这次只在独立验收仓库发布。结果证明普通 GitHub App 的点名开发、评审和续办路径，不能证明其他仓库已完成真实需求交付。
