import DOMPurify from 'dompurify'
import { marked } from 'marked'
import { useMemo } from 'react'

marked.setOptions({ gfm: true, breaks: true })

export function renderMarkdown(source: string) {
  const withMentions = source.replace(/(^|[\s(])@([a-zA-Z][a-zA-Z0-9_]*)/g, '$1**@$2**')
  const raw = marked.parse(withMentions, { async: false }) as string
  return DOMPurify.sanitize(raw, { USE_PROFILES: { html: true } })
}

export function Markdown({ text }: { text: string }) {
  const html = useMemo(() => (text.trim() ? renderMarkdown(text) : ''), [text])
  if (!html) return null
  return <div className="md" dangerouslySetInnerHTML={{ __html: html }} />
}
