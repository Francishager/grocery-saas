import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, Check, CheckCheck, CircleDashed, Globe2, Images, MessageCircle, Paperclip, Plus, Reply, Search, Send, Smile, Trash2, UserRound, UsersRound, X } from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { useJWTAuth } from '@/contexts/JWTAuthContext'
import { useFeatureAccess } from '@/services/featureAccessService'
import { cn } from '@/lib/utils'
import { CHAT_REACTION_EMOJIS, COMPOSER_EMOJIS } from '@/lib/chatEmojis'
import { lazy, Suspense } from 'react'

const JibuNetworkPage = lazy(() => import('@/pages/JibuNetworkPage'))

type Person = { id: string; name: string; role?: string; avatar?: string | null; jibuId?: string | null }
type MessageReaction = { id: string; userId: string; emoji: string }
type ChatMessage = {
  id: string; senderId: string; recipientId: string | null; body: string; imageUrl?: string | null
  deliveredAt: string | null; readAt: string | null; createdAt: string
  replyToMessage?: { id: string; senderId: string; body: string } | null
  reactions?: MessageReaction[]
}
type ThreadStatus = 'pending' | 'accepted' | 'declined'
type Thread = {
  id: string; kind: 'tenant' | 'network'; status: ThreadStatus; incoming: boolean
  participant: Person | null; latestMessage: ChatMessage | null; latestUnread?: ChatMessage | null
  unreadCount: number; peerTyping: boolean; updatedAt: string
}
type StatusItem = {
  id: string; audience: 'team' | 'network' | 'both'; body: string; background: string
  imageUrl: string | null; createdAt: string; expiresAt: string; mine: boolean
  user: { id: string; name: string; avatar: string | null; jibuId: string | null } | null
}
type StatusFeed = { mine: StatusItem[]; contacts: StatusItem[] }
type NetworkContact = { id: string; name: string; avatar?: string | null; jibuId?: string | null }
type IncomingNotice = { thread: Thread; message: ChatMessage }
type LauncherPosition = { x: number; y: number }
type View = 'inbox' | 'thread' | 'new' | 'statuses' | 'statusViewer' | 'statusComposer'

const LAUNCHER_SIZE = 48
const LAUNCHER_MARGIN = 12
const LAUNCHER_POSITION_KEY = 'business-chat-launcher-position'
const STATUS_BACKGROUNDS: { id: string; swatch: string; text: string }[] = [
  { id: 'emerald', swatch: 'bg-emerald-600', text: 'text-white' },
  { id: 'blue', swatch: 'bg-blue-600', text: 'text-white' },
  { id: 'rose', swatch: 'bg-rose-600', text: 'text-white' },
  { id: 'amber', swatch: 'bg-amber-500', text: 'text-amber-950' },
  { id: 'violet', swatch: 'bg-violet-600', text: 'text-white' },
  { id: 'slate', swatch: 'bg-slate-700', text: 'text-white' },
]

function clampLauncherPosition(position: LauncherPosition): LauncherPosition {
  return {
    x: Math.max(LAUNCHER_MARGIN, Math.min(position.x, window.innerWidth - LAUNCHER_SIZE - LAUNCHER_MARGIN)),
    y: Math.max(LAUNCHER_MARGIN, Math.min(position.y, window.innerHeight - LAUNCHER_SIZE - LAUNCHER_MARGIN)),
  }
}

async function chatApi<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers)
  if (init?.body instanceof FormData) headers.delete('Content-Type')
  else if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  const response = await apiFetch(`/api/chat${path}`, { ...init, cache: 'no-store', headers })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(payload?.error || payload?.message || 'Chat is unavailable.')
  return payload as T
}

async function networkApi<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers)
  if (init?.body instanceof FormData) headers.delete('Content-Type')
  else if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  const response = await apiFetch(`/api/network${path}`, { ...init, cache: 'no-store', headers })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(payload?.error || payload?.message || 'JibuSales Network is unavailable.')
  return payload as T
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || 'U'
}

function ChatAvatar({ name, avatar, size = 'md', ring }: { name: string; avatar?: string | null; size?: 'sm' | 'md' | 'lg'; ring?: boolean }) {
  const sizeClass = size === 'lg' ? 'size-12 text-sm' : size === 'sm' ? 'size-7 text-[10px]' : 'size-10 text-xs'
  return avatar
    ? <img src={avatar} alt={`${name}'s profile picture`} className={cn(sizeClass, 'shrink-0 rounded-full border border-white/70 object-cover shadow-sm dark:border-border', ring && 'ring-2 ring-emerald-500 ring-offset-1')} />
    : <div role="img" aria-label={`${name}'s profile picture`} className={cn(sizeClass, 'grid shrink-0 place-items-center rounded-full bg-gradient-to-br from-emerald-100 to-teal-200 font-semibold text-emerald-900 shadow-sm dark:from-emerald-950 dark:to-teal-950 dark:text-emerald-100', ring && 'ring-2 ring-emerald-500 ring-offset-1')}>{initials(name)}</div>
}

function chatTime(value?: string | null) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const today = new Date()
  return date.toDateString() === today.toDateString()
    ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString([], { day: 'numeric', month: 'short' })
}

function statusBgClass(background: string) {
  return STATUS_BACKGROUNDS.find((item) => item.id === background)?.swatch || 'bg-emerald-600'
}
function statusTextClass(background: string) {
  return STATUS_BACKGROUNDS.find((item) => item.id === background)?.text || 'text-white'
}
function dayLabel(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const today = new Date()
  const yesterday = new Date(today)
  yesterday.setDate(yesterday.getDate() - 1)
  if (date.toDateString() === today.toDateString()) return 'Today'
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return date.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: date.getFullYear() !== today.getFullYear() ? 'numeric' : undefined })
}

export function BusinessChatWidget() {
  const { user, hasPermission } = useJWTAuth()
  const { canAccessFeature } = useFeatureAccess()
  const enabled = Boolean(user && canAccessFeature('communication.team_messaging'))
  const canView = user?.role === 'owner' || hasPermission('canViewTeamMessaging') || hasPermission('canSendTeamMessages')
  const canSend = canView && (user?.role === 'owner' || hasPermission('canSendTeamMessages'))
  const [open, setOpen] = useState(false)
  const [networkOpen, setNetworkOpen] = useState(false)
  const [view, setView] = useState<View>('inbox')
  const [threads, setThreads] = useState<Thread[]>([])
  const [selected, setSelected] = useState<Thread | null>(null)
  const [threadMeta, setThreadMeta] = useState<{ status: ThreadStatus; requestedById: string | null; kind: 'tenant' | 'network'; peerTyping: boolean } | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [statuses, setStatuses] = useState<StatusFeed>({ mine: [], contacts: [] })
  const [statusViewerFor, setStatusViewerFor] = useState<{ id: string; name: string; avatar?: string | null; jibuId?: string | null } | 'mine' | null>(null)
  const [people, setPeople] = useState<Person[]>([])
  const [peopleSearch, setPeopleSearch] = useState('')
  const [peopleLoading, setPeopleLoading] = useState(false)
  const [networkContacts, setNetworkContacts] = useState<NetworkContact[]>([])
  const [networkEnabled, setNetworkEnabled] = useState(false)
  const [myJibuId, setMyJibuId] = useState<string | null>(null)
  const [requestTarget, setRequestTarget] = useState<{ jibuId: string; name: string } | null>(null)
  const [requestDraft, setRequestDraft] = useState('')
  const [draft, setDraft] = useState('')
  const [imageFile, setImageFile] = useState<File | null>(null)
  const [statusDraft, setStatusDraft] = useState('')
  const [statusBackground, setStatusBackground] = useState('emerald')
  const [statusAudience, setStatusAudience] = useState<'team' | 'network' | 'both'>('team')
  const [statusImage, setStatusImage] = useState<File | null>(null)
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false)
  const [incoming, setIncoming] = useState<IncomingNotice | null>(null)
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const [replyToMessage, setReplyToMessage] = useState<ChatMessage | null>(null)
  const [activeMessageMenuId, setActiveMessageMenuId] = useState<string | null>(null)
  const [launcherPosition, setLauncherPosition] = useState<LauncherPosition | null>(null)
  const seenMessages = useRef<Set<string> | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const statusImageInputRef = useRef<HTMLInputElement>(null)
  const sendingRef = useRef(false)
  const pendingMessageRef = useRef<{ signature: string; id: string; file: File | null } | null>(null)
  const longPressTimer = useRef<number | null>(null)
  const typingTimeout = useRef<number | null>(null)
  const lastTypingSentAt = useRef(0)
  const launcherDrag = useRef<{ pointerId: number; offsetX: number; offsetY: number; startX: number; startY: number; moved: boolean } | null>(null)
  const suppressLauncherClick = useRef(false)

  useEffect(() => {
    const fallback = { x: window.innerWidth - LAUNCHER_SIZE - 16, y: window.innerHeight - LAUNCHER_SIZE - 16 }
    try {
      const saved = localStorage.getItem(LAUNCHER_POSITION_KEY)
      const parsed = saved ? JSON.parse(saved) : null
      setLauncherPosition(clampLauncherPosition(parsed && Number.isFinite(parsed.x) && Number.isFinite(parsed.y) ? parsed : fallback))
    } catch {
      setLauncherPosition(clampLauncherPosition(fallback))
    }
    const handleResize = () => setLauncherPosition((position) => position ? clampLauncherPosition(position) : null)
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  useEffect(() => {
    if (!launcherPosition) return
    try { localStorage.setItem(LAUNCHER_POSITION_KEY, JSON.stringify(launcherPosition)) } catch { /* Position persistence is optional. */ }
  }, [launcherPosition])

  const refreshThreads = useCallback(async () => {
    if (!enabled || !canView) return
    const { threads: rows } = await chatApi<{ threads: Thread[] }>('/threads')
    const firstLoad = seenMessages.current === null
    const fresh = rows
      .map((thread) => ({ thread, message: thread.latestUnread || thread.latestMessage }))
      .filter((item): item is { thread: Thread; message: ChatMessage } => Boolean(
        item.message && item.message.senderId !== user?.id &&
        (firstLoad ? item.thread.unreadCount > 0 : !seenMessages.current?.has(item.message.id)),
      ))
      .sort((a, b) => new Date(b.message.createdAt).getTime() - new Date(a.message.createdAt).getTime())[0]
    if (fresh) setIncoming({ thread: fresh.thread, message: fresh.message })
    seenMessages.current = new Set(rows.flatMap((row) => [row.latestMessage?.id, row.latestUnread?.id]).filter((id): id is string => Boolean(id)))
    setThreads(rows)
  }, [enabled, canView, user?.id])

  const refreshStatuses = useCallback(async () => {
    if (!enabled || !canView) return
    try {
      const feed = await chatApi<StatusFeed>('/statuses')
      setStatuses(feed)
    } catch { /* Statuses are optional; keep the last good feed. */ }
  }, [enabled, canView])

  const refreshNetworkContext = useCallback(async () => {
    try {
      const me = await networkApi<{ profile: { enabled: boolean; jibuId?: string | null } }>('/me')
      setNetworkEnabled(Boolean(me.profile.enabled))
      setMyJibuId(me.profile.jibuId || null)
      if (me.profile.enabled) {
        const contacts = await networkApi<{ contacts: NetworkContact[] }>('/contacts').catch(() => ({ contacts: [] as NetworkContact[] }))
        setNetworkContacts(contacts.contacts || [])
      } else {
        setNetworkContacts([])
      }
    } catch {
      setNetworkEnabled(false)
      setMyJibuId(null)
      setNetworkContacts([])
    }
  }, [])

  useEffect(() => {
    if (!enabled || !canView) return
    seenMessages.current = null
    let active = true
    let inFlight = false
    const refresh = async () => {
      if (!active || inFlight || document.visibilityState !== 'visible') return
      inFlight = true
      try { await refreshThreads() } finally { inFlight = false }
    }
    void refresh()
    void refreshNetworkContext()
    const timer = window.setInterval(() => void refresh(), 15_000)
    return () => window.clearInterval(timer)
  }, [enabled, canView, refreshThreads, refreshNetworkContext])

  useEffect(() => {
    if (!enabled || !canView || !open) return
    void refreshStatuses()
    const timer = window.setInterval(() => void refreshStatuses(), 60_000)
    return () => window.clearInterval(timer)
  }, [enabled, canView, open, refreshStatuses])

  useEffect(() => {
    if (!enabled || !canView) return
    const heartbeat = () => {
      if (document.visibilityState === 'visible') {
        void chatApi('/presence', { method: 'POST' }).catch(() => {})
      }
    }
    heartbeat()
    const timer = window.setInterval(heartbeat, 15_000)
    document.addEventListener('visibilitychange', heartbeat)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', heartbeat)
    }
  }, [enabled, canView])

  const loadThread = useCallback(async (thread: Thread) => {
    try {
      const result = await chatApi<{ messages: ChatMessage[]; status: ThreadStatus; requestedById: string | null; kind: 'tenant' | 'network'; peerTyping: boolean }>(`/threads/${thread.id}/messages`)
      setMessages(result.messages)
      setThreadMeta({ status: result.status, requestedById: result.requestedById, kind: result.kind, peerTyping: result.peerTyping })
      setThreads((current) => current.map((row) => row.id === thread.id ? { ...row, unreadCount: 0, status: result.status, peerTyping: result.peerTyping } : row))
      setSelected(thread)
      setView('thread')
      setImageFile(null)
      setDraft('')
      pendingMessageRef.current = null
      setReplyToMessage(null)
      setActiveMessageMenuId(null)
      setEmojiPickerOpen(false)
      setIncoming((current) => current?.thread.id === thread.id ? null : current)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not open this chat.')
    }
  }, [])

  useEffect(() => {
    if (!open || !selected) return
    let active = true
    let inFlight = false
    const refresh = async () => {
      if (!active || inFlight || document.visibilityState !== 'visible') return
      inFlight = true
      try {
        const result = await chatApi<{ messages: ChatMessage[]; status: ThreadStatus; requestedById: string | null; kind: 'tenant' | 'network'; peerTyping: boolean }>(`/threads/${selected.id}/messages`)
        if (active) {
          setMessages(result.messages)
          setThreadMeta({ status: result.status, requestedById: result.requestedById, kind: result.kind, peerTyping: result.peerTyping })
        }
      } catch { /* Keep the current thread visible through brief connection loss. */ }
      finally { inFlight = false }
    }
    const timer = window.setInterval(() => void refresh(), 4000)
    return () => {
      active = false
      window.clearInterval(timer)
      if (typingTimeout.current !== null) window.clearTimeout(typingTimeout.current)
      typingTimeout.current = null
      lastTypingSentAt.current = 0
      if (selected.kind === 'tenant') void chatApi(`/threads/${selected.id}/typing`, { method: 'POST', body: JSON.stringify({ typing: false }) }).catch(() => {})
    }
  }, [open, selected?.id, selected?.kind])

  useEffect(() => { scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' }) }, [messages])

  useEffect(() => () => {
    if (longPressTimer.current !== null) window.clearTimeout(longPressTimer.current)
  }, [])

  const unread = useMemo(() => threads.reduce((total, row) => total + row.unreadCount, 0), [threads])
  const filteredThreads = useMemo(() => {
    const query = peopleSearch.trim().toLowerCase()
    if (!query) return threads
    return threads.filter((thread) => thread.participant?.name.toLowerCase().includes(query) || thread.participant?.jibuId?.toLowerCase().includes(query))
  }, [threads, peopleSearch])
  const filteredPeople = useMemo(() => people.filter((person) => person.name.toLowerCase().includes(peopleSearch.toLowerCase())), [people, peopleSearch])
  const filteredContacts = useMemo(() => networkContacts.filter((contact) => contact.name.toLowerCase().includes(peopleSearch.toLowerCase()) || contact.jibuId?.toLowerCase().includes(peopleSearch.toLowerCase())), [networkContacts, peopleSearch])
  const statusGroups = useMemo(() => {
    const groups = new Map<string, { person: { id: string; name: string; avatar: string | null; jibuId: string | null }; items: StatusItem[] }>()
    for (const item of statuses.contacts) {
      if (!item.user) continue
      const key = item.user.id
      const group = groups.get(key) || { person: { id: item.user.id, name: item.user.name, avatar: item.user.avatar, jibuId: item.user.jibuId }, items: [] }
      group.items.push(item)
      groups.set(key, group)
    }
    return [...groups.values()].sort((a, b) => {
      const aTime = Math.max(...a.items.map((i) => new Date(i.createdAt).getTime()))
      const bTime = Math.max(...b.items.map((i) => new Date(i.createdAt).getTime()))
      return bTime - aTime
    })
  }, [statuses.contacts])
  const viewerStatuses = useMemo(() => {
    if (!statusViewerFor) return []
    if (statusViewerFor === 'mine') return statuses.mine
    return statuses.contacts.filter((item) => item.user?.id === statusViewerFor.id)
  }, [statusViewerFor, statuses])

  function goInbox() {
    setView('inbox')
    setSelected(null)
    setMessages([])
    setThreadMeta(null)
    setRequestTarget(null)
    setRequestDraft('')
    setDraft('')
    setImageFile(null)
    setReplyToMessage(null)
    setActiveMessageMenuId(null)
    setEmojiPickerOpen(false)
    setPeopleSearch('')
  }

  async function openNewMessage() {
    setError('')
    setView('new')
    setSelected(null)
    setMessages([])
    setThreadMeta(null)
    setImageFile(null)
    setReplyToMessage(null)
    setActiveMessageMenuId(null)
    setEmojiPickerOpen(false)
    setRequestTarget(null)
    setRequestDraft('')
    setPeopleSearch('')
    setPeopleLoading(true)
    try {
      const { people: rows } = await chatApi<{ people: Person[] }>('/people')
      setPeople(rows)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not load contacts.') }
    finally { setPeopleLoading(false) }
    void refreshNetworkContext()
  }

  async function startThread(person: Person) {
    try {
      const { thread } = await chatApi<{ thread: Thread }>('/threads', { method: 'POST', body: JSON.stringify({ recipientId: person.id }) })
      setView('inbox')
      setPeopleSearch('')
      await refreshThreads()
      const fresh = { ...thread, latestMessage: null, latestUnread: null, unreadCount: 0 }
      await loadThread(fresh)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not start a chat.') }
  }

  function startRequest(target: { jibuId: string; name: string }) {
    setRequestTarget(target)
    setRequestDraft('')
    setError('')
  }

  async function sendRequest() {
    if (!requestTarget || !requestDraft.trim() || !canSend || sendingRef.current) return
    sendingRef.current = true
    setSending(true)
    setError('')
    try {
      const result = await chatApi<{ threadId: string; status: ThreadStatus; existing?: boolean }>('/threads/network-request', {
        method: 'POST',
        body: JSON.stringify({ jibuId: requestTarget.jibuId, message: requestDraft.trim(), clientMessageId: crypto.randomUUID() }),
      })
      setRequestTarget(null)
      setRequestDraft('')
      setView('inbox')
      await refreshThreads()
      const thread = threads.find((row) => row.id === result.threadId)
      if (thread) await loadThread(thread)
      else {
        const { threads: rows } = await chatApi<{ threads: Thread[] }>('/threads')
        setThreads(rows)
        const found = rows.find((row) => row.id === result.threadId)
        if (found) await loadThread(found)
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Message request could not be sent.')
    } finally {
      sendingRef.current = false
      setSending(false)
    }
  }

  async function sendMessage(event: FormEvent) {
    event.preventDefault()
    if (!selected || selected.status !== 'accepted' || (!draft.trim() && !imageFile) || !canSend || sendingRef.current) return
    sendingRef.current = true
    setSending(true)
    setError('')
    const body = draft.trim()
    const signature = JSON.stringify([selected.id, body, replyToMessage?.id, imageFile?.name, imageFile?.size, imageFile?.lastModified])
    const requestId = pendingMessageRef.current?.signature === signature && pendingMessageRef.current.file === imageFile ? pendingMessageRef.current.id : crypto.randomUUID()
    pendingMessageRef.current = { signature, id: requestId, file: imageFile }
    try {
      let payload: BodyInit
      if (imageFile) {
        const form = new FormData()
        form.set('body', body)
        form.set('replyToMessageId', replyToMessage?.id || '')
        form.set('clientMessageId', requestId)
        form.set('image', imageFile)
        payload = form
      } else {
        payload = JSON.stringify({ body, replyToMessageId: replyToMessage?.id, clientMessageId: requestId })
      }
      const { message } = await chatApi<{ message: ChatMessage }>(`/threads/${selected.id}/messages`, { method: 'POST', body: payload })
      setMessages((current) => current.some((row) => row.id === message.id) ? current.map((row) => row.id === message.id ? message : row) : [...current, message])
      setDraft('')
      setImageFile(null)
      if (imageInputRef.current) imageInputRef.current.value = ''
      pendingMessageRef.current = null
      setReplyToMessage(null)
      setEmojiPickerOpen(false)
      if (typingTimeout.current !== null) window.clearTimeout(typingTimeout.current)
      typingTimeout.current = null
      lastTypingSentAt.current = 0
      void refreshThreads()
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Message could not be sent.') }
    finally { sendingRef.current = false; setSending(false) }
  }

  async function respondToRequest(accept: boolean) {
    if (!selected || !canSend) return
    setSending(true)
    setError('')
    try {
      await chatApi(`/threads/${selected.id}/${accept ? 'accept' : 'decline'}`, { method: 'POST', body: '{}' })
      if (accept) {
        const accepted = { ...selected, status: 'accepted' as const }
        setSelected(accepted)
        await loadThread(accepted)
      } else {
        setSelected(null)
        setMessages([])
        setView('inbox')
      }
      await refreshThreads()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Message request could not be updated.')
    } finally {
      setSending(false)
    }
  }

  function chooseChatImage(file?: File) {
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
      setError('Choose a JPEG, PNG, or WebP image no larger than 5 MB.')
      if (imageInputRef.current) imageInputRef.current.value = ''
      return
    }
    setError('')
    setImageFile(file)
    if (imageInputRef.current) imageInputRef.current.value = ''
  }

  function chooseStatusImage(file?: File) {
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
      setError('Choose a JPEG, PNG, or WebP image no larger than 5 MB.')
      if (statusImageInputRef.current) statusImageInputRef.current.value = ''
      return
    }
    setError('')
    setStatusImage(file)
    if (statusImageInputRef.current) statusImageInputRef.current.value = ''
  }

  async function postStatus(event: FormEvent) {
    event.preventDefault()
    if ((!statusDraft.trim() && !statusImage) || !canSend || sendingRef.current) return
    sendingRef.current = true
    setSending(true)
    setError('')
    try {
      const form = new FormData()
      form.set('body', statusDraft.trim())
      form.set('background', statusBackground)
      form.set('audience', statusAudience)
      if (statusImage) form.set('image', statusImage)
      await chatApi('/statuses', { method: 'POST', body: form })
      setStatusDraft('')
      setStatusImage(null)
      if (statusImageInputRef.current) statusImageInputRef.current.value = ''
      await refreshStatuses()
      setView('statuses')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Status could not be posted.')
    } finally {
      sendingRef.current = false
      setSending(false)
    }
  }

  async function deleteStatus(id: string) {
    try {
      await chatApi(`/statuses/${id}`, { method: 'DELETE' })
      await refreshStatuses()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Status could not be deleted.')
    }
  }

  function beginMessagePress(messageId: string) {
    if (longPressTimer.current !== null) window.clearTimeout(longPressTimer.current)
    longPressTimer.current = window.setTimeout(() => {
      setActiveMessageMenuId(messageId)
      longPressTimer.current = null
    }, 500)
  }

  function endMessagePress() {
    if (longPressTimer.current !== null) window.clearTimeout(longPressTimer.current)
    longPressTimer.current = null
  }

  function prepareReply(message: ChatMessage) {
    setReplyToMessage(message)
    setActiveMessageMenuId(null)
    window.setTimeout(() => composerRef.current?.focus(), 0)
  }

  function insertEmoji(emoji: string) {
    const composer = composerRef.current
    const start = composer?.selectionStart ?? draft.length
    const end = composer?.selectionEnd ?? draft.length
    const nextDraft = `${draft.slice(0, start)}${emoji}${draft.slice(end)}`
    changeDraft(nextDraft)
    setEmojiPickerOpen(false)
    window.requestAnimationFrame(() => {
      composer?.focus()
      composer?.setSelectionRange(start + emoji.length, start + emoji.length)
    })
  }

  async function reactToMessage(message: ChatMessage, emoji: string) {
    if (!selected) return
    try {
      const { reactions } = await chatApi<{ reactions: MessageReaction[] }>(`/threads/${selected.id}/messages/${message.id}/reactions`, {
        method: 'POST', body: JSON.stringify({ emoji }),
      })
      setMessages((current) => current.map((row) => row.id === message.id ? { ...row, reactions } : row))
      setActiveMessageMenuId(null)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Reaction could not be saved.')
    }
  }

  function changeDraft(value: string) {
    setDraft(value)
    if (!selected || selected.kind !== 'tenant' || !canSend) return
    if (typingTimeout.current !== null) window.clearTimeout(typingTimeout.current)
    if (!value.trim()) {
      lastTypingSentAt.current = 0
      void chatApi(`/threads/${selected.id}/typing`, { method: 'POST', body: JSON.stringify({ typing: false }) }).catch(() => {})
      return
    }
    if (Date.now() - lastTypingSentAt.current >= 1200) {
      lastTypingSentAt.current = Date.now()
      void chatApi(`/threads/${selected.id}/typing`, { method: 'POST', body: JSON.stringify({ typing: true }) }).catch(() => {})
    }
    typingTimeout.current = window.setTimeout(() => {
      lastTypingSentAt.current = 0
      typingTimeout.current = null
      void chatApi(`/threads/${selected.id}/typing`, { method: 'POST', body: JSON.stringify({ typing: false }) }).catch(() => {})
    }, 2200)
  }

  function moveLauncher(x: number, y: number) {
    setLauncherPosition(clampLauncherPosition({ x, y }))
  }

  function onLauncherPointerDown(event: PointerEvent<HTMLButtonElement>) {
    if (!launcherPosition || event.button !== 0) return
    launcherDrag.current = {
      pointerId: event.pointerId,
      offsetX: event.clientX - launcherPosition.x,
      offsetY: event.clientY - launcherPosition.y,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function onLauncherPointerMove(event: PointerEvent<HTMLButtonElement>) {
    const drag = launcherDrag.current
    if (!drag || drag.pointerId !== event.pointerId) return
    if (Math.abs(event.clientX - drag.startX) + Math.abs(event.clientY - drag.startY) > 6) drag.moved = true
    if (drag.moved) moveLauncher(event.clientX - drag.offsetX, event.clientY - drag.offsetY)
  }

  function onLauncherPointerUp(event: PointerEvent<HTMLButtonElement>) {
    const drag = launcherDrag.current
    if (!drag || drag.pointerId !== event.pointerId) return
    suppressLauncherClick.current = drag.moved
    launcherDrag.current = null
  }

  function onLauncherKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const step = event.shiftKey ? 48 : 16
    const deltas: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
    const delta = deltas[event.key]
    if (!delta || !launcherPosition) return
    event.preventDefault()
    moveLauncher(launcherPosition.x + delta[0], launcherPosition.y + delta[1])
  }

  if (!enabled) return null

  const peer = selected?.participant || null
  const threadStatus = threadMeta?.status || selected?.status || 'accepted'
  const threadKind = threadMeta?.kind || selected?.kind || 'tenant'
  const isPendingIncoming = threadStatus === 'pending' && threadMeta?.requestedById !== user?.id && threadKind === 'network'
  const isPendingOutgoing = threadStatus === 'pending' && !isPendingIncoming
  const peerTyping = Boolean(threadMeta?.peerTyping || selected?.peerTyping)
  const activePeerName = peer?.name || 'Chat'

  const statusComposer = view === 'statusComposer' ? (
    <form onSubmit={postStatus} className="flex min-h-0 flex-1 flex-col">
      <div className={cn('relative mx-3 mt-3 flex min-h-40 flex-1 flex-col justify-end overflow-hidden rounded-2xl p-4 shadow-inner', statusBgClass(statusBackground), statusTextClass(statusBackground))}>
        {statusImage && <img src={URL.createObjectURL(statusImage)} alt="Status preview" className="absolute inset-0 h-full w-full object-cover opacity-80" />}
        <button type="button" aria-label="Add status image" onClick={() => statusImageInputRef.current?.click()} className="absolute right-3 top-3 grid size-9 place-items-center rounded-full bg-black/25 text-white hover:bg-black/40"><Images className="size-4" /></button>
        <textarea value={statusDraft} onChange={(event) => setStatusDraft(event.target.value)} maxLength={500} rows={3} placeholder="What's your update?" className="relative z-10 w-full resize-none bg-transparent text-center text-lg font-medium leading-snug placeholder:text-white/70 focus:outline-none" />
      </div>
      <input ref={statusImageInputRef} hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => chooseStatusImage(event.target.files?.[0])} />
      <div className="flex items-center justify-center gap-2 px-3 pt-3">
        {STATUS_BACKGROUNDS.map((item) => <button key={item.id} type="button" aria-label={`Status color ${item.id}`} onClick={() => setStatusBackground(item.id)} className={cn('size-7 rounded-full ring-2 ring-offset-2 transition-transform hover:scale-110', item.swatch, statusBackground === item.id ? 'ring-emerald-600 scale-110' : 'ring-transparent')} />)}
      </div>
      <div className="mx-3 mt-3 grid grid-cols-3 gap-1 rounded-full bg-muted p-1 text-xs font-medium">
        {(['team', 'network', 'both'] as const).map((audience) => (
          <button key={audience} type="button" disabled={audience !== 'team' && !networkEnabled} title={audience !== 'team' && !networkEnabled ? 'Enable JibuSales Network to share beyond your team' : undefined} onClick={() => setStatusAudience(audience)} className={cn('rounded-full px-2 py-1.5 transition-colors disabled:cursor-not-allowed disabled:opacity-40', statusAudience === audience ? 'bg-emerald-700 text-white shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
            {audience === 'team' ? 'Team' : audience === 'network' ? 'Network' : 'Both'}
          </button>
        ))}
      </div>
      <div className="flex items-center justify-between gap-2 px-3 py-3">
        <p className="text-[11px] text-muted-foreground">{statusAudience === 'team' ? 'Visible to your business team for 24 hours.' : statusAudience === 'network' ? 'Visible to people who follow you on JibuSales Network.' : 'Visible to your team and JibuSales Network followers.'}</p>
        <button type="submit" disabled={(!statusDraft.trim() && !statusImage) || sending} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-emerald-700 px-4 text-sm font-semibold text-white disabled:opacity-50"><Send className="size-3.5" />Post</button>
      </div>
    </form>
  ) : null

  const statusViewer = view === 'statusViewer' && statusViewerFor ? (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-3 border-b px-4 py-3">
        {statusViewerFor === 'mine'
          ? <div className="grid size-10 place-items-center rounded-full bg-emerald-100 text-emerald-900"><UserRound className="size-5" /></div>
          : <ChatAvatar name={statusViewerFor.name} avatar={statusViewerFor.avatar} size="lg" />}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{statusViewerFor === 'mine' ? 'My status' : statusViewerFor.name}</p>
          <p className="truncate text-xs text-muted-foreground">{statusViewerFor === 'mine' ? myJibuId || 'Your updates' : statusViewerFor.jibuId || ''}</p>
        </div>
        <button type="button" aria-label="Back to statuses" onClick={() => setView('statuses')} className="grid size-9 place-items-center rounded-full hover:bg-muted"><ArrowLeft className="size-5" /></button>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-[#efeae2] p-3 dark:bg-background sm:p-4">
        {viewerStatuses.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">No active statuses.</p>}
        {viewerStatuses.map((item) => (
          <div key={item.id} className={cn('relative mx-auto flex min-h-56 w-full max-w-sm flex-col justify-end overflow-hidden rounded-2xl p-5 shadow-md', statusBgClass(item.background), statusTextClass(item.background))}>
            {item.imageUrl && <img src={item.imageUrl} alt="" className="absolute inset-0 h-full w-full object-cover opacity-80" />}
            <div className="relative z-10">
              <p className="whitespace-pre-wrap text-lg font-medium leading-snug">{item.body}</p>
              <p className="mt-3 text-[11px] opacity-80">{chatTime(item.createdAt)} · expires {chatTime(item.expiresAt)}</p>
            </div>
            {item.mine && <button type="button" aria-label="Delete status" onClick={() => void deleteStatus(item.id)} className="absolute right-2 top-2 z-10 grid size-8 place-items-center rounded-full bg-black/25 text-white hover:bg-black/40"><Trash2 className="size-4" /></button>}
          </div>
        ))}
      </div>
    </div>
  ) : null

  const statusStrip = view === 'inbox' || view === 'new' ? (
    <div className="shrink-0 border-b">
      <div className="flex items-center justify-between px-3 pb-1 pt-2">
        <p className="px-1 text-xs font-semibold text-muted-foreground">Status updates</p>
        {canSend && <button type="button" onClick={() => setView('statusComposer')} className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300"><Plus className="size-3.5" />My status</button>}
      </div>
      <div className="flex gap-3 overflow-x-auto px-3 pb-3">
        <button type="button" onClick={() => canSend ? setView('statusComposer') : setView('statusViewer')} className="flex w-16 shrink-0 flex-col items-center gap-1" aria-label={statuses.mine.length ? 'View my status' : 'Create my status'}>
          <span className="relative">
            <ChatAvatar name={user?.name || 'You'} avatar={user?.avatar} size="lg" ring={statuses.mine.length > 0} />
            {canSend && <span className="absolute -bottom-0.5 -right-0.5 grid size-5 place-items-center rounded-full border-2 border-background bg-emerald-600 text-white"><Plus className="size-3" /></span>}
          </span>
          <span className="w-full truncate text-center text-[10px] text-muted-foreground">{statuses.mine.length ? 'My status' : 'Add status'}</span>
        </button>
        {statusGroups.map((group) => (
          <button key={group.person.id} type="button" onClick={() => setStatusViewerFor({ id: group.person.id, name: group.person.name, avatar: group.person.avatar, jibuId: group.person.jibuId })} className="flex w-16 shrink-0 flex-col items-center gap-1" aria-label={`View ${group.person.name}'s status`}>
            <span className="relative">
              <ChatAvatar name={group.person.name} avatar={group.person.avatar} size="lg" ring />
              <span className="absolute -bottom-1 left-1/2 h-1.5 w-8 -translate-x-1/2 rounded-full bg-emerald-500" />
            </span>
            <span className="w-full truncate text-center text-[10px] text-muted-foreground">{group.person.name.split(' ')[0]}</span>
          </button>
        ))}
      </div>
    </div>
  ) : null

  return createPortal(<>
    {incoming && !open && <div role="status" className="fixed bottom-[5.25rem] right-4 z-[80] w-[min(22rem,calc(100vw-2rem))] border bg-card p-3 shadow-xl sm:bottom-20">
      <div className="flex items-start gap-3"><ChatAvatar name={incoming.thread.participant?.name || 'Chat'} avatar={incoming.thread.participant?.avatar} size="sm" /><button className="min-w-0 flex-1 text-left" onClick={() => { setOpen(true); void loadThread(incoming.thread) }}><span className="block text-xs font-semibold">{incoming.thread.participant?.name || 'Someone'} {incoming.thread.kind === 'network' ? 'sent a JibuSales Network message' : 'sent a message'}</span><span className="mt-1 block truncate text-sm text-muted-foreground">{incoming.message.body || (incoming.message.imageUrl ? '📷 Photo' : '')}</span></button><button type="button" aria-label="Dismiss message popup" onClick={() => setIncoming(null)} className="rounded p-1 text-muted-foreground hover:bg-muted"><X className="size-4" /></button></div>
    </div>}

    {open && <section aria-label="Chats" className="fixed inset-0 z-[79] flex flex-col overflow-hidden bg-background sm:inset-x-auto sm:bottom-4 sm:right-4 sm:top-auto sm:h-[min(720px,calc(100dvh-2rem))] sm:w-[min(520px,calc(100vw-2rem))] sm:border sm:shadow-2xl lg:h-[min(820px,calc(100dvh-2rem))] lg:w-[min(600px,calc(100vw-2rem))]">
      {networkOpen ? <Suspense fallback={<div className="grid h-full place-items-center text-sm text-muted-foreground">Opening JibuSales Network…</div>}><JibuNetworkPage embedded onClose={() => { setNetworkOpen(false); void refreshThreads() }} /></Suspense> : <>
      <header className="flex h-16 shrink-0 items-center gap-3 border-b bg-card px-4">
        {view !== 'inbox' ? <button type="button" aria-label="Back" onClick={() => view === 'thread' || view === 'statuses' ? goInbox() : setView('statuses')} className="grid size-9 shrink-0 place-items-center rounded-full hover:bg-muted"><ArrowLeft className="size-5" /></button> : <div className="grid size-10 shrink-0 place-items-center rounded-full bg-emerald-100 text-emerald-900"><MessageCircle className="size-5" /></div>}
        {view === 'thread' && peer && <ChatAvatar name={peer.name} avatar={peer.avatar} />}
        {view === 'statuses' && <div className="grid size-10 shrink-0 place-items-center rounded-full bg-amber-100 text-amber-900"><CircleDashed className="size-5" /></div>}
        {view === 'statusComposer' && <div className="grid size-10 shrink-0 place-items-center rounded-full bg-emerald-100 text-emerald-900"><Plus className="size-5" /></div>}
        {view === 'statusViewer' && statusViewerFor && statusViewerFor !== 'mine' && <ChatAvatar name={statusViewerFor.name} avatar={statusViewerFor.avatar} />}
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-semibold">
            {view === 'thread' ? activePeerName : view === 'new' ? 'New chat' : view === 'statuses' ? 'Status updates' : view === 'statusComposer' ? 'New status' : view === 'statusViewer' ? (statusViewerFor === 'mine' ? 'My status' : statusViewerFor?.name || 'Status') : 'Chats'}
          </h2>
          <p aria-live="polite" className={cn('truncate text-xs', peerTyping ? 'font-medium text-emerald-700' : 'capitalize text-muted-foreground')}>
            {view === 'thread' ? (peerTyping ? 'Typing…' : threadKind === 'network' ? `JibuSales Network${peer?.jibuId ? ` · ${peer.jibuId}` : ''}` : (peer?.role || '').replace(/_/g, ' '))
              : view === 'new' ? 'Team and JibuSales Network'
              : view === 'statuses' ? 'Share updates with your team or network'
              : view === 'statusComposer' ? 'Visible for 24 hours'
              : view === 'statusViewer' ? 'Recent updates'
              : 'All your conversations'}
          </p>
        </div>
        {view === 'inbox' && canSend && <button type="button" aria-label="New chat" title="New chat" onClick={() => void openNewMessage()} className="grid size-10 shrink-0 place-items-center rounded-full text-emerald-800 hover:bg-emerald-50"><UsersRound className="size-5" /></button>}
        {view === 'inbox' && canView && <button type="button" aria-label="Open JibuSales Network tools" title="JibuSales Network tools" onClick={() => setNetworkOpen(true)} className="grid size-10 shrink-0 place-items-center rounded-full text-emerald-800 hover:bg-emerald-50"><Globe2 className="size-5" /></button>}
        {view === 'inbox' && <button type="button" aria-label="Status updates" title="Status updates" onClick={() => setView('statuses')} className="grid size-10 shrink-0 place-items-center rounded-full text-emerald-800 hover:bg-emerald-50"><CircleDashed className="size-5" /></button>}
        <button type="button" aria-label="Close messages" onClick={() => setOpen(false)} className="grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted"><X className="size-5" /></button>
      </header>

      {!canView ? <div className="m-auto max-w-sm px-6 text-center"><UsersRound className="mx-auto size-9 text-muted-foreground/50" /><p className="mt-3 text-sm font-semibold">Team Messaging access needed</p><p className="mt-1 text-sm text-muted-foreground">Ask your business admin to grant the “View Team Messaging” permission. Sending messages also requires “Send Team Messages”.</p></div>
      : view === 'statusComposer' ? statusComposer
      : view === 'statusViewer' ? statusViewer
      : view === 'statuses' ? <>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {statuses.mine.length > 0 && <div className="border-b px-4 py-3">
            <p className="mb-2 text-xs font-semibold text-muted-foreground">My updates</p>
            <div className="flex gap-3 overflow-x-auto pb-1">
              {statuses.mine.map((item) => (
                <button key={item.id} type="button" onClick={() => setStatusViewerFor('mine')} className="w-24 shrink-0">
                  <span className={cn('block h-32 w-full rounded-xl bg-cover bg-center shadow-sm', statusBgClass(item.background))} style={item.imageUrl ? { backgroundImage: `url(${item.imageUrl})` } : undefined} />
                  <span className="mt-1 block truncate text-[10px] text-muted-foreground">{item.audience === 'team' ? 'Team' : item.audience === 'network' ? 'Network' : 'Team + Network'}</span>
                </button>
              ))}
            </div>
          </div>}
          {statusGroups.length === 0 && statuses.mine.length === 0 && <div className="px-6 py-12 text-center"><CircleDashed className="mx-auto size-9 text-muted-foreground/50" /><p className="mt-3 text-sm font-medium">No status updates yet</p><p className="mt-1 text-xs text-muted-foreground">Share a quick update with your team or JibuSales Network contacts.</p>{canSend && <button type="button" onClick={() => setView('statusComposer')} className="mt-4 inline-flex items-center gap-2 rounded-full bg-emerald-800 px-4 py-2 text-sm font-medium text-white"><Plus className="size-4" />Create status</button>}</div>}
          {statusGroups.map((group) => (
            <button key={group.person.id} type="button" onClick={() => setStatusViewerFor({ id: group.person.id, name: group.person.name, avatar: group.person.avatar, jibuId: group.person.jibuId })} className="flex w-full items-center gap-3 border-b px-4 py-3 text-left hover:bg-muted/50">
              <ChatAvatar name={group.person.name} avatar={group.person.avatar} size="lg" ring />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{group.person.name}</p>
                <p className="truncate text-xs text-muted-foreground">{group.items.length} update{group.items.length === 1 ? '' : 's'} · {chatTime(Math.max(...group.items.map((i) => new Date(i.createdAt).getTime())) ? new Date(Math.max(...group.items.map((i) => new Date(i.createdAt).getTime()))).toISOString() : null)}</p>
              </div>
              <CircleDashed className="size-4 text-emerald-600" />
            </button>
          ))}
        </div>
      </> : view === 'thread' ? <>
        <div ref={scrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-[#efeae2] bg-[radial-gradient(circle_at_1px_1px,rgba(15,23,42,0.06)_1px,transparent_0)] [background-size:18px_18px] px-3 py-4 dark:bg-background dark:bg-none sm:px-4">
          {messages.map((message, index) => {
            const own = message.senderId === user?.id
            const senderName = own ? user?.name || 'You' : activePeerName
            const senderAvatar = own ? user?.avatar : peer?.avatar
            const status = message.readAt ? 'Read' : message.deliveredAt ? 'Delivered' : 'Sent; recipient offline'
            const StatusIcon = message.deliveredAt ? CheckCheck : Check
            const day = dayLabel(message.createdAt)
            const showDay = day && (index === 0 || dayLabel(messages[index - 1].createdAt) !== day)
            const reactionCounts = new Map<string, { count: number; mine: boolean }>()
            for (const reaction of message.reactions || []) {
              const current = reactionCounts.get(reaction.emoji) || { count: 0, mine: false }
              reactionCounts.set(reaction.emoji, { count: current.count + 1, mine: current.mine || reaction.userId === user?.id })
            }
            return <div key={message.id} className="contents">
              {showDay && <div className="flex justify-center"><span className="rounded-full bg-card/90 px-3 py-1 text-[11px] font-medium text-muted-foreground shadow-sm">{day}</span></div>}
              <div className={cn('flex w-full items-start gap-2', own ? 'justify-end' : 'justify-start')}>
              {own && <ChatAvatar name={senderName} avatar={senderAvatar} size="sm" />}
              <div className="relative w-fit min-w-0 max-w-[calc(100%_-_2.75rem)] sm:max-w-[min(82%,38rem)]">
              {activeMessageMenuId === message.id && canSend && <div role="group" aria-label="Choose a reaction" className={cn('absolute -top-11 z-20 flex items-center gap-1 rounded-full border bg-card p-1 shadow-lg', own ? 'right-0' : 'left-0')}>
                {CHAT_REACTION_EMOJIS.map((emoji) => <button key={emoji} type="button" aria-label={`React ${emoji}`} onClick={() => void reactToMessage(message, emoji)} className="grid size-8 place-items-center rounded-full text-lg hover:bg-muted">{emoji}</button>)}
              </div>}
              <div
                onContextMenu={(event) => { event.preventDefault(); setActiveMessageMenuId(message.id) }}
                onPointerDown={(event) => { if (event.button === 0) beginMessagePress(message.id) }}
                onPointerUp={endMessagePress}
                onPointerCancel={endMessagePress}
                onPointerLeave={endMessagePress}
                className={cn('select-text touch-pan-y px-3 py-2 shadow-sm ring-1 ring-black/[0.03] transition-shadow hover:shadow-md', own ? 'rounded-2xl rounded-br-sm bg-[#d9fdd3] dark:bg-emerald-950/80' : 'rounded-2xl rounded-bl-sm bg-white dark:bg-muted')}
              >
                {message.replyToMessage && <div className="mb-2 rounded-r-md border-l-[3px] border-emerald-700/60 bg-black/5 px-2 py-1 dark:border-emerald-400/70 dark:bg-white/5"><p className="text-[10px] font-semibold text-emerald-800 dark:text-emerald-300">{message.replyToMessage.senderId === user?.id ? 'You' : activePeerName}</p><p className="line-clamp-2 whitespace-pre-wrap break-words text-xs text-[#53615a] dark:text-muted-foreground">{message.replyToMessage.body}</p></div>}
                {message.imageUrl && <img src={message.imageUrl} alt="Shared image" className="mb-2 max-h-64 max-w-full rounded-lg object-contain" />}
                {message.body && <p className="whitespace-pre-wrap break-words text-sm leading-5 text-[#17211b] dark:text-foreground">{message.body}</p>}
                <div className="mt-1 flex items-center justify-end gap-1"><time className="text-[10px] tabular-nums text-[#667781] dark:text-muted-foreground">{chatTime(message.createdAt)}</time>{own && <span className={cn('inline-flex items-center', message.readAt ? 'text-sky-600' : 'text-slate-500')} title={status} aria-label={status}><StatusIcon className="size-3.5" aria-hidden="true" /></span>}</div>
              </div>
              <div className={cn('mt-1 flex flex-wrap items-center gap-1', own ? 'justify-end' : 'justify-start')}>
                {reactionCounts.size > 0 && [...reactionCounts].map(([emoji, value]) => <button key={emoji} type="button" disabled={!canSend || threadStatus !== 'accepted'} onClick={() => void reactToMessage(message, emoji)} aria-label={`${emoji}, ${value.count} reactions`} className={cn('inline-flex h-7 items-center gap-1 rounded-full border bg-card px-2 text-sm shadow-sm disabled:cursor-not-allowed disabled:opacity-60', value.mine && 'border-emerald-500 bg-emerald-50')}>{emoji}<span className="text-[11px] text-muted-foreground">{value.count}</span></button>)}
                <button type="button" disabled={!canSend || threadStatus !== 'accepted'} aria-label="Reply to message" title="Reply to message" onClick={() => prepareReply(message)} className="grid size-8 place-items-center rounded-full border bg-card text-foreground shadow-sm transition-colors hover:border-emerald-500 hover:bg-emerald-50 hover:text-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 disabled:cursor-not-allowed disabled:opacity-60 dark:hover:bg-emerald-950 dark:hover:text-emerald-200"><Reply className="size-4" /></button>
                <button type="button" disabled={!canSend || threadStatus !== 'accepted'} aria-label="React to message" title="React to message" aria-expanded={activeMessageMenuId === message.id} onClick={() => setActiveMessageMenuId((current) => current === message.id ? null : message.id)} className="grid size-8 place-items-center rounded-full border bg-card text-foreground shadow-sm transition-colors hover:border-emerald-500 hover:bg-emerald-50 hover:text-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 disabled:cursor-not-allowed disabled:opacity-60 dark:hover:bg-emerald-950 dark:hover:text-emerald-200"><Smile className="size-4" /></button>
              </div>
              </div>
              {!own && <ChatAvatar name={senderName} avatar={senderAvatar} size="sm" />}
              </div>
            </div>
          })}
        </div>
        {isPendingIncoming ? <div className="flex shrink-0 gap-2 border-t bg-card p-3"><button type="button" disabled={!canSend || sending} onClick={() => void respondToRequest(false)} className="h-10 flex-1 rounded-lg border text-sm font-medium disabled:opacity-50">Decline request</button><button type="button" disabled={!canSend || sending} onClick={() => void respondToRequest(true)} className="h-10 flex-1 rounded-lg bg-emerald-800 text-sm font-medium text-white disabled:opacity-50">Accept and reply</button></div>
        : isPendingOutgoing ? <p className="border-t bg-card px-4 py-3 text-center text-xs text-muted-foreground">Your message request was sent. You can chat after they accept it.</p>
        : canSend ? <form onSubmit={sendMessage} className="shrink-0 border-t bg-card p-3">
          {replyToMessage && <div className="mb-2 flex items-center gap-2 border-l-2 border-emerald-700 bg-muted/60 px-2 py-1.5"><div className="min-w-0 flex-1"><p className="text-[10px] font-semibold text-emerald-800">Replying to {replyToMessage.senderId === user?.id ? 'yourself' : activePeerName}</p><p className="truncate text-xs text-muted-foreground">{replyToMessage.body}</p></div><button type="button" aria-label="Cancel reply" onClick={() => setReplyToMessage(null)} className="grid size-7 place-items-center rounded-full hover:bg-muted"><X className="size-4" /></button></div>}
          {imageFile && <div className="mb-2 flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-xs"><Paperclip className="size-4" /><span className="min-w-0 flex-1 truncate">{imageFile.name}</span><button type="button" aria-label="Remove attached image" onClick={() => setImageFile(null)}><X className="size-4" /></button></div>}
          <input ref={imageInputRef} hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => chooseChatImage(event.target.files?.[0])} />
          <div className="relative flex items-end gap-2"><button type="button" aria-label="Attach image" onClick={() => imageInputRef.current?.click()} className="grid size-10 shrink-0 place-items-center rounded-full text-emerald-800 hover:bg-emerald-50"><Paperclip className="size-5" /></button><button type="button" aria-label="Choose an emoji" aria-expanded={emojiPickerOpen} onClick={() => setEmojiPickerOpen((open) => !open)} className="grid size-10 shrink-0 place-items-center rounded-full text-emerald-800 transition-colors hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-950"><Smile className="size-5" /></button>{emojiPickerOpen && <div role="group" aria-label="Choose an emoji" className="absolute bottom-12 left-0 z-30 grid w-64 grid-cols-8 gap-1 rounded-2xl border bg-card p-2 shadow-xl">{COMPOSER_EMOJIS.map((emoji) => <button key={emoji} type="button" aria-label={`Insert ${emoji} emoji`} onClick={() => insertEmoji(emoji)} className="grid size-7 place-items-center rounded-lg text-lg transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700">{emoji}</button>)}</div>}<textarea ref={composerRef} aria-label="Message" value={draft} onChange={(event) => changeDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit() } }} maxLength={4000} rows={1} placeholder="Message" className="max-h-28 min-h-10 min-w-0 flex-1 resize-y rounded-2xl border bg-background px-4 py-2.5 text-sm shadow-inner shadow-black/[0.02]" /><button type="submit" aria-label="Send message" disabled={(!draft.trim() && !imageFile) || sending} className="grid size-10 shrink-0 place-items-center rounded-full bg-gradient-to-br from-emerald-700 to-teal-800 text-white shadow-md transition-transform hover:scale-105 disabled:opacity-50"><Send className="size-4" /></button></div>
        </form> : <p className="border-t bg-card px-4 py-3 text-xs text-muted-foreground">You can read messages but do not have permission to send them.</p>}
      </> : <>
        {statusStrip}
        <div className="shrink-0 border-b p-3"><div className="relative"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><input aria-label="Search chats and contacts" value={peopleSearch} onChange={(event) => setPeopleSearch(event.target.value)} placeholder="Search chats and contacts" className="h-10 w-full rounded-full border-0 bg-muted/70 pl-10 pr-4 text-sm" /></div></div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {view === 'new' ? <>
            {requestTarget ? <div className="border-b p-4">
              <p className="text-xs font-semibold text-muted-foreground">Message request to {requestTarget.name}</p>
              <p className="text-sm font-medium">{requestTarget.jibuId}</p>
              <textarea value={requestDraft} onChange={(event) => setRequestDraft(event.target.value)} maxLength={500} rows={2} placeholder="Say hello — they must accept before you can chat" className="mt-2 w-full resize-none rounded-xl border bg-background px-3 py-2 text-sm" />
              <div className="mt-2 flex gap-2">
                <button type="button" onClick={() => setRequestTarget(null)} className="h-9 flex-1 rounded-lg border text-sm font-medium">Back</button>
                <button type="button" disabled={!requestDraft.trim() || sending} onClick={() => void sendRequest()} className="h-9 flex-1 rounded-lg bg-emerald-800 text-sm font-medium text-white disabled:opacity-50">{sending ? 'Sending…' : 'Send request'}</button>
              </div>
            </div> : <>
              <p className="px-4 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Team</p>
              {peopleLoading && <p role="status" className="px-5 py-6 text-center text-sm text-muted-foreground">Loading contacts…</p>}
              {!peopleLoading && filteredPeople.map((person) => <button key={person.id} type="button" onClick={() => void startThread(person)} className="flex w-full items-center gap-3 border-b px-4 py-3 text-left transition-colors hover:bg-emerald-50/70 dark:hover:bg-muted/60"><ChatAvatar name={person.name} avatar={person.avatar} size="lg" /><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{person.name}</p><p className="text-xs capitalize text-muted-foreground">{(person.role || '').replace(/_/g, ' ')}</p></div></button>)}
              {!peopleLoading && filteredPeople.length === 0 && <p className="px-5 py-4 text-center text-sm text-muted-foreground">{people.length ? 'No team members match your search.' : 'No other active users are available in this business.'}</p>}
              {networkEnabled && <>
                <p className="px-4 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">JibuSales Network</p>
                {filteredContacts.map((contact) => <button key={contact.id} type="button" onClick={() => startRequest({ jibuId: contact.jibuId || '', name: contact.name })} className="flex w-full items-center gap-3 border-b px-4 py-3 text-left transition-colors hover:bg-emerald-50/70 dark:hover:bg-muted/60"><ChatAvatar name={contact.name} avatar={contact.avatar} size="lg" /><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{contact.name}</p><p className="truncate text-xs text-muted-foreground">{contact.jibuId}</p></div><span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">Network</span></button>)}
                <div className="p-4">
                  <p className="mb-2 text-xs font-semibold text-muted-foreground">Message by JibuSales ID</p>
                  <JibuIdInput onPick={(jibuId, name) => { setRequestTarget({ jibuId, name }); setRequestDraft('') }} />
                </div>
              </>}
              {!networkEnabled && <p className="px-5 py-4 text-center text-xs text-muted-foreground">Enable your JibuSales Network profile from the globe button to message other businesses.</p>}
            </>}
          </> : filteredThreads.map((thread) => {
            const latest = thread.latestMessage
            const pending = thread.status === 'pending'
            return <button key={thread.id} type="button" onClick={() => void loadThread(thread)} className="flex w-full items-center gap-3 border-b px-4 py-3 text-left hover:bg-muted/50">
              <ChatAvatar name={thread.participant?.name || 'Chat'} avatar={thread.participant?.avatar} size="lg" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2"><p className="truncate text-sm font-semibold">{thread.participant?.name || 'Chat'}</p><time className={cn('shrink-0 text-[11px]', thread.unreadCount ? 'font-medium text-emerald-800' : 'text-muted-foreground')}>{chatTime(latest?.createdAt || thread.updatedAt)}</time></div>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <p className={cn('truncate text-xs', thread.unreadCount ? 'font-medium text-foreground' : 'text-muted-foreground')}>
                    {pending && <span className="mr-1 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-200">{thread.incoming ? 'Request' : 'Sent'}</span>}
                    {thread.kind === 'network' && <span className="mr-1 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">Network</span>}
                    {latest?.body || (latest?.imageUrl ? '📷 Photo' : 'Chat')}
                  </p>
                  {thread.unreadCount > 0 && <span className="grid min-w-5 place-items-center rounded-full bg-emerald-700 px-1.5 py-0.5 text-[10px] font-semibold text-white">{thread.unreadCount}</span>}
                </div>
              </div>
            </button>
          })}
          {view === 'inbox' && filteredThreads.length === 0 && !peopleSearch && <div className="px-6 py-12 text-center"><MessageCircle className="mx-auto size-9 text-muted-foreground/50" /><p className="mt-3 text-sm font-medium">No chats yet</p><p className="mt-1 text-xs text-muted-foreground">Message your team or connect on JibuSales Network — it all lives here.</p>{canSend ? <button type="button" onClick={() => void openNewMessage()} className="mt-4 inline-flex items-center gap-2 rounded-full bg-emerald-800 px-4 py-2 text-sm font-medium text-white"><Plus className="size-4" />New chat</button> : <p className="mt-2 text-xs text-muted-foreground">Ask your business admin to grant “Send Team Messages” to start chats.</p>}</div>}
          {view === 'inbox' && filteredThreads.length === 0 && Boolean(peopleSearch) && <p className="px-5 py-8 text-center text-sm text-muted-foreground">No chats match your search.</p>}
        </div>
      </>}
      {error && <div role="alert" className="shrink-0 border-t border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/60 dark:text-red-200">{error}</div>}
      </>}
    </section>}

    {launcherPosition && <button
      type="button"
      onPointerDown={onLauncherPointerDown}
      onPointerMove={onLauncherPointerMove}
      onPointerUp={onLauncherPointerUp}
      onPointerCancel={onLauncherPointerUp}
      onClick={() => {
        if (suppressLauncherClick.current) { suppressLauncherClick.current = false; return }
        setOpen((current) => !current)
        setIncoming(null)
      }}
      onKeyDown={onLauncherKeyDown}
      aria-label={`${open ? 'Close' : 'Open'} messages${unread ? `, ${unread} unread` : ''}. Drag to move; use arrow keys to reposition.`}
      title="Messages · Drag to move · Arrow keys to reposition"
      style={{ left: launcherPosition.x, top: launcherPosition.y, touchAction: 'none' }}
      className="fixed z-[78] grid size-12 place-items-center rounded-full bg-emerald-800 text-white shadow-lg transition-colors hover:bg-emerald-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 focus-visible:ring-offset-2"
    >
      {(incoming || unread > 0) && <span aria-hidden="true" className="absolute inset-0 rounded-full bg-emerald-600/60 animate-ping" />}
      <MessageCircle className="relative size-5" />
      {unread > 0 && <span className="absolute -right-1 -top-1 z-10 grid min-w-5 place-items-center rounded-full bg-red-600 px-1 text-[10px] font-semibold leading-5 text-white">{unread > 99 ? '99+' : unread}</span>}
    </button>}
  </>, document.body)
}

function JibuIdInput({ onPick }: { onPick: (jibuId: string, name: string) => void }) {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [person, setPerson] = useState<{ name: string; jibuId: string } | null>(null)
  async function lookup() {
    const id = value.trim()
    if (!id) return
    setBusy(true)
    setError('')
    setPerson(null)
    try {
      const result = await networkApi<{ person: { name: string; jibuId?: string } | null }>(`/lookup?id=${encodeURIComponent(id)}`)
      if (!result.person) {
        setError('No JibuSales member found with that ID.')
        return
      }
      setPerson({ name: result.person.name, jibuId: result.person.jibuId || id })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Lookup failed.')
    } finally {
      setBusy(false)
    }
  }
  if (person) {
    return <button type="button" onClick={() => onPick(person.jibuId, person.name)} className="flex w-full items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-left text-sm dark:border-emerald-800 dark:bg-emerald-950/40">
      <UserRound className="size-4 shrink-0 text-emerald-700" />
      <span className="min-w-0 flex-1 truncate"><span className="font-medium">{person.name}</span> <span className="text-xs text-muted-foreground">{person.jibuId}</span></span>
      <span className="text-xs font-semibold text-emerald-700">Message</span>
    </button>
  }
  return <div className="w-full">
    <div className="flex gap-2">
      <input aria-label="JibuSales ID" value={value} onChange={(event) => setValue(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void lookup() } }} placeholder="Enter JibuSales ID" className="h-9 min-w-0 flex-1 rounded-full border bg-background px-3 text-sm" />
      <button type="button" disabled={busy || !value.trim()} onClick={() => void lookup()} className="h-9 shrink-0 rounded-full bg-emerald-800 px-3 text-xs font-semibold text-white disabled:opacity-50">{busy ? '…' : 'Find'}</button>
    </div>
    {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
  </div>
}
