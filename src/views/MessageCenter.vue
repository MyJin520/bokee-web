<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { getConversationInfo, getMessages, recallMessage, sendMessage } from '@/api/im'
import { uploadFiles } from '@/api/file'
import { ApiError } from '@/api/request'
import { useImStore } from '@/stores/im'
import { useUserStore } from '@/stores/user'
import { useUiStore } from '@/stores/ui'
import type {
  IMConversation,
  IMMessage,
  IMNewMessagePayload,
  IMRecallPayload,
  IMWsEvent,
} from '@/types/im'
import { IM_CODE_QUOTA_EXCEEDED } from '@/types/im'
import {
  canRecallMessage,
  formatMessageTime,
  formatDayLabel,
  isDifferentDay,
  messageBriefPreview,
  splitLinkSegments,
} from '@/utils/im'
import { initialOf } from '@/utils/format'
import ImConversationItem from '@/components/ImConversationItem.vue'

const route = useRoute()
const router = useRouter()
const userStore = useUserStore()
const ui = useUiStore()
const im = useImStore()

/** 消息气泡：id 为 0 表示本地待发送（乐观渲染） */
interface ChatMessage extends IMMessage {
  pending?: boolean
}

const PAGE_SIZE = 30
const NEAR_BOTTOM = 80
/** 允许发送的图片 MIME 类型 */
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']

const activeId = ref<number | null>(null)
const messages = ref<ChatMessage[]>([])
const hasMore = ref(false)
const olderCursor = ref(0)
const loadingLatest = ref(false)
const loadingOlder = ref(false)
const chatError = ref('')
const draft = ref('')
const sending = ref(false)
/** 输入框暂存的待发送图片（已上传的地址），与文字一起发送 */
const draftImages = ref<string[]>([])
const uploadingImages = ref(false)
/** 单次发送最多携带的图片数，与评论区上限保持一致 */
const MAX_DRAFT_IMAGES = 9
const creating = ref(false)
const loadingList = ref(false)
const listError = ref('')
const scrollEl = ref<HTMLElement | null>(null)
const inputEl = ref<HTMLTextAreaElement | null>(null)
const imageInputEl = ref<HTMLInputElement | null>(null)
const atBottom = ref(true)
const showJump = ref(false)
/** 当前被引用的待回复消息 */
const replyingTo = ref<ChatMessage | null>(null)
/** 当前悬停操作条的消息标识（待发送气泡用 clientMsgId） */
const hoveredKey = ref<string | null>(null)
/** 加载失败的图片地址，用于渲染兜底占位 */
const brokenImages = ref<Set<string>>(new Set())

function markImageBroken(url: string) {
  if (!url || brokenImages.value.has(url)) return
  brokenImages.value = new Set(brokenImages.value).add(url)
}

/** 已提交给后端的最大已读消息 ID，避免重复请求 */
let lastMarkedId = 0
let unsubscribe: (() => void) | null = null

const myId = computed(() => userStore.userInfo?.id ?? 0)
const myName = computed(() => userStore.userInfo?.name ?? '我')
const myAvatar = computed(() => userStore.userInfo?.avatar ?? '')
const activeConv = computed(
  () => im.conversations.find((item) => item.id === activeId.value) ?? null,
)
const canLoadMore = computed(() => im.conversations.length < im.total)
/** 后端 total 只统计有消息的会话，刚建好还没发消息的新会话只存在于本地列表 */
const conversationCount = computed(() => Math.max(im.total, im.conversations.length))
const draftLength = computed(() => [...draft.value].length)
const canSubmit = computed(
  () =>
    (!!draft.value.trim() || draftImages.value.length > 0) &&
    !sending.value &&
    !uploadingImages.value &&
    !!activeConv.value?.canSend,
)
const peerReadId = computed(() => (activeId.value ? (im.peerReadCursors[activeId.value] ?? 0) : 0))
const lockHint = computed(() => {
  // quotaRemaining 为 -1 表示当前用户不受额度限制（例如被发起方回复的陌生会话）
  const quota = activeConv.value?.quotaRemaining ?? -1
  if (quota < 0) return '陌生会话 · 你可以自由回复'
  if (quota > 0) return `陌生会话 · 对方回复前还可发送 ${quota} 条`
  return '对方回复前最多发送 3 条，请等待对方回复后再继续'
})

/** 引用块显示的发送者昵称：引用我方消息显示我方昵称，引用对方显示对方昵称 */
function replySenderName(msg: ChatMessage): string {
  return msg.replyToSenderId === myId.value ? myName.value : (activeConv.value?.peer.name ?? '对方')
}

/** 文本消息按链接拆分为渲染片段 */
function linkSegments(msg: ChatMessage) {
  return splitLinkSegments(msg.content)
}

/** 消息是否可撤回：本人发送、未落库失败、未撤回且仍在时间窗口内 */
function canRecall(msg: ChatMessage): boolean {
  return (
    msg.id > 0 &&
    msg.senderId === myId.value &&
    !msg.recalled &&
    canRecallMessage(msg.createdAt, im.recallWindowMin)
  )
}

/** 消息行的唯一标识，用于悬停操作条高亮 */
function messageKey(msg: ChatMessage): string {
  return msg.id > 0 ? `id:${msg.id}` : `client:${msg.clientMsgId}`
}

/** 原消息自身摘要（回复栏预览待引用的消息）：图片显示占位 */
function quotePreview(msg: ChatMessage): string {
  if (msg.msgType === 'image') return '[图片]'
  return msg.content || ''
}

/** 已发送消息的引用快照摘要：读取被引用快照字段，图片显示占位，不取本条正文 */
function replyPreview(msg: ChatMessage): string {
  if (msg.replyToMsgType === 'image') return '[图片]'
  return msg.replyToContent || ''
}

/**
 * 引用块状态：被引用消息已撤回时不再展示旧快照。
 * 优先以后端持久化标记为准；同一页面内原消息刚撤回、标记尚未回写时，按本地列表兜底判断。
 */
function quoteState(msg: ChatMessage): 'normal' | 'recalled' {
  if (msg.replyRecalled) return 'recalled'
  const quoted = messages.value.find((item) => item.id === msg.replyToId)
  if (quoted?.recalled) return 'recalled'
  return 'normal'
}

/* ============ 滚动 ============ */

function scrollToBottom(behavior: ScrollBehavior = 'auto') {
  nextTick(() => {
    const el = scrollEl.value
    if (!el) return
    el.scrollTo({ top: el.scrollHeight, behavior })
    atBottom.value = true
    showJump.value = false
  })
}

function onScroll() {
  const el = scrollEl.value
  if (!el) return
  const distance = el.scrollHeight - el.scrollTop - el.clientHeight
  atBottom.value = distance < NEAR_BOTTOM
  showJump.value = distance > 240
}

/* ============ 消息合并 ============ */

function maxMessageId(): number {
  return messages.value.reduce((max, msg) => (msg.id > max ? msg.id : max), 0)
}

function mergeMessages(groups: ChatMessage[][]): ChatMessage[] {
  const seenIds = new Set<number>()
  const seenClients = new Set<string>()
  const ordered: ChatMessage[] = []
  const pending: ChatMessage[] = []

  for (const group of groups) {
    for (const msg of group) {
      if (msg.id > 0) {
        if (seenIds.has(msg.id)) continue
        seenIds.add(msg.id)
        ordered.push(msg)
      } else {
        if (msg.clientMsgId && seenClients.has(msg.clientMsgId)) continue
        if (msg.clientMsgId) seenClients.add(msg.clientMsgId)
        pending.push(msg)
      }
    }
  }

  ordered.sort((a, b) => a.id - b.id)
  return [...ordered, ...pending]
}

/** 插入一条消息：按 id 去重，并用真实消息替换同 clientMsgId 的待发送气泡 */
function appendMessage(message: IMMessage) {
  const list = messages.value
  const pendingIndex = message.clientMsgId
    ? list.findIndex((item) => item.id === 0 && item.clientMsgId === message.clientMsgId)
    : -1

  if (message.id > 0) {
    // WS 先到、HTTP 后到时会出现同 ID 消息，此时顺手清掉残留的待发送气泡
    if (list.some((item) => item.id === message.id)) {
      if (pendingIndex >= 0) list.splice(pendingIndex, 1)
      return
    }
    const target: ChatMessage = { ...message }
    if (pendingIndex >= 0) {
      list[pendingIndex] = target
      return
    }
    const index = list.findIndex((item) => item.id === 0 || item.id > message.id)
    if (index === -1) list.push(target)
    else list.splice(index, 0, target)
    return
  }

  if (pendingIndex >= 0) {
    list[pendingIndex] = { ...message }
    return
  }
  list.push({ ...message })
}

/* ============ 会话打开 ============ */

async function syncQuery(id: number) {
  if (String(route.query.id ?? '') === String(id) && !route.query.target) return
  await router.replace({ name: 'messages', query: { id: String(id) } })
}

async function clearQuery() {
  if (route.query.id || route.query.target) {
    await router.replace({ name: 'messages' })
  }
}

async function refreshConversationInfo(id: number) {
  try {
    im.upsertConversation(await getConversationInfo(id))
  } catch {
    // 详情只用于校准状态，失败不打断聊天
  }
}

async function markReadNow() {
  const conv = activeConv.value
  if (!conv) return
  if (document.visibilityState !== 'visible') return
  const lastId = maxMessageId()
  if (lastId === 0) {
    if (conv.unread > 0) await im.markConversationRead(conv.id, 0)
    return
  }
  if (lastId <= lastMarkedId && conv.unread === 0) return
  const readId = await im.markConversationRead(conv.id, lastId)
  // 只有服务端确认后才推进本地游标，失败时下次事件会重试
  if (readId > 0) lastMarkedId = Math.max(lastMarkedId, readId)
}

async function loadLatest() {
  const conv = activeConv.value
  if (!conv) return
  loadingLatest.value = true
  chatError.value = ''
  messages.value = []
  hasMore.value = false
  olderCursor.value = 0
  lastMarkedId = 0
  try {
    const res = await getMessages({ conversationId: conv.id, lastId: 0, pageSize: PAGE_SIZE })
    // 接口倒序返回，前端统一按时间正序渲染
    messages.value = [...res.list].reverse().map((item) => ({ ...item }))
    hasMore.value = res.hasMore
    olderCursor.value = res.nextCursor
  } catch (error: unknown) {
    chatError.value = error instanceof Error ? error.message : '消息加载失败，请稍后重试'
  } finally {
    loadingLatest.value = false
  }
}

async function loadOlder() {
  const conv = activeConv.value
  if (!conv || !hasMore.value || loadingOlder.value || !olderCursor.value) return
  loadingOlder.value = true
  const el = scrollEl.value
  const prevHeight = el?.scrollHeight ?? 0
  const prevTop = el?.scrollTop ?? 0
  try {
    const res = await getMessages({
      conversationId: conv.id,
      lastId: olderCursor.value,
      pageSize: PAGE_SIZE,
    })
    const older = [...res.list].reverse()
    messages.value = mergeMessages([older, messages.value])
    hasMore.value = res.hasMore
    olderCursor.value = res.nextCursor
    // 保持视觉位置：补上新增内容的高度差
    await nextTick()
    if (el) el.scrollTop = prevTop + (el.scrollHeight - prevHeight)
  } catch (error: unknown) {
    ui.toastError(error instanceof Error ? error.message : '更早的消息加载失败')
  } finally {
    loadingOlder.value = false
  }
}

async function selectConversation(conv: IMConversation | null | undefined, syncRoute = true) {
  if (!conv) return
  if (activeId.value === conv.id) {
    if (syncRoute) await syncQuery(conv.id)
    return
  }
  activeId.value = conv.id
  im.setActiveConversation(conv.id)
  replyingTo.value = null
  if (syncRoute) await syncQuery(conv.id)
  await loadLatest()
  await markReadNow()
  scrollToBottom()
  void refreshConversationInfo(conv.id)
}

async function openById(id: number, syncRoute = true) {
  if (!id) return
  if (id === activeId.value) {
    if (syncRoute) await syncQuery(id)
    return
  }
  let conv = im.conversations.find((item) => item.id === id)
  if (!conv) {
    try {
      conv = await getConversationInfo(id)
      im.upsertConversation(conv)
    } catch (error: unknown) {
      ui.toastError(error instanceof Error ? error.message : '会话不存在或无权访问')
      await clearQuery()
      return
    }
  }
  await selectConversation(conv, syncRoute)
}

/** 从作者主页「私信 TA」进入：先创建会话，再打开 */
async function startWithTarget(targetId: number) {
  if (!targetId || creating.value) return
  if (targetId === myId.value) {
    ui.toastError('不能给自己发私信')
    await clearQuery()
    return
  }
  creating.value = true
  try {
    const conv = await im.openConversationByTarget(targetId)
    await selectConversation(conv)
  } catch (error: unknown) {
    ui.toastError(error instanceof Error ? error.message : '无法发起私信，请稍后重试')
    await clearQuery()
  } finally {
    creating.value = false
  }
}

function closeChat() {
  activeId.value = null
  im.setActiveConversation(null)
  messages.value = []
  replyingTo.value = null
  lastMarkedId = 0
  void clearQuery()
}

/* ============ 会话列表 ============ */

async function reloadConversations() {
  loadingList.value = true
  listError.value = ''
  try {
    await im.refreshFirstPage()
  } catch (error: unknown) {
    listError.value = error instanceof Error ? error.message : '会话加载失败，请稍后重试'
  } finally {
    loadingList.value = false
  }
}

async function loadMoreConversations() {
  if (loadingList.value) return
  loadingList.value = true
  try {
    await im.loadMoreConversations()
  } catch (error: unknown) {
    ui.toastError(error instanceof Error ? error.message : '更多会话加载失败')
  } finally {
    loadingList.value = false
  }
}

/* ============ 发送 ============ */

function createClientMsgId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/** 组装引用快照（乐观气泡使用；服务端返回后以库中快照为准） */
function quoteSnapshot(): Pick<
  ChatMessage,
  'replyToId' | 'replyToSenderId' | 'replyToMsgType' | 'replyToContent'
> {
  const quoted = replyingTo.value
  if (!quoted) {
    return { replyToId: 0, replyToSenderId: 0, replyToMsgType: '', replyToContent: '' }
  }
  return {
    replyToId: quoted.id,
    replyToSenderId: quoted.senderId,
    replyToMsgType: quoted.msgType,
    replyToContent: messageBriefPreview(quoted),
  }
}

/** 统一投递一条消息：乐观渲染 → 调用接口 → 用真实消息替换气泡；失败移除气泡并抛出 */
async function dispatchMessage(
  conv: IMConversation,
  msgType: 'text' | 'image',
  content: string,
  quote: ReturnType<typeof quoteSnapshot>,
) {
  const clientMsgId = createClientMsgId()
  const optimistic: ChatMessage = {
    id: 0,
    conversationId: conv.id,
    senderId: myId.value,
    receiverId: conv.peer.id,
    msgType,
    content,
    clientMsgId,
    ...quote,
    replyRecalled: false,
    recalled: false,
    createdAt: new Date().toISOString(),
    pending: true,
  }
  messages.value.push(optimistic)
  scrollToBottom()
  try {
    const result = await sendMessage({
      targetId: conv.peer.id,
      content,
      clientMsgId,
      msgType,
      replyToId: quote.replyToId,
    })
    appendMessage(result)
    im.applySendResult(result)
    if (result.unlocked) ui.toast('会话已解锁，可以自由沟通')
  } catch (error) {
    messages.value = messages.value.filter(
      (item) => !(item.id === 0 && item.clientMsgId === clientMsgId),
    )
    throw error
  }
}

/** 发送：文字（如有）在前、图片逐条在后，一次动作全部发出 */
async function send() {
  const conv = activeConv.value
  if (!conv || sending.value || uploadingImages.value) return
  const text = draft.value.trim()
  const images = [...draftImages.value]
  if (!text && !images.length) return
  if (!conv.canSend) {
    ui.toastError(lockHint.value)
    return
  }
  if ([...text].length > im.maxContentLength) {
    ui.toastError(`消息内容不能超过 ${im.maxContentLength} 个字符`)
    return
  }

  sending.value = true
  // 引用快照只挂在本次发送的第一条消息上
  const quote = quoteSnapshot()
  const noQuote = { replyToId: 0, replyToSenderId: 0, replyToMsgType: '', replyToContent: '' }
  let first = true
  const unsentImages: string[] = []
  let textSent = false
  let lastError: unknown = null

  try {
    if (text) {
      try {
        await dispatchMessage(conv, 'text', text, quote)
        first = false
        textSent = true
      } catch (error) {
        lastError = error
      }
    }
    for (const url of images) {
      // 首条失败（如陌生会话额度耗尽）后停止发送，未发送的图片留在输入框等待重试
      if (lastError) {
        unsentImages.push(url)
        continue
      }
      try {
        await dispatchMessage(conv, 'image', url, first ? quote : noQuote)
        first = false
      } catch (error) {
        lastError = error
        unsentImages.push(url)
      }
    }
  } finally {
    if (textSent) draft.value = ''
    draftImages.value = unsentImages
    if (!first) replyingTo.value = null
    if (lastError) {
      const code = lastError instanceof ApiError ? lastError.code : 0
      if (code === IM_CODE_QUOTA_EXCEEDED) {
        im.markQuotaExceeded(conv.id)
      }
      ui.toastError(lastError instanceof Error ? lastError.message : '消息发送失败，请稍后重试')
    }
    scrollToBottom()
    sending.value = false
    inputEl.value?.focus()
  }
}

function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
  event.preventDefault()
  void send()
}

/* ============ 引用 ============ */

function startReply(msg: ChatMessage) {
  if (msg.recalled || msg.id === 0) return
  replyingTo.value = msg
  inputEl.value?.focus()
}

function cancelReply() {
  replyingTo.value = null
}

/** 点击引用块定位到被引用消息 */
function locateReply(msg: ChatMessage) {
  if (!msg.replyToId) return
  const el = scrollEl.value?.querySelector(`[data-message-id="${msg.replyToId}"]`)
  el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
}

/* ============ 图片 ============ */

function pickImage() {
  if (draftImages.value.length >= MAX_DRAFT_IMAGES) {
    ui.toast(`一次最多发送 ${MAX_DRAFT_IMAGES} 张图片`)
    return
  }
  imageInputEl.value?.click()
}

/** 从 DataTransfer（粘贴 / 拖拽）中提取图片文件 */
function extractImageFiles(dataTransfer: DataTransfer | null): File[] {
  return Array.from(dataTransfer?.items ?? [])
    .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
    .map((item) => item.getAsFile())
    .filter((file): file is File => file !== null)
}

/** 校验并上传图片文件，成功后暂存到输入框，随文字一起发送（选图、粘贴、拖拽共用） */
async function stageImageFiles(files: File[]) {
  const conv = activeConv.value
  if (!files.length || !conv) return
  if (!conv.canSend) {
    ui.toastError(lockHint.value)
    return
  }
  const remaining = MAX_DRAFT_IMAGES - draftImages.value.length
  if (remaining <= 0) {
    ui.toast(`一次最多发送 ${MAX_DRAFT_IMAGES} 张图片`)
    return
  }
  if (files.length > remaining) {
    ui.toast(`一次最多发送 ${MAX_DRAFT_IMAGES} 张图片，已只保留前 ${remaining} 张`)
  }
  const selected = files.slice(0, remaining)
  for (const file of selected) {
    if (!IMAGE_TYPES.includes(file.type)) {
      ui.toastError('仅支持发送 JPG / PNG / GIF / WebP 图片')
      return
    }
    if (file.size > 32 << 20) {
      ui.toastError('图片大小不能超过 32MB')
      return
    }
  }

  uploadingImages.value = true
  try {
    const uploaded = await uploadFiles(selected)
    const urls = uploaded.map((item) => item.url).filter((url) => Boolean(url))
    if (!urls.length) {
      ui.toastError('图片上传失败，请稍后重试')
      return
    }
    draftImages.value = [...draftImages.value, ...urls].slice(0, MAX_DRAFT_IMAGES)
  } catch (error: unknown) {
    ui.toastError(error instanceof Error ? error.message : '图片上传失败')
  } finally {
    uploadingImages.value = false
  }
}

async function onImagePicked(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  await stageImageFiles(files)
}

/** 粘贴：剪贴板里有图片时暂存到输入框，纯文本粘贴不拦截 */
function onPaste(event: ClipboardEvent) {
  const files = extractImageFiles(event.clipboardData)
  if (!files.length) return
  event.preventDefault()
  void stageImageFiles(files)
}

/** 移除暂存图片 */
function removeDraftImage(index: number) {
  draftImages.value = draftImages.value.filter((_, i) => i !== index)
}

/* ============ 拖拽添加图片（与评论区的拖拽上传体验一致） ============ */

/** 拖拽进入的层级计数，避免子元素 dragenter/dragleave 造成遮罩闪烁 */
let dragDepth = 0
const dragging = ref(false)

function onDragEnter(event: DragEvent) {
  if (!event.dataTransfer?.types.includes('Files')) return
  dragDepth += 1
  dragging.value = true
}

function onDragOver(event: DragEvent) {
  if (!event.dataTransfer?.types.includes('Files')) return
  event.dataTransfer.dropEffect = 'copy'
}

function onDragLeave() {
  dragDepth = Math.max(0, dragDepth - 1)
  if (dragDepth === 0) dragging.value = false
}

function onDrop(event: DragEvent) {
  dragDepth = 0
  dragging.value = false
  const files = extractImageFiles(event.dataTransfer)
  if (!files.length) {
    const dropped = Array.from(event.dataTransfer?.files ?? [])
    if (dropped.length) ui.toastError('仅支持拖入图片文件')
    return
  }
  void stageImageFiles(files)
}

/* ============ 撤回 ============ */

/** 本地把消息标记为撤回（WS 事件与接口成功回调共用） */
function applyRecalled(messageId: number) {
  const target = messages.value.find((item) => item.id === messageId)
  if (!target) return
  target.recalled = true
  target.content = ''
  target.replyToId = 0
  target.replyToSenderId = 0
  target.replyToMsgType = ''
  target.replyToContent = ''
  if (replyingTo.value?.id === messageId) replyingTo.value = null
  // 本地实时兜底：引用了该消息的其他消息同步标记引用快照失效
  messages.value.forEach((item) => {
    if (item.replyToId === messageId && !item.recalled) {
      item.replyRecalled = true
      item.replyToContent = ''
      item.replyToMsgType = ''
    }
  })
}

async function onRecall(msg: ChatMessage) {
  if (!canRecall(msg)) return
  try {
    await recallMessage(msg.id)
    applyRecalled(msg.id)
  } catch (error: unknown) {
    ui.toastError(error instanceof Error ? error.message : '消息撤回失败，请稍后重试')
  }
}

/* ============ 实时事件 ============ */

function onEvent(event: IMWsEvent) {
  if (event.type === 'message.recalled') {
    const payload = event.data as unknown as IMRecallPayload
    if (!activeId.value || payload.conversationId !== activeId.value) return
    applyRecalled(payload.messageId)
    return
  }
  if (event.type !== 'message.new') return
  const payload = event.data as IMNewMessagePayload
  if (!activeId.value || payload.conversationId !== activeId.value) return

  const fromPeer = payload.senderId !== myId.value
  appendMessage(payload as unknown as IMMessage)

  if (fromPeer) {
    void markReadNow()
    if (atBottom.value) scrollToBottom('smooth')
    else showJump.value = true
    return
  }
  if (atBottom.value) scrollToBottom()
}

/* ============ 日期分隔 ============ */

function showDay(index: number): boolean {
  const current = messages.value[index]
  if (!current) return false
  if (index === 0) return true
  return isDifferentDay(messages.value[index - 1]?.createdAt, current.createdAt)
}

function dayLabel(index: number): string {
  return formatDayLabel(messages.value[index]?.createdAt)
}

/* ============ 生命周期 ============ */

function onVisibilityChange() {
  if (document.visibilityState !== 'visible') return
  if (!activeConv.value) return
  void markReadNow()
  void im.loadUnread().catch(() => {})
}

async function openFromRoute() {
  const target = Number(route.query.target || 0)
  if (target) {
    await startWithTarget(target)
    return
  }
  const convId = Number(route.query.id || 0)
  if (convId) {
    await openById(convId, false)
    return
  }
  // 桌面端默认选中最近的会话，移动端停留在列表
  const wide = !window.matchMedia('(max-width: 880px)').matches
  if (wide && im.conversations.length) {
    await selectConversation(im.conversations[0], false)
  }
}

onMounted(async () => {
  // 页面直接刷新进入时，等待根组件恢复登录态
  if (!userStore.userInfo && userStore.isLoggedIn) await userStore.restoreSession()
  unsubscribe = im.subscribe(onEvent)
  document.addEventListener('visibilitychange', onVisibilityChange)
  await im.start()
  await openFromRoute()
})

onBeforeUnmount(() => {
  unsubscribe?.()
  unsubscribe = null
  document.removeEventListener('visibilitychange', onVisibilityChange)
  im.setActiveConversation(null)
})

watch(
  () => route.query.id,
  (value) => {
    const id = Number(value || 0)
    if (id && id !== activeId.value) void openById(id, false)
  },
)

watch(
  () => route.query.target,
  (value) => {
    const target = Number(value || 0)
    if (target) void startWithTarget(target)
  },
)
</script>

<template>
  <div :class="['messages-page', { 'chat-open': !!activeConv }]">
    <header class="page-header">
      <div>
        <span class="eyebrow">Direct messages</span>
        <h1>私信</h1>
        <p>给喜欢的作者递张小纸条。陌生会话发起方最多 3 条，对方回复后自动解锁。</p>
      </div>
      <router-link class="btn btn-outline btn-sm" :to="{ name: 'authors' }">发现作者 →</router-link>
    </header>

    <section :class="['im-shell', { 'chat-open': !!activeConv }]">
      <aside class="conv-pane">
        <div class="pane-head">
          <span class="pane-title">会话</span>
          <span class="pane-count">{{ conversationCount }}</span>
          <span class="pane-state" :class="{ offline: !im.connected }">
            {{ im.connected ? '实时' : '重连中' }}
          </span>
          <button
            class="pane-refresh"
            type="button"
            title="刷新会话"
            :disabled="loadingList"
            @click="reloadConversations"
          >
            ⟳
          </button>
        </div>

        <div v-if="loadingList && !im.conversations.length" class="pane-state-block">
          <div class="spinner"></div>
          <p>正在读取会话…</p>
        </div>
        <div v-else-if="listError" class="pane-state-block">
          <p>{{ listError }}</p>
          <button class="text-button" type="button" @click="reloadConversations">重新加载 →</button>
        </div>
        <div v-else-if="!im.conversations.length" class="pane-state-block empty">
          <p class="pane-empty-title">还没有会话</p>
          <p>去作者主页点「私信」，第一条对话就从这里开始。</p>
          <router-link class="text-button" :to="{ name: 'authors' }">去发现作者 →</router-link>
        </div>
        <div v-else class="conv-list">
          <ImConversationItem
            v-for="conv in im.conversations"
            :key="conv.id"
            :conversation="conv"
            :active="conv.id === activeId"
            :my-id="myId"
            @select="selectConversation"
          />
          <button
            v-if="canLoadMore"
            class="load-more"
            type="button"
            :disabled="loadingList"
            @click="loadMoreConversations"
          >
            {{ loadingList ? '加载中…' : '加载更多会话' }}
          </button>
        </div>
      </aside>

      <section class="chat-pane">
        <div v-if="!activeConv" class="chat-empty">
          <span class="chat-empty-mark">
            <i class="far fa-comment-dots"></i>
          </span>
          <p class="chat-empty-title">选一段对话，或者去作者主页发起私信</p>
          <p class="chat-empty-hint">
            支持文本、图片与引用回复；陌生会话在对方回复前最多发送 3 条，互相关注则直接解锁。
          </p>
        </div>

        <template v-else>
          <header class="chat-head">
            <button class="chat-back" type="button" aria-label="返回会话列表" @click="closeChat">
              ←
            </button>
            <span class="chat-avatar">
              <img
                v-if="activeConv.peer.avatar"
                :src="activeConv.peer.avatar"
                :alt="activeConv.peer.name"
              />
              <template v-else>{{ initialOf(activeConv.peer.name) }}</template>
            </span>
            <div class="chat-peer">
              <span class="chat-name">{{ activeConv.peer.name }}</span>
              <span class="chat-status" :class="{ stranger: activeConv.status === 'stranger' }">
                <template v-if="activeConv.status === 'stranger'">{{ lockHint }}</template>
                <template v-else>已解锁 · 可自由沟通</template>
                <span v-if="!im.connected" class="chat-offline"> · 实时连接重连中</span>
              </span>
            </div>
            <router-link
              class="chat-profile"
              :to="{ name: 'user-profile', params: { id: activeConv.peer.id } }"
            >
              主页
            </router-link>
          </header>

          <div ref="scrollEl" class="chat-body" @scroll="onScroll">
            <div v-if="loadingLatest" class="chat-state">
              <div class="spinner"></div>
              <p>正在读取消息…</p>
            </div>
            <div v-else-if="chatError" class="chat-state">
              <p>{{ chatError }}</p>
              <button class="text-button" type="button" @click="loadLatest">重新加载 →</button>
            </div>
            <template v-else>
              <div v-if="hasMore" class="load-older">
                <button type="button" :disabled="loadingOlder" @click="loadOlder">
                  {{ loadingOlder ? '加载中…' : '查看更早的消息' }}
                </button>
              </div>

              <template v-for="(msg, index) in messages" :key="msg.id || msg.clientMsgId">
                <div v-if="showDay(index)" class="day-divider">
                  <span>{{ dayLabel(index) }}</span>
                </div>

                <div v-if="msg.recalled" class="recalled-row">
                  <span class="recalled-note">
                    {{ msg.senderId === myId ? '你撤回了一条消息' : '对方撤回了一条消息' }}
                  </span>
                </div>

                <div
                  v-else
                  :class="['msg-row', { mine: msg.senderId === myId }]"
                  :data-message-id="msg.id || undefined"
                  @mouseenter="hoveredKey = messageKey(msg)"
                  @mouseleave="hoveredKey = null"
                >
                  <span v-if="msg.senderId !== myId" class="msg-avatar">
                    <img
                      v-if="activeConv.peer.avatar"
                      :src="activeConv.peer.avatar"
                      :alt="activeConv.peer.name"
                    />
                    <template v-else>{{ initialOf(activeConv.peer.name) }}</template>
                  </span>
                  <div class="msg-body">
                    <div class="bubble-card">
                      <button
                        v-if="msg.replyToId"
                        type="button"
                        class="bubble-quote"
                        :class="{ 'quote-disabled': quoteState(msg) === 'recalled' }"
                        @click="quoteState(msg) === 'normal' && locateReply(msg)"
                      >
                        <span class="quote-name">{{ replySenderName(msg) }}:</span>
                        <span
                          v-if="quoteState(msg) === 'recalled'"
                          class="quote-text quote-recalled"
                        >
                          引用内容已撤回
                        </span>
                        <span v-else class="quote-text">{{ replyPreview(msg) }}</span>
                      </button>

                      <a
                        v-if="msg.msgType === 'image' && !brokenImages.has(msg.content)"
                        class="bubble-image"
                        :href="msg.content"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <img
                          :src="msg.content"
                          alt="图片消息"
                          loading="lazy"
                          @error="markImageBroken(msg.content)"
                        />
                      </a>
                      <span v-else-if="msg.msgType === 'image'" class="bubble-image-broken">
                        图片无法加载
                      </span>
                      <p v-else class="bubble-content">
                        <template v-for="(seg, segIndex) in linkSegments(msg)" :key="segIndex">
                          <a
                            v-if="seg.kind === 'link'"
                            class="msg-link"
                            :href="seg.url"
                            target="_blank"
                            rel="noopener noreferrer"
                            >{{ seg.text }}</a
                          >
                          <span v-else>{{ seg.text }}</span>
                        </template>
                      </p>
                    </div>

                    <p class="msg-meta">
                      <span>{{ formatMessageTime(msg.createdAt) }}</span>
                      <span v-if="msg.pending" class="meta-note">发送中…</span>
                      <span
                        v-else-if="msg.id > 0 && msg.senderId === myId && peerReadId >= msg.id"
                        class="meta-note"
                      >
                        已读
                      </span>
                    </p>
                  </div>
                  <span v-if="msg.senderId === myId" class="msg-avatar mine-avatar">
                    <img v-if="myAvatar" :src="myAvatar" :alt="myName" />
                    <template v-else>{{ initialOf(myName) }}</template>
                  </span>
                  <div class="msg-actions" :class="{ show: hoveredKey === messageKey(msg) }">
                    <button
                      v-if="msg.id > 0 && !msg.recalled"
                      type="button"
                      class="action-btn"
                      @click="startReply(msg)"
                    >
                      引用
                    </button>
                    <button
                      v-if="canRecall(msg)"
                      type="button"
                      class="action-btn"
                      @click="onRecall(msg)"
                    >
                      撤回
                    </button>
                  </div>
                </div>
              </template>

              <div v-if="!messages.length" class="chat-state">
                <p>还没有消息，先说句你好吧。</p>
              </div>
            </template>
          </div>

          <div class="chat-jump">
            <button
              v-if="showJump"
              class="jump-btn"
              type="button"
              @click="scrollToBottom('smooth')"
            >
              ↓ 回到最新
            </button>
          </div>

          <footer class="composer">
            <div v-if="!activeConv.canSend" class="composer-lock">
              {{ lockHint }}
            </div>

            <div v-if="replyingTo" class="reply-bar">
              <div class="reply-bar-main">
                <span class="reply-bar-label">
                  回复 {{ replyingTo.senderId === myId ? myName : activeConv.peer.name }}
                </span>
                <span class="reply-bar-text">{{ quotePreview(replyingTo) }}</span>
              </div>
              <button
                type="button"
                class="reply-bar-close"
                aria-label="取消引用"
                @click="cancelReply"
              >
                ×
              </button>
            </div>

            <div
              class="composer-box"
              :class="{ dragging }"
              @dragenter.prevent="onDragEnter"
              @dragover.prevent="onDragOver"
              @dragleave.prevent="onDragLeave"
              @drop.prevent="onDrop"
            >
              <div v-if="dragging" class="drop-mask">松开鼠标，添加图片</div>

              <div v-if="draftImages.length || uploadingImages" class="image-preview">
                <div v-for="(src, index) in draftImages" :key="src" class="image-thumb">
                  <img :src="src" alt="待发送图片" />
                  <button
                    type="button"
                    class="image-remove"
                    :disabled="sending"
                    @click="removeDraftImage(index)"
                  >
                    ×
                  </button>
                </div>
                <div v-if="uploadingImages" class="image-thumb uploading-thumb">上传中…</div>
              </div>

              <textarea
                ref="inputEl"
                v-model="draft"
                class="composer-input"
                rows="3"
                :maxlength="im.maxContentLength"
                :disabled="!activeConv.canSend"
                placeholder="说点什么…（Enter 发送，Shift + Enter 换行，可粘贴或拖入图片）"
                @keydown="onKeydown"
                @paste="onPaste"
              ></textarea>

              <div class="composer-toolbar">
                <input
                  ref="imageInputEl"
                  type="file"
                  accept="image/jpeg,image/png,image/gif,image/webp"
                  multiple
                  hidden
                  @change="onImagePicked"
                />
                <button
                  class="tool-icon"
                  type="button"
                  title="添加图片"
                  aria-label="添加图片"
                  :disabled="!activeConv.canSend || uploadingImages || sending"
                  @click="pickImage"
                >
                  <i :class="['far', uploadingImages ? 'fa-hourglass-half' : 'fa-image']"></i>
                </button>
                <span class="composer-count" :class="{ over: draftLength > im.maxContentLength }">
                  {{ draftLength }} / {{ im.maxContentLength }}
                </span>
                <button class="send-btn" type="button" :disabled="!canSubmit" @click="send">
                  {{ sending ? '发送中…' : '发送' }}
                </button>
              </div>
            </div>
          </footer>
        </template>
      </section>
    </section>
  </div>
</template>

<style scoped>
/*
 * 视觉参考微信桌面端：左侧浅灰会话列表（选中行整行绿色）、右侧浅灰聊天区、
 * 对方白色气泡 / 自己浅绿气泡带小尖角、底部工具栏 + 绿色「发送」。
 * 主题色仍保留在本页内部（--wx-*），不会外溢到站点其他页面。
 */
.messages-page {
  --wx-green: #07c160;
  --wx-green-dark: #06ad56;
  --wx-bubble: #95ec69;
  --wx-pane: #f7f7f7;
  --wx-hover: #ececec;
  --wx-chat: #f5f5f5;
  --wx-line: #e7e7e7;
  --wx-text: #191919;
  --wx-muted: #999;
  padding: 44px 0 64px;
}

.page-header {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
  margin-bottom: 22px;
}

.page-header h1 {
  margin: 14px 0 8px;
  font-family: inherit;
  font-size: clamp(34px, 4.6vw, 54px);
  font-weight: 500;
  letter-spacing: -0.02em;
}

.page-header p {
  margin: 0;
  color: var(--muted);
  font-size: 13px;
}

.im-shell {
  display: grid;
  grid-template-columns: 300px minmax(0, 1fr);
  height: min(74vh, 760px);
  min-height: 520px;
  overflow: hidden;
  border: 1px solid var(--wx-line);
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.04);
}

/* ============ 会话列表 ============ */

.conv-pane {
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--wx-line);
  background: var(--wx-pane);
}

.pane-head {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 52px;
  padding: 0 12px 0 16px;
  border-bottom: 1px solid var(--wx-line);
}

.pane-title {
  color: var(--wx-text);
  font-size: 13px;
  font-weight: 600;
}

.pane-count {
  padding: 0 6px;
  border-radius: 9px;
  background: #e2e2e2;
  color: #7a7a7a;
  font-size: 11px;
  font-weight: 600;
  line-height: 17px;
}

.pane-state {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--wx-muted);
  font-size: 11px;
}

.pane-state::before {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--wx-green);
}

.pane-state.offline {
  color: #fa9d3b;
}

.pane-state.offline::before {
  background: #fa9d3b;
}

.pane-refresh {
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: #8c8c8c;
  font-size: 14px;
  transition: background 0.15s ease;
}

.pane-refresh:hover:not(:disabled) {
  background: var(--wx-hover);
  color: var(--wx-text);
}

.conv-list {
  min-height: 0;
  flex: 1;
  overflow-y: auto;
  padding: 6px 0;
}

.pane-state-block {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 8px;
  padding: 24px 20px;
  color: var(--wx-muted);
  font-size: 12px;
  text-align: left;
}

.pane-state-block .spinner {
  align-self: center;
}

.pane-empty-title {
  color: var(--wx-text);
  font-size: 14px;
  font-weight: 600;
}

.load-more {
  width: calc(100% - 24px);
  margin: 8px 12px 4px;
  padding: 9px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: #8c8c8c;
  font-size: 12px;
}

.load-more:hover:not(:disabled) {
  background: var(--wx-hover);
  color: var(--wx-text);
}

/* ============ 对话区 ============ */

.chat-pane {
  position: relative;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--wx-chat);
}

.chat-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 30px;
  text-align: center;
}

.chat-empty-mark {
  width: 64px;
  height: 64px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: #ebebeb;
  color: #b7b7b7;
  font-size: 26px;
}

.chat-empty-title {
  margin: 10px 0 0;
  color: var(--wx-text);
  font-size: 14px;
  font-weight: 600;
}

.chat-empty-hint {
  max-width: 320px;
  margin: 0;
  color: var(--wx-muted);
  font-size: 12px;
  line-height: 1.7;
}

.chat-head {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 56px;
  flex-shrink: 0;
  padding: 0 18px;
  border-bottom: 1px solid var(--wx-line);
  background: #f7f7f7;
}

.chat-back {
  display: none;
  width: 26px;
  height: 26px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--wx-text);
  font-size: 15px;
}

.chat-back:hover {
  background: var(--wx-hover);
}

.chat-avatar {
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  display: grid;
  place-items: center;
  border-radius: 4px;
  overflow: hidden;
  background: #c9c9c9;
  color: #fff;
  font-size: 14px;
  font-weight: 600;
}

.chat-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.chat-peer {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.chat-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--wx-text);
  font-size: 15px;
  font-weight: 500;
}

.chat-status {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--wx-muted);
  font-size: 11px;
}

.chat-status.stranger {
  color: #fa9d3b;
}

.chat-offline {
  color: #fa9d3b;
}

.chat-profile {
  margin-left: auto;
  flex-shrink: 0;
  padding: 4px 10px;
  border-radius: 4px;
  color: #8c8c8c;
  font-size: 12px;
  transition: background 0.15s ease;
}

.chat-profile:hover {
  background: var(--wx-hover);
  color: var(--wx-text);
}

.chat-body {
  min-height: 0;
  flex: 1;
  overflow-y: auto;
  padding: 16px 20px 12px;
  background: var(--wx-chat);
}

.chat-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 40px 0;
  color: var(--wx-muted);
  font-size: 12px;
  text-align: center;
}

.load-older {
  display: flex;
  justify-content: center;
  padding-bottom: 14px;
}

.load-older button {
  padding: 4px 12px;
  border: 0;
  border-radius: 3px;
  background: #e6e6e6;
  color: #7a7a7a;
  font-size: 11px;
}

.load-older button:hover:not(:disabled) {
  background: #dcdcdc;
}

/* 日期分隔：微信式的小圆角灰条 */
.day-divider {
  display: flex;
  justify-content: center;
  margin: 18px 0 14px;
}

.day-divider span {
  padding: 2px 7px;
  border-radius: 3px;
  background: #dadada;
  color: #fff;
  font-size: 11px;
}

.msg-row {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 16px;
}

.msg-row.mine {
  justify-content: flex-end;
}

.msg-avatar {
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  display: grid;
  place-items: center;
  border-radius: 4px;
  overflow: hidden;
  background: #c9c9c9;
  color: #fff;
  font-size: 14px;
  font-weight: 600;
}

.msg-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.msg-body {
  max-width: min(68%, 460px);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.msg-row.mine .msg-body {
  align-items: flex-end;
}

/* ============ 气泡（引用区 + 正文同属一个气泡） ============ */

.bubble-card {
  position: relative;
  display: flex;
  flex-direction: column;
  max-width: 100%;
  border-radius: 4px;
  background: #fff;
  color: var(--wx-text);
  font-size: 14px;
  box-shadow: 0 1px 1px rgba(0, 0, 0, 0.04);
}

.msg-row.mine .bubble-card {
  background: var(--wx-bubble);
}

/* 气泡小尖角朝头像一侧 */
.bubble-card::after {
  content: '';
  position: absolute;
  top: 12px;
  width: 0;
  height: 0;
  border: 6px solid transparent;
}

.msg-row:not(.mine) .bubble-card::after {
  left: -6px;
  border-right-color: #fff;
  border-left: 0;
}

.msg-row.mine .bubble-card::after {
  right: -6px;
  border-left-color: var(--wx-bubble);
  border-right: 0;
}

.bubble-content {
  margin: 0;
  padding: 9px 13px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}

/* ============ 内嵌引用区 ============ */

.bubble-quote {
  display: flex;
  align-items: baseline;
  gap: 5px;
  max-width: 100%;
  margin: 0;
  padding: 7px 12px;
  overflow: hidden;
  border: 0;
  border-bottom: 1px solid rgba(0, 0, 0, 0.06);
  border-radius: 4px 4px 0 0;
  background: rgba(0, 0, 0, 0.04);
  color: #808080;
  font-size: 12px;
  line-height: 1.5;
  text-align: left;
  cursor: pointer;
}

.msg-row.mine .bubble-quote {
  background: rgba(0, 0, 0, 0.06);
  color: #5b6b4f;
}

.bubble-quote .quote-name {
  flex-shrink: 0;
  font-weight: 600;
}

.bubble-quote .quote-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.quote-disabled {
  cursor: default;
}

.quote-recalled {
  font-style: italic;
}

.msg-meta {
  display: flex;
  gap: 6px;
  margin: 0;
  padding: 0 2px;
  color: #b2b2b2;
  font-size: 10px;
}

.meta-note {
  color: #8c8c8c;
}

/* ============ 撤回提示 ============ */

.recalled-row {
  display: flex;
  justify-content: center;
  margin-bottom: 14px;
}

.recalled-note {
  padding: 1px 6px;
  border-radius: 3px;
  background: #e3e3e3;
  color: #9a9a9a;
  font-size: 11px;
}

/* ============ 图片消息 ============ */

.bubble-image {
  display: inline-block;
  max-width: 100%;
  padding: 0;
  overflow: hidden;
  border-radius: 4px;
  line-height: 0;
}

.bubble-image img {
  display: block;
  max-width: 220px;
  max-height: 220px;
  object-fit: cover;
}

.bubble-image-broken {
  display: inline-block;
  padding: 18px 22px;
  color: #9a9a9a;
  font-size: 12px;
}

.msg-link {
  color: #576b95;
  text-decoration: none;
}

.msg-link:hover {
  text-decoration: underline;
  text-underline-offset: 2px;
}

/* ============ 消息操作条 ============ */

.msg-actions {
  display: none;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
  align-self: center;
}

.msg-row:hover .msg-actions {
  display: flex;
}

.msg-row.mine .msg-actions {
  order: 0;
}

.msg-row.mine .msg-body {
  order: 1;
}

.msg-row.mine .mine-avatar {
  order: 2;
}

.action-btn {
  padding: 2px 8px;
  border: 0;
  border-radius: 3px;
  background: rgba(0, 0, 0, 0.05);
  color: #7a7a7a;
  font-size: 11px;
  cursor: pointer;
}

.action-btn:hover {
  background: rgba(0, 0, 0, 0.09);
  color: var(--wx-text);
}

/* ============ 引用 / 锁定提示 ============ */

.reply-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  padding: 7px 10px;
  border-radius: 4px;
  background: #f0f0f0;
}

.reply-bar-main {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.reply-bar-label {
  color: var(--wx-muted);
  font-size: 11px;
}

.reply-bar-text {
  overflow: hidden;
  color: #5c5c5c;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.reply-bar-close {
  flex-shrink: 0;
  border: none;
  background: transparent;
  color: var(--wx-muted);
  font-size: 17px;
  cursor: pointer;
}

.composer-lock {
  margin-bottom: 8px;
  padding: 6px 10px;
  border-radius: 4px;
  background: #fdf3e7;
  color: #b9770e;
  font-size: 11px;
}

/* 悬浮在输入区上方的「回到最新」，靠 0 高度的定位容器浮起来，不会压到输入框 */
.chat-jump {
  position: relative;
  z-index: 3;
  height: 0;
}

.jump-btn {
  position: absolute;
  right: 22px;
  bottom: 12px;
  padding: 5px 12px;
  border: 0;
  border-radius: 14px;
  background: #fff;
  color: #6b6b6b;
  font-size: 11px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12);
}

.jump-btn:hover {
  color: var(--wx-green-dark);
}

/* ============ 输入区 ============ */

.composer {
  flex-shrink: 0;
  padding: 10px 18px 14px;
  border-top: 1px solid var(--wx-line);
  background: #fff;
}

.composer-box {
  position: relative;
  display: flex;
  flex-direction: column;
}

/* 暂存图片预览条 */
.image-preview {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 6px 0 2px;
}

.image-thumb {
  position: relative;
  width: 64px;
  height: 64px;
  overflow: hidden;
  border-radius: 4px;
  background: #f2f2f2;
}

.image-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.image-remove {
  position: absolute;
  top: 3px;
  right: 3px;
  display: grid;
  place-items: center;
  width: 17px;
  height: 17px;
  padding: 0;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.5);
  color: #fff;
  font-size: 12px;
  line-height: 1;
}

.image-remove:hover:not(:disabled) {
  background: rgba(0, 0, 0, 0.68);
}

.image-remove:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.uploading-thumb {
  display: grid;
  place-items: center;
  border: 1px dashed #d9d9d9;
  color: var(--wx-muted);
  font-size: 10px;
}

/* 拖拽图片遮罩 */
.composer-box .drop-mask {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: grid;
  place-items: center;
  border: 1px dashed var(--wx-green);
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.94);
  color: var(--wx-green-dark);
  font-size: 12px;
  font-weight: 600;
  pointer-events: none;
}

.composer-box.dragging .composer-input {
  opacity: 0.4;
}

.composer-input {
  width: 100%;
  min-height: 84px;
  max-height: 170px;
  padding: 2px 0;
  border: 0;
  background: transparent;
  color: var(--wx-text);
  font-size: 14px;
  line-height: 1.65;
  resize: none;
  outline: none;
}

.composer-input::placeholder {
  color: #c2c2c2;
}

.composer-input:disabled {
  color: #b2b2b2;
  cursor: not-allowed;
}

.composer-toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding-top: 6px;
}

.tool-icon {
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: #6b6b6b;
  font-size: 16px;
  transition: background 0.15s ease;
}

.tool-icon:hover:not(:disabled) {
  background: var(--wx-hover);
  color: var(--wx-text);
}

.tool-icon:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.composer-count {
  margin-left: auto;
  color: #b2b2b2;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.composer-count.over {
  color: #e64340;
}

.send-btn {
  padding: 4px 16px;
  border: 0;
  border-radius: 4px;
  background: var(--wx-green);
  color: #fff;
  font-size: 12px;
  font-weight: 500;
  transition: background 0.15s ease;
}

.send-btn:hover:not(:disabled) {
  background: var(--wx-green-dark);
}

.send-btn:disabled {
  background: #e9e9e9;
  color: #b2b2b2;
  cursor: not-allowed;
}

/* ============ 响应式 ============ */

@media (max-width: 880px) {
  .im-shell {
    grid-template-columns: minmax(0, 1fr);
    height: 68vh;
    min-height: 460px;
  }

  .chat-pane {
    display: none;
  }

  .im-shell.chat-open .conv-pane {
    display: none;
  }

  .im-shell.chat-open .chat-pane {
    display: flex;
  }

  .chat-back {
    display: grid;
    place-items: center;
  }

  /* 手机端进入对话后让出整屏空间：隐藏页头大标题，聊天区占满可视高度 */
  .messages-page.chat-open .page-header {
    display: none;
  }

  .messages-page.chat-open .im-shell {
    height: calc(100dvh - 132px);
    min-height: 420px;
  }
}

@media (max-width: 600px) {
  .messages-page {
    padding: 30px 0 48px;
  }

  .page-header {
    flex-direction: column;
    align-items: flex-start;
  }

  .chat-body {
    padding: 12px 12px 8px;
  }

  .msg-body {
    max-width: 76%;
  }

  .composer {
    padding: 8px 12px 12px;
  }

  .jump-btn {
    right: 12px;
    bottom: 12px;
  }
}
</style>
