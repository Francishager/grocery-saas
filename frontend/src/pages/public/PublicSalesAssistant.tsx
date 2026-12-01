import { FormEvent, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { MessageCircle, Send, Sparkles, X } from 'lucide-react'
import AdvisorMarkdown from '@/components/AdvisorMarkdown'

type ChatMessage = { role: 'user' | 'assistant'; content: string }
const businessTypes = ['Retail & wholesale', 'Hardware & building supplies', 'Restaurants & bars', 'Rental services', 'Salons & spas', 'Clinics & pharmacies', 'Property management', 'Other']

export default function PublicSalesAssistant() {
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [draft, setDraft] = useState('')
  const [visitorName, setVisitorName] = useState('')
  const [businessType, setBusinessType] = useState('')
  const [profileStep, setProfileStep] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [demoOffer, setDemoOffer] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const conversationId = useRef(typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, char => { const value = Math.random() * 16 | 0; return (char === 'x' ? value : value & 3 | 8).toString(16) }))
  const send = async (event?: FormEvent, suggested?: string) => {
    event?.preventDefault()
    const content = (suggested || draft).trim()
    if (!content || busy) return
    const next = [...messages, { role: 'user' as const, content }]
    setMessages(next); setDraft(''); setBusy(true); setError(''); setDemoOffer(false)
    try {
      const response = await fetch('/api/public/assistant', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ conversationId: conversationId.current, messages: next, visitorName: visitorName.trim(), businessType }) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'JibuSales AI could not respond just now.')
      setMessages([...next, { role: 'assistant', content: data.reply }]); setDemoOffer(Boolean(data.offerDemo))
    } catch (cause) {
      setMessages(messages); setDraft(content); setError(cause instanceof Error ? cause.message : 'JibuSales AI could not respond just now.')
    } finally { setBusy(false) }
  }
  useEffect(() => { if (open) listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' }) }, [messages, busy, open, profileStep])
  const demoQuery = new URLSearchParams({ ...(visitorName.trim() ? { name: visitorName.trim() } : {}), ...(businessType ? { businessType } : {}) }).toString()

  return <div className="public-ai-root">
    {open && <section className="public-ai-panel" aria-label="JibuSales AI support chat">
      <header className="public-ai-header"><span className="public-ai-avatar"><img className="public-ai-logo" src="/jibusales_logo.svg" alt="JibuSales" /></span><div className="public-ai-heading"><strong>JibuSales AI</strong><small><span /> Sales & product guide</small></div><button type="button" onClick={() => setOpen(false)} aria-label="Close JibuSales AI chat"><X size={19} /></button></header>
      <div className="public-ai-messages" ref={listRef} aria-live="polite">
        <div className="public-ai-bubble assistant"><p>Hi, I’m the JibuSales AI guide. What name should I use, and what kind of business do you run? I can recommend workflows, answer product questions, or help arrange a demo.</p></div>
        {profileStep && <form className="public-ai-profile" onSubmit={event => { event.preventDefault(); setProfileStep(false) }}>
          <label>Your name <span>Optional</span><input value={visitorName} onChange={event => setVisitorName(event.target.value)} autoComplete="name" maxLength={80} placeholder="What should I call you?" /></label>
          <label>Business type <span>Optional</span><select value={businessType} onChange={event => setBusinessType(event.target.value)}><option value="">Choose a business type</option>{businessTypes.map(type => <option key={type} value={type}>{type}</option>)}</select></label>
          <button type="submit">Start chatting <Send size={14} /></button><button type="button" className="public-ai-skip" onClick={() => setProfileStep(false)}>Skip for now</button>
        </form>}
        {messages.map((message, index) => <div key={`${index}-${message.role}`} className={`public-ai-bubble ${message.role}`}>{message.role === 'assistant' ? <AdvisorMarkdown>{message.content}</AdvisorMarkdown> : <p>{message.content}</p>}</div>)}
        {busy && <div className="public-ai-bubble assistant public-ai-thinking" role="status"><span /><span /><span /> <small>Thinking</small></div>}
        {error && <p className="public-ai-error" role="alert">{error}</p>}
        {demoOffer && <Link className="public-ai-demo-cta" to={`/book-a-demo${demoQuery ? `?${demoQuery}` : ''}`} onClick={() => setOpen(false)}>Arrange a demo <Send size={15} /></Link>}
        {!messages.length && !profileStep && <div className="public-ai-suggestions"><button type="button" onClick={() => void send(undefined, 'What can JibuSales help my business manage?')}>Explore JibuSales</button><button type="button" onClick={() => void send(undefined, 'I would like to book a demo.')}>Book a demo</button></div>}
      </div>
      <form className="public-ai-compose" onSubmit={send}><textarea value={draft} onChange={event => setDraft(event.target.value)} placeholder="Ask about JibuSales…" rows={1} aria-label="Message JibuSales AI" onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send() } }} /><button type="submit" disabled={busy || !draft.trim()} aria-label="Send message"><Send size={17} /></button></form>
      <p className="public-ai-privacy"><Sparkles size={12} /> AI chat may be reviewed by JibuSales for support and is retained up to 90 days. Don’t share passwords or private business/customer information.</p>
    </section>}
    <button className="public-ai-launcher" type="button" onClick={() => setOpen(value => !value)} aria-label={open ? 'Close JibuSales AI' : 'Chat with JibuSales AI'}>{open ? <X size={22} /> : <><MessageCircle size={21} /><span>Chat with us</span></>}</button>
  </div>
}
