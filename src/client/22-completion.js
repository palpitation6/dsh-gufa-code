/**
 * 22-completion：编辑器补全（下拉 IntelliSense）。
 *
 * 分工（避免重复实现 Monaco 已有的东西）：
 *   - HTML / CSS / JS / TS：Monaco 自带语言服务（vs/language/html|css|typescript 的 worker），
 *     本文件不改；编辑器选项里 quickSuggestions / suggestOnTriggerCharacters 已打开。
 *   - Vue：宿主把 .vue 的语言 id 归为 html（见 host/fs.js 的 LANG_BY_EXT），所以通用 HTML
 *     提示本来就有；这里补 Vue 专属的三类：组件标签、指令、<script> 里的 Composition API。
 *   - Java：Monaco 只有语法高亮、没有语言服务，这里用宿主索引（host/complete.js）里的
 *     项目 package / 类型 兜底，再加几条常用片段。
 *
 * 索引统一走 G.api('complete.index')：按项目 root 缓存 60 秒、并发去重；
 * 取不到就静默返回空列表，绝不因为补全打断编辑。
 */

/** Vue 指令与常用修饰符（template 里 `v-` / `@` / `:` 开头时给出）。 */
const GUFA_VUE_DIRECTIVES = [
  { name: 'v-if', insert: 'v-if="${1:condition}"', detail: '条件渲染' },
  { name: 'v-else-if', insert: 'v-else-if="${1:condition}"', detail: '条件分支' },
  { name: 'v-else', insert: 'v-else', detail: '条件分支兜底' },
  { name: 'v-for', insert: 'v-for="${1:item} in ${2:items}" :key="${3:item.id}"', detail: '列表渲染' },
  { name: 'v-show', insert: 'v-show="${1:visible}"', detail: '显隐（保留 DOM）' },
  { name: 'v-model', insert: 'v-model="${1:value}"', detail: '双向绑定' },
  { name: 'v-model.trim', insert: 'v-model.trim="${1:value}"', detail: '双向绑定并去空格' },
  { name: 'v-model.number', insert: 'v-model.number="${1:value}"', detail: '双向绑定转数字' },
  { name: 'v-bind', insert: 'v-bind:${1:prop}="${2:value}"', detail: '绑定属性（可写 :）' },
  { name: 'v-on', insert: 'v-on:${1:click}="${2:handler}"', detail: '绑定事件（可写 @）' },
  { name: 'v-slot', insert: 'v-slot:${1:default}', detail: '具名插槽' },
  { name: 'v-html', insert: 'v-html="${1:html}"', detail: '渲染 HTML 字符串' },
  { name: 'v-text', insert: 'v-text="${1:text}"', detail: '渲染文本' },
  { name: 'v-once', insert: 'v-once', detail: '只渲染一次' },
  { name: 'v-pre', insert: 'v-pre', detail: '跳过编译' },
  { name: 'v-cloak', insert: 'v-cloak', detail: '编译完成前隐藏' },
  { name: '@click', insert: '@click="${1:handler}"', detail: '点击事件' },
  { name: '@input', insert: '@input="${1:handler}"', detail: '输入事件' },
  { name: '@change', insert: '@change="${1:handler}"', detail: '变更事件' },
  { name: ':class', insert: ':class="${1:classes}"', detail: '动态 class' },
  { name: ':style', insert: ':style="${1:styles}"', detail: '动态 style' },
  { name: ':key', insert: ':key="${1:id}"', detail: '列表 key' },
]

/** <script> 里常用的 Composition API 片段。 */
const GUFA_VUE_API = [
  { label: 'ref', insert: 'const ${1:value} = ref(${2:initial})\n', detail: 'ref 响应式值' },
  { label: 'reactive', insert: 'const ${1:state} = reactive({ ${2} })\n', detail: 'reactive 响应式对象' },
  { label: 'computed', insert: 'const ${1:derived} = computed(() => ${2})\n', detail: '计算属性' },
  { label: 'watch', insert: 'watch(() => ${1:source}, (${2:value}) => {\n\t$0\n})\n', detail: '侦听器' },
  { label: 'watchEffect', insert: 'watchEffect(() => {\n\t$0\n})\n', detail: '自动收集依赖的侦听' },
  { label: 'onMounted', insert: 'onMounted(() => {\n\t$0\n})\n', detail: '挂载后回调' },
  { label: 'onUnmounted', insert: 'onUnmounted(() => {\n\t$0\n})\n', detail: '卸载时回调' },
  { label: 'nextTick', insert: 'await nextTick()\n', detail: '等待 DOM 更新' },
  { label: 'defineProps', insert: 'const props = defineProps({\n\t${1:name}: ${2:String},\n})\n', detail: '<script setup> 声明 props' },
  { label: 'defineEmits', insert: "const emit = defineEmits(['${1:change}'])\n", detail: '<script setup> 声明事件' },
  { label: 'storeToRefs', insert: 'const { ${1:state} } = storeToRefs(${2:store})\n', detail: 'Pinia 解构保持响应式' },
]

/** Java 常用片段（没有语言服务器时的基本盘）。 */
const GUFA_JAVA_SNIPPETS = [
  { label: 'sout', insert: 'System.out.println(${1});\n', detail: '打印一行' },
  { label: 'psvm', insert: 'public static void main(String[] args) {\n\t$0\n}\n', detail: 'main 方法' },
  { label: 'fori', insert: 'for (int ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n\t$0\n}\n', detail: '下标循环' },
  { label: 'trycatch', insert: 'try {\n\t$1\n} catch (${2:Exception} ${3:e}) {\n\t$0\n}\n', detail: 'try/catch' },
  { label: 'getter', insert: 'public ${1:Type} get${2:Name}() {\n\treturn this.${3:field};\n}\n', detail: 'getter' },
]

/** root -> { at, value } */
const gufaCompleteIndexCache = new Map()
/** root -> Promise（并发去重） */
const gufaCompleteIndexInflight = new Map()
const GUFA_COMPLETE_INDEX_TTL_MS = 60_000
const GUFA_COMPLETE_MAX_ITEMS = 600
const GUFA_COMPLETE_EMPTY = { vue: [], java: { packages: [], types: [], imports: [] } }

/** 取项目索引：缓存 60 秒，失败返回空索引（补全静默降级）。 */
function gufaCompleteIndex(root) {
  if (typeof root !== 'string' || root === '') return Promise.resolve(GUFA_COMPLETE_EMPTY)
  const cached = gufaCompleteIndexCache.get(root)
  if (cached !== undefined && Date.now() - cached.at < GUFA_COMPLETE_INDEX_TTL_MS) return Promise.resolve(cached.value)
  const inflight = gufaCompleteIndexInflight.get(root)
  if (inflight !== undefined) return inflight
  const pending = G.api('complete.index', { root })
    .then((value) => {
      gufaCompleteIndexCache.set(root, { at: Date.now(), value })
      return value
    })
    .catch(() => cached?.value ?? GUFA_COMPLETE_EMPTY)
    .finally(() => {
      gufaCompleteIndexInflight.delete(root)
    })
  gufaCompleteIndexInflight.set(root, pending)
  return pending
}

/** 从光标往前吃掉 tokenStart 允许的字符，得到精确的替换区间（避免补全把前缀重复一遍）。 */
function gufaCompleteRange(model, position, isTokenChar) {
  const line = model.getLineContent(position.lineNumber)
  let start = position.column - 1
  while (start > 0 && isTokenChar(line[start - 1]) === true) start -= 1
  return {
    startLineNumber: position.lineNumber,
    startColumn: start + 1,
    endLineNumber: position.lineNumber,
    endColumn: position.column,
  }
}

/** 判断光标是否位于某个 <tag>…</tag> 块内（Vue 的 <script> / <style> 用）。 */
function gufaInBlock(model, position, tag) {
  const openRe = new RegExp(`<${tag}(?:\\s|>)`, 'i')
  const closeRe = new RegExp(`</${tag}>`, 'i')
  let inside = false
  for (let line = 1; line <= position.lineNumber; line += 1) {
    const text = model.getLineContent(line)
    const slice = line === position.lineNumber ? text.slice(0, position.column - 1) : text
    if (closeRe.test(slice)) inside = false
    if (openRe.test(slice)) inside = true
  }
  return inside
}

/** Vue 单文件组件判定：语言 id 是 html，只能靠路径后缀区分。 */
function gufaIsVueModel(model) {
  try {
    return /\.vue$/i.test(String(model?.uri?.path ?? ''))
  } catch {
    return false
  }
}

/** 只在 <template> 区域内的标签位置给组件名。 */
function gufaVueSuggestions(monaco, model, position, index) {
  const K = monaco.languages.CompletionItemKind
  const S = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
  const line = model.getLineContent(position.lineNumber)
  const before = line.slice(0, position.column - 1)
  const suggestions = []

  if (gufaInBlock(model, position, 'script') === true) {
    for (const item of GUFA_VUE_API) {
      suggestions.push({
        label: item.label,
        kind: K.Function,
        insertText: item.insert,
        insertTextRules: S,
        detail: item.detail,
        sortText: `1-${item.label}`,
        range: gufaCompleteRange(model, position, (ch) => /[\w$]/.test(ch)),
      })
    }
    for (const component of index.vue ?? []) {
      suggestions.push({
        label: component.name,
        kind: K.Class,
        insertText: component.name,
        detail: component.path,
        sortText: `2-${component.name}`,
        range: gufaCompleteRange(model, position, (ch) => /[\w$]/.test(ch)),
      })
    }
    return { suggestions: suggestions.slice(0, GUFA_COMPLETE_MAX_ITEMS) }
  }

  if (gufaInBlock(model, position, 'style') === true) return { suggestions: [] }

  /* 标签位置：`<` 之后（或 `<My`），补项目里的组件名。 */
  if (/<\s*[A-Za-z][\w.-]*$/.test(before) === true) {
    for (const component of index.vue ?? []) {
      suggestions.push({
        label: component.name,
        kind: K.Class,
        insertText: component.name,
        detail: component.path,
        sortText: `0-${component.name}`,
        range: gufaCompleteRange(model, position, (ch) => /[\w.-]/.test(ch)),
      })
    }
  }

  /* 属性位置：`v-` / `@` / `:` 开头，补指令。 */
  if (/(?:^|\s)(v-|@|:)[\w.-]*$/.test(before) === true) {
    for (const directive of GUFA_VUE_DIRECTIVES) {
      suggestions.push({
        label: directive.name,
        kind: K.Keyword,
        insertText: directive.insert,
        insertTextRules: S,
        detail: directive.detail,
        sortText: `1-${directive.name}`,
        range: gufaCompleteRange(model, position, (ch) => /[\w@:.-]/.test(ch)),
      })
    }
  }

  return { suggestions: suggestions.slice(0, GUFA_COMPLETE_MAX_ITEMS) }
}

/** Java：项目类型 + 包 + 片段。 */
function gufaJavaSuggestions(monaco, model, position, index) {
  const K = monaco.languages.CompletionItemKind
  const S = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
  const line = model.getLineContent(position.lineNumber)
  const before = line.slice(0, position.column - 1)
  const suggestions = []
  const java = index.java ?? { packages: [], types: [] }
  const wordRange = gufaCompleteRange(model, position, (ch) => /[\w$]/.test(ch))

  const importing = /^\s*import\s+(?:static\s+)?[\w.]*$/.test(before) === true

  if (importing === true) {
    for (const pkg of java.packages ?? []) {
      suggestions.push({
        label: pkg,
        kind: K.Module,
        insertText: `${pkg}.*;`,
        detail: '项目内包',
        sortText: `0-${pkg}`,
        range: gufaCompleteRange(model, position, (ch) => /[\w.]/.test(ch)),
      })
    }
    for (const type of java.types ?? []) {
      const qualified = type.package === '' ? type.name : `${type.package}.${type.name}`
      suggestions.push({
        label: qualified,
        kind: K.Class,
        insertText: `${qualified};`,
        detail: type.path,
        sortText: `1-${type.name}`,
        range: gufaCompleteRange(model, position, (ch) => /[\w.]/.test(ch)),
      })
    }
    return { suggestions: suggestions.slice(0, GUFA_COMPLETE_MAX_ITEMS) }
  }

  for (const type of java.types ?? []) {
    suggestions.push({
      label: type.name,
      kind: type.kind === 'interface' ? K.Interface : type.kind === 'enum' ? K.Enum : K.Class,
      insertText: type.name,
      detail: type.package === '' ? type.path : `${type.package} · ${type.path}`,
      sortText: `1-${type.name}`,
      range: wordRange,
    })
  }
  for (const snippet of GUFA_JAVA_SNIPPETS) {
    suggestions.push({
      label: snippet.label,
      kind: K.Snippet,
      insertText: snippet.insert,
      insertTextRules: S,
      detail: snippet.detail,
      sortText: `2-${snippet.label}`,
      range: wordRange,
    })
  }
  return { suggestions: suggestions.slice(0, GUFA_COMPLETE_MAX_ITEMS) }
}

/**
 * 注册补全提供者（幂等：整页只注册一次）。
 * @param monaco AMD 加载到的 monaco 命名空间
 * @param {{ root?: () => string }} [options] root 取当前项目根目录
 */
G.registerCompletionProviders = function registerCompletionProviders(monaco, options) {
  if (monaco === null || monaco === undefined || G.__gufaCompletionRegistered === true) return
  G.__gufaCompletionRegistered = true
  const rootOf = () => {
    try {
      const value = options !== null && options !== undefined && typeof options.root === 'function' ? options.root() : ''
      return typeof value === 'string' ? value : ''
    } catch {
      return ''
    }
  }

  try {
    /* Vue：语言 id 是 html，只处理 .vue 文件（其它 html 文件交给 Monaco 自带服务）。 */
    monaco.languages.registerCompletionItemProvider('html', {
      triggerCharacters: ['<', ' ', '"', "'", '.', '-', ':', '@', 'v'],
      provideCompletionItems: async (model, position) => {
        if (gufaIsVueModel(model) !== true) return { suggestions: [] }
        const index = await gufaCompleteIndex(rootOf())
        return gufaVueSuggestions(monaco, model, position, index)
      },
    })
  } catch (error) {
    console.error('[gufa-code] 注册 Vue 补全失败', error)
  }

  try {
    monaco.languages.registerCompletionItemProvider('java', {
      triggerCharacters: ['.', ' ', '@'],
      provideCompletionItems: async (model, position) => {
        const index = await gufaCompleteIndex(rootOf())
        return gufaJavaSuggestions(monaco, model, position, index)
      },
    })
  } catch (error) {
    console.error('[gufa-code] 注册 Java 补全失败', error)
  }
}
