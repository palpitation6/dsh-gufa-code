# 兼容性记录（DSH 版本断点）

本文件记录 dsh-gufa-code 依赖的 DeepSeek Harness（DSH）契约，以及每个断点上的适配方式。
新增对 DSH 的依赖时，请在这里补一条，并在 `engines.dsh` 里收紧最低版本。

## 适用版本范围

| 项 | 值 |
| --- | --- |
| `engines.dsh` 声明 | `>=0.2.1-rc.1` |
| 实际测试通过 | `0.2.1-rc.1` ~ `0.2.3-alpha.2`（桌面端 / `dsh web`） |
| 已知不兼容 | 低于 `0.2.1-rc.1`（`dsh.client.immediately` 与 slot 契约尚未齐全） |

插件不 import 任何 `@deepseek-ai/*` 运行时模块（宿主半只用 Node 内置 + `ws`，浏览器半自成一个 bundle），
所以 DSH 的内部重构只要不触碰下面的契约，就不需要跟着改。

## 断点一：`uiSession.sessionStatus` 变成独立服务（DSH 0.2.2-rc.2）

- 之前：`ctx.uiSession.sessionStatus` 是 `uiSession` 上的普通属性。
- 之后：它成为独立服务 `uiSession.sessionStatus`（包 `@deepseek-ai/dsh-client-ui-session-status`），
  读取它的插件必须在 Cordis `inject` 里声明 `'uiSession.sessionStatus'`，否则抛
  `cannot get property "uiSession.sessionStatus" without inject`。
- 影响：IDE 整个 React 树被错误边界接住，只剩「古法编程渲染出错」。
- 修法（`src/client/90-app.js`）：先按旧属性读，失败再 `ctx.get('uiSession.sessionStatus')` 直取。
  Cordis 的 `ctx.get(name)` 不要求 inject，新旧版本拿到的是同一个状态表实例，运行中/未读标记不降级。

## 断点二：`connection.requestRejection` 被移除（DSH 0.2.2-rc.2）

- 官方升级指南 `connection-page-peer`：Connection 移除 `requestRejection`、`peer(id)`、
  `admitConnection` 等；HTTP/WS 路由准入改由 `webServer.register({ auth })`
  （`anonymous | required | deny`，**默认 required**）与准入 Peer 承担。
- 影响：`host/context.js` 的 `authorize()` 在 try/catch 之外调用该方法，抛出的 TypeError 冒到
  webServer 兜底 catch，被写成**空响应体的 400**；客户端 `G.api()` 解析不到 JSON，
  统一显示「请求失败（HTTP 400）」，`/gufa-code/api/*` 与终端 WS 全部不可用。
- 修法：`host/context.js` 新增 `requestRejectionOf()` / `hasRequestRejection()`；
  有该方法时按旧逻辑拒绝，没有时交给 webServer 的准入策略（等于维持 `required` 的强度）。
  三处调用点：`authorize()`、`/gufa-code/ws` upgrade、`host/terminal.js` 的 ticket 缺失分支。

## 断点三：客户端 bundle 元信息（DSH 0.2.2-rc.2，暂不受影响）

`client-module-metadata` 指南要求用 DSH 预设重新构建 bundle 才能携带 `meta`（CSS Module 清单）。
本插件的 `client.js` 是自拼装的 plain bundle、自己注入 `<style>`，不使用 `meta`，
因此不需要改；`window.__ModuleLoader__.load({ id, factory })` 仍是当前入口契约。

## 与版本无关的坑

- **调试日志路径**：`host/dev.js` 与 `host/terminal.js` 曾把日志写死成 `/tmp/gufa-code-debug.log`。
  Windows 上 `/tmp` 不存在，`appendFileSync` 抛 ENOENT 又被 `catch {}` 吞掉，
  于是 `client:*` 诊断日志一条都不落盘。现统一改为 `os.tmpdir()`。
- **`host/*.js` 热重载**：`index.js` 用 `MODULE_FILES` 清单按 mtime 重载 host 模块，
  但 `host/context.js` 是 `index.js` 的**静态 import**，改它必须重启 DSH（禁用/启用插件也不够，
  ESM 模块缓存仍在）。`terminal.js` / `dev.js` 等在清单内，改完保存即可生效。

## 升级 DSH 后的快速自检

1. `npm run build:client`（改了 `src/client` 之后）+ 重启 DSH。
2. 进 IDE 后看右侧对话是否加载、`/gufa-code/api/project.list` 是否 200（不是 400）。
3. 终端面板能出 shell（WS 握手成功）。
4. 自测基线：`node scripts/selftest-client.mjs` 应全绿；
   `node scripts/selftest-host.mjs` 在本机为 147 通过 / 2 失败（临时目录路径含中文、
   TS lib 断言期望），已知与 DSH 版本无关。
