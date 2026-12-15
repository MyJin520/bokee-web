<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { createFeedbackReply, getFeedbackReplies } from '@/api/feedback'
import { useUiStore } from '@/stores/ui'
import { FEEDBACK_STATUS_LABELS, FEEDBACK_TYPE_LABELS } from '@/constants/feedback'
import { useBodyScrollLock } from '@/composables/useBodyScrollLock'
import { useUserLink } from '@/composables/useUserLink'
import { formatDate, initialOf } from '@/utils/format'
import type { FeedbackListItem, FeedbackReply } from '@/types'

const PAGE_SIZE = 20

const props = defineProps<{ feedback: FeedbackListItem | null }>()
const emit = defineEmits<{ close: []; updated: [] }>()

const ui = useUiStore()
const { openUser } = useUserLink()

const replies = ref<FeedbackReply[]>([])
const total = ref(0)
const page = ref(1)
const loading = ref(false)
const error = ref('')
const content = ref('')
const submitting = ref(false)
const replyTo = ref<FeedbackReply | null>(null)
const listRef = ref<HTMLElement | null>(null)
const inputRef = ref<HTMLTextAreaElement | null>(null)

/** 折叠状态下每条顶层回复最多展示几条子回复，与文章评论区一致 */
const PREVIEW_REPLIES = 2
/** 已展开全部子回复的顶层回复 ID */
const expandedThreads = ref(new Set<number>())

interface ReplyEntry {
  reply: FeedbackReply
  /** 被回复的人，用于「回复 @某某：」前缀 */
  to: FeedbackReply['user']
}

interface ReplyThread {
  root: FeedbackReply
  replies: ReplyEntry[]
}

/**
 * 归组成「顶层回复 + 其下的子回复」，与文章评论区的两层结构保持一致：
 * 子回复不再按深度层层缩进，而是挂到所属顶层回复下面，靠「回复 @某某：」交代指向。
 * 父回复不在当前分页里时，该条按顶层展示，避免凭空消失。
 */
const threads = computed<ReplyThread[]>(() => {
  const byId = new Map(replies.value.map((item) => [item.id, item]))
  const list: ReplyThread[] = []
  const threadOf = new Map<number, ReplyThread>()

  for (const reply of replies.value) {
    if (reply.parentId) continue
    const thread: ReplyThread = { root: reply, replies: [] }
    list.push(thread)
    threadOf.set(reply.id, thread)
  }

  for (const reply of replies.value) {
    if (!reply.parentId) continue

    // 顺着 parentId 往上找到所属顶层回复（限制层数，防止脏数据造成死循环）
    let cursor: FeedbackReply | undefined = byId.get(reply.parentId)
    let guard = 0
    while (cursor?.parentId && guard < 32) {
      cursor = byId.get(cursor.parentId)
      guard += 1
    }

    const thread = cursor ? threadOf.get(cursor.id) : undefined
    const entry: ReplyEntry = { reply, to: byId.get(reply.parentId)?.user ?? null }
    if (thread) {
      thread.replies.push(entry)
    } else {
      // 父回复还没加载到：单独当一条顶层回复，至少还能看到内容
      const orphan: ReplyThread = { root: reply, replies: [] }
      list.push(orphan)
      threadOf.set(reply.id, orphan)
    }
  }

  return list
})

/** 默认只露前两条子回复，其余折叠成「展开 N 条回复」 */
function visibleReplies(thread: ReplyThread): ReplyEntry[] {
  if (expandedThreads.value.has(thread.root.id) || thread.replies.length <= PREVIEW_REPLIES) {
    return thread.replies
  }
  return thread.replies.slice(0, PREVIEW_REPLIES)
}

function toggleReplies(id: number) {
  if (expandedThreads.value.has(id)) {
    expandedThreads.value.delete(id)
  } else {
    expandedThreads.value.add(id)
  }
}

/** 相对时间，与文章评论区保持同一种读法 */
function timeLabel(value: string): string {
  const time = new Date(value).getTime()
  if (Number.isNaN(time)) return ''
  const minutes = Math.floor((Date.now() - time) / 60_000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  const days = Math.floor(hours / 24)
  if (days === 1) return '昨天'
  if (days < 30) return `${days} 天前`
  return new Date(value).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

const remaining = computed(() => Math.max(0, total.value - replies.value.length))
const canSubmit = computed(() => content.value.trim().length > 0 && !submitting.value)

function typeLabel(type: FeedbackListItem['type']) {
  return FEEDBACK_TYPE_LABELS[type] ?? type
}

function statusLabel(status: FeedbackListItem['status']) {
  return FEEDBACK_STATUS_LABELS[status] ?? status
}

function resetState() {
  replies.value = []
  total.value = 0
  page.value = 1
  loading.value = false
  error.value = ''
  content.value = ''
  replyTo.value = null
  expandedThreads.value = new Set()
}

function scrollToBottom() {
  const el = listRef.value
  if (el) el.scrollTop = el.scrollHeight
}

/** 首屏或重新加载后停在顶部，避免一进来就看到最后一条 */
function scrollToTop() {
  const el = listRef.value
  if (el) el.scrollTop = 0
}

/** 新回复会插到它的父回复下面，不是列表末尾，所以按 id 定位而不是滚到底 */
function scrollToReply(id: number) {
  const el = listRef.value
  const node = el?.querySelector<HTMLElement>(`[data-reply-id="${id}"]`)
  if (node) node.scrollIntoView({ block: 'nearest' })
  else scrollToBottom()
}

async function load(reset: boolean) {
  const target = props.feedback
  if (!target || loading.value === true) return
  if (reset) resetState()

  loading.value = true
  error.value = ''
  try {
    const res = await getFeedbackReplies(target.id, page.value, PAGE_SIZE)
    replies.value = reset ? res.list : [...replies.value, ...res.list]
    total.value = res.total
  } catch (err: unknown) {
    error.value = err instanceof Error ? err.message : '回复加载失败，请稍后重试'
  } finally {
    loading.value = false
    await nextTick()
    if (reset) scrollToTop()
  }
}

async function loadMore() {
  if (loading.value || remaining.value === 0) return
  page.value += 1
  await load(false)
}

function pickReplyTarget(reply: FeedbackReply) {
  replyTo.value = reply
  nextTick(() => inputRef.value?.focus())
}

function clearReplyTarget() {
  replyTo.value = null
}

async function submit() {
  const target = props.feedback
  if (!target) return

  const text = content.value.trim()
  if (!text) {
    ui.toastError('回复内容不能为空')
    return
  }

  submitting.value = true
  try {
    const created = await createFeedbackReply({
      feedbackId: target.id,
      parentId: replyTo.value?.id ?? 0,
      content: text,
    })
    replies.value = [...replies.value, created]
    total.value += 1
    content.value = ''
    replyTo.value = null
    // 新回复挂在所属顶层回复的折叠区里会看不见，先展开这个线程
    if (created.parentId) {
      let cursor = replies.value.find((item) => item.id === created.parentId)
      let guard = 0
      while (cursor?.parentId && guard < 32) {
        cursor = replies.value.find((item) => item.id === cursor?.parentId)
        guard += 1
      }
      if (cursor) expandedThreads.value.add(cursor.id)
    }
    ui.toast('回复已发表')
    emit('updated')
    await nextTick()
    scrollToReply(created.id)
  } catch (err: unknown) {
    ui.toastError(err instanceof Error ? err.message : '回复失败，请稍后重试')
  } finally {
    submitting.value = false
  }
}

function onClose() {
  if (submitting.value) return
  emit('close')
}

function onKeydown(event: KeyboardEvent) {
  if (!props.feedback) return
  if (event.key === 'Escape') onClose()
}

watch(
  () => props.feedback,
  (feedback) => {
    if (!feedback) return
    load(true)
  },
  { immediate: true },
)

useBodyScrollLock(() => Boolean(props.feedback))

onMounted(() => window.addEventListener('keydown', onKeydown))
onUnmounted(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <Teleport to="body">
    <div v-if="feedback" class="modal-backdrop" @click.self="onClose">
      <div class="discuss-panel" role="dialog" aria-modal="true" aria-label="反馈讨论">
        <header class="panel-head">
          <div>
            <span class="eyebrow">Discussion</span>
            <h2 class="panel-title">参与讨论</h2>
            <p class="panel-sub">反馈对所有人可见，讨论内容也会公开。</p>
          </div>
          <button class="close-btn" type="button" aria-label="关闭" @click="onClose">×</button>
        </header>

        <div class="panel-body">
          <div class="quote">
            <div class="quote-tags">
              <span :class="['type-tag', feedback?.type]">{{ typeLabel(feedback!.type) }}</span>
              <span :class="['status-pill', feedback?.status]">
                {{ statusLabel(feedback!.status) }}
              </span>
              <span v-if="feedback?.user" class="quote-user">
                来自
                <a
                  class="quote-user-link"
                  href="javascript:void(0)"
                  :title="`查看 ${feedback.user.name} 的主页`"
                  @click.prevent="openUser(feedback.userId)"
                  >{{ feedback.user.name }}</a
                >
                · {{ formatDate(feedback.createdAt, true) }}
              </span>
            </div>
            <h3 class="quote-title">{{ feedback?.title }}</h3>
            <p class="quote-content">{{ feedback?.content }}</p>
          </div>

          <div v-if="loading && !replies.length" class="state-block">
            <div class="spinner"></div>
            <p>正在读取讨论…</p>
          </div>
          <div v-else-if="error" class="state-block">
            <p class="state-title">加载遇到问题</p>
            <p>{{ error }}</p>
            <button class="text-button" type="button" style="margin-top: 12px" @click="load(true)">
              重新加载 →
            </button>
          </div>
          <template v-else>
            <p v-if="!threads.length" class="empty-hint">还没有人回复，来说两句。</p>
            <ul v-else ref="listRef" class="comment-list">
              <li
                v-for="thread in threads"
                :key="thread.root.id"
                :data-reply-id="thread.root.id"
                class="comment"
              >
                <a
                  class="avatar sm avatar-link"
                  href="javascript:void(0)"
                  :title="`查看 ${thread.root.user?.name ?? 'TA'} 的主页`"
                  @click.prevent="openUser(thread.root.user?.id)"
                >
                  <img
                    v-if="thread.root.user?.avatar"
                    :src="thread.root.user.avatar"
                    :alt="thread.root.user?.name"
                  />
                  <template v-else>{{ initialOf(thread.root.user?.name ?? '') }}</template>
                </a>

                <div class="comment-body">
                  <div class="meta">
                    <a
                      class="name name-link"
                      href="javascript:void(0)"
                      :title="`查看 ${thread.root.user?.name ?? 'TA'} 的主页`"
                      @click.prevent="openUser(thread.root.user?.id)"
                      >{{ thread.root.user?.name ?? '匿名用户' }}</a
                    >
                    <span v-if="thread.root.isAdmin" class="badge-author">官方</span>
                  </div>

                  <p class="comment-text">{{ thread.root.content }}</p>

                  <div class="sub">
                    <span class="c-time">{{ timeLabel(thread.root.createdAt) }}</span>
                    <button
                      type="button"
                      class="link-btn"
                      @click="pickReplyTarget(thread.root)"
                    >
                      回复
                    </button>
                  </div>

                  <div v-if="thread.replies.length" class="replies">
                    <div
                      v-for="entry in visibleReplies(thread)"
                      :key="entry.reply.id"
                      :data-reply-id="entry.reply.id"
                      class="reply"
                    >
                      <a
                        class="avatar xs avatar-link"
                        href="javascript:void(0)"
                        :title="`查看 ${entry.reply.user?.name ?? 'TA'} 的主页`"
                        @click.prevent="openUser(entry.reply.user?.id)"
                      >
                        <img
                          v-if="entry.reply.user?.avatar"
                          :src="entry.reply.user.avatar"
                          :alt="entry.reply.user?.name"
                        />
                        <template v-else>{{ initialOf(entry.reply.user?.name ?? '') }}</template>
                      </a>

                      <div class="reply-body">
                        <div class="meta">
                          <a
                            class="name name-link"
                            href="javascript:void(0)"
                            :title="`查看 ${entry.reply.user?.name ?? 'TA'} 的主页`"
                            @click.prevent="openUser(entry.reply.user?.id)"
                            >{{ entry.reply.user?.name ?? '匿名用户' }}</a
                          >
                          <span v-if="entry.reply.isAdmin" class="badge-author">官方</span>
                        </div>

                        <p class="comment-text">
                          <span v-if="entry.to" class="reply-to"
                            >回复 @{{ entry.to.name }}：</span
                          >{{ entry.reply.content }}
                        </p>

                        <div class="sub">
                          <span class="c-time">{{ timeLabel(entry.reply.createdAt) }}</span>
                          <button
                            type="button"
                            class="link-btn"
                            @click="pickReplyTarget(entry.reply)"
                          >
                            回复
                          </button>
                        </div>
                      </div>
                    </div>

                    <button
                      v-if="thread.replies.length > PREVIEW_REPLIES"
                      class="expand-btn"
                      type="button"
                      @click="toggleReplies(thread.root.id)"
                    >
                      {{
                        expandedThreads.has(thread.root.id)
                          ? '收起回复'
                          : `展开 ${thread.replies.length - PREVIEW_REPLIES} 条回复`
                      }}
                      <span class="chevron" :class="{ up: expandedThreads.has(thread.root.id) }"
                        >⌄</span
                      >
                    </button>
                  </div>
                </div>
              </li>
            </ul>

            <button
              v-if="remaining > 0"
              class="more-replies"
              type="button"
              :disabled="loading"
              @click="loadMore"
            >
              {{ loading ? '加载中…' : `加载其余 ${remaining} 条讨论 ↓` }}
            </button>
          </template>
        </div>

        <footer class="panel-foot">
          <div v-if="replyTo" class="replying-hint">
            <span>正在回复 {{ replyTo.user?.name ?? '匿名用户' }}</span>
            <button class="text-button" type="button" @click="clearReplyTarget">取消</button>
          </div>
          <textarea
            ref="inputRef"
            v-model="content"
            class="field-area"
            rows="3"
            maxlength="1000"
            placeholder="补充复现信息、说明你的看法；请勿包含账号、手机号等敏感信息"
          ></textarea>
          <div class="foot-row">
            <p class="counter">{{ content.length }} / 1000</p>
            <div class="foot-actions">
              <button
                class="btn btn-outline btn-sm"
                type="button"
                :disabled="submitting"
                @click="onClose"
              >
                关闭
              </button>
              <button
                class="btn btn-coral btn-sm"
                type="button"
                :disabled="!canSubmit"
                @click="submit"
              >
                {{ submitting ? '发表中…' : '发表回复' }}
              </button>
            </div>
          </div>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.discuss-panel {
  width: min(100%, 720px);
  max-height: 90vh;
  display: flex;
  flex-direction: column;
  background: var(--surface);
  box-shadow: var(--shadow);
  animation: modal-in 0.2s ease;
}

.panel-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 26px 26px 0;
}

.panel-title {
  margin: 10px 0 6px;
  font-family: inherit;
  font-size: 28px;
  font-weight: 500;
}

.panel-sub {
  margin: 0;
  color: var(--muted);
  font-size: 12px;
}

.close-btn {
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  border: 1px solid var(--line);
  background: transparent;
  color: var(--muted);
  font-size: 18px;
  line-height: 1;
}

.close-btn:hover {
  border-color: var(--ink);
  color: var(--ink);
}

.panel-body {
  padding: 16px 26px 4px;
  overflow-y: auto;
}

.quote {
  padding: 2px 0 12px;
  border-bottom: 1px solid var(--line);
}

.quote-tags {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 8px;
}

.type-tag {
  padding: 4px 8px;
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 0.04em;
}

.type-tag.bug {
  background: var(--coral-tint);
  color: var(--coral-dark);
}

.type-tag.optimize {
  background: var(--lime);
  color: var(--lime-dark);
}

.type-tag.feature {
  background: var(--mint);
  color: var(--ink);
}

.type-tag.other {
  background: var(--paper);
  color: var(--muted);
}

.status-pill {
  padding: 4px 8px;
  border: 1px solid var(--line);
  font-size: 10px;
  font-weight: 700;
}

.status-pill.pending {
  border-color: var(--coral);
  color: var(--coral-dark);
}

.status-pill.processing {
  border-color: var(--lime-dark);
  color: var(--lime-dark);
}

.status-pill.resolved {
  border-color: var(--line);
  background: var(--paper);
  color: var(--ink);
}

.status-pill.ignored {
  color: var(--muted);
}

.quote-user {
  color: var(--muted);
  font-size: 10px;
}

.quote-title {
  margin: 0 0 6px;
  font-size: 15px;
  font-weight: 700;
}

.quote-content {
  margin: 0;
  max-height: 8.5em;
  overflow-y: auto;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
}

.empty-hint {
  margin: 18px 0 6px;
  color: var(--muted);
  font-size: 12px;
  text-align: center;
}

/*
 * 讨论列表的排版与文章评论区（CommentSection.vue）保持一致：
 * 头像在左、昵称在上、时间与「回复」在下，子回复缩进一层并共用同一套字号与间距。
 * 这里的数值与那边逐项对齐，改动时请两边一起看。
 */
.comment-list {
  margin: 6px 0 0;
  padding: 0;
  list-style: none;
}

.comment {
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr);
  gap: 10px;
  padding: 18px 0;
  border-top: 1px solid rgba(24, 34, 31, 0.06);
}

.comment:first-child {
  border-top: 0;
}

.avatar {
  display: grid;
  place-items: center;
  overflow: hidden;
  flex: 0 0 auto;
  border-radius: 50%;
  background: var(--coral);
  color: #fff;
  font-size: 13px;
}

.avatar.sm {
  width: 34px;
  height: 34px;
}

.avatar.xs {
  width: 26px;
  height: 26px;
  font-size: 11px;
}

.avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

/* 头像 / 昵称可点：进对方主页（点到自己则进个人中心） */
.avatar-link {
  transition:
    box-shadow 0.2s ease,
    transform 0.2s ease;
}

.avatar-link:hover {
  box-shadow: 0 0 0 2px var(--coral-tint);
  transform: translateY(-1px);
}

.name-link {
  color: inherit;
  text-decoration: none;
  transition: color 0.18s ease;
}

.name-link:hover {
  color: var(--coral-dark);
  text-decoration: underline;
}

.quote-user-link {
  color: inherit;
  text-decoration: none;
}

.quote-user-link:hover {
  color: var(--coral-dark);
  text-decoration: underline;
}

.comment-body,
.reply-body {
  min-width: 0;
}

.meta {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 3px;
}

.name {
  color: #7f8b86;
  font-size: 12.5px;
  font-weight: 500;
}

.badge-author {
  padding: 0 5px;
  border-radius: 3px;
  background: var(--coral-tint);
  color: var(--coral-dark);
  font-size: 9px;
  font-weight: 800;
  line-height: 15px;
  letter-spacing: 0.04em;
}

.comment-text {
  margin: 0 0 8px;
  color: var(--ink);
  font-size: 14px;
  line-height: 1.72;
  white-space: pre-wrap;
  word-break: break-word;
}

.reply-to {
  color: var(--muted);
}

.sub {
  display: flex;
  align-items: center;
  gap: 14px;
}

.c-time {
  color: #a2ada8;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.link-btn {
  padding: 0;
  border: 0;
  background: transparent;
  color: #8b9691;
  font-size: 11.5px;
  font-weight: 600;
}

.link-btn:hover {
  color: var(--coral-dark);
}

.replies {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 12px;
}

.reply {
  display: grid;
  grid-template-columns: 26px minmax(0, 1fr);
  gap: 10px;
}

.reply .comment-text {
  margin-bottom: 6px;
  font-size: 13px;
}

/* 展开按钮与回复文字左对齐，避开头像列 */
.replies .expand-btn {
  align-self: flex-start;
  margin-left: 36px;
}

.expand-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  border: 0;
  background: transparent;
  color: #8b9691;
  font-size: 12px;
  font-weight: 600;
}

.expand-btn:hover {
  color: var(--coral-dark);
}

.chevron {
  display: inline-block;
  line-height: 1;
  transition: transform 0.18s ease;
}

.chevron.up {
  transform: rotate(180deg);
}

.more-replies {
  display: block;
  width: 100%;
  margin: 14px 0 4px;
  padding: 12px;
  border: 1px dashed var(--line);
  border-radius: 10px;
  background: transparent;
  color: var(--muted);
  font-size: 11.5px;
  font-weight: 700;
}

.more-replies:hover:not(:disabled) {
  border-color: var(--coral);
  color: var(--coral-dark);
}

.more-replies:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.panel-foot {
  margin-top: 12px;
  padding: 14px 26px 20px;
  border-top: 1px solid var(--line);
}

.replying-hint {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
  padding: 6px 10px;
  background: var(--paper);
  color: var(--muted);
  font-size: 11px;
}

.counter {
  margin: 6px 0 0;
  color: var(--muted);
  font-family: consolas, Menlo, monospace;
  font-size: 10px;
}

.foot-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.foot-actions {
  display: flex;
  gap: 8px;
}

@media (max-width: 600px) {
  .panel-head,
  .panel-body,
  .panel-foot {
    padding-left: 18px;
    padding-right: 18px;
  }

  .foot-row {
    flex-direction: column;
    align-items: stretch;
  }

  .foot-actions {
    justify-content: flex-end;
  }
}
</style>
