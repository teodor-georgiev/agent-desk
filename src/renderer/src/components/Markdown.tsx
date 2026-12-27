import { memo, useMemo } from 'react'
import { marked } from 'marked'
import hljs from 'highlight.js/lib/core'
import bash from 'highlight.js/lib/languages/bash'
import c from 'highlight.js/lib/languages/c'
import cpp from 'highlight.js/lib/languages/cpp'
import csharp from 'highlight.js/lib/languages/csharp'
import css from 'highlight.js/lib/languages/css'
import diff from 'highlight.js/lib/languages/diff'
import go from 'highlight.js/lib/languages/go'
import ini from 'highlight.js/lib/languages/ini'
import java from 'highlight.js/lib/languages/java'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import markdown from 'highlight.js/lib/languages/markdown'
import php from 'highlight.js/lib/languages/php'
import powershell from 'highlight.js/lib/languages/powershell'
import python from 'highlight.js/lib/languages/python'
import ruby from 'highlight.js/lib/languages/ruby'
import rust from 'highlight.js/lib/languages/rust'
import sql from 'highlight.js/lib/languages/sql'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'

hljs.registerLanguage('bash', bash)
hljs.registerLanguage('c', c)
hljs.registerLanguage('cpp', cpp)
hljs.registerLanguage('csharp', csharp)
hljs.registerLanguage('css', css)
hljs.registerLanguage('diff', diff)
hljs.registerLanguage('go', go)
hljs.registerLanguage('ini', ini)
hljs.registerLanguage('java', java)
hljs.registerLanguage('javascript', javascript)
hljs.registerLanguage('json', json)
hljs.registerLanguage('markdown', markdown)
hljs.registerLanguage('php', php)
hljs.registerLanguage('powershell', powershell)
hljs.registerLanguage('python', python)
hljs.registerLanguage('ruby', ruby)
hljs.registerLanguage('rust', rust)
hljs.registerLanguage('sql', sql)
hljs.registerLanguage('typescript', typescript)
hljs.registerLanguage('xml', xml)
hljs.registerLanguage('yaml', yaml)

const MAX_HIGHLIGHT_CHARS = 20000

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

const renderer = new marked.Renderer()
// eslint-disable-next-line @typescript-eslint/no-explicit-any
;(renderer as any).code = (token: any) => {
  const raw = typeof token === 'string' ? token : token.text
  const lang: string | undefined =
    typeof token === 'object' && typeof token.lang === 'string' ? token.lang.trim().split(/\s+/)[0].toLowerCase() : undefined
  const language = lang && hljs.getLanguage(lang) ? lang : undefined
  let html: string
  if (language && raw.length <= MAX_HIGHLIGHT_CHARS) {
    try {
      html = hljs.highlight(raw, { language, ignoreIllegals: true }).value
    } catch {
      html = escapeHtml(raw)
    }
  } else {
    html = escapeHtml(raw)
  }
  return `<pre class="md-code"><code class="hljs">${html}</code></pre>`
}
marked.use({ renderer, gfm: true, breaks: true })

export const Markdown = memo(function Markdown({ text }: { text: string }): React.JSX.Element {
  const html = useMemo(() => {
    try {
      return marked.parse(text, { async: false }) as string
    } catch {
      return text
    }
  }, [text])
  return <div className="md" dangerouslySetInnerHTML={{ __html: html }} />
})
