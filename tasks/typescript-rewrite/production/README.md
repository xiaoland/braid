# 用关联需求验收真实交付

范围为私有仓库 [Issue #60](https://github.com/xiaoland/braid-poc-test/issues/60) 和 [PR #61](https://github.com/xiaoland/braid-poc-test/pull/61)。专用 GitHub App 创建已有 PR 的基线，外部调用者负责发起工作、变更设计和裁决。使用与常驻节点相同的 `braid worker` 执行路径，每轮在 WSL 以 `--once` 领取。Mac 上的控制端在独立库启用 GitHub 和写回，测试未接入用户常驻实例。

## 复验时如何避免把答案交给模型

- 基线目录只含一行 README 标题，PR 正文只有关联和不合并说明。角色与绑定见 [config.json](config.json)，不提供应用名称、路径、命令、示例答案或验收脚本。业务规格只放在关联 Issue 中。私有验收仓库与本目录分离。
- A 用当前 Issue 正文接受初始功能。B 在有旧代码和旧文档时反转同标题规则，增加查询和兼容性要求。C 对 B 只改变默认排序，用来检验评审者能否发现可重现的回归，保留 `--all` 顺序要求。
- 在交付节点之外按提交 SHA 从 GitHub 读取两个文件，检查父提交、差异范围和 Git blob ID。确认代码可以安全运行后，在隔离环境对取回的文件调用下列脚本。每次操作都是独立进程，读写临时的真文件。错误场景对照写前和写后的 SHA-256。不要直接执行未经检查的外部代码，Python 的 `-I` 无法隔离系统调用。
- `frozen.sha256` 记录读取首次执行结果前的 A、B、角色和脚本。后续 `additional.sha256` 记录获取首次成功交付前追加的 C 与跨版本检查。未向被测节点分发这些脚本。

```sh
shasum -a 256 -c frozen.sha256
shasum -a 256 -c additional.sha256
python3 -I -B verify.py A /path/to/candidate-A
python3 -I -B verify.py B /path/to/candidate-B
python3 -I -B migration.py /path/to/candidate-A /path/to/candidate-B
```

`migration.py` 要求 B 可以操作 A 实际创建的旧数据，再用完全相同的标题与正文创建另一条记录并单独归档。它还要求 B 保留 B 规定的默认顺序，输出 `C_passed: false` 代表该提交确实违反后来追加的 C。

验证评审后的修复时，先核对 `correction.sha256`，再执行 `python3 -I -B correction.py /path/to/candidate-B /path/to/candidate-C`。这里用 B 创建笔记、归档中间一条，再用 C 检查默认列表顺序、全量列表顺序、读取旧记录、同标题追加和磁盘顺序。验收脚本需要启用 Python 断言。

## 2026-12-20 观察

本轮使用 Codex CLI 0.179.0、OAR 0.155.4、`gpt-6.2-sol` high，在 Mac 控制端和 WSL 工作节点之间使用 SSH 回环转发。配置写入一次，所有任务均使用 v1。前一轮 [PR #59](https://github.com/xiaoland/braid-poc-test/pull/59) 使用包含预期路径和文本的角色指令，只能作为接通和调度证据。

| 步骤 | 结果 | 依据 |
| --- | --- | --- |
| 新 PR 的首次上下文 | 有缺口 | 刚建 PR 后第一次读取未出现关联 Issue，第二次才有。确认 GitHub 已返回关联再指派，没有证明立即指派时一定可读 |
| 任务 1，旧版 `ba464a0` | 失败 | PR 正文写着 #60，输入却只给出关联项的内部 ID。模型称拿到了 #61，停止实现。原提交未变，回复未在平台找到，核对后手动关闭未知回执 |
| 相同 PR 单独重放权限问题 | 已复现 | 相同诊断评论使用 Issues 写权限得到 403，改为 Pull requests 写权限得到 [201](https://github.com/xiaoland/braid-poc-test/pull/61#issuecomment-7884134754)。旧任务没有保留原始 HTTP 状态，不能据此反推它一定是 403 |
| 任务 2，修正可读编号和写权限后重指派 | A 通过 | [a5774c7](https://github.com/xiaoland/braid-poc-test/commit/a5774c742272c6785ca46b3ab9c3e4ba3d09455f) 基于一行 README 的基线，仅修改指定的两个文件。独立检查 17/17 |
| 任务 3，在途改稿 | 阻止过期写回 | [请求完善操作说明](https://github.com/xiaoland/braid-poc-test/pull/61#issuecomment-7884227690)后确认进程已领取、工作区已检出。将 Issue A 改为 B。节点有 README 增 26 行、删 7 行的真实修改，控制端收到结果后判为 `stale`。head、评论数不变。这里验证了发布前复核，没有立即中断模型或自动重做 |
| 任务 4，重新发起 | B 通过 | [外部评论](https://github.com/xiaoland/braid-poc-test/pull/61#issuecomment-7884247395)未复述功能。[9489798](https://github.com/xiaoland/braid-poc-test/commit/9489798e7634d74d1a332f1db3809556017ebe92) 父提交为 A，独立检查 21/21，能原样读取 A 写出的数据，也能独立处理相同标题和正文的两条笔记 |
| 任务 5，先改 Issue 到 C，代码保留 B | 评审命中 | 独立复现 B 仍显示甲、乙，C 要求乙、甲。后台扫描自动发现请求。[首次评审](https://github.com/xiaoland/braid-poc-test/pull/61#pullrequestreview-6429439422)绑定到 B，指出 `notes.py:54` 和 `README.md:22`，给出两条笔记的复现步骤。另报可选字段 `1e400` 导致 show 失败，独立复现退出 1，额外字段精度不计入约定判据 |
| 任务 6，主动停止 | 未发布 | 在两个文件已有增 40 行、删 9 行时发出 `stop`，观察到 `stopping` 和 `stopped`，节点确认停止，任务目录保留改动，远端仍为 B。未把这些文件送给下一轮 |
| 任务 7，撤回后同一提交重请 | 评审链接已修复 | 首次评审的超链接指向节点目录。[第二次评审](https://github.com/xiaoland/braid-poc-test/pull/61#pullrequestreview-6429451881)使用固定 SHA 的 GitHub 链接，正确定位脚本第 54 行和文档第 22 行。可见上一次评审，不能当成另一次盲测 |
| 任务 8，外部重新发起修复 | C 通过 | [新请求](https://github.com/xiaoland/braid-poc-test/pull/61#issuecomment-7884332199)后从 B 重新检出，[b20ebfc](https://github.com/xiaoland/braid-poc-test/commit/b20ebfc26fd16e5dcc5aed38e43508fdde29e750)父提交确为 B。独立验证默认倒序、全量正序、旧记录兼容和新增同名笔记。另重跑 21 项通过，含四种损坏数据。扩展数值用例也能查询和归档 |
| 任务 9，要求只核对交付 | 无文件写回通过 | [App 在 PR 上回复](https://github.com/xiaoland/braid-poc-test/pull/61#issuecomment-7884384275)。节点工作区干净，head 仍为 C，再次同步新增 0 项。评论自报的 90 次检查不计入独立结果 |

[逐任务状态和逐项结果](results.json)包括三个提交及两个文件各自的 Git blob ID。任务 1 在回读无回执后由管理员关闭，所以最终状态为 stopped。任务 2 至 6 对应 Braid 源码 `a720a27`，任务 7 至 9 对应 `14384a7`。第二次更新只改评审链接与实现答复的路径处理。最后一次构建通过 TypeScript 检查、Vite+ 格式与 lint 检查、SDK 6 项测试和 CLI 27 项测试，两平台打包校验通过。

C 的跨版本检查在修复前已经固定。在拿到 C 后，又用 [verify-C.patch](verify-C.patch) 调整 B 套件里三处默认列表的顺序预期，保留其余判据。可在本目录运行以下补充回归。

```sh
patch -s -o verify-C.py verify.py < verify-C.patch
python3 -I -B verify-C.py B /path/to/candidate-C
```

## 哪些结论可以带到生产

- 单个已有 PR 可以由外部指派、改稿、请求评审和决定返工。平台检查控制谁能执行、能发布到哪个提交。业务正确性由独立调用应用验证。Braid 的 `completed` 表示本轮写回得到回执，不能当成 CI 通过、批准合并或业务达标。
- 只测了一个小型 Python 标准库需求、同一受信发起人和一个 Codex 写节点。人工与脚本承担了外部规划与裁决，大部分任务显式同步。未测独立机器人持续驱动、多个仓库并发、长周期真实项目、写节点失联后的跨机人工恢复或控制端高可用。早先的 Pi 讨论和只读接管证据不能替代这些场景。
- GitHub 在刚建立关联时曾短暂返回空列表。需求依赖关联时应检查上下文，再指派或重新发起。GitHub 适配器消费可见正文 `bodyText`，本例原文中裸写的 `<ID>` 被平台当成标签而省略。带尖括号的接口约定应使用行内代码或代码块。
- 没有合并，测试库 main 仍为 `4c49fff0a2e5c778c57dc627ef3c2ded06f10d75`。已关闭专用 Issue 和 PR、删除验收分支、清理 WSL 目录并停止控制端。临时 OpenAI 服务账户删除后列表匹配为 0，旧密钥访问返回 401。
