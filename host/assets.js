/**
 * 静态资产：Monaco AMD 版（vendor/monaco/vs/**）与 xterm（vendor/xterm/**）。
 * 均为 MIT 许可的离线资产，随插件目录分发；Host 按前缀原样提供。
 *
 * Monaco 有两套取模块的方式，这里必须同时兼容：
 *   1. 主线程：AMD loader 的 `paths.vs` 指向 `/gufa-code/asset/monaco`，请求形如 `editor/editor.main.js`；
 *   2. Web Worker：workerMain 自带 loader，只认 `MonacoEnvironment.baseUrl`，模块 id 是
 *      `vs/language/html/htmlWorker`，于是拼出来是 `<baseUrl>/vs/language/html/htmlWorker.js`。
 * 目录映射只到 `vendor/monaco/vs`（URL 里没有 vs 段），所以 worker 的请求要在这里剥掉一个 `vs/`；
 * 否则 worker 里所有语言服务都会 404 —— 表现就是没有补全、没有诊断、没有高亮语义。
 */
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { mimeOf } from './context.js'

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function inside(root, target) {
  const rel = relative(root, target)
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel))
}

function assetResolver(baseDir) {
  return async (raw) => {
    const target = resolve(baseDir, raw)
    if (!inside(baseDir, target)) return undefined
    /* 不存在的文件返回 undefined（由路由层给 404），不要留给下面的 stat 抛异常变 500：
       worker 拿到 500 只会报 "Internal Server Error"，排查成本极高。 */
    try {
      const info = await stat(target)
      if (!info.isFile()) return undefined
    } catch {
      return undefined
    }
    return { path: target, type: mimeOf(target) }
  }
}

/* Monaco 的 worker 用 `<baseUrl>/vs/<module>.js` 取模块；目录里没有 vs 段，先剥掉一层。 */
const monacoAsset = (() => {
  const resolveWithin = assetResolver(resolve(packageRoot, 'vendor', 'monaco', 'vs'))
  return (raw) => {
    const cleaned = String(raw ?? '').replace(/^\/+/, '')
    return resolveWithin(cleaned.startsWith('vs/') ? cleaned.slice(3) : cleaned)
  }
})()

export function register(router) {
  router.asset('monaco', monacoAsset)
  router.asset('xterm', assetResolver(resolve(packageRoot, 'vendor', 'xterm')))
  router.asset('icon', async (raw) => {
    if (raw !== 'icon.svg') return undefined
    return { path: resolve(packageRoot, 'icon.svg'), type: 'image/svg+xml', cache: 'public, max-age=3600' }
  })
}
