import { FormEvent, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Download, FileSpreadsheet, MessageCircle, Send, Sparkles, X } from 'lucide-react'
import AdvisorMarkdown from '@/components/AdvisorMarkdown'
import { downloadPublicFinancialReport, formatPublicReportAmount, getPublicFinancialReportLines, type PublicFinancialReport } from '@/lib/publicFinancialReport'

type ChatMessage = { role: 'user' | 'assistant'; content: string; report?: PublicFinancialReport | null }
const businessTypes = ['Retail & wholesale', 'Hardware & building supplies', 'Restaurants & bars', 'Rental services', 'Salons & spas', 'Clinics & pharmacies', 'Property management', 'Other']

export default function PublicSalesAssistant() {
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [draft, setDraft] = useState('')
  const [visitorName, setVisitorName] = useState('')
  const [businessName, setBusinessName] = useState('')
  const [businessType, setBusinessType] = useState('')
  const [profileStep, setProfileStep] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [demoOffer, setDemoOffer] = useState(false)
  const [reportDownload, setReportDownload] = useState<string | null>(null)
  const [reportError, setReportError] = useState('')
  const listRef = useRef<HTMLDivElement>(null)
  const conversationId = useRef(typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, char => { const value = Math.random() * 16 | 0; return (char === 'x' ? value : value & 3 | 8).toString(16) }))
  const startChat = (includeProfile: boolean) => {
    if (!includeProfile) {
      setVisitorName('')
      setBusinessName('')
      setBusinessType('')
    }
    const name = includeProfile ? visitorName.trim() : ''
    setMessages([{ role: 'assistant', content: name
      ? `Hi ${name}, welcome to JibuSales. I can recommend workflows, answer product questions, help arrange a demo, or analyze aggregate business figures you choose to share.`
      : 'Hi, welcome to JibuSales. I can recommend workflows, answer product questions, help arrange a demo, or analyze aggregate business figures you choose to share.'
    }])
    setProfileStep(false)
  }
  const send = async (event?: FormEvent, suggested?: string) => {
    event?.preventDefault()
    const content = (suggested || draft).trim()
    if (!content || busy) return
    const next = [...messages, { role: 'user' as const, content }]
    setMessages(next); setDraft(''); setBusy(true); setError(''); setDemoOffer(false)
    try {
      const response = await fetch('/api/public/assistant', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ conversationId: conversationId.current, messages: next, visitorName: visitorName.trim(), businessName: businessName.trim(), businessType }) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'JibuSales AI could not respond just now.')
      setMessages([...next, { role: 'assistant', content: data.reply, report: data.report || null }]); setDemoOffer(Boolean(data.offerDemo))
    } catch (cause) {
      setMessages(messages); setDraft(content); setError(cause instanceof Error ? cause.message : 'JibuSales AI could not respond just now.')
    } finally { setBusy(false) }
  }
  const downloadReport = async (report: PublicFinancialReport, messageIndex: number, format: 'xlsx' | 'pdf') => {
    const key = `${messageIndex}-${format}`
    setReportDownload(key); setReportError('')
    try { await downloadPublicFinancialReport(report, format) }
    catch { setReportError('The report could not be prepared. Please try again.') }
    finally { setReportDownload(null) }
  }
  useEffect(() => { if (open) listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' }) }, [messages, busy, open, profileStep])
  const demoQuery = new URLSearchParams({ ...(visitorName.trim() ? { name: visitorName.trim() } : {}), ...(businessName.trim() ? { businessName: businessName.trim() } : {}), ...(businessType ? { businessType } : {}) }).toString()

  return <div className="public-ai-root">
    {open && <section className="public-ai-panel" aria-label="JibuSales AI support chat">
      <header className="public-ai-header"><span className="public-ai-avatar"><img className="public-ai-logo" src="/jibusales_logo.svg" alt="JibuSales" /></span><div className="public-ai-heading"><strong>JibuSales AI</strong><small><span /> Sales & product guide</small></div><button type="button" onClick={() => setOpen(false)} aria-label="Close JibuSales AI chat"><X size={19} /></button></header>
      <div className="public-ai-messages" ref={listRef} aria-live="polite">
        {profileStep && <form className="public-ai-profile" onSubmit={event => { event.preventDefault(); startChat(true) }}>
          <label>Your name <span>Optional</span><input value={visitorName} onChange={event => setVisitorName(event.target.value)} autoComplete="name" maxLength={80} placeholder="What should I call you?" /></label>
          <label>Business name <span>Optional</span><input value={businessName} onChange={event => setBusinessName(event.target.value)} autoComplete="organization" maxLength={120} placeholder="Your business or organization" /></label>
          <label>Business type <span>Optional</span><select value={businessType} onChange={event => setBusinessType(event.target.value)}><option value="">Choose a business type</option>{businessTypes.map(type => <option key={type} value={type}>{type}</option>)}</select></label>
          <button type="submit">Continue <Send size={14} /></button><button type="button" className="public-ai-skip" onClick={() => startChat(false)}>Skip for now</button>
        </form>}
        {messages.map((message, index) => <div key={`${index}-${message.role}`} className={`public-ai-bubble ${message.role} ${message.report ? 'public-ai-with-report' : ''}`}>
          {message.role === 'assistant' ? <AdvisorMarkdown>{message.content}</AdvisorMarkdown> : <p>{message.content}</p>}
          {message.report && <div className="public-ai-report">
            <strong>{message.report.title}</strong><small>{message.report.period} · {message.report.currency}</small>
            <div className="public-ai-report-preview">{getPublicFinancialReportLines(message.report).map((line, lineIndex) => <div key={`${line.label}-${lineIndex}`}><span>{line.label}</span><strong>{formatPublicReportAmount(line.amount, message.report!.currency, line.percent)}</strong></div>)}</div>
            <small>Review the figures before relying on this visitor-provided, unreconciled summary.</small>
            <div><button type="button" onClick={() => void downloadReport(message.report!, index, 'xlsx')} disabled={reportDownload !== null}><FileSpreadsheet size={15} />{reportDownload === `${index}-xlsx` ? 'Preparing…' : 'Excel'}</button>
              <button type="button" onClick={() => void downloadReport(message.report!, index, 'pdf')} disabled={reportDownload !== null}><Download size={15} />{reportDownload === `${index}-pdf` ? 'Preparing…' : 'PDF'}</button></div>
          </div>}
        </div>)}
        {reportError && <p className="public-ai-error" role="alert">{reportError}</p>}
        {busy && <div className="public-ai-bubble assistant public-ai-thinking" role="status"><span /><span /><span /> <small>Thinking</small></div>}
        {error && <div className="public-ai-error-wrap"><p className="public-ai-error" role="alert">{error}</p><button type="button" className="public-ai-retry" onClick={() => void send(undefined, draft)} disabled={busy || !draft.trim()}>Try again</button></div>}
        {demoOffer && <Link className="public-ai-demo-cta" to={`/book-a-demo${demoQuery ? `?${demoQuery}` : ''}`} onClick={() => setOpen(false)}>Arrange a demo <Send size={15} /></Link>}
        {messages.length === 1 && messages[0].role === 'assistant' && !profileStep && <div className="public-ai-suggestions"><button type="button" onClick={() => void send(undefined, 'What can JibuSales help my business manage?')}>Explore JibuSales</button><button type="button" onClick={() => void send(undefined, 'Can you help me analyze my business numbers and prepare a report?')}>Analyze my numbers</button><button type="button" onClick={() => void send(undefined, 'I would like to book a demo.')}>Book a demo</button></div>}
      </div>
      {!profileStep && <form className="public-ai-compose" onSubmit={send}><textarea value={draft} onChange={event => setDraft(event.target.value)} placeholder="Ask about JibuSales…" rows={1} aria-label="Message JibuSales AI" onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send() } }} /><button type="submit" disabled={busy || !draft.trim()} aria-label="Send message"><Send size={17} /></button></form>}
      {!profileStep && <p className="public-ai-privacy"><Sparkles size={12} /> Share only aggregate figures you choose to share. Messages go to NVIDIA AI and may be reviewed by JibuSales support and retained up to 90 days. Don’t include customer names, account numbers or passwords.</p>}
    </section>}
    <button className="public-ai-launcher" type="button" onClick={() => setOpen(value => !value)} aria-label={open ? 'Close JibuSales AI' : 'Chat with JibuSales AI'}>{open ? <X size={22} /> : <><MessageCircle size={21} /><span>Chat with us</span></>}</button>
  </div>
}
