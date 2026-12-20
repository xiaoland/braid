# Changelog

All notable changes to Braid are recorded here. The project follows Semantic
Versioning once release artifacts are published.

## [Unreleased]

### TypeScript 重写

- CLI、Web 管理台和服务改用 TypeScript 7。默认发行物为内含 Web 资源的单文件程序。
- 服务保存带版本的配置，支持声明文件导入导出、按仓库绑定、任务停止、排空和写回核对。
- 独立 Context SDK 处理快照和差异。GitHub 指派和评审请求由 OAR 节点执行。普通 App 支持从受信任的点名评论直接开工。
- 任务在入队和交付时均需获得发布许可。单项读取失败会保留同步位置，继续处理同仓库的其他工作项。
- **不兼容变更**。停用旧 Rust 服务、内建平台、root 自主编排、私有 Pi 宿主和旧数据库接口。请按操作手册分目录切换。

## 旧版开发记录

### Added

- `braid gh status` 可按公开 request ID 查询发布回执。CLI 本地接收与唯一 outbox
  执行义务原子落库；前置读取限流、CLI 退出及服务重启后仍能继续收敛，结果不确定时
  先核对远端，避免重复评论或 PR。
- `braid gh pr|issue read/edit` 通过 canonical snapshot 维护标题和正文；PR Agent
  可修正当前直接关联的开放 Issue，仍保留 PR 角色归因。编辑检查已读版本并保护已识别
  的 ensure/closing 来源；不声称 GitHub 支持原子 CAS 或关系集合恒定。
- `braid gh pr handoff` 显式交付 Issue 新设计到已有关联 PR 的下一安全边界，按稳定
  request ID 去重并绑定目标 generation；不创建 Group、不打断当前 turn，也不从
  App 评论或 `@braid` 推断交接。已失效的交接输入不再阻塞同批合法输入或 Finalization。

### Changed

- 持续协作合同改为：有效职责内的相关外部修订既更新记忆，也保留待处理输入。
  空闲时不再只换 session 后静默结束；运行中与 continuation 合并，不额外并行。
  所有新 turn 在安全边界取得完整当前 Context，读取失败保留批次并公开等待原因。
- `braid gh pr ensure` 的 applied 回执必须绑定该请求、该 PR 的持久 activation 事件；
  `gh status` 单独显示 activation 交付状态，不把 PR 存在或交付成功当作实现完成。
  历史缺失的 activation 仅按已固定 PR 的原授权恢复，不从任意关联激活旧任务。
- Agent 的 `braid gh` 写命令必须携带当前 runtime 输入提供的 `--source-turn`；
  `--profile` 不能替换 source 身份。人工调用使用显式 `--operator`，且不能在已登记
  Agent worktree 内降级为人工身份。旧脚本需按新 help 更新。
- 完整采样证据仅进入专用 OTLP logs，不再复制到普通 Text/JSON journal 或 trace
  events。启用 payload 留存的后端必须接收 logs，并明确访问、保留和销毁策略。
  新增仅供短期 loopback 验证的 Collector→LGTM 模板，无默认二次抽样；SDK 导出统计
  不等于持久存储确认，未知丢弃数不显示为零。
- GraphQL 增加 operation、前后台、配额窗口和真实返回 cost 归因；REST/App-token
  不在该统计覆盖内。完整 Context 首屏静态合并后，无项目、关联或线程的单页 mock
  HTTP 账单由 Issue 13→5、PR 10→5；保留分页和前后 marker，不推断线上 points 同降。
- `status` 分开显示原始 runnable 数、durable 领取资格及当前/历史代；物理 provider
  可用性仍明确未知，不因对象 closed/merged 就删除可能合法的 Finalization。
- Harness schema 升至 **14**；配置 schema 保持 3。处理基线与普通 Context 投影分开，
  完整观察的事件和基线原子提交；发生身份与版本身份分开，接单复用记录可追溯。
  升级前须停止旧 runtime 并执行带备份的迁移。旧 binary 不能打开升级后的账本；回滚需停止新 runtime，
  将升级前备份恢复到独立 runtime 目录，不支持 down migration。

### Fixed

- 修复多仓库健康状态覆盖与 mention 权限故障互相阻塞；失败轮次重放保留完整事件引用，
  明确拒绝的 steer 不再重复发送，Context replacement/reopen 校验原 Profile revision。
- 修复 worktree 仓库身份验证、超时子进程清理和 Tunnel 停止失败的传播；删除无用 Provider 转发层。
- 安装在创建 App 前完成本地预检，保留 GitHub 返回的 webhook secret，头像下载移出 async executor；
  凭据解析错误不输出秘密，强制导入收紧文件权限。修正首次迁移与 Pi 参数指引。
- 发布统一使用打包脚本，按所选 tag 构建并校验版本，支持外置 target 目录；CI 与发布改用仍受支持的 macOS 15 runner。
- Console 分页保持已应用筛选，导航保留未提交的 run 草稿，并同步运行表单边界。
- 已确认接手或正常终止的新 generation 会收敛旧 Operational Status：沿原 comment
  展示最后确认时间与明确的历史/接替关系，不把旧 blocked generation 伪装成复活，
  也不声称代码、review 或产品完成。唯一 outbox 从持久账本补偿重启，发送中旧 create
  的回执不会丢失，uncertain 先对账再更新；重复故障与旧代晚到不会产生重复 comment。
- Operational Status 的展示过滤不再被当作删除证据；完整成员集合与 Agent 投影分开。
  本地 tombstone 不是上游 updatedAt，当前正向完整观察可安全纠正；读取前事件栅栏
  防止提交期间的新 delete 被旧快照覆盖，冲突会说明 node、版本、状态和来源。
- 已固定 PR 的未交付 ensure 可恢复原职责，不因旧 Source Context 替换而永久丢失；
  任何远端写入仍受原 Source fence 约束。后续评论显式复用受管 head 时续接原请求，
  不因新 marker 创建重复 PR；关闭、移除关联或已有撤销/阻塞历史仍严格拒绝。
- doctor 增加只读 Session 材料/指令兼容性预检，候选配置不匹配或回退后仍 blocked
  会明确失败，不改既有 generation，也不把文件完整性验证误称默认 gh/Git 认证已验证。
- 普通 Context／关联 PR 读取不再提前消费 Issue 的变更；stale 判定不再依赖可被读取
  覆盖的投影。无版本的反复恢复不会撞键，隐藏 HTML／时间变化不会制造语义工作。
  Human 保留旧 Braid 署名的编辑也不再被误判为 OriginEcho。
- Quick Tunnel 独立监督明确失效、签名入口和 App URL，同步或重建失败持续暴露降级；
  不靠重启 Agent 自愈。Unix 候选单独拥有 wrapper/cloudflared 进程组，失败构造和停止
  收口附属树；停止未确认时阻断新候选。health 不是进程存活的别名。
- Pi 原生入口保留普通 gh 原有配置定位，避免 execution-local XDG 目录隐藏凭据；
  Git 的 gh credential helper 继承同一路径，不复制凭据。新材料须独立安装并验证 manifest。
- GitHub 巡检不再每分钟完整重读所有历史 Work Item：OPEN 或仍有存活 Assignment
  的条目默认 60 秒，已完成收尾的终态历史项 30 分钟。Schema 8 独立记录完整成功与
  尝试时钟，失败不导致每 5 秒本地检查都重新联网；跨仓库按最久未尝试优先，单项
  失败不阻断后续对象，成功项不因其他项失败或重启反复读取。升级需要迁移数据库。
- GraphQL 请求统一采集 installation 预算并共享准入/冷却。后台保留前台余量，遵守
  reset/Retry-After，缺提示限流和网络错误有界退避、到期自动探测；首次限流即保留
  写入重试资格。已准入请求含响应解析限时 30 秒；关闭隐式 transport 重试，REST
  429 仍交由持久写入队列恢复。派生客户端共享自动刷新 token 缓存，而不是复制缓存。
  此机制不协调进程外消费者，不自动解除业务 blocked，也不声称已测得线上节省量。

## [0.3.3] - 2026-10-13

### Changed

- Runtime adapter 与 LLM provider 解耦：`setup`/`init` 使用 `--adapter`
  选择 Pi/Codex；Pi 需要显式 `--llm-provider` 和 `--model`，仅使用 API key
  的 route 才需要 `--api-key-file`。Codex 继续使用隔离 provider home，不再
  生成或引用伪造的 LLM API key 文件。Braid 不再生成硬编码 reasoning、协议
  或费用配方。
- Provider 凭据改为显式 `credential = { kind = "api_key" | "oauth" | "none", file }`
  声明，文件为 Braid schema（`provider_api_key` 或 OAuth token set），不是任何
  runtime 的文件格式。Pi adapter 在材料化时转换：`api_key` 注入
  `BRAID_PROVIDER_API_KEY`，`oauth` 渲染 session home 的 `auth.json`，`none`
  显式 keyless。凭据为静态秘密，内容 hash 进入 Profile 有效版本。
- 新增 `braid provider import-auth` 一次性把 Pi 原生 `auth.json` 转换进 Braid
  secrets；runtime home 中的 `auth.json` 一律拒绝并指向该工具。
- Pi 的 `models.json` 改为由 Pi adapter 从 `llm_providers` 声明派生：`base_url`、
  可选 `api` 与 `[[llm_providers.models]]` 能力元数据按声明渲染，`apiKey` 仅在
  `credential.kind = "api_key"` 时出现。模板或 runtime home 中的 `models.json`
  在 schema 3 被明确拒绝；schema 2 保持旧模板路径可读。
- `setup`/`init` 不再支持 `--api-key-environment`/`api_key_environment` 与
  `--api-key-file`/`api_key_file`（schema 3）；改用
  `--llm-credential-kind` 与 `--llm-credential-file`。schema 2 的旧字段继续
  惰性兼容。Pi 原生材料统一引用 Braid 管理的进程内 `BRAID_PROVIDER_API_KEY`，
  旧配置须显式迁移，不会自动导入旧环境变量。
- 一个 GitHub instance 可以服务多个显式配置的 repository。GitHub App、
  webhook、进程与 runtime catalogs 共享；Profile、workspace、调度、worktree、
  mention、outbox、reconcile 和 `pr ensure` 均按 repository 路由。多仓库配置
  中每个 Profile 必须声明 repository 和显式 workspace，`braid gh pr ensure`
  必须显式 `--repository`。
- `setup --no-browser` 改为可完成的 headless 两段流程：保留 pending setup
  draft，随后用完整 `--callback-url` 完成 App conversion 和 instance 写入；
  state 不匹配会拒绝。setup 默认 webhook 事件补齐 `issue_dependencies` 和
  `pull_request_review_thread`，Linux 下不再硬编码 Homebrew `gh` 路径。
- 新增 `braid assignment reactivate`：对已 blocked 的 open Work Item 显式
  排队新的 activation generation；不会静默恢复不兼容 Profile session。
- Release workflow 同时构建 macOS arm64 和 Linux x86_64 预编译产物；doctor
  的不可达 OTLP endpoint 降级为可选警告，不再阻断本机 runtime readiness。

### Fixed

- dogfood 修复：新增 repository 的首次 reconcile 不再因 repositories 行缺失
  触发外键失败（begin 时 upsert），无 tracked work item 的仓库跳过空转周期，
  且任一仓库的 reconcile 失败不再中止其他仓库。
- GitHub 连接建立改为每步 30 秒有界超时并携带操作上下文，网络故障时启动
  不再静默挂起数分钟；App webhook 恢复与隧道修复同样有界，systemd 停止
  不再因断网挂起。
- `braid profile inspect` 明确标注 models.json 由 `llm_providers` 声明派生，
  runtime home / template 标签收窄为 settings/agents 来源。

本版本不新增数据库 migration；配置 schema 保持 3。使用旧环境变量字段或
在 schema 3 的非 Pi Profile 上声明 provider 的配置会被明确拒绝；schema 2
Codex 配置中的旧 provider 标签及 LLM 协议/费用元数据仅作为惰性迁移字段读取。

## [Unreleased pre-0.3.3]

- 有限 run 的 Issue 指派保留真实执行输入，首次轮次前处理已有 Context reset；普通 serve 指派仍保持空闲会话合同。
- 受控 Pi background Bash 使用非登录 shell，原生入口移除 BASH_ENV/ENV，工具路径与缓存由实例明确提供。
- 内建协作的 Harness ledger 写命令先取得 IMMEDIATE 事务准入，纯读仍为 DEFERRED；绑定错误保留账本路径与 SQLite extended code。

- 新增与常驻 `serve` 并列的 `braid run`：从顶层 root Issue 或 description 驱动自主拆分、指派、PR 实现与交付，首版接入独立 built-in 平台。
- 平台原子保存父子 Issue，冻结 run/client/交付分支边界；范围关闭和 pending 授权撤销保留停止门控。Console 通过共享接口控制 run，支持原输入接续与独立终态展示。
- Harness schema 7 保存有限运行身份和结果，平台 schema 3 增加任务树与范围授权。配置 schema 保持 3，旧迁移不改写。

- 内建协作平台与 GitHub 作为 Harness 的同层上游。平台独立配置、schema、对象库
  与 HTTP API，不再依赖 Harness 会话表或 `local` 运行模式。
- Web Console 属于整个 Braid，集成 OTLP 三信号原始证据与可视化，直接控制任一
  上游的 Harness，并可便捷托管独立平台；停止 Harness 不关闭平台或 Collector。
- Harness 自存上游事件游标及写入授权。平台 grant、对象 revision、命令回执与
  Git 候选意图保留并发和停止边界，过期执行不能继续发布。
- 配置 schema 3 使用互斥 `[github]` / `[builtin]`；原 GitHub schema 2 配置可继续
  读取。旧 `[local]` 必须停止后显式导入平台，保留原对象身份、历史与回执。
- Harness 数据库 schema 6 曾增加接入状态，平台 schema 独立演进。旧迁移保持不可变，
  新版本使用前须迁移，旧二进制不能读取更新后的 Harness 数据库。
- 修复输入接纳、首次 Context 持久化、完整错误保存与停止证明不足时的恢复门控。

## [0.3.2] - 2026-09-19

### Changed

- 统一 Issue/PR 的逻辑生命周期驱动，将物理进程与连接的所有权留在 provider adapter。
  Codex 内部复用 app-server，Pi 每个会话独立持有进程；恢复失效会话不重建健康会话。
- 将 mention 权限分类、调度推进与 GitHub outbox 拆为独立循环，避免网络权限查询拖延调度和写入。

### Fixed

- Provider 配置与持久化类型沿实际 Profile 解析，避免默认 PR 参数覆盖其他 Profile 或将 Pi 记录为 Codex。
- Context replacement 前释放旧句柄；Unknown 不生成失败 reaction，并能推进正在等待终态的 Context reset。
- 调度只领取具有可用句柄的会话；健康状态汇总避免一个 driver 的成功覆盖另一个 driver 的失败。
- 修正 Slice 3 验收中的公网就绪、Unknown 恢复及快速终态采样，保留完整的验收证据。

本版本不新增数据库 migration，配置与数据库 schema 均保持 v2。

## [0.3.1] - 2026-09-03

### Added

- `[runtime] worktrees` overrides where generation-scoped Agent worktrees are
  provisioned (default `<state>/worktrees`). Only new generations use a
  changed location; existing generations keep the paths recorded in SQLite.
- `braid setup` clones the configured repository into the instance source
  checkout (`<instance>/source`): one clone per repository, shared by all
  Profiles as the worktree provisioning source. `profile.workspace` is now
  optional and defaults to this source checkout; `braid doctor` validates it
  ("Source checkout" check).
- Braid System Prompt v2: Publication Discretion (a delivered comment or
  mention never obligates a public reply; silence is a valid outcome) and the
  private persistent workspace (`.braid/` files in the generation worktree,
  git-excluded, surviving provider session replacement).
- Issue Agent sessions run in a dedicated generation-scoped worktree
  (`worktrees/issue-<number>/<profile>-g<generation>`) bound to the issue's
  sole same-repository Development linked branch, or the repository default
  branch when zero or several exist; resume, reopen-reactivation, and Context
  resets all restore the worktree as the session cwd.

### Fixed

- Live smoke (0.3.1 candidate, reconcile-only mode): Issue Agent worktree
  provisioning no longer fails on the PR-only worktree record guard;
  opening-body mentions now activate (scanned alongside comment/review
  bodies, promoted from noop to pending mention); reconcile no longer skips
  close/reopen transitions whose body digest survived, nor wedges close
  events on dormant groups; reopen reactivation provisions a fresh worktree
  for pre-worktree (v0.3.0) generations, replaces every stale session of the
  agent, and never wedges the event pending on unselectable generations;
  fenced-unknown turns replay their wake inputs at-least-once after the
  reset lands; restart resume fences crashed in-flight turns before any
  compatibility verdict and logs the exact incompatibility reason.
- Black-box suite hardening: provider connection loss now surfaces
  `provider: unavailable` in health until reconnect succeeds; App hook
  deliveries listing no longer sends the rejected `page` key; an
  uncatalogued Profile model is no longer a config error (the provider is
  the authority on model support); the System Prompt requires publishing
  through `braid gh` only, so Agent comments are always App-authored and
  uncorrelated identities are not invited.

- `braid setup` pinned a hardcoded profile `adapter_version`, so config
  validation rejected the generated config whenever the discovered runtime
  version differed (e.g. codex-cli 0.151.0). The profile now pins the
  discovered runtime version.
- Reopen reactivation was not idempotent: when a newer assignment generation
  was already active (or the reopen was delivered twice), reactivation
  selected a stale sleeping generation, hit the unique active-assignment
  index, and error-looped every tick, permanently wedging the group scheduler.
  Reactivation is now an ensure-style no-op when the group is already
  materializing/active/finalizing.
- A trusted `@braid` mention on a closed Work Item activated a new assignment
  generation. Activation (`assign`/`mention`) now applies only to open Work
  Items; closed groups sleep until reopen, as the lifecycle contract states.

### Changed

- The event ledger now stores the typed, platform-neutral `EventKind`
  (`assign`/`unassign`/`mention`/`wake`/`invalidate`/`lifecycle`/
  `origin_echo`/`noop`) plus a semantic detail instead of ad-hoc
  GitHub-shaped classification strings (schema v2). Producers map platform
  deliveries at ingress; queue and group consumers branch on `EventKind`
  only. Cross-surface invalidation folds into `invalidate` with
  `detail='cross_surface'`; agent-origin echoes and ping/unknown deliveries
  are evidence-only and consumed at ingest.
- `braid setup` now creates the Profile workspace directory it writes into
  the config; previously a fresh setup left the workspace missing and the
  first Agent turn materialization failed with the Assignment parked in
  `blocked`.
- `braid setup` now bootstraps the instance-scoped Codex provider home:
  it imports `~/.codex/auth.json` when present and otherwise prints explicit
  `CODEX_HOME=... codex login` instructions. Previously `braid serve` ran
  with the provider perpetually disconnected and no guidance.
- `braid doctor` gained a "Codex credentials" check for provider-home
  authentication, so the gap is caught before serving.

### Added

- Setup output and the user manual now state the Issue activation contract:
  a trusted `@braid` mention from a MAINTAIN/ADMIN actor. Native Issue
  assignment is GitHub-side Agent App provisioning that ordinary
  manifest-created Apps cannot obtain; Braid detects the mode at runtime.

- The GitHub installation client no longer pins the initial installation
  token: it is built via octocrab's installation auth state, which caches and
  auto-refreshes the token. Previously every API call began failing with 401
  "Bad credentials" one hour after `serve` started (token expiry), silently
  wedging mention resolution, reactions, and the write outbox until restart.
- Mention-authority resolution now backs off exponentially (2s to 60s) on
  persistent GitHub errors instead of retrying every 250ms scheduler tick.

- PR worktree provisioning fetched through libgit2, which ignores the
  operator's credential helpers and proxy configuration and failed on real
  networks ("no TLS stream available"). The fetch now uses the configured
  system `git` executable; libgit2 remains for local reference/worktree
  operations.


## [0.3.0] - 2026-08-31

### Added

- User/instance namespace: one user root (`~/.braid` or `BRAID_USER_HOME`)
  holds a `registry.toml`, optional user defaults, shared provider secrets, and
  per-instance directories under `instances/<key>/`. This replaces the flat
  per-owner files introduced in 0.2.3.
- `src/home.rs` resolves the user root, loads the instance registry,
  validates instance keys, allocates free loopback ingress/health port pairs,
  and implements the config-path precedence chain.
- `scripts/tests/05_instances.sh` exercises `--config`/`--instance`/
  `BRAID_INSTANCE`/`BRAID_INSTANCE_HOME` resolution and the doctor's
  cross-instance port-conflict check.
- Config schema version 2 with `[[runtimes]]`, `[[llm_providers]]`, and profile
  `adapter_type` / `adapter_version` references. Runtime connectivity no longer
  lives in profiles.
- `src/agent_session.rs` defines the core `AgentSession` trait and event stream;
  `ProviderAgentSession` in `src/provider/session.rs` maps it to the existing
  provider primitives and owns physical session creation/replacement/resume.
- `SessionManager` in `src/group/session_manager.rs` manages per-provider-thread
  `ProviderAgentSession` handles (start/resume/get), keyed by the thread id the
  adapter actually created. It is ephemeral per connection epoch and rebuilt
  from the durable store on reconnect.
- New architecture boundary modules `src/producer/`, `src/queue/`, and
  `src/group/` own the implementation modules (`ingress`/`reconcile`,
  `scheduler`/`outbox`, `issue_agent`/`pr_agent`/`provider`/`session_manager`);
  `src/runtime/mod.rs` is the coordinator (owner lease, worker supervision,
  shutdown ordering, health).

### Changed

- **Breaking**: `schema_version` must be `2`; old v1 configs must be regenerated
  by re-running `braid setup --instance <key>`.
- **Breaking**: `--worker` and `--home` are removed. Config-loading commands
  now take `--config <PATH>` or `--instance <KEY>` (or `BRAID_INSTANCE`).
  `braid setup` takes `--user-home <DIR>` and `--instance <KEY>`.
- **Breaking**: Secrets are split. The instance `secrets.toml` holds only the
  webhook secret; provider API keys live in `~/.braid/secrets/<provider>.toml`
  and are referenced by path.
- **Breaking**: The runtime default root is now `<config_dir>/state` and the
  default database file is `state/braid.sqlite3`.
- **Breaking**: Config schema v2 now requires an `[instance]` section with a
  `key` and is the only supported config schema.
- `provider.codex` / `provider.pi` are replaced by `[[runtimes]]` entries.
- `braid setup` discovers local runtimes, prints install instructions when none
  are found, and never auto-installs. Manual flags `--runtime-executable` and
  `--runtime-api-url` bypass discovery.
- `braid doctor` loads the registry and reports duplicate or colliding
  ingress/health ports across registered instances.
- Telemetry now tags `service.instance.id` from the config instance key.
- `braid status` prints the instance key.
- Config TOML parse errors now include the dotted path to the offending key
  via `serde_path_to_error`.
- Clap `env` integration binds `BRAID_INSTANCE`, `BRAID_USER_HOME`, and the
  setup `--instance` flag to their environment variables.
- All scheduler dispatch paths (`start_next_agent_turn`, `forward_urgent_steer`,
  `begin_active_context_reset`, `materialize_context_reset`) and all
  assignment/reactivation/resume materialization paths operate sessions only
  through `AgentSession`/`SessionManager`; no core code calls
  `provider.start_session`/`inject_context`/`resume_session` directly.
- Agent group loops (`issue_agent_worker`, `pr_agent_worker`) consume
  `SessionEvent` from the active `AgentSession` rather than raw provider
  notifications.
- `connect_provider` returns `Arc<dyn AgentProvider>` so the adapter and
  `SessionManager` share ownership.
- `SendResult::Started` no longer carries the provider turn id;
  `SessionEvent::TurnStarted` is the single authority for turn identity.
- `AgentSession::interrupt()` restores physical turn termination as a
  first-class contract operation — the control-plane sibling of steering
  (immediate, addressed to the observed in-flight turn, carrying control
  rather than input). `begin_active_context_reset` now fences the active turn
  in the store AND best-effort interrupts it (Codex `turn/interrupt`, Pi
  `abort`), matching the Hard Invalidation Sequence; the fence remains the
  correctness mechanism if the interrupt fails. The function moved to
  `group::dispatch` since it now touches sessions.
- The event protocol is now exactly-once: `TurnTerminal` carries the
  provider's error reason and `SessionEvent::Failed` is removed, so a turn
  has exactly one `TurnStarted` and exactly one `TurnTerminal` (synthesized
  as `Unknown` on session death). Connection death is connection-scoped and
  observed through the new `AgentProvider::closed()` future. The dispatcher's
  event receiver is handed to the drive loop inside `RunningAgentTurn`, so
  lifecycle facts cannot be lost to a subscription-timing gap.
- Provider connection epochs are now owned entirely by the group workers:
  `serve` validates the provider configuration at boot (fail-fast on
  misconfiguration) and each worker creates every connection — including the
  first — and retries transient connection failures. `serve` no longer exits
  when the provider is unreachable at boot; the worker reports the provider
  unavailable and keeps retrying, matching the reconnect semantics.
- The module graph is now acyclic with one-way layering (`runtime` → `group`
  → `queue`; `runtime` → `producer` → `outbox`/`health`). Dispatch and
  materialization moved from `queue::scheduler` to `group::dispatch` (they
  execute queue decisions against sessions, a group concern); the in-memory
  `RunningAgentTurn` claim cache moved from `producer::reconcile` to `queue`;
  `HealthSnapshot` moved to a new leaf `health` module; `LEASE_TTL_SECONDS`
  moved to `producer` (lease protocol home); `agent_attributions` moved to
  `config` (pure profile derivation); and the GitHub write outbox moved from
  `queue::outbox` to a leaf `outbox` module (it only needs `store` +
  `github`).

### Removed

- Deprecated `Config::provider_config()` bridge removed; callers use
  `default_provider_config()` or `RuntimeEntry` directly.
- Direct provider notification subscription removed from worker loops; the
  `AgentSession` event stream is the sole signal boundary.
- Dead `handle_provider_notification` fallback removed; provider `Activity`
  notifications are traced inside `ProviderAgentSession`.
- Unused `ProviderSession.model` field removed.
- Dead in-place reset surface removed: `send_user_msg`'s `reset_context_to`
  parameter, the adapter's `pending_reset`/`last_context_hash` bookkeeping,
  `SessionEvent::SessionReplaced`, `SessionManager::replace`, and
  `Store::replace_provider_session` were unreachable from every production
  path. Context replacement is orchestrated by the core through
  `SessionManager::start` with materialized context, matching the tested
  reset state machine.
- `SessionEvent::Failed` removed; connection death is connection-scoped and
  observed via `AgentProvider::closed()`.
### Fixed

- The adapter no longer emits two `TurnStarted` events per turn (the
  `turn/start` response and the async notification are two observations of
  one fact and are now deduplicated).
- A turn terminal emitted between dispatch and the drive loop's
  re-subscription was silently lost, leaving the store turn stuck in
  `running`; the dispatcher's receiver is now handed off inside
  `RunningAgentTurn`, so the consumer never re-subscribes mid-turn.
- An idle provider disconnect was never observed (the drive loop only
  listened while a turn was active), so every later dispatch failed into
  `unknown` forever without a reconnect; the worker now awaits
  `AgentProvider::closed()` regardless of turn state.
- A provider turn failure produced two terminal-ish signals (`TurnTerminal`
  and `Failed`); there is now exactly one `TurnTerminal` per started turn.
- The adapter now enforces the exactly-once terminal contract at its own
  boundary: `TurnCompleted` is accepted only for the currently tracked turn,
  so a duplicate or stale terminal (e.g. replayed after resume) is logged and
  ignored instead of double-emitting or — worse — clearing the tracking of a
  different in-flight turn and allowing a concurrent turn to be dispatched. A
  `TurnStarted` re-emitted after its terminal is likewise ignored.
- `SessionManager` is now scoped to one worker and one connection epoch.
  Previously it survived reconnects while its sessions kept the dead
  epoch's provider handle, so `resume` cache hits returned sessions that
  could never send again (including sessions marked failed on disconnect).

- Assignment/reactivation/reset materialization no longer creates two physical
  provider sessions (one raw, one adapter-owned) with the durable store
  recording the orphaned thread; the adapter-created thread is now the single
  recorded session, and turn history stays attached to the recorded thread
  across restarts.

## [0.2.3] - 2026-08-24

### Added

- `braid setup` now writes per-owner config (`~/.braid/braid-of-<owner>.toml`)
  and a single per-owner secrets file (`~/.braid/braid-of-<owner>.secrets.toml`).
- Runtime, `braid doctor`, tunnel verification, and the Pi provider now load
  secrets from the config file instead of requiring environment variables.
- `braid setup` now generates a composite GitHub App logo
  (`~/.braid/braid-of-<owner>-logo.png`) using a transparent Braid logo as the
  main content and the owner avatar as a bottom-right circular badge.
- Added `docs/user-manual/tunnel.md` explaining that `serve --tunnel` uses a
  free Cloudflare Quick Tunnel, automatically obtains a public URL, and updates
  the GitHub App webhook.

### Changed

- `braid setup` now generates `braid.toml` from the canonical `Config` type so
  the file is always valid against the current schema.

## [0.2.2] - 2026-08-24

### Changed

- Split `src/cli.rs` into a module tree (`cli/mod.rs`, `cli/config.rs`,
  `cli/profile.rs`, `cli/context_cmd.rs`, `cli/gh.rs`, `cli/gh_cmd.rs`,
  `cli/migrate.rs`, `cli/doctor_cmd.rs`, `cli/status.rs`, `cli/telemetry_cmd.rs`,
  `cli/helpers.rs`). Public entry point `cli::run` and all clap derive structs
  remain unchanged.
- Split `src/writer.rs` into a module tree (`writer/mod.rs`, `writer/prepare.rs`,
  `writer/ensure.rs`, `writer/comment.rs`, `writer/helpers.rs`). Public
  `create_comment` and `ensure_pull_request` signatures remain unchanged.

## [0.2.1] - 2026-08-24

### Changed

- Split `src/runtime.rs` into a module tree (`runtime/mod.rs`, `runtime/ingress.rs`,
  `runtime/outbox.rs`, `runtime/reconcile.rs`, `runtime/scheduler.rs`,
  `runtime/issue_agent.rs`, `runtime/pr_agent.rs`, `runtime/provider.rs`,
  `runtime/tunnel.rs`). Public entry point `runtime::serve` and health snapshot
  types remain unchanged.

## [0.2.0] - 2026-08-24

### Changed

- Collapsed all pre-release schema migrations into `migrations/0001_initial.sql`
  and reset the supported schema version to 1.
- Replaced shell `git` invocations in worktree handling with the `git2` crate.
- Replaced the hand-written `reqwest`/JWT GitHub App client in `src/github.rs`
  with `octocrab` for App authentication, installation tokens, and REST calls.
  GraphQL remains raw `octocrab` POSTs to keep the existing query envelope.
- Split `src/provider.rs` into `src/provider/mod.rs`, `src/provider/codex.rs`,
  `src/provider/pi.rs`, and `src/provider/util.rs`.
- Aligned `jsonwebtoken` with the version required by `octocrab`.

### Fixed

- Updated `scripts/tests/00_clean_install.sh`, `30_issue_agent.sh`, and
  `40_context_lifecycle.sh` for the collapsed schema version 1.

## [Unreleased]

- 新增与常驻 `serve` 并列的 `braid run`：从顶层 root Issue 或 description 驱动自主拆分、指派、PR 实现与交付，首版接入独立 built-in 平台。
- 平台原子保存父子 Issue，冻结 run/client/交付分支边界；范围关闭和 pending 授权撤销保留停止门控。Console 通过共享接口控制 run，支持原输入接续与独立终态展示。
- Harness schema 7 保存有限运行身份和结果，平台 schema 3 增加任务树与范围授权。配置 schema 保持 3，旧迁移不改写。

### Changed

- Replaced the withdrawn Python turn-mirroring prototype with a Rust runtime
  foundation built around GitHub Context.

### Added

- Versioned TOML configuration and Agent Profile inspection.
- Forward-only SQLite schema migrations with checksums and backups.
- OTLP traces, logs, and metrics with parent-based trace sampling.
- Public operator diagnostics and portable macOS arm64 packaging.
- GitHub App installation authentication and bounded GraphQL pagination for
  canonical Issue, PR, Project V2, relationship, comment, review, and review
  thread reads.
- Deterministic agent-facing Markdown Context, HTML-comment filtering,
  Context Revision/pressure enforcement, and durable deletion tombstones.
- Public `github probe` and `context issue|pr` diagnostic commands.
- A bounded public Context page-size diagnostic for repeatable real GraphQL
  pagination campaigns without manufacturing high-volume comment fixtures.
- Verified Axum webhook ingress, durable delivery/event ledgers, canonical
  GitHub reconciliation, debounce/count scheduling, trusted visible mention
  resolution, Braid-owned `eyes` outbox, and owner fencing.
- Supervised free Quick Tunnel ingress with signed public readiness, App
  webhook handoff/restoration, delivery inspection/redelivery, and bounded
  transport status.
- The public `scripts/tests/20_ingress_scheduler.sh` real-object campaign for
  Slice 2 transport behavior, with provider turns intentionally disabled.
- Codex app-server NDJSON ownership, Profile materialization, complete Markdown
  Context injection, Issue Agent sessions/turns/steer, sampled provider
  evidence, and durable assignment/turn lifecycle state in schema version 4.
- Forward-only schema version 5 and desired-state Operational Status Comments
  for provider-outcome unknown, excluded from future GitHub Context by their
  persisted node IDs.
- Forward-only schema version 6 and durable Hard Invalidation records that
  fence active turns, replace stale Codex sessions with complete current Issue
  Context, and expose old/new sessions plus Context revisions through public
  operator status.
- The public `scripts/tests/40_context_lifecycle.sh` real GitHub/Quick
  Tunnel/Codex gate for idle and active Issue-description Hard Invalidation,
  stale-turn reaction fencing, current-Context continuation, minimized-comment
  reconciliation, unminimize Wake, and deletion tombstones. Root reconciliation
  now compares the human-visible Issue/PR projection so ordinary comment
  activity cannot masquerade as a description edit through GitHub `updatedAt`.
- Issue close now preserves an already-running turn, grants exactly one
  reaction-free Finalization Turn, and atomically sleeps the Agent Group.
  Closed activity cannot grant another turn; reopen rebuilds complete current
  GitHub Context in a fresh provider session and releases one ordinary
  debounced Wake. Public status reports bounded finalization evidence.
- Forward-only schema version 7 adds provider-session resume evidence,
  assignment-generation-scoped Operational Status ownership, and observable
  normal/soft/hard/unavailable Context pressure. Braid reconnects a lost
  app-server, resumes the same compatible physical thread, and keeps transport
  loss distinct from provider protocol failure.
- Forward-only schema version 8 adds public `braid gh` write receipts,
  concurrency claims, and comment-ID-keyed Implementation Request progress.
  The first write vertical mechanically attributes App-authored comments and
  converges concurrent `pr ensure` calls through a deterministic same-tree
  bootstrap branch, Draft PR, and native Issue association.
- `scripts/tests/50_issue_to_pr.sh` exercises that bounded first Slice 5
  vertical against real GitHub objects while leaving PR Agent/worktree/review
  behavior explicitly unproven.
- The first real Slice 5 campaign converged two concurrent ensure processes from
  Issue #33 and App comment `5294048165` to one durable receipt, one same-tree
  bootstrap branch, and Draft PR #34 with its native Issue association. Cleanup
  closed both Work Items and deleted the temporary branch.
- Forward-only schema version 9 records PR worktree source/head/branch identity.
  A successful `pr ensure` now activates the selected PR Profile immediately,
  materializes current Associated-Issue plus PR Context, provisions a dedicated
  generation-scoped worktree, and starts a distinct Codex session there.
- The expanded `scripts/tests/50_issue_to_pr.sh` campaign passed against Issue
  #43 and Draft PR #44. The PR Implementation Agent pushed one exact requested
  file from its runtime-owned worktree and published its own concise attributed
  PR comment; no turn mirror appeared. The campaign closed both Work Items,
  removed all five attempted fixture branches, and left review, cross-surface
  invalidation, direct-identity variants, and PR lifecycle as explicit gaps.
- Forward-only schema version 10 records visible content digests and one
  Issue-description cursor per native association. PR review-thread lifecycle
  can now replace stale PR Context in the existing worktree, while open
  Associated-Issue description edits create a PR-scoped invalidation only after
  the ordinary debounce/count boundary.
- The Slice 5 campaign now provisions a temporary free Quick Tunnel and
  repository webhook, exercises a real review comment/thread, and checks an
  active cross-surface replacement without restoring Braid turn mirroring.
  The schema-v10 candidate passed that expanded gate against closed Issue #57
  and PR #58 with one continuation, a preserved worktree, and no operator
  correction.
- `braid gh comment create` now normalizes an accidentally repeated generated
  attribution prefix to one quote block, and Agent system prompts state that
  callers pass only the message body to that command.
- Reconciliation now treats the first observation of a review thread as
  canonical state rather than a second Wake; only a known resolved thread
  becoming unresolved owns the thread-level Wake.
- Forward-only schema version 11 replaces per-association Issue-description
  digests with one Issue-owned visible-description comparison state. Agent
  Context, Event References, public Context diagnostics, and `braid gh` results
  no longer expose Context fingerprints, GraphQL node IDs, local receipt IDs,
  provider IDs, or other internal correlation values; `braid gh receipt` is
  removed in favor of retrying the semantic write operation itself.
- Review-thread webhook lifecycle is no longer ordered against the different
  GraphQL projection shape. Braid accepts `resolved`/`unresolved`, rereads the
  canonical thread, and normalizes that state without losing the Context
  replacement or generating a second semantic change.
- The schema-v11 Slice 5 campaign passed against closed Issue #62 and Draft PR
  #63: semantic `braid gh` results, concurrent idempotency, exact one-file diff,
  location-based resolved-thread Context, debounced Associated-Issue
  invalidation, one continuation, and worktree preservation all converged.
- The expanded Slice 4 public campaign now proves in-place provider resume plus
  a subsequent debounced Wake, complete soft-pressure Context delivery with one
  Operational Status Comment, and hard-pressure refusal with no provider
  session, turn, truncation, or generated summary.
- Desired-state trusted-mention reactions, including removal of stale active
  reactions after terminal convergence, and Agent-origin echo suppression by
  stable actor identity or public Profile attribution.
- `serve --transport-only` for the bounded transport campaign and the public
  `scripts/tests/30_issue_agent.sh` real GitHub/Quick Tunnel/Codex Issue Agent
  gate, covering debounce/count turns, edit steer, normal/failed/unknown
  outcomes, lifecycle reactions, Agent self-publication, and absence of Braid
  turn mirroring. The PoC uses trusted `@braid` to activate a dormant Issue
  because an ordinary GitHub App is not a standard assignable user.
- PR Work Items now share the explicit close/finalize/sleep/reopen lifecycle:
  reopen rebuilds current Context in a fresh provider session while preserving
  the dedicated worktree, and merge grants one final Finalization Turn before
  retiring the assignment, Agent, session, and worktree.
- Canonical Work Item state no longer lets the issue-shaped `closed` state on a
  merged PR conversation event downgrade the more precise `merged` root state;
  Finalization therefore observes the real terminal lifecycle.
- Public Agent Group status now includes the bounded logical turn count used by
  black-box campaigns to distinguish receipt, wake, and no-wake without relying
  on model prose or internal database inspection.
- Runtime supervision now treats unexpected worker exit as a whole-runtime
  readiness failure, handles SIGTERM and Ctrl-C, applies bounded worker/outbox/
  ingress/health/OTel shutdown, and preserves active turns as neutral `unknown`
  on compatible restart instead of creating a parallel turn.
- Unexpected runtime-owned Quick Tunnel exit now immediately marks bounded
  health unavailable and attempts to restore the prior GitHub App webhook while
  reconciliation remains available.
- Runtime-owned Quick Tunnel startup now treats the registered child as a
  candidate, verifies its public signed ingress before any App webhook mutation,
  and discards/retries bounded unreachable candidates instead of publishing a
  dead temporary URL.
- Runtime-owned uncertain comment creates reread bounded canonical comments and
  converge only one exact App-authored body candidate; multiple candidates are
  an explicit ambiguous write rather than a duplicate retry.
- `scripts/tests/60_operations.sh` composes clean packaging, schema-compatible
  rollback, owner fencing, graceful/forced process control, runtime-owned tunnel
  loss, and measured normal/incident OpenTelemetry sampling through public
  boundaries.
