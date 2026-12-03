# po0 加白页面重设计交接文档（供 Gemini 使用）

> 项目：Clash Party 桌面端（Electron + React + TypeScript）。目标是重新设计并实现 **po0 加白页面的前端**，不是重写后端或服务商 API。当前页面已在 Windows 验证真实出口和多个 token 加白；macOS 版本使用同一套前端。不要添加 Android 页面。
>
> 本文描述的是仓库当前实现，不是服务商官方接口文档。开始编码前请重新阅读所列文件，以仓库当前代码为准。

## 1. 任务和边界

- 页面入口：侧边栏 `po0 加白` → 路由 `/po0`。页面位于 `src/renderer/src/pages/po0.tsx`；侧边栏卡片在 `src/renderer/src/components/sider/po0-card.tsx`。
- **主要任务**：重新设计页面的信息架构、视觉层次和交互，实现可运行的 TSX 页面。必须保留现有配置和 IPC 协议，兼容已有用户配置。
- **不要**让 React 页面直接调用公网 po0 服务商接口、Mihomo API 或系统代理端口。主进程负责请求、轮询、错误重试、路由直连；页面只读写配置和显示状态。
- **不要**改动用户保存的订阅/覆写、主进程直连规则、TUN 排除逻辑、服务商请求实现或 Android 代码；除非发现前端功能必须修改 IPC，并说明理由及提供测试。
- 不要把真实 token 写入源码、日志、测试快照、URL 示例或截图；代码示例一律使用占位值。
- 本任务不是发布任务：不要自行改版本号、创建标签、提交、推送或上传安装包。

## 2. 技术栈及可复用组件

- TypeScript + React (`.tsx`)、`@heroui/react` 组件、Tailwind CSS、`react-i18next` 国际化。
- 页面使用 `BasePage`（`src/renderer/src/components/base/base-page.tsx`），已有 Card、Button、Chip、Input、Progress、Switch 可复用。
- 数据来自 `useAppConfig()`（`src/renderer/src/hooks/use-app-config.tsx`）以及 `@renderer/utils/ipc`。
- 当前页面已处理窄窗口布局。新设计必须兼容浅色/深色主题、窄窗口、键盘操作和可访问性；不要只针对截图尺寸写死布局。
- 修改页面文字时，至少维护 `src/renderer/src/locales/zh-CN.json` 和 `en-US.json`；其余语言遵守项目现有回退行为。不要把展示文案硬编码到组件中。
- 侧栏大小/隐藏已单独支持：`IAppConfig.po0CardStatus` 为 `'col-span-1' | 'col-span-2' | 'hidden'`，默认小；页面重设计不可破坏这一设置或侧栏入口。

## 3. 页面可用的 IPC（这是前端应使用的接口）

从 `@renderer/utils/ipc` 导入：

| 调用                            | 签名                                            | 含义                                                                              |
| ------------------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------- |
| `getAppConfig()`                | `() => Promise<IAppConfig>`                     | 读取持久化设置；po0 字段为 `config.po0`。页面通常使用 `useAppConfig()` 共享数据。 |
| `patchAppConfig({ po0: next })` | `(patch: Partial<IAppConfig>) => Promise<void>` | 保存**完整** po0 设置对象，非只传部分 `po0` 属性。                                |
| `getPo0State()`                 | `() => Promise<Po0State>`                       | 只读取主进程内存状态，**不会**触发查询服务商。                                    |
| `runPo0('query')`               | `('query'                                       | 'whitelist') => Promise<Po0State>`                                                | 手动只读查询服务端状态；结果为更新后的完整状态。 |
| `runPo0('whitelist')`           | 同上                                            | 手动对所有已配置 token 发起加白，结果为更新后的完整状态。                         |

主进程处理这些 IPC；页面不能直接 `fetch('/api/firewall/...')`。当前页面通过 `window.setInterval` **每 1500 毫秒**调用 `getPo0State()` 刷新显示，并在卸载时清除定时器；后台自动轮询独立运行，不依赖页面打开。手动操作与后台任务由主进程串行化。

保存设置后调用 `mutateAppConfig()` 更新共享配置。现有页面使用从 `@renderer/utils/ipc` 直接导入的 `patchAppConfig` 并 `try/catch`，这样能在页面呈现保存失败错误。`useAppConfig().patchAppConfig` 包装器会自行显示错误，注意其错误处理方式，不要误以为它总会向调用方抛错。

调用示意（按现有接口，不新增后端）：

```tsx
import { getPo0State, patchAppConfig, runPo0 } from '@renderer/utils/ipc'
import { useAppConfig } from '@renderer/hooks/use-app-config'
import { normalizePo0Settings } from '../../../shared/po0'

const { appConfig, mutateAppConfig } = useAppConfig()
const settings = normalizePo0Settings(appConfig?.po0)

await patchAppConfig({ po0: { ...settings, enable: true } })
mutateAppConfig()
const current = await getPo0State() // 不发服务商请求
const queried = await runPo0('query') // 只读 GET
const added = await runPo0('whitelist') // 手动 POST
```

## 4. 持久化设置

共享类型见 `src/shared/po0.ts`：

```ts
interface Po0Settings {
  enable: boolean
  pollSeconds: number
  tokens: Array<{ token: string; name: string }>
}

const DEFAULT_PO0_SETTINGS = {
  enable: false,
  pollSeconds: 5,
  tokens: []
}
```

- `enable` 是自动加白总开关。关闭时不能手动调用有效的 `runPo0`；应禁用手动按钮。关闭时主进程会移除运行时路由，并清空结果状态。
- `pollSeconds` 范围 1～3600，默认 5。页面要验证正整数再保存；共享 `normalizePo0Settings()` 会将整数钳制到范围内。
- 一个 token 由 `token`（敏感信息）和可选的 `name`（备注）组成。格式校验使用 `isPo0Token()`：必须以 `pgnfw_` 开头，不能含空白及 `, | ; 、 @`；同一 token 不能重复。
- 增删改 token 时用当前完整设置生成 `next`，再提交 `{ po0: next }`；不要丢失 `enable`、`pollSeconds` 或其他 token。
- 显示 token 时使用 `po0TokenLabel(token)`，不要在结果列表/普通展示区显示完整 token；输入框按密码处理。不要在错误信息或日志中泄漏 token。
- 改备注名不应额外触发服务端加白；改 token 则由主进程重新检查。

## 5. 状态与页面展示规则

```ts
interface Po0State {
  running: boolean
  lastRunAt?: number // Unix 毫秒时间戳
  lastRunKind?: 'poll' | 'query' | 'whitelist'
  results: Po0TokenResult[]
}

type Po0ResultType = 'applied' | 'notApplied' | 'disabled' | 'rejected' | 'error'

interface Po0TokenResult {
  token: string
  name: string
  type: Po0ResultType
  currentIp?: string // 服务商看到的当前出口，可为 /24 网段
  message?: string // 错误或服务端说明，可为空
  whitelist: Array<{ ip: string; slot?: number }>
  limit?: number
}
```

| 类型         | 展示含义                                             |
| ------------ | ---------------------------------------------------- |
| `applied`    | 当前出口网段已在白名单                               |
| `notApplied` | 请求成功，当前出口不在白名单                         |
| `disabled`   | 服务端报告防火墙未启用                               |
| `rejected`   | 服务端拒绝（例如 token 无效），可展示 `message`      |
| `error`      | 连接、超时、响应格式或直连路由错误，可展示 `message` |

- 空状态需区分：自动加白**关闭**、**没有 token**、已开启但**尚无查询结果**。不能把 `results: []` 当作“已加白”。
- 结果是按 token 分开返回的；概览要准确展示部分成功，例如 `1/2 已加白`，不能因一个 token 成功就显示全部成功。
- 每项显示出口、结果、错误信息、白名单记录；`limit` 存在时显示 `whitelist.length / limit`。`5/5` 表示名额已占满，但不一定是错误；不要设计成必然失败。`slot` 存在的记录可用图钉说明为服务端固定槽位。
- 当前出口所属网段高亮应使用共享 `samePo0C24(entry.ip, result.currentIp)`，不要靠简单字符串包含或截取前几位判断。
- `state.running` 主要用于**手动**操作进行中；后台轮询不持续设置 `running=true`。页面最好自行维护手动按钮的 `busy` 状态，并防止重复点击。
- `lastRunAt` 是**最近一次尝试**的时间，不保证成功；不要标成“上次成功时间”。`currentIp` 缺失时展示“尚未获取出口”，不要编造地址。
- 状态更新可能与刚保存的 token 列表存在短暂不同步；界面应避免在刷新中出现错误归属或意外显示完整 token。

## 6. 运行行为（不可被页面重设计改变）

- 主进程启动后常驻自动轮询；每个 token 先 `GET`，只在结果为 `notApplied` 时自动 `POST`。手动查询 **只 GET**，手动加白 **直接 POST**。
- 服务端地址：`https://124.221.69.228`。主进程分别请求 `GET /api/firewall/{token}`、`POST /api/firewall/{token}/add`。这是当前客户端适配的请求形式，**不是**完整服务商官方协议；没有前端直连服务商的需求。
- 启用时仅在**生成的运行时配置**注入 po0 IP 的 DIRECT 规则和 TUN 路由排除，保障请求使用物理网络真实出口；不会改动用户保存的订阅和覆写。路由应用失败时不会继续加白。
- 网络变化会取消旧请求并立即重新检查。连接错误会重试或延迟轮询；轮询间隔是**一轮结束到下一轮的等待**，不等同于 HTTP 超时。页面不要另起一套轮询服务商的逻辑。
- 已发布的正式版 v2.0.8 不含最新的侧栏大小控制；侧栏控制已在 `smart_core` 分支的后续提交实现。开发时请以实际 checkout 的代码为准。

## 7. 交付和验收

请先给出一份简短设计方案（信息架构、不同状态及窄窗口布局），然后实际修改前端代码，而非只生成效果图。至少覆盖：

1. 关闭、无 token、等待、全部加白、部分加白、服务端拒绝和网络错误的视觉状态。
2. 自动开关、1～3600 秒间隔输入、token 添加/编辑/删除、手动只读查询和立即加白。
3. token 脱敏、保存失败反馈、按钮 loading/禁用、白名单已用量与当前出口高亮。
4. 浅色/深色主题、键盘操作、窄窗口布局，保持侧栏“大/小/隐藏”功能可用。
5. 添加/更新页面交互测试；必要时验证状态刷新和卸载清理。不要以真实服务商 token 做测试。

项目检查命令：

```bash
pnpm run format:check
pnpm run lint:check
pnpm run typecheck
pnpm run test
```

需要参照的文件：`src/renderer/src/pages/po0.tsx`、`src/renderer/src/pages/po0.test.tsx`、`src/renderer/src/components/sider/po0-card.tsx`、`src/renderer/src/components/settings/sider-config.tsx`、`src/shared/po0.ts`、`src/main/po0/service.ts`、`src/main/po0/client.ts`、`src/renderer/src/utils/ipc.ts`。
