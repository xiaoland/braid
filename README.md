<p align="center">
  <img src="docs/assets/logo/png/braid-color-on-badge/braid-color-on-badge-128.png" alt="Braid logo" width="96" height="96">
</p>

<h1 align="center">Braid</h1>

<p align="center">
  <strong>Context that follows the work, not the chat history.</strong>
</p>

<p align="center">
  Braid gives local coding agents a different way to work on long-running software tasks:<br>
  build their context from the <em>current</em> state of Issues and pull requests on GitHub or the built-in platform,<br>
  instead of treating an ever-growing conversation as the project's memory.
</p>

<p align="center">
  <a href="#why-braid">Why Braid</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#get-started">Get started</a> ·
  <a href="#documentation">Documentation</a>
</p>

> [TypeScript 预览版](packages/README.md) 已支持单文件 CLI、本机 Web 管理台和独立 Context SDK。下文仍描述当前 Rust 版本。

## Why Braid

A software task does not evolve like a chat transcript. Requirements are rewritten. Decisions are reversed. Reviews are resolved. Work continues across days, people, and agent sessions.

A conventional, append-only agent conversation can retain both an old decision and the correction that superseded it. Compacting that transcript may reduce its size, but compaction alone does not establish which GitHub facts are currently authoritative.

**Braid makes the current collaboration state the starting point for context.**

![A comparison of append-only chat history and Braid's context rebuilt from current GitHub state](docs/assets/context-model.svg)

When an Issue changes from decision **A** to **B**, a new Braid context reflects the current Issue description and visible discussion. Material changes to facts already in an agent's context can invalidate the old provider session, so subsequent work need not carry the superseded text forward.

GitHub retains its normal history; **Braid changes what enters the agent's working context**.

## How it works

Braid connects a local coding agent to the collaboration surfaces developers already use:

1. **Discuss in Issues.** An Issue holds the current problem, design, relevant metadata, and visible discussion. An Issue agent can participate and maintain that shared working state.
2. **Implement in pull requests.** An implementation request can create a draft PR and a dedicated Git worktree. The PR agent works from the current PR and its associated Issues, rather than a frozen copy of the original request.
3. **Rebuild when the work changes.** GitHub events bring changes to Braid's attention. Braid reads canonical GitHub state to build context; material edits can trigger session replacement while the task's code workspace remains available.

The model has three deliberately different parts:

| | Responsibility |
| --- | --- |
| **GitHub or built-in platform** | Shared, editable working memory: current requirements, decisions, discussion, and relationships. |
| **Git worktree** | Durable task-local code and working files, preserved across compatible provider-session replacements. |
| **Provider session** | Replaceable execution context used by the coding agent, not the authority for the task. |

Braid is a local Rust application. It connects to GitHub through a GitHub App or to the built-in collaboration platform through its object API, and supports coding-agent providers through runtime adapters. It does not require a hosted Braid service.

## Get started

Release builds target **Apple Silicon macOS** and **x86-64 Linux**. You'll need authenticated [GitHub CLI (`gh`)](https://cli.github.com/), a repository where you can install a GitHub App, and credentials for your selected coding-agent provider. See the [setup guide](docs/user-manual/setup.md) for full prerequisites and Codex/Pi configuration.

**1. Install Braid**

```sh
brew install xiaoland/braid/braid
```

**2. Set up your GitHub App and agent**

For example, using Pi with an explicitly selected LLM provider and an existing
secret file when that model route needs one:

```sh
braid setup owner/repository --adapter pi --model <MODEL> \
  --llm-provider <PROVIDER_ID> --llm-base-url <PROVIDER_ENDPOINT> \
  --llm-credential-kind api_key --llm-credential-file /absolute/path/to/secrets/<provider>.toml
```

The setup guide documents the secret file format and permissions. Codex setups
use the isolated Codex home instead and do not take LLM provider arguments.

Follow the printed GitHub App installation link, then check the instance and start the local runtime:

```sh
braid migrate apply --instance owner
braid doctor --instance owner
braid serve --instance owner --tunnel
```

The instance key defaults to the repository owner; replace `owner` with your chosen key if you configured one. `--tunnel` exposes the local webhook endpoint through a supervised temporary tunnel.

**3. Start from a GitHub Issue**

A repository maintainer can activate Braid by posting a visible, trusted `@braid` mention in an Issue. Ordinary GitHub Apps cannot be selected as native Issue assignees; assignment requires a separately provisioned GitHub Agent App. The [setup guide](docs/user-manual/setup.md#activating-braid-on-an-issue) explains this distinction.

> [!NOTE]
> Braid is an early-stage, local-first project. Review the [operations guide](docs/user-manual/operations.md) before relying on it for unattended work.

## 内建协作平台

内建平台与 GitHub 是 Harness 的两种上游。平台独立持有仓库、Issue、PR、讨论
和事件；Harness 单独接入并执行 Agent，不以 `local` 运行模式拥有协作对象。
Web Console 属于整个 Braid，平台配置与 Harness 配置可分别装配。

先声明平台，再声明 Harness；[内建平台指南](docs/user-manual/local.md)包含启动、
对象操作、候选发布和旧 Local 数据迁移。

```shell
braid platform init --source /absolute/path/to/repository --config /absolute/path/to/platform.toml --name demo
braid init --source /absolute/path/to/repository --config /absolute/path/to/harness/config.toml --name demo --endpoint http://127.0.0.1:18082 --adapter pi --executable /absolute/path/to/pi --model <MODEL> --llm-provider <PROVIDER_ID> --llm-base-url <PROVIDER_ENDPOINT> --llm-credential-kind api_key --llm-credential-file /absolute/path/to/user/secrets/<provider>.toml
braid migrate apply --config /absolute/path/to/harness/config.toml
braid console --platform-config /absolute/path/to/platform.toml --config /absolute/path/to/harness/config.toml --database /absolute/path/to/observations.sqlite3
```

## 本地 Web Console

内置 Console 接收 OTLP HTTP/protobuf，持久保存 traces、logs、metrics 的原始证据，
并提供浏览器可视化。Console 接入平台对象 API 和统一 Harness 控制接口，支持
GitHub 或内建上游，不经 CLI 子进程；停止 Harness 后 Collector 和平台仍可使用。操作方法和数据边界见[Console 指南](docs/user-manual/console.md)。

## Documentation

| Start here | For |
| --- | --- |
| [Setup guide](docs/user-manual/setup.md) | GitHub App bootstrap, provider credentials, activation, and local runtime. |
| [Built-in platform](docs/user-manual/local.md) | Platform and Harness setup, objects, candidate publication, and migration. |
| [自主 root 运行](docs/user-manual/run.md) | One root Issue or description drives Agent decomposition, implementation, and a bounded delivery lifecycle. |
| [Web Console](docs/user-manual/console.md) | OTLP collection, visualization, and Harness control for either upstream. |
| [Agent Profile](docs/user-manual/profiles.md) | Pi 技能、原生角色材料的明确选择与恢复身份。 |
| [Operations](docs/user-manual/operations.md) | Database upgrades, telemetry storage and recovery. |
| [Tunnel](docs/user-manual/tunnel.md) | Public webhook connectivity and troubleshooting. |

[MIT license](LICENSE)
