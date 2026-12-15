<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'
import { getArticleInfo, deleteArticle, getUserArticleList } from '@/api/article'
import { useUserStore } from '@/stores/user'
import { useUiStore } from '@/stores/ui'
import { useReactions } from '@/composables/useReactions'
import CommentSection from '@/components/CommentSection.vue'
import { renderMarkdown } from '@/utils/markdown'
import { formatNumber, initialOf } from '@/utils/format'
import type { ArticleInfo, ArticleListItem } from '@/types'

interface TocItem {
  id: string
  level: number
  text: string
}

const route = useRoute()
const router = useRouter()
const userStore = useUserStore()
const ui = useUiStore()
const { isLiked, isSaved, isFollowed, toggleLiked, toggleSaved, toggleFollow, ensureReactions } =
  useReactions()

const article = ref<ArticleInfo | null>(null)
const renderedContent = ref('')
const loading = ref(true)
const notFound = ref(false)
const noPermission = ref(false)
const authorArticles = ref<ArticleListItem[]>([])
const authorArticlesLoading = ref(false)
const coverFailed = ref(false)
const reacting = ref(false)
/** 评论数，评论区加载完成后回填；null 表示尚未拿到 */
const commentCount = ref<number | null>(null)
/** 目录：从正文的 h2 / h3 自动提取 */
const toc = ref<TocItem[]>([])
const activeToc = ref('')

const isOwner = computed(
  () => Boolean(article.value) && userStore.userInfo?.id === article.value?.userId,
)
const followedAuthor = computed(() => (article.value ? isFollowed(article.value.userId) : false))
const bannerStyle = computed(() => {
  const cover = article.value?.cover && !coverFailed.value ? article.value.cover : ''
  return { backgroundImage: `url(${cover || '/img/mc_background.jpg'})` }
})
const dateLabel = computed(() => (article.value?.createdAt || '').slice(0, 10))

watch(article, async (val) => {
  renderedContent.value = val?.content ? await renderMarkdown(val.content) : ''
  ui.setPageHasHero(Boolean(val))
  if (val?.userId) fetchAuthorArticles(val.userId, val.id)
  await nextTick()
  buildToc()
})

/** 给正文章节补锚点并生成目录 */
function buildToc() {
  const container = document.querySelector('.detail-content')
  if (!container) {
    toc.value = []
    return
  }
  const headings = Array.from(container.querySelectorAll('h2, h3')) as HTMLElement[]
  const items: TocItem[] = headings.map((heading, index) => {
    if (!heading.id) heading.id = `section-${index + 1}`
    return {
      id: heading.id,
      level: heading.tagName === 'H2' ? 2 : 3,
      text: heading.textContent || '',
    }
  })
  toc.value = items
}

/** 未登录时提示并跳转登录页 */
function requireLogin(): boolean {
  if (userStore.isLoggedIn) return true
  ui.toast('请先登录后再操作')
  router.push({ path: '/login', query: { redirect: route.fullPath } })
  return false
}

async function fetchAuthorArticles(userId: number, currentArticleId: number) {
  authorArticlesLoading.value = true
  try {
    const res = await getUserArticleList(userId, 1, 10)
    authorArticles.value = res.list.filter((item) => item.id !== currentArticleId).slice(0, 6)
  } catch {
    authorArticles.value = []
  } finally {
    authorArticlesLoading.value = false
  }
}

async function fetchArticle(id: number) {
  if (!id) {
    router.replace('/')
    return
  }
  loading.value = true
  notFound.value = false
  noPermission.value = false
  coverFailed.value = false
  commentCount.value = null
  try {
    article.value = await getArticleInfo(id)
    // 同步当前用户的点赞/收藏/关注状态（已加载则跳过）
    ensureReactions().catch(() => {})
  } catch (error: unknown) {
    article.value = null
    const message = error instanceof Error ? error.message : ''
    if (message.includes('无权查看')) {
      noPermission.value = true
    } else {
      notFound.value = true
    }
    ui.toastError(message || '文章不存在')
  } finally {
    loading.value = false
  }
}

async function onLike() {
  if (!article.value || !requireLogin() || reacting.value) return
  reacting.value = true
  try {
    const nowLiked = await toggleLiked(article.value.id)
    // 本地同步点赞数：点赞 +1，取消 -1
    article.value.likeCount = Math.max(0, article.value.likeCount + (nowLiked ? 1 : -1))
    ui.toast(nowLiked ? '已点赞这篇文章' : '已取消点赞')
  } catch (error: unknown) {
    ui.toastError(error instanceof Error ? error.message : '操作失败，请稍后重试')
  } finally {
    reacting.value = false
  }
}

async function onSave() {
  if (!article.value || !requireLogin() || reacting.value) return
  reacting.value = true
  try {
    const nowSaved = await toggleSaved(article.value.id)
    // 后端已同步收藏数，前端乐观 ±1 保持一致
    article.value.favoriteCount = Math.max(0, article.value.favoriteCount + (nowSaved ? 1 : -1))
    ui.toast(nowSaved ? '已收藏这篇文章' : '已取消收藏')
  } catch (error: unknown) {
    ui.toastError(error instanceof Error ? error.message : '操作失败，请稍后重试')
  } finally {
    reacting.value = false
  }
}

async function onFollow() {
  if (!article.value || !requireLogin() || reacting.value) return
  reacting.value = true
  try {
    const nowFollowing = await toggleFollow(article.value.userId)
    const authorName = article.value.author?.name || '作者'
    ui.toast(nowFollowing ? `已关注 ${authorName}` : `已取消关注 ${authorName}`)
  } catch (error: unknown) {
    ui.toastError(error instanceof Error ? error.message : '操作失败，请稍后重试')
  } finally {
    reacting.value = false
  }
}

function goToEdit() {
  if (article.value) router.push(`/articles/${article.value.id}/edit`)
}

/** 评论区加载完成或评论数变化时同步头部展示 */
function onCommentCount(count: number) {
  commentCount.value = count
}

/** 目录点击：滚动到对应章节，避开固定导航 */
function scrollToSection(id: string) {
  const target = document.getElementById(id)
  if (!target) return
  const top = target.getBoundingClientRect().top + window.scrollY - 80
  window.scrollTo({ top, behavior: 'smooth' })
  activeToc.value = id
}

/** 滚动时高亮当前阅读到的章节 */
function onScroll() {
  if (!toc.value.length) return
  let current = toc.value[0]?.id ?? ''
  toc.value.forEach((item) => {
    const el = document.getElementById(item.id)
    if (el && el.getBoundingClientRect().top <= 120) current = item.id
  })
  activeToc.value = current
}

async function handleDelete() {
  if (!article.value) return
  const ok = await ui.confirm({
    title: '删除文章',
    message: `确定要删除《${article.value.title}》吗？此操作不可撤销。`,
    confirmText: '确认删除',
    danger: true,
  })
  if (!ok) return
  try {
    await deleteArticle(article.value.id)
    ui.toast('文章已删除')
    router.push('/my-articles')
  } catch (error: unknown) {
    ui.toastError(error instanceof Error ? error.message : '删除失败，请稍后重试')
  }
}

onMounted(() => {
  fetchArticle(Number(route.params.id))
  window.addEventListener('scroll', onScroll, { passive: true })
})

onBeforeUnmount(() => {
  window.removeEventListener('scroll', onScroll)
  ui.setPageHasHero(false)
})

onBeforeRouteUpdate((to) => {
  window.scrollTo({ top: 0 })
  fetchArticle(Number(to.params.id))
})
</script>

<template>
  <div class="article-page">
    <div v-if="loading" class="state-card">
      <div class="state-block">
        <div class="spinner"></div>
        <p>正在读取文章…</p>
      </div>
    </div>

    <div v-else-if="notFound" class="state-card">
      <div class="state-block">
        <p class="state-title">文章不存在</p>
        <p>它可能已被作者删除，或链接有误。</p>
        <router-link class="text-button" to="/articles" style="display: inline-block; margin-top: 14px">
          去文章列表看看 →
        </router-link>
      </div>
    </div>

    <div v-else-if="noPermission" class="state-card">
      <div class="state-block">
        <p class="state-title">无权查看</p>
        <p>这是一篇私密文章，仅作者本人可以查看。如果你是作者，请先登录后再试。</p>
        <div class="state-actions">
          <router-link class="text-button" :to="{ path: '/login', query: { redirect: route.fullPath } }">
            登录后查看 →
          </router-link>
          <router-link class="text-button" to="/articles">去文章列表看看 →</router-link>
        </div>
      </div>
    </div>

    <template v-else-if="article">
      <!-- 文章头图：标题与元信息叠在封面之上 -->
      <header class="post-bg" id="page-header" :style="bannerStyle">
        <div id="post-info">
          <h1 class="post-title">{{ article.title }}</h1>
          <div id="post-meta">
            <span class="post-meta-date">
              <i class="far fa-calendar-alt post-meta-icon"></i>
              <span class="post-meta-label">发表于</span>
              <time>{{ dateLabel }}</time>
            </span>
            <span class="post-meta-separator">|</span>
            <span class="post-meta-author">
              <i class="fas fa-user post-meta-icon"></i>
              <a
                class="post-meta-author-link"
                href="javascript:void(0)"
                :title="isOwner ? '进入个人中心' : `查看 ${article.author?.name || '作者'} 的主页`"
                @click="router.push(isOwner ? '/profile' : `/user/${article.userId}`)"
              >
                {{ article.author?.name || '匿名作者' }}
              </a>
            </span>
            <span class="post-meta-separator">|</span>
            <span class="post-meta-view">
              <i class="far fa-eye post-meta-icon"></i>
              {{ formatNumber(article.viewCount) }} 阅读
            </span>
            <span class="post-meta-separator">|</span>
            <span class="post-meta-like">
              <i class="far fa-thumbs-up post-meta-icon"></i>
              {{ formatNumber(article.likeCount) }} 点赞
            </span>
            <span v-if="commentCount !== null" class="post-meta-separator">|</span>
            <span v-if="commentCount !== null" class="post-meta-comment">
              <i class="far fa-comment post-meta-icon"></i>
              {{ formatNumber(commentCount) }} 评论
            </span>
            <span v-if="article.isShow === false" class="post-meta-separator">|</span>
            <span v-if="article.isShow === false" class="post-meta-lock">
              <i class="fas fa-lock post-meta-icon"></i>
              私密文章
            </span>
          </div>
        </div>
      </header>

      <main class="layout" id="content-inner">
        <div id="post">
          <div id="article-container">
            <div v-if="article.summary" class="post-summary">
              <i class="fas fa-quote-left"></i>
              {{ article.summary }}
            </div>

            <div class="markdown-body detail-content" v-html="renderedContent"></div>

            <div class="post-reactions">
              <button
                :class="['post-reaction', { active: isLiked(article.id) }]"
                type="button"
                :disabled="reacting"
                @click="onLike"
              >
                <i :class="isLiked(article.id) ? 'fas fa-heart' : 'far fa-heart'"></i>
                {{ isLiked(article.id) ? '已点赞' : '点赞' }}
                <span>{{ formatNumber(article.likeCount) }}</span>
              </button>
              <button
                :class="['post-reaction', { active: isSaved(article.id) }]"
                type="button"
                :disabled="reacting"
                @click="onSave"
              >
                <i :class="isSaved(article.id) ? 'fas fa-star' : 'far fa-star'"></i>
                {{ isSaved(article.id) ? '已收藏' : '收藏' }}
                <span>{{ formatNumber(article.favoriteCount) }}</span>
              </button>
              <div v-if="isOwner" class="post-owner-actions">
                <button class="btn btn-outline btn-sm" type="button" @click="goToEdit">
                  <i class="fas fa-pen"></i> 编辑
                </button>
                <button class="btn btn-danger-outline btn-sm" type="button" @click="handleDelete">
                  <i class="fas fa-trash"></i> 删除
                </button>
              </div>
            </div>

            <CommentSection
              :article-id="article.id"
              :author-id="article.userId"
              @update:count="onCommentCount"
            />
          </div>
        </div>

        <aside class="aside-content" id="aside-content">
          <div class="sticky_layout">
          <!-- 目录 -->
          <div v-if="toc.length > 1" class="card-widget card-toc" id="card-toc">
            <div class="item-headline">
              <i class="fas fa-stream"></i>
              <span>目录</span>
            </div>
            <div class="toc-content">
              <ol class="toc">
                <li
                  v-for="item in toc"
                  :key="item.id"
                  class="toc-item"
                  :class="{ 'toc-item--sub': item.level === 3 }"
                >
                  <a
                    class="toc-link"
                    :class="{ active: activeToc === item.id }"
                    href="javascript:void(0)"
                    @click="scrollToSection(item.id)"
                  >
                    <span class="toc-text">{{ item.text }}</span>
                  </a>
                </li>
              </ol>
            </div>
          </div>

          <!-- 作者卡片 -->
          <div class="card-widget card-info">
            <div class="is-center">
              <router-link
                class="author-entry"
                :to="isOwner ? '/profile' : `/user/${article.userId}`"
                :title="isOwner ? '进入个人中心' : `查看 ${article.author?.name || '作者'} 的主页`"
              >
                <div class="avatar-img">
                  <img
                    v-if="article.author?.avatar"
                    :src="article.author.avatar"
                    :alt="article.author.name"
                  />
                  <span v-else class="avatar-text">{{ initialOf(article.author?.name || '作') }}</span>
                </div>
                <div class="author-info__name">{{ article.author?.name || '匿名作者' }}</div>
              </router-link>
              <div class="author-info__description">认真记录，慢慢表达</div>
            </div>
            <button
              v-if="!isOwner"
              id="card-info-btn"
              type="button"
              :disabled="reacting"
              @click="onFollow"
            >
              <i :class="followedAuthor ? 'fas fa-check' : 'fas fa-plus'"></i>
              <span>{{ followedAuthor ? '已关注' : '关注作者' }}</span>
            </button>
            <router-link
              v-else
              id="card-info-btn"
              to="/profile"
              style="display: block; text-align: center"
            >
              <i class="fas fa-id-card"></i>
              <span>这是你写的文章</span>
            </router-link>
          </div>

          <!-- 作者的其他文章 -->
          <div v-if="authorArticles.length || authorArticlesLoading" class="card-widget card-recent-post">
            <div class="item-headline">
              <i class="fas fa-history"></i>
              <span>相关文章</span>
            </div>
            <div v-if="authorArticlesLoading" class="aside-loading">加载中…</div>
            <div v-else class="aside-list">
              <div
                v-for="item in authorArticles"
                :key="item.id"
                class="aside-list-item"
                :class="{ 'no-cover': !item.cover }"
              >
                <router-link
                  v-if="item.cover"
                  class="thumbnail"
                  :to="`/article/${item.id}`"
                  :title="item.title"
                >
                  <img :src="item.cover" :alt="item.title" />
                </router-link>
                <div class="content">
                  <router-link class="title" :to="`/article/${item.id}`" :title="item.title">
                    {{ item.title }}
                  </router-link>
                  <time>{{ (item.createdAt || '').slice(0, 10) }}</time>
                </div>
              </div>
            </div>
          </div>
          </div>
        </aside>
      </main>
    </template>
  </div>
</template>

<style scoped>
.article-page {
  padding-bottom: 20px;
}

.state-card {
  max-width: 720px;
  margin: 120px auto 60px;
  border-radius: var(--radius);
  background: var(--card-bg);
  box-shadow: var(--card-box-shadow);
}

.state-actions {
  display: flex;
  gap: 18px;
  margin-top: 14px;
  justify-content: center;
}

#page-header #post-info .post-title {
  text-shadow: 2px 2px 4px rgba(0, 0, 0, 0.25);
}

#post-meta {
  text-shadow: 1px 1px 2px rgba(0, 0, 0, 0.25);
}

.post-summary {
  margin: 0 0 24px;
  padding: 12px 18px;
  border-left: 4px solid var(--btn-bg);
  border-radius: 4px;
  background: var(--blockquote-bg);
  color: var(--blockquote-color);
  font-size: 0.95em;
  line-height: 1.9;
}

.post-summary i {
  margin-right: 6px;
  color: var(--btn-bg);
  opacity: 0.6;
}

.post-reactions {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 36px;
  padding-top: 20px;
  border-top: 1px dashed var(--light-grey);
}

.post-reaction {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 16px;
  border: 1px solid var(--light-grey);
  border-radius: 20px;
  background: transparent;
  color: var(--muted);
  font-size: 0.92em;
  transition: all 0.3s;
}

.post-reaction:hover {
  border-color: var(--btn-bg);
  color: var(--btn-bg);
}

.post-reaction.active {
  border-color: var(--btn-hover-color);
  color: var(--btn-hover-color);
  background: rgba(255, 114, 66, 0.08);
}

.post-reaction span {
  font-size: 0.92em;
  opacity: 0.8;
}

.post-reaction:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.post-owner-actions {
  display: flex;
  gap: 8px;
  margin-left: auto;
}

.avatar-img {
  display: grid;
  place-items: center;
  overflow: hidden;
  border-radius: 50%;
  background: var(--btn-bg);
  color: #fff;
  font-size: 2em;
  font-weight: bold;
}

.avatar-img img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

/* 作者头像 + 昵称整体可点，进入作者主页 / 个人中心 */
.author-entry {
  display: block;
  width: fit-content;
  margin: 0 auto;
  color: inherit;
  text-decoration: none;
}

.author-entry .avatar-img {
  transition: transform 0.25s ease, box-shadow 0.25s ease;
}

.author-entry:hover .avatar-img,
.author-entry:focus-visible .avatar-img {
  transform: scale(1.05);
  box-shadow: 0 6px 16px rgba(73, 177, 245, 0.35);
}

.author-entry .author-info__name {
  transition: color 0.25s ease;
}

.author-entry:hover .author-info__name,
.author-entry:focus-visible .author-info__name {
  color: var(--btn-bg);
}

.post-meta-author-link {
  color: inherit;
  text-decoration: none;
  transition: color 0.2s ease;
}

.post-meta-author-link:hover {
  color: var(--btn-hover-color, var(--btn-bg));
  text-decoration: underline;
}

.toc-item--sub {
  padding-left: 16px;
}

.aside-loading {
  color: var(--muted);
  font-size: 0.9em;
  text-align: center;
}

#aside-content .card-info #card-info-btn {
  display: block;
  width: 100%;
  text-align: center;
}

/* 右侧栏整体跟随滚动：外层 aside 被 .layout 拉满行高，
   内层 sticky_layout 在其范围内吸附，顶部让开 60px 固定导航 */
@media screen and (min-width: 900px) {
  /* 侧栏压窄一些，正文优先占宽度 */
  #aside-content {
    width: 22%;
  }

  /* 主题里正文写死 74%，配合 22% 的侧栏会剩一条空白，这里让正文补满 */
  #content-inner > #post {
    width: 78%;
  }

  #aside-content .sticky_layout {
    position: -webkit-sticky;
    position: sticky;
    top: 76px;
    max-height: calc(100vh - 96px);
    overflow-x: hidden;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
  }

  #aside-content .sticky_layout::-webkit-scrollbar {
    width: 4px;
  }

  #aside-content .sticky_layout::-webkit-scrollbar-thumb {
    border-radius: 2px;
    background: rgba(0, 0, 0, 0.16);
  }

  #aside-content .sticky_layout::-webkit-scrollbar-track {
    background: transparent;
  }
}

#page-header #post-info {
  padding-bottom: 6px;
}

@media screen and (max-width: 768px) {
  .state-card {
    margin: 80px 12px 40px;
  }
}
</style>
