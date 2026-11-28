/**
 * 23-autoclose：HTML / Vue 里输入 `>` 自动补结束标签（VS Code 的 auto closing tags）。
 *
 * Monaco 自身不带这个行为——VS Code 是在 HTML 扩展里用 onType formatting 实现的，
 * 这里走同一个机制：注册 onTypeFormatting provider，触发字符 '>'。
 * 需要编辑器选项 `formatOnType: true`（Monaco 默认 false），已在 gufaEditorOptions 里打开。
 *
 * 规则（对齐 VS Code）：
 *   - 空元素（br / img / input / meta / link …）不补；
 *   - 自闭合（`<foo />`）不补；
 *   - 光标后面已经有同名结束标签时不补，避免 `</div></div>`；
 *   - `</div>`、`<!DOCTYPE html>` 这类不是开始标签的输入不补；
 *   - Vue 单文件组件的语言 id 也是 html（见 host/fs.js 的 LANG_BY_EXT），因此 <MyComp> 同样生效。
 */

/** HTML 空元素：没有结束标签。 */
const GUFA_VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
])

/** 取光标之前 limit 个字符。 */
function gufaTextBefore(model, position, limit) {
  const offset = model.getOffsetAt(position)
  const start = model.getPositionAt(Math.max(0, offset - limit))
  return model.getValueInRange({
    startLineNumber: start.lineNumber,
    startColumn: start.column,
    endLineNumber: position.lineNumber,
    endColumn: position.column,
  })
}

/** 取光标之后 limit 个字符。 */
function gufaTextAfter(model, position, limit) {
  const offset = model.getOffsetAt(position)
  const end = model.getPositionAt(Math.min(model.getValueLength(), offset + limit))
  return model.getValueInRange({
    startLineNumber: position.lineNumber,
    startColumn: position.column,
    endLineNumber: end.lineNumber,
    endColumn: end.column,
  })
}

/**
 * 判断刚输入的 `>` 是否结束了一个需要闭合的开始标签。
 * @returns {string | null} 需要补的标签名（已含大小写原样）
 */
function gufaOpenTagAt(model, position) {
  const before = gufaTextBefore(model, position, 400)
  if (!before.endsWith('>')) return null
  /* 去掉刚输入的 '>'，再找最近一个 '<'。 */
  const trimmed = before.slice(0, -1)
  const lt = trimmed.lastIndexOf('<')
  if (lt === -1) return null
  const segment = trimmed.slice(lt + 1)
  /* 中间又出现 '<' 或 '>'：不是同一个标签（例如 `a > b`、`<div><span>`）。 */
  if (segment.includes('<') || segment.includes('>')) return null
  /* 结束标签 `</div` 不算开始标签。 */
  if (segment.startsWith('/')) return null
  const match = /^([A-Za-z][\w.:-]*)([\s\S]*)$/.exec(segment)
  if (match === null) return null
  const name = match[1]
  const rest = match[2]
  /* 自闭合：`<br />`、`<foo/>`。 */
  if (rest.trimEnd().endsWith('/')) return null
  if (GUFA_VOID_TAGS.has(name.toLowerCase())) return null
  /* 光标后已经有同名结束标签 → 不重复补。 */
  try {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    if (new RegExp(`^\\s*</\\s*${escaped}\\s*>`, 'i').test(gufaTextAfter(model, position, 200))) return null
  } catch {
    return null
  }
  return name
}

/**
 * 注册「输入 > 自动闭合标签」。
 *
 * 用 editor.onDidType 而不是 onType formatting：后者由 Monaco 统一套用编辑，
 * 光标会被带到插入文本的**末尾**（`<script>|</script>` 变成 `<script></script>|`）；
 * executeEdits 能显式给 endCursorState，光标才会停在 `>` 与 `</tag>` 中间，和 VS Code 一致。
 *
 * @param monaco AMD 加载到的 monaco 命名空间（要 Range / Selection）
 * @param editor monaco.editor.IStandaloneCodeEditor
 */
G.bindAutoClosingTags = function bindAutoClosingTags(monaco, editor) {
  if (monaco === null || monaco === undefined || editor === null || editor === undefined) return
  if (editor.__gufaAutoCloseBound === true) return
  editor.__gufaAutoCloseBound = true
  try {
    editor.onDidType((typed) => {
      if (typed !== '>') return
      let model
      try {
        model = editor.getModel()
      } catch {
        return
      }
      if (model === null || model === undefined) return
      /* 只处理 html 语言 id（.vue 也归到 html，见 host/fs.js 的 LANG_BY_EXT）。 */
      try {
        if (typeof model.getLanguageId === 'function' && model.getLanguageId() !== 'html') return
      } catch {
        return
      }
      const position = editor.getPosition()
      if (position === null || position === undefined) return
      const name = gufaOpenTagAt(model, position)
      if (name === null) return
      const line = position.lineNumber
      const column = position.column
      try {
        editor.pushUndoStop()
        editor.executeEdits(
          'gufa-auto-close-tag',
          [{
            range: new monaco.Range(line, column, line, column),
            text: `</${name}>`,
            forceMoveMarkers: false,
          }],
          [new monaco.Selection(line, column, line, column)],
        )
        editor.pushUndoStop()
      } catch (error) {
        console.error('[gufa-code] 自动闭合标签失败', error)
      }
    })
  } catch (error) {
    console.error('[gufa-code] 绑定标签自动闭合失败', error)
  }
}
