<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { createArticleComment, deleteArticleComment, listArticleComments } from '@/api/comment'
import { useUiStore } from '@/stores/ui'
import { useUserStore } from '@/stores/user'
import { formatNumber, initialOf } from '@/utils/format'
import type { CommentItem } from '@/types'

const props = defineProps<{
  articleId: number
  /** 文章作者 ID，用于标记「作者」评论并判断删除权限 */
  authorId: number
}>()

const emit = defineEmits<{ (e: 'update:count', value: number): void }>()

const PAGE_SIZE = 20

const route = useRoute()
const router = useRouter()
const ui = useUiStore()
const userStore = useUserStore()

const comments = ref<CommentItem[]>([])
const total = ref(0)
/** 最近一页返回的顶层评论条数，用于判断是否还有下一页 */
const lastBatchSize = ref(0)
const page = ref(1)
const loading = ref(true)
const loadingMore = ref(false)
const loadFailed = ref(false)
const sort = ref<'hot' | 'new'>('hot')
const content = ref('')
const submitting = ref(false)
const replyTarget = ref<CommentItem | null>(null)
const textareaRef = ref<HTMLTextAreaElement | null>(null)

/** 已加载的评论条数（顶层评论 + 已带出的回复） */
const loadedCount = computed(() =>
  comments.value.reduce((sum, root) => sum + 1 + (root.replies?.length ?? 0), 0),
)
const hasMore = computed(() => lastBatchSize.value >= PAGE_SIZE)
const remainingCount = computed(() => Math.max(0, total.value - loadedCount.value))
const isLoggedIn = computed(() => userStore.isLoggedIn)

/** 相对时间：刚刚 / N 分钟前 / N 小时前 / 昨天 / N 天前，超过 30 天显示日期 */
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

async function load(reset = true) {
  if (reset) {
    loading.value = true
    loadFailed.value = false
    page.value = 1
  } else {
    loadingMore.value = true
  }

  try {
    const res = await listArticleComments({
      articleId: props.articleId,
      page: page.value,
      pageSize: PAGE_SIZE,
      sort: sort.value,
    })
    if (reset) {
      comments.value = res.list
    } else {
      // 合并时按 ID 去重，避免本地刚发布的评论与后端返回重复
      const existing = new Set(comments.value.map((item) => item.id))
      comments.value = [...comments.value, ...res.list.filter((item) => !existing.has(item.id))]
    }
    lastBatchSize.value = res.list.length
    total.value = res.total
    emit('update:count', res.total)
  } catch {
    if (reset) {
      comments.value = []
      total.value = 0
      lastBatchSize.value = 0
      emit('update:count', 0)
      loadFailed.value = true
    } else {
      // 加载更多失败时回退页码，便于重试
      page.value = Math.max(1, page.value - 1)
    }
  } finally {
    loading.value = false
    loadingMore.value = false
  }
}

async function loadMore() {
  if (loadingMore.value || !hasMore.value) return
  page.value += 1
  await load(false)
}

function requireLogin(): boolean {
  if (userStore.isLoggedIn) return true
  ui.toast('请先登录后再评论')
  router.push({ path: '/login', query: { redirect: route.fullPath } })
  return false
}

function startReply(item: CommentItem) {
  if (!requireLogin()) return
  replyTarget.value = item
  textareaRef.value?.focus()
}

function clearReply() {
  replyTarget.value = null
}

function resetComposer() {
  content.value = ''
  clearReply()
}

/** 判断当前用户能否删除：评论人本人或文章作者（与后端权限一致） */
function canDelete(item: CommentItem): boolean {
  const me = userStore.userInfo?.id
  if (!me || item.id <= 0) return false
  return me === item.user?.id || me === props.authorId
}

function insertComment(item: CommentItem) {
  if (item.parentId) {
    const root = comments.value.find(
      (comment) => comment.id === item.parentId || comment.id === item.rootId,
    )
    if (root) {
      root.replies = [...(root.replies ?? []), item]
      total.value += 1
      emit('update:count', total.value)
      return
    }
  }
  comments.value.unshift(item)
  total.value += 1
  emit('update:count', total.value)
}

async function submit() {
  const text = content.value.trim()
  if (!text || submitting.value) return
  if (!requireLogin()) return

  submitting.value = true
  const target = replyTarget.value
  try {
    const created = await createArticleComment({
      articleId: props.articleId,
      content: text,
      parentId: target?.id ?? 0,
    })
    insertComment(created)
    resetComposer()
    ui.toast('评论已发布')
  } catch (error: unknown) {
    ui.toastError(error instanceof Error ? error.message : '评论发布失败，请稍后重试')
  } finally {
    submitting.value = false
  }
}

async function handleDelete(item: CommentItem, root?: CommentItem) {
  const ok = await ui.confirm({
    title: '删除评论',
    message: '确定要删除这条评论吗？删除后不可恢复。',
    confirmText: '确认删除',
    danger: true,
  })
  if (!ok) return

  try {
    await deleteArticleComment(item.id)
    if (root) {
      root.replies = (root.replies ?? []).filter((reply) => reply.id !== item.id)
      total.value = Math.max(0, total.value - 1)
    } else {
      const removed = comments.value.find((comment) => comment.id === item.id)
      comments.value = comments.value.filter((comment) => comment.id !== item.id)
      // 顶层评论删除时其下回复一并删除
      total.value = Math.max(0, total.value - 1 - (removed?.replies?.length ?? 0))
    }
    emit('update:count', total.value)
    ui.toast('评论已删除')
  } catch (error: unknown) {
    ui.toastError(error instanceof Error ? error.message : '删除失败，请稍后重试')
  }
}

watch(sort, () => load(true))

watch(
  () => props.articleId,
  () => {
    resetComposer()
    load(true)
  },
)

onMounted(() => load(true))
</script>

<template>
  <section class="comments">
    <div class="comments-head">
      <h2>评论<span>{{ formatNumber(total) }}</span></h2>
      <div class="comment-tools">
        <button :class="['chip', { active: sort === 'hot' }]" type="button" @click="sort = 'hot'">
          最热
        </button>
        <button :class="['chip', { active: sort === 'new' }]" type="button" @click="sort = 'new'">
          最新
        </button>
      </div>
    </div>

    <div v-if="!isLoggedIn" class="login-tip">
      <p>登录后即可参与讨论，和作者、读者聊聊这篇内容。</p>
      <button class="btn btn-coral btn-sm" type="button" @click="requireLogin">去登录</button>
    </div>

    <template v-else>
      <div class="composer">
        <span class="avatar">
          <img v-if="userStore.userInfo?.avatar" :src="userStore.userInfo.avatar" alt="我的头像" />
          <template v-else>{{ initialOf(userStore.userName || '我') }}</template>
        </span>
        <div class="composer-body">
          <div v-if="replyTarget" class="reply-tip">
            正在回复 {{ replyTarget.user?.name || '这条评论' }}
            <button type="button" @click="clearReply">取消</button>
          </div>
          <textarea
            ref="textareaRef"
            v-model="content"
            :placeholder="
              replyTarget
                ? `回复 ${replyTarget.user?.name || '这条评论'}…`
                : '说说你的想法，作者会看到这条评论…'
            "
            maxlength="1000"
            rows="3"
          ></textarea>
          <div class="composer-foot">
            <span class="hint">{{ content.length }}/1000 · 友善交流，评论内容公开可见</span>
            <button
              class="btn btn-coral btn-sm"
              type="button"
              :disabled="!content.trim() || submitting"
              @click="submit"
            >
              {{ submitting ? '发布中…' : replyTarget ? '发布回复' : '发布评论' }}
            </button>
          </div>
        </div>
      </div>
    </template>

    <div v-if="loading" class="comments-state">
      <div class="spinner"></div>
      <p>正在读取评论…</p>
    </div>

    <div v-else-if="loadFailed" class="comments-state">
      <p class="state-title">评论加载失败</p>
      <p>可以稍后刷新页面再试。</p>
      <button class="text-button" type="button" @click="load(true)">重新加载 →</button>
    </div>

    <div v-else-if="!comments.length" class="comments-state">
      <p class="state-title">还没有人评论</p>
      <p>写下第一条，作者和后来的人都会看到。</p>
    </div>

    <template v-else>
      <article v-for="item in comments" :key="item.id" class="comment">
        <span class="avatar">
          <img v-if="item.user?.avatar" :src="item.user.avatar" :alt="item.user.name" />
          <template v-else>{{ initialOf(item.user?.name || '匿') }}</template>
        </span>
        <div class="comment-main">
          <div class="comment-head">
            <span class="c-name">{{ item.user?.name || '匿名用户' }}</span>
            <span v-if="item.isAuthor" class="badge-author">作者</span>
            <span class="c-time">{{ timeLabel(item.createdAt) }}</span>
          </div>
          <p class="comment-text">
            <span v-if="item.replyToUser" class="reply-to">回复 @{{ item.replyToUser.name }}：</span>{{ item.content }}
          </p>
          <div v-if="item.images?.length" class="comment-images">
            <img
              v-for="(src, index) in item.images"
              :key="index"
              :src="src"
              alt="评论图片"
              loading="lazy"
            />
          </div>
          <div v-if="isLoggedIn" class="comment-acts">
            <button type="button" @click="startReply(item)">回复</button>
            <button v-if="canDelete(item)" type="button" @click="handleDelete(item)">删除</button>
          </div>

          <div v-if="item.replies?.length" class="replies">
            <article v-for="reply in item.replies" :key="reply.id" class="reply">
              <span class="avatar sm">
                <img v-if="reply.user?.avatar" :src="reply.user.avatar" :alt="reply.user.name" />
                <template v-else>{{ initialOf(reply.user?.name || '匿') }}</template>
              </span>
              <div class="comment-main">
                <div class="comment-head">
                  <span class="c-name">{{ reply.user?.name || '匿名用户' }}</span>
                  <span v-if="reply.isAuthor" class="badge-author">作者</span>
                  <span class="c-time">{{ timeLabel(reply.createdAt) }}</span>
                </div>
                <p class="comment-text">
                  <span v-if="reply.replyToUser" class="reply-to">回复 @{{ reply.replyToUser.name }}：</span>{{ reply.content }}
                </p>
                <div v-if="reply.images?.length" class="comment-images">
                  <img
                    v-for="(src, index) in reply.images"
                    :key="index"
                    :src="src"
                    alt="评论图片"
                    loading="lazy"
                  />
                </div>
                <div v-if="isLoggedIn" class="comment-acts">
                  <button type="button" @click="startReply(reply)">回复</button>
                  <button v-if="canDelete(reply)" type="button" @click="handleDelete(reply, item)">
                    删除
                  </button>
                </div>
              </div>
            </article>
          </div>
        </div>
      </article>

      <button
        v-if="hasMore && remainingCount > 0"
        class="more-comments"
        type="button"
        :disabled="loadingMore"
        @click="loadMore"
      >
        {{ loadingMore ? '加载中…' : `查看其余 ${remainingCount} 条评论 ↓` }}
      </button>
    </template>
  </section>
</template>

<style scoped>
.comments {
  margin-top: 44px;
  padding-top: 26px;
  border-top: 1px solid var(--line);
}

.comments-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
}

.comments-head h2 {
  margin: 0;
  font-family: 'Playfair Display', Georgia, serif;
  font-size: 26px;
  font-weight: 500;
}

.comments-head h2 span {
  margin-left: 6px;
  color: var(--coral-dark);
  font-family: 'DM Mono', monospace;
  font-size: 16px;
}

.comment-tools {
  display: flex;
  align-items: center;
  gap: 6px;
}

.comment-tools .chip {
  padding: 5px 10px;
  font-size: 10px;
}

.login-tip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  margin: 20px 0 4px;
  padding: 16px 18px;
  border: 1px dashed var(--line);
  background: var(--surface);
}

.login-tip p {
  margin: 0;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.7;
}

.composer {
  display: grid;
  grid-template-columns: 36px minmax(0, 1fr);
  gap: 12px;
  margin: 22px 0 6px;
}

.avatar,
.avatar.sm {
  display: grid;
  place-items: center;
  overflow: hidden;
  border-radius: 50%;
  background: var(--coral);
  color: #fff;
  font-family: 'Playfair Display', Georgia, serif;
  flex: 0 0 auto;
}

.avatar {
  width: 36px;
  height: 36px;
  font-size: 14px;
}

.avatar.sm {
  width: 28px;
  height: 28px;
  font-size: 12px;
}

.avatar img,
.avatar.sm img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.reply-tip {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  color: var(--coral-dark);
  font-size: 11px;
}

.reply-tip button {
  padding: 0;
  background: transparent;
  color: var(--muted);
  font-size: 11px;
  text-decoration: underline;
}

.composer-body textarea {
  width: 100%;
  min-height: 78px;
  padding: 12px 14px;
  border: 1px solid var(--line);
  outline: 0;
  background: var(--surface);
  color: var(--ink);
  font-size: 13px;
  line-height: 1.75;
  resize: vertical;
}

.composer-body textarea:focus {
  border-color: var(--coral);
}

.composer-body textarea::placeholder {
  color: #a9b3ae;
}

.composer-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 8px;
}

.composer-foot .hint {
  color: var(--muted);
  font-size: 10.5px;
  line-height: 1.6;
}

.comments-state {
  padding: 40px 0;
  text-align: center;
  color: var(--muted);
  font-size: 13px;
}

.comments-state .state-title {
  margin: 0 0 6px;
  color: var(--ink);
  font-size: 15px;
  font-weight: 700;
}

.comments-state .text-button {
  margin-top: 12px;
}

.comment {
  display: grid;
  grid-template-columns: 36px minmax(0, 1fr);
  gap: 12px;
  padding: 20px 0;
  border-top: 1px solid var(--line);
}

.comment-main {
  min-width: 0;
}

.comment-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.c-name {
  font-size: 12.5px;
  font-weight: 700;
}

.c-time {
  color: var(--muted);
  font-family: 'DM Mono', monospace;
  font-size: 10px;
}

.badge-author {
  padding: 1px 6px;
  background: var(--coral);
  color: #fff;
  font-size: 9px;
  font-weight: 800;
  letter-spacing: 0.04em;
}

.comment-text {
  margin: 8px 0 10px;
  font-size: 13.5px;
  line-height: 1.85;
  white-space: pre-wrap;
  word-break: break-word;
}

.reply-to {
  color: var(--coral-dark);
  font-weight: 700;
}

.comment-images {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 10px;
}

.comment-images img {
  width: 96px;
  height: 96px;
  border: 1px solid var(--line);
  object-fit: cover;
}

.comment-acts {
  display: flex;
  align-items: center;
  gap: 4px;
}

.comment-acts button {
  padding: 4px 6px;
  background: transparent;
  color: var(--muted);
  font-size: 11px;
  font-weight: 700;
}

.comment-acts button:hover {
  color: var(--coral-dark);
}

.replies {
  margin: 12px 0 0;
  padding-left: 14px;
  border-left: 2px solid var(--line);
}

.reply {
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr);
  gap: 10px;
  padding: 10px 0;
}

.reply .comment-text {
  margin: 5px 0 6px;
  font-size: 12.5px;
}

.reply .c-name {
  font-size: 11.5px;
}

.more-comments {
  display: block;
  width: 100%;
  margin-top: 8px;
  padding: 14px;
  border: 1px dashed var(--line);
  background: transparent;
  color: var(--muted);
  font-size: 11.5px;
  font-weight: 700;
}

.more-comments:hover:not(:disabled) {
  border-color: var(--coral);
  color: var(--coral-dark);
}

.more-comments:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

@media (max-width: 600px) {
  .comments-head {
    flex-direction: column;
    align-items: flex-start;
    gap: 10px;
  }

  .composer-foot {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
  }

  .login-tip {
    flex-direction: column;
    align-items: stretch;
  }
}
</style>
