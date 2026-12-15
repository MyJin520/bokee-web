<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  createArticleComment,
  deleteArticleComment,
  likeArticleComment,
  listArticleComments,
} from '@/api/comment'
import { uploadFiles } from '@/api/file'
import { useUiStore } from '@/stores/ui'
import { useUserStore } from '@/stores/user'
import { useUserLink } from '@/composables/useUserLink'
import { formatNumber, initialOf } from '@/utils/format'
import type { CommentItem, CommentThread } from '@/types'

const props = defineProps<{
  articleId: number
  /** 文章作者 ID，用于标记「作者」评论并判断删除权限 */
  authorId: number
}>()

const emit = defineEmits<{ (e: 'update:count', value: number): void }>()

const PAGE_SIZE = 20
/** 单条评论最多 9 张图，与后端校验保持一致 */
const MAX_IMAGES = 9
const MAX_IMAGE_SIZE = 32 * 1024 * 1024
const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']

const route = useRoute()
const router = useRouter()
const ui = useUiStore()
const userStore = useUserStore()
const { userPath, openUser } = useUserLink()

const comments = ref<CommentThread[]>([])
/** 后端口径：顶级评论条数，不含回复 */
const total = ref(0)
/** 最近一页返回的顶层评论条数，用于判断是否还有下一页 */
const lastBatchSize = ref(0)
const page = ref(1)
const loading = ref(true)
const loadingMore = ref(false)
const loadFailed = ref(false)
const content = ref('')
const submitting = ref(false)
/** 已上传成功的评论图片地址，提交时一起发送 */
const images = ref<string[]>([])
const uploading = ref(false)
/** 拖拽进入的层级计数，避免子元素 dragenter/dragleave 造成遮罩闪烁 */
let dragDepth = 0
const dragging = ref(false)
const replyTarget = ref<CommentItem | null>(null)
const textareaRef = ref<HTMLTextAreaElement | null>(null)
/** 底部浮层回复栏的输入框：回复时用它，避免把页面滚回顶部 */
const replyTextareaRef = ref<HTMLTextAreaElement | null>(null)
const imageInputRef = ref<HTMLInputElement | null>(null)
/** 图片阅览器：当前评论的图片列表与下标，null 表示关闭 */
const viewer = ref<{ images: string[]; index: number } | null>(null)
const viewerImage = computed(() => (viewer.value ? viewer.value.images[viewer.value.index] : ''))
const viewerHasMultiple = computed(() => (viewer.value?.images.length ?? 0) > 1)
const viewerIndex = computed(() => (viewer.value?.index ?? 0) + 1)
const viewerTotal = computed(() => viewer.value?.images.length ?? 0)

/** 已加载的顶层评论条数 / 还剩多少条未加载 */
const hasMore = computed(() => lastBatchSize.value >= PAGE_SIZE)
const remainingCount = computed(() => Math.max(0, total.value - comments.value.length))
const isLoggedIn = computed(() => userStore.isLoggedIn)

/** 正在请求点赞的评论 ID，避免连点造成重复提交 */
const likePending = ref(new Set<number>())
/** 已展开全部回复的顶层评论 ID：默认只露前两条，其余折叠 */
const expandedThreads = ref(new Set<number>())
/** 折叠状态下每条顶层评论最多展示的回复条数 */
const PREVIEW_REPLIES = 2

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

function requireLogin(tip = '请先登录后再评论'): boolean {
  if (userStore.isLoggedIn) return true
  ui.toast(tip)
  router.push({ path: '/login', query: { redirect: route.fullPath } })
  return false
}

/** 点赞 / 取消点赞：点赞数以接口返回为准，是否已点赞由 item.isLiked 就地维护 */
async function toggleLike(item: CommentItem) {
  if (!requireLogin('请先登录后再点赞')) return
  if (likePending.value.has(item.id)) return

  const action = item.isLiked ? 'unlike' : 'like'
  likePending.value.add(item.id)
  try {
    const res = await likeArticleComment({ commentId: item.id, action })
    item.likeCount = res.likeCount
    item.isLiked = action === 'like'
  } catch (error: unknown) {
    ui.toastError(error instanceof Error ? error.message : '操作失败，请稍后重试')
  } finally {
    likePending.value.delete(item.id)
  }
}

/** 默认只露前两条回复，其余折叠成「展开 N 条回复」 */
function visibleReplies(thread: CommentThread): CommentItem[] {
  if (expandedThreads.value.has(thread.id) || thread.replies.length <= PREVIEW_REPLIES) {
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

async function startReply(item: CommentItem) {
  if (!requireLogin()) return
  replyTarget.value = item
  await nextTick()
  // 被回复的评论滚到视口中间，浮层升起后也保证上下文可见
  const el = document.querySelector(`[data-cid="${item.id}"]`)
  el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  // preventScroll：光标落进浮层输入框时不要再触发滚动，否则会把刚定位好的评论顶走
  ;(replyTextareaRef.value ?? textareaRef.value)?.focus({ preventScroll: true })
}

/**
 * 点击评论正文即可回复，不必非要点「回复」按钮。
 * 需要排除三类情况：交互元素自身、正在划选文字、游客（游客只提示不跳转）。
 */
function onCommentClick(event: MouseEvent, item: CommentItem) {
  const target = event.target as HTMLElement | null
  if (!target) return
  // 按钮 / 链接 / 输入框 / 图片预览有自己的行为，交给它们自己处理
  if (target.closest('button, a, input, textarea')) return
  // 用户是在选文字，不是在回复
  if (window.getSelection()?.toString().trim()) return
  if (!userStore.isLoggedIn) return
  // 回复区嵌在顶层评论里，不阻断会冒泡上去把目标覆盖成根评论
  event.stopPropagation()
  startReply(item)
}

function clearReply() {
  replyTarget.value = null
}

function resetComposer() {
  content.value = ''
  images.value = []
  clearReply()
}

function pickImages() {
  if (images.value.length >= MAX_IMAGES) {
    ui.toast(`最多上传 ${MAX_IMAGES} 张图片`)
    return
  }
  imageInputRef.value?.click()
}

/** 选图、粘贴、拖拽统一走同一套校验与上传逻辑 */
async function uploadImageFiles(selected: File[]) {
  if (!selected.length) return

  const remaining = MAX_IMAGES - images.value.length
  if (remaining <= 0) {
    ui.toast(`最多上传 ${MAX_IMAGES} 张图片`)
    return
  }
  if (selected.length > remaining) {
    ui.toast(`最多上传 ${MAX_IMAGES} 张图片，已只保留前 ${remaining} 张`)
  }
  const files = selected.slice(0, remaining)

  for (const file of files) {
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      ui.toastError('仅支持 JPG / PNG / GIF / WebP 格式')
      return
    }
    if (file.size > MAX_IMAGE_SIZE) {
      ui.toastError('单张图片不能超过 32MB')
      return
    }
  }

  uploading.value = true
  try {
    const uploaded = await uploadFiles(files)
    const urls = uploaded.map((item) => item.url).filter((url) => Boolean(url))
    if (!urls.length) {
      ui.toastError('图片上传失败，请稍后重试')
      return
    }
    images.value = [...images.value, ...urls].slice(0, MAX_IMAGES)
  } catch (error: unknown) {
    ui.toastError(error instanceof Error ? error.message : '图片上传失败')
  } finally {
    uploading.value = false
  }
}

/** 选图后立即上传，拿到地址并作出预览；上传失败的图片不进入列表 */
function onImagesChange(event: Event) {
  const input = event.target as HTMLInputElement
  const selected = Array.from(input.files ?? [])
  input.value = ''
  uploadImageFiles(selected)
}

/** 粘贴：识别剪贴板里的图片文件并上传，纯文本粘贴不拦截 */
function onPaste(event: ClipboardEvent) {
  const items = Array.from(event.clipboardData?.items ?? [])
  const files = items
    .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
    .map((item) => item.getAsFile())
    .filter((file): file is File => file !== null)
  if (!files.length) return
  event.preventDefault()
  uploadImageFiles(files)
}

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

/** 拖拽释放：只接收图片文件，其他类型提示后忽略 */
function onDrop(event: DragEvent) {
  dragDepth = 0
  dragging.value = false

  const files = Array.from(event.dataTransfer?.files ?? [])
  if (!files.length) return
  const imageFiles = files.filter((file) => file.type.startsWith('image/'))
  if (!imageFiles.length) {
    ui.toastError('仅支持拖入图片文件')
    return
  }
  if (imageFiles.length < files.length) {
    ui.toast('已忽略非图片文件')
  }
  uploadImageFiles(imageFiles)
}

function removeImage(index: number) {
  images.value = images.value.filter((_, i) => i !== index)
}

/** 点击评论图片打开阅览器，按该条评论的图片顺序翻阅 */
function openViewer(list: string[], index: number) {
  if (!list.length) return
  viewer.value = { images: [...list], index }
}

function closeViewer() {
  viewer.value = null
}

function stepViewer(step: number) {
  if (!viewer.value) return
  const total = viewer.value.images.length
  viewer.value.index = (viewer.value.index + step + total) % total
}

function onViewerKey(event: KeyboardEvent) {
  if (!viewer.value) return
  if (event.key === 'Escape') {
    closeViewer()
  } else if (event.key === 'ArrowLeft') {
    stepViewer(-1)
  } else if (event.key === 'ArrowRight') {
    stepViewer(1)
  }
}

/** 判断当前用户能否删除：超管、评论人本人或文章作者（与后端权限一致） */
function canDelete(item: CommentItem): boolean {
  const me = userStore.userInfo?.id
  if (!me || item.id <= 0) return false
  return userStore.isAdmin || me === item.userId || me === props.authorId
}

/** 发表成功后把新评论并入本地列表：回复挂到对应顶层评论下，顶级评论置顶 */
function insertComment(item: CommentItem) {
  // 回复：parentId 非 0，rootId 指向所属顶层评论
  if (item.rootId && item.rootId !== item.id) {
    const root = comments.value.find((thread) => thread.id === item.rootId)
    if (root) {
      // 后端口径：回复不影响顶级评论数
      root.replies.push(item)
      // 新回复落在折叠区里会看不见，顺手展开这条评论的回复
      expandedThreads.value.add(root.id)
      return
    }
    // 找不到所属评论（例如父评论刚被删除），回源刷新保证数据一致
    load(true)
    return
  }
  comments.value.unshift({ ...item, replies: [] })
  total.value += 1
  emit('update:count', total.value)
}

async function submit() {
  const text = content.value.trim()
  if ((!text && !images.value.length) || submitting.value || uploading.value) return
  if (!requireLogin()) return

  submitting.value = true
  const target = replyTarget.value
  const me = userStore.userInfo
  try {
    // 后端只返回 commentId / rootId，评论主体由前端按提交内容就地拼装
    const created = await createArticleComment({
      articleId: props.articleId,
      content: text,
      parentId: target?.id ?? 0,
      images: images.value,
    })
    const item: CommentItem = {
      id: created.commentId,
      articleId: props.articleId,
      userId: me?.id ?? 0,
      rootId: created.rootId,
      parentId: target?.id ?? 0,
      replyToUserId: target?.userId ?? 0,
      replyToUser: target?.user ?? null,
      content: text,
      images: [...images.value],
      likeCount: 0,
      isLiked: false,
      user: { id: me?.id ?? 0, name: me?.name ?? '我', avatar: me?.avatar ?? '' },
      createdAt: new Date().toISOString(),
    }
    insertComment(item)
    resetComposer()
    ui.toast(target ? '回复已发布' : '评论已发布')
  } catch (error: unknown) {
    ui.toastError(error instanceof Error ? error.message : '评论发布失败，请稍后重试')
  } finally {
    submitting.value = false
  }
}

async function handleDelete(item: CommentItem, thread?: CommentThread) {
  // thread 有值表示删的是该顶层评论下的回复，否则删的是顶层评论
  const isRoot = !thread
  const replyCount = thread
    ? thread.replies.length
    : (comments.value.find((comment) => comment.id === item.id)?.replies.length ?? 0)
  const ok = await ui.confirm({
    title: '删除评论',
    message:
      isRoot && replyCount > 0
        ? `确定要删除这条评论吗？该评论下的 ${replyCount} 条回复将随之不再展示。`
        : '确定要删除这条评论吗？删除后不可恢复。',
    confirmText: '确认删除',
    danger: true,
  })
  if (!ok) return

  try {
    await deleteArticleComment(item.id)
    if (thread) {
      // 删除的是回复：后端只删这一条，其余回复保留
      thread.replies = thread.replies.filter((reply) => reply.id !== item.id)
      ui.toast('评论已删除')
      return
    }
    // 删除的是顶层评论：后端不级联删除，但其回复失去入口，列表不再返回，这里整体移除
    comments.value = comments.value.filter((comment) => comment.id !== item.id)
    total.value = Math.max(0, total.value - 1)
    emit('update:count', total.value)
    ui.toast(replyCount > 0 ? '评论已删除，其下的回复不再展示' : '评论已删除')
  } catch (error: unknown) {
    ui.toastError(error instanceof Error ? error.message : '删除失败，请稍后重试')
  }
}

// 阅览器打开时锁定页面滚动，并支持 Esc / ← / → 快捷键
watch(viewer, (value) => {
  if (value) {
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onViewerKey)
  } else {
    document.body.style.overflow = ''
    window.removeEventListener('keydown', onViewerKey)
  }
})

onUnmounted(() => {
  window.removeEventListener('keydown', onViewerKey)
  document.body.style.overflow = ''
})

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
  <section class="comments" :class="{ 'has-reply-bar': replyTarget }">
    <header class="comments-head">
      <h2>评论</h2>
      <span class="comments-count">共 {{ formatNumber(total) }} 条</span>
    </header>

    <div v-if="!isLoggedIn" class="login-tip">
      <p>登录后参与讨论，和作者、读者聊聊这篇内容。</p>
      <button class="btn btn-coral btn-sm" type="button" @click="requireLogin()">去登录</button>
    </div>

    <div v-else-if="!replyTarget" class="composer">
      <span class="avatar">
        <img v-if="userStore.userInfo?.avatar" :src="userStore.userInfo.avatar" alt="我的头像" />
        <template v-else>{{ initialOf(userStore.userName || '我') }}</template>
      </span>

      <div
        class="composer-box"
        :class="{ dragging }"
        @dragenter.prevent="onDragEnter"
        @dragover.prevent="onDragOver"
        @dragleave.prevent="onDragLeave"
        @drop.prevent="onDrop"
      >
        <div v-if="dragging" class="drop-mask">松开鼠标，上传图片</div>

        <div v-if="images.length || uploading" class="image-preview">
          <div v-for="(src, index) in images" :key="src" class="image-thumb">
            <img :src="src" alt="待发送图片" />
            <button type="button" class="image-remove" @click="removeImage(index)">×</button>
          </div>
          <div v-if="uploading" class="image-thumb uploading-thumb">上传中…</div>
        </div>

        <textarea
          ref="textareaRef"
          v-model="content"
          placeholder="留下你的精彩评论…"
          maxlength="1000"
          rows="2"
          @paste="onPaste"
        ></textarea>

        <div class="composer-bar">
          <button
            class="tool-btn"
            type="button"
            :disabled="uploading || images.length >= MAX_IMAGES"
            @click="pickImages"
          >
            图片{{ images.length ? ` ${images.length}/${MAX_IMAGES}` : '' }}
          </button>
          <span class="hint">{{ content.length }}/1000</span>
          <button
            class="send-btn"
            type="button"
            :disabled="(!content.trim() && !images.length) || submitting || uploading"
            @click="submit"
          >
            {{ submitting ? '发送中…' : '发布' }}
          </button>
        </div>
      </div>
    </div>

    <!-- 顶部输入框与底部浮层共用同一个选图入口，避免浮层出现时 ref 丢失 -->
    <input
      ref="imageInputRef"
      type="file"
      accept="image/jpeg,image/png,image/gif,image/webp"
      multiple
      hidden
      @change="onImagesChange"
    />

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

    <ul v-else class="comment-list">
      <li v-for="item in comments" :key="item.id" :data-cid="item.id" class="comment">
        <a
          class="avatar sm avatar-link"
          href="javascript:void(0)"
          :title="`查看 ${item.user?.name || 'TA'} 的主页`"
          @click.prevent="openUser(item.userId)"
        >
          <img v-if="item.user?.avatar" :src="item.user.avatar" :alt="item.user.name" />
          <template v-else>{{ initialOf(item.user?.name || '匿') }}</template>
        </a>

        <div class="comment-body" @click="onCommentClick($event, item)">
          <div class="meta">
            <a
              class="name name-link"
              href="javascript:void(0)"
              :title="`查看 ${item.user?.name || 'TA'} 的主页`"
              @click.prevent="openUser(item.userId)"
              >{{ item.user?.name || '匿名用户' }}</a
            >
            <span v-if="item.userId === authorId" class="badge-author">作者</span>
          </div>

          <p v-if="item.content" class="comment-text">
            <span v-if="item.replyToUser" class="reply-to">回复 @{{ item.replyToUser.name }}：</span
            >{{ item.content }}
          </p>

          <div v-if="item.images?.length" class="comment-images">
            <button
              v-for="(src, index) in item.images"
              :key="index"
              class="comment-image"
              type="button"
              title="查看大图"
              @click="openViewer(item.images, index)"
            >
              <img :src="src" alt="评论图片" loading="lazy" />
            </button>
          </div>

          <div class="sub">
            <span class="c-time">{{ timeLabel(item.createdAt) }}</span>
            <button type="button" class="link-btn" @click="startReply(item)">回复</button>
            <button v-if="canDelete(item)" type="button" class="link-btn" @click="handleDelete(item)">
              删除
            </button>
          </div>

          <div v-if="item.replies?.length" class="replies">
            <div
              v-for="reply in visibleReplies(item)"
              :key="reply.id"
              :data-cid="reply.id"
              class="reply"
            >
              <a
                class="avatar xs avatar-link"
                href="javascript:void(0)"
                :title="`查看 ${reply.user?.name || 'TA'} 的主页`"
                @click.prevent="openUser(reply.userId)"
              >
                <img v-if="reply.user?.avatar" :src="reply.user.avatar" :alt="reply.user.name" />
                <template v-else>{{ initialOf(reply.user?.name || '匿') }}</template>
              </a>

              <div class="reply-body" @click="onCommentClick($event, reply)">
                <div class="meta">
                  <a
                    class="name name-link"
                    href="javascript:void(0)"
                    :title="`查看 ${reply.user?.name || 'TA'} 的主页`"
                    @click.prevent="openUser(reply.userId)"
                    >{{ reply.user?.name || '匿名用户' }}</a
                  >
                  <span v-if="reply.userId === authorId" class="badge-author">作者</span>
                </div>

                <p v-if="reply.content" class="comment-text">
                  <span v-if="reply.replyToUser" class="reply-to"
                    >回复 @{{ reply.replyToUser.name }}：</span
                  >{{ reply.content }}
                </p>

                <div v-if="reply.images?.length" class="comment-images">
                  <button
                    v-for="(src, index) in reply.images"
                    :key="index"
                    class="comment-image"
                    type="button"
                    title="查看大图"
                    @click="openViewer(reply.images, index)"
                  >
                    <img :src="src" alt="评论图片" loading="lazy" />
                  </button>
                </div>

                <div class="sub">
                  <span class="c-time">{{ timeLabel(reply.createdAt) }}</span>
                  <button type="button" class="link-btn" @click="startReply(reply)">回复</button>
                  <button
                    v-if="canDelete(reply)"
                    type="button"
                    class="link-btn"
                    @click="handleDelete(reply, item)"
                  >
                    删除
                  </button>
                </div>
              </div>

              <div class="like-col small">
                <button
                  class="like-btn"
                  :class="{ liked: reply.isLiked }"
                  :disabled="likePending.has(reply.id)"
                  :title="reply.isLiked ? '取消点赞' : '点赞'"
                  type="button"
                  @click="toggleLike(reply)"
                >
                  {{ reply.isLiked ? '♥' : '♡' }}
                </button>
                <span class="like-num">{{
                  reply.likeCount > 0 ? formatNumber(reply.likeCount) : '赞'
                }}</span>
              </div>
            </div>

            <button
              v-if="item.replies.length > PREVIEW_REPLIES"
              class="expand-btn"
              type="button"
              @click="toggleReplies(item.id)"
            >
              {{
                expandedThreads.has(item.id)
                  ? '收起回复'
                  : `展开 ${item.replies.length - PREVIEW_REPLIES} 条回复`
              }}
              <span class="chevron" :class="{ up: expandedThreads.has(item.id) }">⌄</span>
            </button>
          </div>
        </div>

        <div class="like-col">
          <button
            class="like-btn"
            :class="{ liked: item.isLiked }"
            :disabled="likePending.has(item.id)"
            :title="item.isLiked ? '取消点赞' : '点赞'"
            type="button"
            @click="toggleLike(item)"
          >
            {{ item.isLiked ? '♥' : '♡' }}
          </button>
          <span class="like-num">{{
            item.likeCount > 0 ? formatNumber(item.likeCount) : '赞'
          }}</span>
        </div>
      </li>
    </ul>

    <button
      v-if="!loading && !loadFailed && hasMore && remainingCount > 0"
      class="more-comments"
      type="button"
      :disabled="loadingMore"
      @click="loadMore"
    >
      {{ loadingMore ? '加载中…' : `查看其余 ${remainingCount} 条讨论 ↓` }}
    </button>
  </section>

  <!-- 底部浮层回复栏：评论在页面靠下时也能边看上下文边回复 -->
  <Teleport to="body">
    <div v-if="isLoggedIn && replyTarget" class="reply-bar">
      <div class="reply-bar-inner">
        <div class="reply-bar-head">
          <span>回复 <b>@{{ replyTarget.user?.name || '这条评论' }}</b></span>
          <button class="close-btn" type="button" aria-label="取消回复" @click="clearReply">
            ✕
          </button>
        </div>

        <div
          class="reply-bar-body"
          :class="{ dragging }"
          @dragenter.prevent="onDragEnter"
          @dragover.prevent="onDragOver"
          @dragleave.prevent="onDragLeave"
          @drop.prevent="onDrop"
        >
          <div v-if="dragging" class="drop-mask">松开鼠标，上传图片</div>

          <div v-if="images.length || uploading" class="image-preview">
            <div v-for="(src, index) in images" :key="src" class="image-thumb">
              <img :src="src" alt="待发送图片" />
              <button type="button" class="image-remove" @click="removeImage(index)">×</button>
            </div>
            <div v-if="uploading" class="image-thumb uploading-thumb">上传中…</div>
          </div>

          <textarea
            ref="replyTextareaRef"
            v-model="content"
            :placeholder="`回复 ${replyTarget.user?.name || '这条评论'}…`"
            maxlength="1000"
            rows="1"
            @paste="onPaste"
            @keydown.enter.exact.prevent="submit"
            @keydown.esc="clearReply"
          ></textarea>

          <div class="reply-bar-foot">
            <button
              class="tool-btn"
              type="button"
              :disabled="uploading || images.length >= MAX_IMAGES"
              @click="pickImages"
            >
              图片{{ images.length ? ` ${images.length}/${MAX_IMAGES}` : '' }}
            </button>
            <span class="hint">{{ content.length }}/1000</span>
            <button
              class="send-btn"
              type="button"
              :disabled="(!content.trim() && !images.length) || submitting || uploading"
              @click="submit"
            >
              {{ submitting ? '发送中…' : '回复' }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>

  <Teleport to="body">
    <div v-if="viewer" class="image-viewer" @click.self="closeViewer">
      <button class="viewer-close" type="button" aria-label="关闭" @click="closeViewer">×</button>
      <button
        v-if="viewerHasMultiple"
        class="viewer-nav prev"
        type="button"
        aria-label="上一张"
        @click.stop="stepViewer(-1)"
      >
        ‹
      </button>
      <img class="viewer-image" :src="viewerImage" alt="评论图片" />
      <button
        v-if="viewerHasMultiple"
        class="viewer-nav next"
        type="button"
        aria-label="下一张"
        @click.stop="stepViewer(1)"
      >
        ›
      </button>
      <p v-if="viewerHasMultiple" class="viewer-count">{{ viewerIndex }} / {{ viewerTotal }}</p>
    </div>
  </Teleport>
</template>

<style scoped>
.comments {
  /* 点赞列宽度与列间距：顶层评论和回复共用，回复区靠它们反推缩进 */
  --like-col: 40px;
  --col-gap: 10px;
  margin-top: 44px;
  padding-top: 26px;
  border-top: 1px solid var(--line);
}

.comments-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
}

.comments-head h2 {
  margin: 0;
  font-family: inherit;
  font-size: 24px;
  font-weight: 500;
}

.comments-count {
  color: var(--muted);
  font-family: consolas, Menlo, monospace;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.login-tip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  margin: 18px 0 4px;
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

/* 头像：统一圆形，三档尺寸 */
.avatar {
  display: grid;
  place-items: center;
  overflow: hidden;
  flex: 0 0 auto;
  border-radius: 50%;
  background: var(--coral);
  color: #fff;
  font-family: inherit;
}

.avatar {
  width: 36px;
  height: 36px;
  font-size: 14px;
}

.avatar.sm {
  width: 34px;
  height: 34px;
  font-size: 13px;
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

/* 发布框：头像 + 卡片式输入区 */
.composer {
  display: grid;
  grid-template-columns: 36px minmax(0, 1fr);
  gap: 12px;
  margin: 18px 0 6px;
  align-items: start;
}

.composer-box {
  position: relative;
  padding: 10px 12px 8px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface);
  transition:
    border-color 0.15s ease,
    background 0.15s ease;
}

.composer-box:focus-within {
  border-color: var(--ink);
  background: #fff;
}

.composer-box.dragging textarea {
  opacity: 0.4;
}

.drop-mask {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: grid;
  place-items: center;
  border: 1px dashed var(--coral);
  border-radius: 12px;
  background: rgba(251, 250, 247, 0.92);
  color: var(--coral-dark);
  font-size: 12px;
  font-weight: 700;
  pointer-events: none;
}

.composer-box textarea {
  display: block;
  width: 100%;
  min-height: 44px;
  padding: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--ink);
  font-size: 13.5px;
  line-height: 1.7;
  resize: vertical;
}

.composer-box textarea::placeholder {
  color: #a9b3ae;
}

.composer-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 6px;
}

.hint {
  color: var(--muted);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}

.tool-btn {
  padding: 3px 9px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: transparent;
  color: var(--muted);
  font-size: 11px;
  font-weight: 700;
}

.tool-btn:hover:not(:disabled) {
  border-color: var(--coral);
  color: var(--coral-dark);
}

.tool-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.send-btn {
  margin-left: auto;
  padding: 5px 18px;
  border: 0;
  border-radius: 999px;
  background: var(--coral);
  color: #fff;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.02em;
  transition: background 0.15s ease;
}

.send-btn:hover:not(:disabled) {
  background: var(--coral-dark);
}

.send-btn:disabled {
  background: #eceee9;
  color: #a9b3ae;
  cursor: not-allowed;
}

.image-preview {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 10px;
}

.image-thumb {
  position: relative;
  width: 68px;
  height: 68px;
  overflow: hidden;
  border-radius: 8px;
  background: #fff;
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
  width: 18px;
  height: 18px;
  padding: 0;
  border-radius: 50%;
  background: rgba(24, 34, 31, 0.68);
  color: #fff;
  font-size: 12px;
  line-height: 1;
}

.image-remove:hover {
  background: var(--coral-dark);
}

.uploading-thumb {
  display: grid;
  place-items: center;
  border: 1px dashed var(--line);
  color: var(--muted);
  font-size: 10px;
}

/* 评论列表 */
.comment-list {
  margin: 6px 0 0;
  padding: 0;
  list-style: none;
}

.comment {
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr) var(--like-col);
  gap: var(--col-gap);
  padding: 18px 0;
  border-top: 1px solid rgba(24, 34, 31, 0.06);
}

.comment:first-child {
  border-top: 0;
}

.comment-body {
  min-width: 0;
  /* 整块可点即回复，用光标给出可操作提示 */
  cursor: pointer;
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

.comment-images {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 8px;
}

.comment-images img {
  width: 88px;
  height: 88px;
  border-radius: 6px;
  background: var(--surface);
  object-fit: cover;
}

.comment-image {
  display: block;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  line-height: 0;
  cursor: zoom-in;
}

.comment-image:hover img {
  opacity: 0.88;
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

/* 回复区：向右吃掉「点赞列 + 列间距」，这样回复的点赞列与顶层落在同一条竖线上 */
.replies {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 12px;
  margin-right: calc(-1 * (var(--like-col) + var(--col-gap)));
}

.reply {
  display: grid;
  grid-template-columns: 26px minmax(0, 1fr) var(--like-col);
  gap: var(--col-gap);
}

/* 展开按钮与回复文字左对齐，避开头像列 */
.replies .expand-btn {
  align-self: flex-start;
  margin-left: calc(26px + var(--col-gap));
}

.reply-body {
  min-width: 0;
  cursor: pointer;
}

.reply .comment-text {
  margin-bottom: 6px;
  font-size: 13px;
}

.reply .comment-images img {
  width: 72px;
  height: 72px;
}

.expand-btn {
  display: inline-flex;
  align-self: flex-start;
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

/* 点赞列：图标在上、数字在下，固定在右侧 */
.like-col {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  padding-top: 2px;
  /* 关键：默认 stretch 会被拉成整条评论的高度（含下方回复），
     透明盒子会盖住回复的点赞按钮，让子评论点不动 */
  align-self: start;
}

.like-btn {
  padding: 0;
  border: 0;
  background: transparent;
  color: #9aa6a1;
  font-size: 19px;
  line-height: 1;
  transition:
    color 0.15s ease,
    transform 0.15s ease;
}

.like-btn:hover:not(:disabled) {
  color: var(--coral);
  transform: scale(1.08);
}

.like-btn.liked {
  color: var(--coral);
}

.like-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.like-num {
  color: #a2ada8;
  font-size: 10.5px;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}

.like-col.small .like-btn {
  font-size: 16px;
}

.like-col.small .like-num {
  font-size: 9.5px;
}

.comments-state {
  padding: 40px 0;
  text-align: center;
  color: var(--muted);
  font-size: 13px;
}

/* 回复浮层：固定在视口底部，遮住的高度用列表内边距补回来 */
.comments.has-reply-bar {
  padding-bottom: 250px;
}

.reply-bar {
  position: fixed;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 900;
  padding: 16px 16px calc(16px + env(safe-area-inset-bottom, 0px));
  border-top: 1px solid var(--line);
  background: rgba(251, 250, 247, 0.97);
  box-shadow: 0 -12px 32px rgba(24, 34, 31, 0.08);
  backdrop-filter: blur(10px);
  animation: reply-bar-in 0.18s ease;
}

@keyframes reply-bar-in {
  from {
    transform: translateY(100%);
  }

  to {
    transform: translateY(0);
  }
}

.reply-bar-inner {
  max-width: 780px;
  margin: 0 auto;
}

.reply-bar-head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;
  color: var(--muted);
  font-size: 11.5px;
}

.reply-bar-head b {
  color: var(--coral-dark);
  font-weight: 700;
}

.close-btn {
  margin-left: auto;
  padding: 0 2px;
  border: 0;
  background: transparent;
  color: var(--muted);
  font-size: 13px;
  line-height: 1;
}

.close-btn:hover {
  color: var(--coral-dark);
}

.reply-bar-body {
  position: relative;
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: #fff;
  transition: border-color 0.15s ease;
}

.reply-bar-body:focus-within {
  border-color: var(--ink);
}

.reply-bar-body textarea {
  display: block;
  width: 100%;
  min-height: 68px;
  max-height: 42vh;
  padding: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--ink);
  font-size: 13.5px;
  line-height: 1.7;
  resize: none;
}

.reply-bar-body textarea::placeholder {
  color: #a9b3ae;
}

.reply-bar-foot {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 10px;
}

.reply-bar-foot .send-btn {
  margin-left: auto;
  padding: 7px 22px;
  font-size: 12.5px;
}

.reply-bar .tool-btn {
  padding: 5px 12px;
  font-size: 11.5px;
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

.more-comments {
  display: block;
  width: 100%;
  margin-top: 8px;
  padding: 14px;
  border: 1px dashed var(--line);
  border-radius: 10px;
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

.image-viewer {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: grid;
  place-items: center;
  padding: 48px 56px;
  background: rgba(12, 18, 15, 0.9);
}

.viewer-image {
  max-width: min(1200px, 92vw);
  max-height: 86vh;
  object-fit: contain;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.35);
}

.viewer-close {
  position: absolute;
  top: 18px;
  right: 20px;
  width: 36px;
  height: 36px;
  padding: 0;
  background: transparent;
  color: #fff;
  font-size: 26px;
  line-height: 1;
}

.viewer-close:hover {
  color: var(--coral);
}

.viewer-nav {
  position: absolute;
  top: 50%;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  padding: 0;
  transform: translateY(-50%);
  background: rgba(255, 255, 255, 0.12);
  color: #fff;
  font-size: 24px;
  line-height: 1;
}

.viewer-nav:hover {
  background: var(--coral);
}

.viewer-nav.prev {
  left: 18px;
}

.viewer-nav.next {
  right: 18px;
}

.viewer-count {
  position: absolute;
  bottom: 22px;
  margin: 0;
  color: #cfd8d3;
  font-family: consolas, Menlo, monospace;
  font-size: 12px;
}

@media (max-width: 600px) {
  .comments {
    --like-col: 34px;
    --col-gap: 8px;
  }

  .comment {
    grid-template-columns: 30px minmax(0, 1fr) var(--like-col);
    gap: var(--col-gap);
    padding: 16px 0;
  }

  .avatar.sm {
    width: 30px;
    height: 30px;
    font-size: 12px;
  }

  .comment-text {
    font-size: 13.5px;
  }

  .comment-images img {
    width: 74px;
    height: 74px;
  }

  .composer-bar {
    flex-wrap: wrap;
  }

  .hint {
    order: 3;
    width: 100%;
  }

  .login-tip {
    flex-direction: column;
    align-items: stretch;
  }

  .image-viewer {
    padding: 60px 16px;
  }

  .viewer-nav {
    width: 36px;
    height: 36px;
  }

  .comments.has-reply-bar {
    padding-bottom: 300px;
  }

  .reply-bar {
    padding-left: 12px;
    padding-right: 12px;
  }
}
</style>
