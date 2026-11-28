#!/usr/bin/env node
/**
 * 把 vendor/vscode-icons/*.svg 生成成 src/client/12-file-icons.js。
 *
 * 为什么内联：插件客户端是单文件 bundle，图标走 <span> 内联 SVG 才能跟随行高、
 * 不额外发请求；40 个图标合计约 150 KB，比再开一条资源路由划算。
 *
 * 图标来源：vscode-icons（MIT，经 Iconify 分发），许可见 vendor/vscode-icons/LICENSE。
 * 脚本做的事：去掉固定宽高、压掉换行、给 id/url(#id) 加图标级前缀（避免同页多图标撞 id）。
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const srcDir = join(root, 'vendor', 'vscode-icons')
const outFile = join(root, 'src', 'client', '12-file-icons.js')

/** 扩展名 → 图标名。键一律小写，不带点。 */
const BY_EXT = {
  ts: 'file-type-typescript',
  tsx: 'file-type-reactjs',
  js: 'file-type-js',
  jsx: 'file-type-reactjs',
  mjs: 'file-type-js',
  cjs: 'file-type-js',
  json: 'file-type-json',
  jsonc: 'file-type-json',
  md: 'file-type-markdown',
  mdx: 'file-type-markdown',
  vue: 'file-type-vue',
  svelte: 'file-type-svelte',
  html: 'file-type-html',
  htm: 'file-type-html',
  css: 'file-type-css',
  scss: 'file-type-scss',
  sass: 'file-type-scss',
  less: 'file-type-less',
  yml: 'file-type-yaml',
  yaml: 'file-type-yaml',
  toml: 'file-type-toml',
  xml: 'file-type-xml',
  py: 'file-type-python',
  pyi: 'file-type-python',
  php: 'file-type-php',
  java: 'file-type-java',
  kt: 'file-type-kotlin',
  kts: 'file-type-kotlin',
  go: 'file-type-go',
  rs: 'file-type-rust',
  rb: 'file-type-ruby',
  lua: 'file-type-lua',
  c: 'file-type-c',
  h: 'file-type-c',
  cpp: 'file-type-cpp',
  cc: 'file-type-cpp',
  cxx: 'file-type-cpp',
  hpp: 'file-type-cpp',
  cs: 'file-type-csharp',
  swift: 'file-type-swift',
  sql: 'file-type-sql',
  sh: 'file-type-shell',
  bash: 'file-type-shell',
  zsh: 'file-type-shell',
  ps1: 'file-type-powershell',
  psm1: 'file-type-powershell',
  png: 'file-type-image',
  jpg: 'file-type-image',
  jpeg: 'file-type-image',
  gif: 'file-type-image',
  webp: 'file-type-image',
  ico: 'file-type-image',
  bmp: 'file-type-image',
  svg: 'file-type-image',
  pdf: 'file-type-pdf',
  zip: 'file-type-zip',
  gz: 'file-type-zip',
  tar: 'file-type-zip',
  '7z': 'file-type-zip',
  rar: 'file-type-zip',
  txt: 'file-type-text',
  log: 'file-type-text',
  ttf: 'file-type-font',
  otf: 'file-type-font',
  woff: 'file-type-font',
  woff2: 'file-type-font',
}

/** 文件名（小写，含路径 basename）→ 图标名，优先于扩展名。 */
const BY_NAME = {
  dockerfile: 'file-type-docker',
  'docker-compose.yml': 'file-type-docker',
  'docker-compose.yaml': 'file-type-docker',
  'package.json': 'file-type-npm',
  'package-lock.json': 'file-type-npm',
  'pnpm-lock.yaml': 'file-type-npm',
  'yarn.lock': 'file-type-npm',
  '.gitignore': 'file-type-git',
  '.gitattributes': 'file-type-git',
  '.gitmodules': 'file-type-git',
  license: 'file-type-text',
  'license.md': 'file-type-text',
  'license.txt': 'file-type-text',
}

const strip = (svg) =>
  svg
    .replace(/<\?xml[^>]*>/g, '')
    .replace(/\s+width="1em"/g, '')
    .replace(/\s+height="1em"/g, '')
    .replace(/\s*\n\s*/g, '')
    .replace(/>\s+</g, '><')
    .trim()

/** 给 id="x"、url(#x)、href="#x" 统一加前缀，避免同页多图标共用同名渐变/裁剪。 */
const namespaceIds = (svg, prefix) => {
  const ids = [...svg.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])
  if (ids.length === 0) return svg
  let out = svg
  for (const id of ids) {
    const safe = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    out = out
      .replace(new RegExp(`id="${safe}"`, 'g'), `id="${prefix}-${id}"`)
      .replace(new RegExp(`url\\(#${safe}\\)`, 'g'), `url(#${prefix}-${id})`)
      .replace(new RegExp(`href="#${safe}"`, 'g'), `href="#${prefix}-${id}"`)
  }
  return out
}

const files = readdirSync(srcDir).filter((name) => name.endsWith('.svg')).sort()
const icons = {}
for (const file of files) {
  const name = file.slice(0, -4)
  icons[name] = namespaceIds(strip(readFileSync(join(srcDir, file), 'utf8')), name)
}

const used = new Set(Object.values(BY_EXT).concat(Object.values(BY_NAME), ['default-file', 'default-folder', 'default-folder-opened']))
const missing = [...used].filter((name) => icons[name] === undefined)
if (missing.length > 0) {
  console.error('build-file-icons: 引用了不存在的图标：', missing.join(', '))
  process.exit(1)
}

const header = `/**
 * 12-file-icons：文件类型图标（内联 SVG，彩色）。
 * 由 scripts/build-file-icons.mjs 从 vendor/vscode-icons/*.svg 生成，请勿手改。
 * 图标来源 vscode-icons（MIT，经 Iconify 分发）：见 vendor/vscode-icons/LICENSE。
 */
`

const lines = []
lines.push(`${header}G.FILE_ICONS = {`)
for (const name of Object.keys(icons).sort()) lines.push(`  ${JSON.stringify(name)}: ${JSON.stringify(icons[name])},`)
lines.push('}')
lines.push('')
lines.push(`G.FILE_ICON_BY_EXT = ${JSON.stringify(BY_EXT, null, 2)}`)
lines.push('')
lines.push(`G.FILE_ICON_BY_NAME = ${JSON.stringify(BY_NAME, null, 2)}`)
lines.push('')
lines.push(`/**
 * 按文件名（可带路径）挑图标名：先看文件名，再看扩展名，最后回退通用文件图标。
 * @param {string} rawName 文件名或相对路径
 * @param {{ folder?: boolean, open?: boolean }} [kind] 目录时给 folder/开合状态
 * @returns {string} 图标名（G.FILE_ICONS 的键）
 */
G.fileIconName = function fileIconName(rawName, kind) {
  if (kind !== null && kind !== undefined && kind.folder === true) {
    return kind.open === true ? 'default-folder-opened' : 'default-folder'
  }
  const name = String(rawName ?? '').replace(/\\\\/g, '/').split('/').pop().toLowerCase()
  const byName = G.FILE_ICON_BY_NAME[name]
  if (byName !== undefined) return byName
  const dot = name.lastIndexOf('.')
  if (dot > 0 && dot < name.length - 1) {
    const byExt = G.FILE_ICON_BY_EXT[name.slice(dot + 1)]
    if (byExt !== undefined) return byExt
  }
  return 'default-file'
}

/** 取图标 SVG 源码；找不到回退通用文件图标。 */
G.fileIconSvg = function fileIconSvg(iconName) {
  const svg = G.FILE_ICONS[iconName]
  return typeof svg === 'string' ? svg : G.FILE_ICONS['default-file']
}
`)

writeFileSync(outFile, lines.join('\n'), 'utf8')
const bytes = Object.values(icons).reduce((sum, svg) => sum + svg.length, 0)
console.log(`build-file-icons: ${files.length} icons -> ${outFile} (${(bytes / 1024).toFixed(1)} KB svg)`)
