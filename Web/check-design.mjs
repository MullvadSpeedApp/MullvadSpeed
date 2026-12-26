// Build-time only. The WebView never loads this module or its parser dependencies.
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Parser } from 'acorn'
import jsx from 'acorn-jsx'
import postcss from 'postcss'
import { transformSync } from 'esbuild'
import { queries } from './layout.mjs'

const root = dirname(fileURLToPath(import.meta.url))
const parser = Parser.extend(jsx())
const dimension = /(?:^|[^\w-])-?(?:\d*\.)?\d+(?:r?em|px|[sld]?v(?:w|h|min|max)|cq(?:i|b|w|h|min|max)|pt|pc|in|cm|mm|ch|ex|lh)\b/i
const geometry = /^(?:(?:scroll-)?(?:padding|margin)|(?:row-|column-)?gap|inset|top|bottom|left|right|border(?:-\w+)*-radius|font|font-size|line-height|letter-spacing|word-spacing|(?:min-|max-)?(?:height|width|block-size|inline-size)|grid-(?:template|auto)|flex(?:-basis)?|column-width)(?:-|$)/
const cssName = name => name.replace(/[A-Z]/g, c => '-' + c.toLowerCase())
function badValue(value) {
  // Full viewport and percentage-based tracks are structural and do not set a fixed size.
  return dimension.test(value.replace(/\b100(?:d?vw|d?vh)\b/g, ''))
}
export function checkCSS(code, file, defs = null, refs = null) {
  const errors = []
  const ast = postcss.parse(code, { from: file })
  const emit = (node, msg) => errors.push(file + ':' + node.source.start.line + ' ' + msg)
  const central = file === 'tokens.css'
  ast.walkDecls(node => {
    const prop = node.prop.toLowerCase()
    if (prop.startsWith('--')) defs?.add(node.prop)
    for (const match of node.value.matchAll(/var\(\s*(--[\w-]+)\s*\)/g))
      refs?.push({ file, line:node.source.start.line, token:match[1] })
    if (central) {
      const m = /^--(space|size|type|radius)-(\d+)$/.exec(prop)
      if (m && (node.value !== m[2]+'px' || !scales[m[1]].includes(Number(m[2]))))
        emit(node, '刻度未登记或值与名称不符 ' + prop)
      return
    }
    if ((geometry.test(prop) || prop.startsWith('--')) && badValue(node.value))
      emit(node, prop + ' 请引用 tokens.css 中的尺寸 ' + node.value)
    if (/^border.*radius$/.test(prop) && /\d%/.test(node.value)) emit(node,'圆形请使用 --radius-circle')
  })
  ast.walkAtRules(/^(?:media|container)$/, node => {
    const limits = queries[node.name]
    for (const m of node.params.matchAll(/([\d.]+)([a-z]+)\s*[<>=]+\s*(width|height)\b/gi))
      if (m[2] !== 'px' || !limits[m[3]]?.includes(Number(m[1]))) emit(node, '未登记断点 ' + m[0])
    for (const m of node.params.matchAll(/(width|height)\s*[:<>=]+\s*([\d.]+)([a-z]+)/gi))
      if (m[3] !== 'px' || !limits[m[1]]?.includes(Number(m[2]))) emit(node, '未登记断点 ' + m[0])
  })
  return errors
}
const scales = {
  space: [2,4,6,8,10,12,16,20,24,28,32,36,40,48,52,56],
  type: [10,11,12,13,14,16,18,20,22,24,28,32,36,44],
  radius: [4,8,12,16,20,24],
  size: [1,3,4,6,8,10,12,14,16,18,20,24,28,32,36,40,44,48,52,56,60,64,68,72,80,84,88,92,96,100,104,112,116,136,156,160,164]
}

export function checkUI(code, file) {
  const errors = []
  if (/\.tsx?$/.test(file)) code = transformSync(code,{ loader:'tsx', jsx:'preserve' }).code
  const ast = parser.parse(code, {ecmaVersion:'latest',sourceType:'module',locations:true})
  const scopes = []
  function resolve(value) {
    const seen = new Set()
    while (value?.type === 'Identifier' && !seen.has(value.name)) {
      seen.add(value.name)
      const scope = scopes.findLast(s => s.has(value.name))
      if (!scope?.get(value.name)) break
      value = scope.get(value.name)
    }
    return value
  }
  function inspect(name, value, node) {
    if (!value || !name) return
    const prop = cssName(name)
    if (!geometry.test(prop) && !prop.startsWith('--') && !['size','border-radius'].includes(prop)) return
    const v = resolve(value.type === 'JSXExpressionContainer' ? value.expression : value)
    if (v.type === 'ConditionalExpression') {
      inspect(name, v.consequent, node)
      inspect(name, v.alternate, node)
      return
    }
    const n = v.type === 'UnaryExpression' && ['-','+'].includes(v.operator) ? v.argument : v
    const numeric = n.type === 'Literal' && typeof n.value === 'number' && n.value !== 0
    const raw = code.slice(v.start,v.end)
    if ((numeric && !['line-height','flex'].includes(prop)) || badValue(raw) ||
         (/^border.*radius$/.test(prop) && /\d%/.test(raw)) ||
         (/^['"]-?\d+(?:\.\d+)?['"]$/.test(raw) && Number(raw.slice(1,-1)) !== 0))
      errors.push(file + ':' + node.loc.start.line + ' ' + name + ' 使用令牌代替 ' + raw)
  }
  function walk(node, parent) {
    if (!node || typeof node !== 'object') return
    const block = ['BlockStatement', 'Program'].includes(node.type)
    const fn = ['FunctionExpression','FunctionDeclaration','ArrowFunctionExpression'].includes(node.type)
    if (block || fn) {
      const bindings = new Map()
      if (fn) {
        for (const p of node.params) if (p.type === 'Identifier') bindings.set(p.name, null)
      } else {
        for (const entry of node.body) {
          const statement = entry.type === 'ExportNamedDeclaration' ? entry.declaration : entry
          if (statement?.type !== 'VariableDeclaration') continue
          for (const d of statement.declarations) if (d.id.type === 'Identifier')
            bindings.set(d.id.name, statement.kind === 'const' ? d.init : null)
        }
      }
      scopes.push(bindings)
    }
    if (node.type === 'JSXAttribute') {
      // A chart rectangle is specified in SVG viewBox units, independent of the component box.
      const tag = parent.name?.property?.name ?? parent.name?.name
      if (!(tag === 'rect' && ['height','width'].includes(node.name.name)))
        inspect(node.name.name,node.value,node)
    }
    if (node.type === 'JSXAttribute' && node.name.name === 'style') {
      const visited = new Set()
      const visit = expression => {
        const v = resolve(expression)
        if (!v || visited.has(v)) return
        visited.add(v)
        if (v.type === 'ObjectExpression') {
          for (const p of v.properties) {
            if (p.type === 'SpreadElement') visit(p.argument)
            else inspect(p.key?.name || p.key?.value,p.value,p)
          }
        }
        if (v?.type === 'ConditionalExpression') { visit(v.consequent); visit(v.alternate) }
        if (v?.type === 'LogicalExpression') visit(v.right)
      }
      visit(node.value?.expression)
    }
    if (node.type === 'AssignmentExpression' && node.left.object?.property?.name === 'style')
      inspect(node.left.property.name,node.right,node)
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) child.forEach(c => walk(c, node))
      else if (child?.type) walk(child, node)
    }
    if (block || fn) scopes.pop()
  }
  walk(ast)
  return errors
}

function files(folder) {
  return readdirSync(folder,{withFileTypes:true}).flatMap(item => {
    const path = join(folder,item.name)
    if (item.isDirectory()) return ['dist','vendor','node_modules','.git'].includes(item.name) ? [] : files(path)
    return item.isFile() && /\.(?:css|[cm]?[jt]sx?)$/.test(item.name) ? [path] : []
  })
}
const defs = new Set(), refs = [], errors = []
const sources = files(root)
for (const path of sources) {
  const file = relative(root,path)
  const code = readFileSync(path,'utf8')
  if (file.endsWith('.css')) errors.push(...checkCSS(code,file,defs,refs))
  else errors.push(...checkUI(code,file))
}
// These properties are populated at runtime by pointer and score data.
const runtime = new Set(['--glint-x','--glint-y','--weight-color','--weight-value','--weight-at','--fill'])
for (const ref of refs)
  if (!defs.has(ref.token) && !runtime.has(ref.token)) errors.push(ref.file+':'+ref.line+' 未定义 '+ref.token)
if (errors.length) throw Error('设计检查未通过\n' + errors.join('\n'))
console.log('Design tokens OK:', sources.length, 'files,', defs.size, 'properties')
