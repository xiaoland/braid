<p align="center">
  <img src="docs/assets/logo/png/braid-color-on-badge/braid-color-on-badge-128.png" alt="Braid" width="96" height="96">
</p>

# Braid

Braid 让项目的 agent 从一条 GitHub Issue 开始开发功能。开发者写下需求，指派给已绑定的项目 agent。普通 GitHub App 无法被直接指派时，在评论开头点名 `@braid` 即可。Braid 读取当前讨论和代码，调研、实现并验证，有改动就交付草稿 PR。开发者可以在 PR 上直接要求改稿，也可以单独请求评审。

Issue 和 PR 保存工作记忆。每次获准的请求只启动一轮工作。开发者可以亲自发起，也可以让自己的 personal agent 帮忙管理多个项目和会话。两者都无需预建分支、准备 PR 或保管运行时会话。

| 触发条件 | 输入 | 允许写回 |
| --- | --- | --- |
| 指派 Issue，绑定开启开发 | 当前 Issue、基线代码，续办时包括原 PR、评审和线程 | 创建开发分支、提交并开草稿 PR，后续更新同一 PR。无改动时只回复 |
| 指派 Issue，仅讨论（默认） | 当前 Issue 和可见讨论 | Issue 评论 |
| 指派 PR | PR、直接关联 Issue、评审、线程和独立检出的代码 | 同仓库 PR 分支上的一次提交，或无改动时的评论 |
| 请求用户或团队评审 | 固定 base 和 head 的差异、PR 及关联讨论 | 绑定到该提交的评论式评审 |

这些是可以独立使用的 SDLC 操作。Braid 不创建下游任务、不批准或合并 PR。配置 [GitHub App 点名](packages/README.md#github-app-点名)后，允许名单内的人或独立机器人可以在 Issue 评论中发 `@braid 请实现上面的需求`，在 PR 评论中发 `@braid 请补上边界测试` 或 `@braid-review 请检查兼容性`。每次用一条新评论，开发者无需把自己设为经办人。普通评论、正文里的引用、推送和 Braid 自己的回复不会自动开启下一轮。

## 开始使用

解开适用于本机的发行包，直接运行其中的 `braid`。二进制内含 Node 运行时和 Web 管理台。只读命令用本机的 GitHub 凭据。

```sh
./braid --help
./braid context 'owner/repo#123' --json
read -rs BRAID_ADMIN_TOKEN
export BRAID_ADMIN_TOKEN
./braid serve --data "$HOME/.braid-ts"
```

在浏览器中打开 <http://127.0.0.1:7341>，输入刚才设置的随机令牌。新服务默认只管理配置。Web 与 CLI 共用同一份有版本的 agent 和仓库绑定。接通 GitHub 需要 GitHub App，执行任务需要至少一个装有 Codex 或 Pi 的工作节点。只有服务显式启用 `--publish` 才向 GitHub 写回。

完整的部署、配置示例和切换步骤见[操作手册](packages/README.md)。压缩包内可直接打开 `guide.md`。

## 只需要组织上下文

[`@braid/context`](packages/context/README.md) 是无运行时依赖的 TypeScript SDK。给它规范化的快照，就能得到确定性文本、来源清单、修订号和前后差异。任何平台适配器或 agent runtime 都可以独立使用。GitHub、OAR、SQLite、调度和权限判断在 [CLI 与服务](packages/cli/src) 中。

## 从源码构建

使用官方 Node.js 26.15.1 和 pnpm 11.20.0。TypeScript 7、Vite+、Oxlint、Oxfmt 和 OAR 版本锁在 `packages/`。在仓库根目录执行以下命令。

```sh
pnpm --dir packages install --ignore-scripts --frozen-lockfile
pnpm --dir packages run check
pnpm --dir packages run test
scripts/package.sh
./packages/cli/build/braid --help
```

发行目标为 macOS arm64 与 Linux x64。单文件由 Vite+ 和 Node SEA 生成，包和 SHA-256 校验文件输出到 `dist/`。构建时使用依赖本机动态库的 Node 会把这些依赖带到产物中。

## 从旧版切换

这是一次不兼容的重写。内建协作平台、自主执行入口 `braid run`、私有 Pi 宿主、自动隧道和内建遥测收集器已移除。旧配置与数据库留给旧版本使用。先用独立目录和只读权限验收，确认旧服务已经停止发布，再切换发布者。[切换与回退](packages/README.md#切换与回退) · [验证记录](tasks/typescript-rewrite/evidence.md)
