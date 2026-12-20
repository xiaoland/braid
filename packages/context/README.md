# @braid/context

用当前 Issue 或 PR 快照生成一份可比较的工作记忆。这个 TypeScript 包只消费已经读齐、经过规范化的数据，运行时依赖为零。SDK 已在 Node.js 24 和 26 上验证。[整个工作区](../README.md)使用 Node.js 26 和 pnpm 11。包尚未发布。

```ts
import { buildContext, compareContext, type Issue } from "@braid/context";

const issue: Issue = {
  source: "forge",
  repository: "example/api",
  kind: "issue",
  id: "node-123",
  displayId: "example/api#17",
  title: "批量导入",
  state: "open",
  author: "alex",
  body: "支持 CSV",
  labels: [],
  assignees: [],
  comments: [],
};
const budget = { maxBytes: 32_768 };
const previous = await buildContext(issue, budget);
const current = await buildContext({ ...issue, body: "只支持 JSON" }, budget);

console.log(current.text);
console.log(compareContext(previous.manifest, current.manifest).changed);
// [["forge", "example/api", "issue", "node-123"]]
```

## 输入和输出

- 调用方负责解析平台数据、检查权限和分页完整性、处理平台特有的 Markdown 隐藏内容及去除运行状态消息。SDK 接受[规范化类型](src/snapshot.ts)，不要直接传入 webhook 或未校验的网络响应。
- 来源、仓库与对象 ID 在各自范围内必须稳定。可选的 `displayId` 用于对照正文里的引用，如 `example/api#17`，它不改变分段引用 `ref`。用完整提交标识填入 PR 的 `base` 和 `head`。关联 Issue 无序，评论、评审、线程由调用方提供稳定阅读顺序。根 Issue 关闭后仍可直接阅读，作为 PR 的关联项时只保留引用、标题和状态。
- `sections` 中每段以 `ref` 标明出处。`text` 每行是一个 JSON 对象，正文里的换行保留在字符串内。所有段都属于协作数据，角色指令、授权及模型调用由宿主提供。文本中的账号名、标签和命令不能用来决定执行权限。
- `bytes` 是整份文本的 UTF-8 字节数，超出预算时抛出 `ContextTooLarge`，包含所需和允许字节数。它不估算模型 token。相同引用出现两次会报错。
- `revision` 标识整份可见文本。`manifest` 保存每段引用与内容摘要，供下次比较。结果区分新增、修改、移出及共同部分的顺序变化。移出可能来自折叠、关闭或取消关联。只比较可见内容，不能据此推断平台删除事件或决定是否启动 agent。

## 本地验证

在本目录执行以下命令。构建生成 ESM 和类型声明。执行环境需要 Web Crypto、TextEncoder 和 ES2024 支持。

```sh
pnpm install --frozen-lockfile
pnpm run check
pnpm run test
pnpm run build
```
