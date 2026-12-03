<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { createArticleComment, deleteArticleComment, listArticleComments } from '@/api/comment'
import { uploadFiles } from '@/api/file'
import { useUiStore } from '@/stores/ui'
import { useUserStore } from '@/stores/user'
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
  <section class="comments">
    <div class="comments-head">
      <h2>评论<span>{{ formatNumber(total) }}</span></h2>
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
        <div
          class="composer-body"
          :class="{ dragging }"
          @dragenter.prevent="onDragEnter"
          @dragover.prevent="onDragOver"
          @dragleave.prevent="onDragLeave"
          @drop.prevent="onDrop"
        >
          <div v-if="dragging" class="drop-mask">松开鼠标，上传图片</div>
          <div v-if="replyTarget" class="reply-tip">
            正在回复 {{ replyTarget.user?.name || '这条评论' }}
            <button type="button" @click="clearReply">取消</button>
          </div>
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
            :placeholder="
              replyTarget
                ? `回复 ${replyTarget.user?.name || '这条评论'}…`
                : '说说你的想法，可以配图一起发送…'
            "
            maxlength="1000"
            rows="3"
            @paste="onPaste"
          ></textarea>
          <div class="composer-foot">
            <div class="composer-tools">
              <button
                class="image-btn"
                type="button"
                :disabled="uploading || images.length >= MAX_IMAGES"
                @click="pickImages"
              >
                ＋ 图片
              </button>
              <span class="hint">
                {{ content.length }}/1000 · {{ images.length }}/{{ MAX_IMAGES }} 图 · 支持
                JPG/PNG/GIF/WebP
              </span>
            </div>
            <button
              class="btn btn-coral btn-sm"
              type="button"
              :disabled="(!content.trim() && !images.length) || submitting || uploading"
              @click="submit"
            >
              {{ submitting ? '发布中…' : replyTarget ? '发布回复' : '发布评论' }}
            </button>
          </div>
          <input
            ref="imageInputRef"
            type="file"
            accept="image/jpeg,image/png,image/gif,image/webp"
            multiple
            hidden
            @change="onImagesChange"
          />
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
            <span v-if="item.userId === authorId" class="badge-author">作者</span>
            <span class="c-time">{{ timeLabel(item.createdAt) }}</span>
          </div>
          <p v-if="item.content" class="comment-text">
            <span v-if="item.replyToUser" class="reply-to">回复 @{{ item.replyToUser.name }}：</span>{{ item.content }}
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
                  <span v-if="reply.userId === authorId" class="badge-author">作者</span>
                  <span class="c-time">{{ timeLabel(reply.createdAt) }}</span>
                </div>
                <p v-if="reply.content" class="comment-text">
                  <span v-if="reply.replyToUser" class="reply-to">回复 @{{ reply.replyToUser.name }}：</span>{{ reply.content }}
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
        {{ loadingMore ? '加载中…' : `查看其余 ${remainingCount} 条讨论 ↓` }}
      </button>
    </template>
  </section>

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

.composer-body {
  position: relative;
}

.composer-body.dragging textarea {
  border-color: var(--coral);
  background: var(--coral-tint);
}

.drop-mask {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: grid;
  place-items: center;
  border: 1px dashed var(--coral);
  background: rgba(251, 250, 247, 0.92);
  color: var(--coral-dark);
  font-size: 12px;
  font-weight: 700;
  pointer-events: none;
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

.composer-tools {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.image-btn {
  flex: 0 0 auto;
  padding: 4px 8px;
  border: 1px solid var(--line);
  background: transparent;
  color: var(--muted);
  font-size: 11px;
  font-weight: 700;
}

.image-btn:hover:not(:disabled) {
  border-color: var(--coral);
  color: var(--coral-dark);
}

.image-btn:disabled {
  opacity: 0.55;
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
  width: 76px;
  height: 76px;
  border: 1px solid var(--line);
  overflow: hidden;
  background: var(--surface);
}

.image-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.image-remove {
  position: absolute;
  top: 2px;
  right: 2px;
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  padding: 0;
  background: rgba(24, 34, 31, 0.72);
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
  color: var(--muted);
  font-size: 10px;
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

.comment-image {
  display: block;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: zoom-in;
  line-height: 0;
}

.comment-image:hover img {
  border-color: var(--coral);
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
  font-family: 'DM Mono', monospace;
  font-size: 12px;
}

@media (max-width: 600px) {
  .image-viewer {
    padding: 60px 16px;
  }

  .viewer-nav {
    width: 36px;
    height: 36px;
  }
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

  .composer-tools {
    flex-wrap: wrap;
  }

  .login-tip {
    flex-direction: column;
    align-items: stretch;
  }
}
</style>
