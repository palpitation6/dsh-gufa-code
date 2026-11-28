/**
 * complete.js：给「没有语言服务器」的语言建项目索引，供编辑器补全。
 *
 * 只做两类文件，别的一律不碰：
 *   - Vue 单文件组件（*.vue）→ 组件名（`<MyComp` 补全用）
 *   - Java 源文件（*.java）   → package / 类型（class|interface|enum|record）
 *
 * 目录黑名单（node_modules/.git/target/…）直接跳过；单文件上限 512 KB；
 * 结果按项目 root 缓存 30 秒，避免每次敲键盘都扫盘。
 * 访问范围沿用 ProjectRegistry 白名单：没打开过的目录直接 403。
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.svn', '.hg', 'dist', 'build', 'out', 'target', 'bin', 'obj',
  '.idea', '.gradle', '.next', '.nuxt', '.cache', 'coverage', 'vendor', 'tmp', '.venv',
])
const MAX_FILES = 3000
const MAX_DEPTH = 8
const MAX_BYTES = 512 * 1024
const MAX_TYPES = 4000
const CACHE_TTL_MS = 30_000

/** root -> { at, value } */
const cache = new Map()

const PACKAGE_RE = /^\s*package\s+([\w.]+)\s*;/m
const TYPE_RE = /(?:^|\n)[ \t]*(?:(?:public|protected|private|abstract|final|static|sealed|non-sealed|strictfp)\s+)*(class|interface|enum|record)\s+([A-Za-z_$][\w$]*)/g
const IMPORT_RE = /^\s*import\s+(?:static\s+)?([\w.*]+)\s*;/gm

/** 把绝对路径变成项目内 POSIX 相对路径（补全项里展示用）。 */
function toRelative(root, full) {
  const rel = relative(root, full)
  return rel.split(sep).join('/')
}

/** 深度受限、目录黑名单过滤的收集器。 */
async function collectSources(root) {
  const found = { vue: [], java: [] }
  let visited = 0
  const walk = async (dir, depth) => {
    if (depth > MAX_DEPTH || visited >= MAX_FILES) return
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (visited >= MAX_FILES) return
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) await walk(full, depth + 1)
        continue
      }
      if (!entry.isFile()) continue
      const lower = entry.name.toLowerCase()
      if (lower.endsWith('.vue')) found.vue.push(full)
      else if (lower.endsWith('.java')) found.java.push(full)
      else continue
      visited += 1
    }
  }
  await walk(root, 0)
  return found
}

/** 解析一个 Java 文件里的 package / import / 类型声明。 */
function parseJava(root, full, text) {
  const rel = toRelative(root, full)
  const pkg = PACKAGE_RE.exec(text)?.[1] ?? ''
  const types = []
  for (const match of text.matchAll(TYPE_RE)) {
    const name = match[2]
    if (name.length > 64) continue
    types.push({ name, kind: match[1], package: pkg, path: rel })
    if (types.length >= 400) break
  }
  const imports = []
  for (const match of text.matchAll(IMPORT_RE)) imports.push(match[1])
  return { rel, pkg, types, imports: imports.slice(0, 200) }
}

/** 扫一遍项目，产出补全索引。 */
export async function buildIndex(root) {
  const sources = await collectSources(root)
  const vue = []
  for (const full of sources.vue.slice(0, 2000)) {
    const name = full.slice(full.lastIndexOf(sep) + 1).replace(/\.vue$/i, '')
    if (name === '' || name.length > 64) continue
    vue.push({ name, path: toRelative(root, full) })
  }
  vue.sort((a, b) => a.name.localeCompare(b.name))

  const types = []
  const packages = new Set()
  const imports = new Set()
  for (const full of sources.java.slice(0, 2000)) {
    let info
    try {
      info = await stat(full)
      if (!info.isFile() || info.size > MAX_BYTES) continue
      const parsed = parseJava(root, full, await readFile(full, 'utf8'))
      if (parsed.pkg !== '') packages.add(parsed.pkg)
      for (const item of parsed.imports) imports.add(item)
      for (const item of parsed.types) {
        if (types.length >= MAX_TYPES) break
        types.push(item)
      }
    } catch {
      /* 单文件读失败不影响整体索引 */
    }
    if (types.length >= MAX_TYPES) break
  }
  types.sort((a, b) => a.name.localeCompare(b.name))

  return {
    root,
    builtAt: Date.now(),
    files: { vue: sources.vue.length, java: sources.java.length },
    vue,
    java: {
      packages: [...packages].sort(),
      types,
      imports: [...imports].slice(0, 500),
    },
  }
}

/**
 * @param registrar 本代路由注册器
 * @param env 宿主环境（含 projects 白名单）
 */
export function register(registrar, env) {
  registrar.method('complete.index', async (body) => {
    const project = env.projects.ensure(typeof body?.root === 'string' ? body.root : '')
    const root = project.root
    const hit = cache.get(root)
    if (hit !== undefined && Date.now() - hit.at < CACHE_TTL_MS) return hit.value
    const value = await buildIndex(root)
    cache.set(root, { at: Date.now(), value })
    return value
  })

  /* 项目关闭/重载时清掉缓存，避免读到旧索引。 */
  registrar.onDispose(() => {
    cache.clear()
  })
}
