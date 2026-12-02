import { useCallback, useEffect, useMemo, useState } from 'react'
import { MessageCircle, RefreshCw, Search } from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { appNotify } from '@/lib/appFeedback'

type TranscriptMessage = { role: 'user' | 'assistant'; content: string }
type Conversation = { id: string; visitorName: string | null; businessName: string | null; businessType: string | null; messages: TranscriptMessage[]; createdAt: string; updatedAt: string }
const dateLabel = (value: string) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))

export default function PublicAIConversationsPage() {
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<string | null>(null)
  const load = useCallback(async () => {
    setLoading(true)
    try {
      const response = await apiFetch('/api/public/assistant/conversations')
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not load website AI chats.')
      setConversations(data.conversations || [])
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not load website AI chats.') }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])
  const filtered = useMemo(() => conversations.filter(item => `${item.visitorName || ''} ${item.businessName || ''} ${item.businessType || ''} ${item.messages.map(message => message.content).join(' ')}`.toLowerCase().includes(query.toLowerCase())), [conversations, query])

  return <section className="space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-semibold uppercase text-teal-700">Public website support</p><h1 className="mt-1 text-2xl font-semibold">Website AI chats</h1><p className="mt-1 text-sm text-muted-foreground">Review visitor conversations and the business needs they raise. Transcripts are retained for up to 90 days.</p></div><button className="inline-flex h-10 items-center gap-2 rounded-md border bg-background px-3 text-sm font-medium hover:bg-muted" onClick={() => void load()} disabled={loading}><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />Refresh</button></header>
    <div className="flex flex-wrap items-center justify-between gap-3 border-y py-3"><label className="relative block w-full sm:w-96"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><input className="h-10 w-full rounded-md border bg-background pl-9 pr-3 text-sm" placeholder="Search visitor, business or message" value={query} onChange={event => setQuery(event.target.value)} /></label><span className="text-xs text-muted-foreground">{filtered.length} conversations</span></div>
    {loading ? <p className="py-12 text-center text-sm text-muted-foreground">Loading website chats…</p> : filtered.length === 0 ? <div className="grid justify-items-center gap-2 py-14 text-center text-muted-foreground"><MessageCircle className="h-8 w-8 opacity-40" /><p className="text-sm">No website AI conversations yet.</p></div> : <div className="divide-y rounded-md border">{filtered.map(item => {
      const isOpen = expanded === item.id
      return <article key={item.id} className="p-4">
        <button type="button" className="grid w-full gap-2 text-left sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_180px_24px] sm:items-center" onClick={() => setExpanded(isOpen ? null : item.id)} aria-expanded={isOpen}>
          <span className="min-w-0"><strong className="block truncate text-sm">{item.visitorName || 'Visitor'}</strong><small className="block truncate text-xs text-muted-foreground">{item.businessName || item.businessType || 'Business details not shared'}</small></span>
          <span className="truncate text-xs text-muted-foreground">{item.messages.find(message => message.role === 'user')?.content || 'No message'}</span>
          <time className="text-xs text-muted-foreground" dateTime={item.updatedAt}>{dateLabel(item.updatedAt)}</time>
          <span className="text-right text-muted-foreground">{isOpen ? '−' : '+'}</span>
        </button>
        {isOpen && <div className="mt-4 grid gap-3 border-t pt-4">{item.messages.map((message, index) => <div key={`${item.id}-${index}`} className={`max-w-3xl rounded-md border p-3 text-sm leading-6 ${message.role === 'assistant' ? 'bg-muted/40' : 'ml-auto bg-teal-50 dark:bg-teal-950/30'}`}><p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{message.role === 'assistant' ? 'JibuSales AI' : item.visitorName || 'Visitor'}</p><p className="whitespace-pre-wrap break-words">{message.content}</p></div>)}</div>}
      </article>
    })}</div>}
  </section>
}
