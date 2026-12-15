<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { getArticleList, getMyPrivateArticles } from '@/api/article'
import { useUserStore } from '@/stores/user'
import { useUiStore } from '@/stores/ui'
import type { ArticleListItem } from '@/types'
import ArticleRow from '@/components/ArticleRow.vue'
import AsideCards from '@/components/AsideCards.vue'
import { formatNumber } from '@/utils/format'

type FilterKey = 'all' | 'top' | 'covered'
type ViewMode = 'all' | 'mine'

const route = useRoute()
const userStore = useUserStore()
const ui = useUiStore()

const articles = ref<ArticleListItem[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = 8
const loading = ref(true)
const errorMessage = ref('')
const keyword = ref('')
const activeFilter = ref<FilterKey>('all')
const viewMode = ref<ViewMode>('all')
const authorName = ref('')
const searchInput = ref<HTMLInputElement | null>(null)
let searchTimer: ReturnType<typeof setTimeout> | undefined

const isMine = computed(() => viewMode.value === 'mine')

const filteredArticles = computed(() =>
  articles.value.filter((article) => {
    const kw = keyword.value.trim().toLowerCase()
    const matchesKeyword =
      !kw || `${article.title} ${article.summary || ''}`.toLowerCase().includes(kw)
    const matchesFilter =
      activeFilter.value === 'all' ||
      (activeFilter.value === 'top' ? article.isTop : Boolean(article.cover))
    return matchesKeyword && matchesFilter
  }),
)

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize)))

/** 分页条只展示当前页附近最多 5 个页码 */
const pageNumbers = computed(() => {
  const span = 5
  let start = Math.max(1, page.value - Math.floor(span / 2))
  const end = Math.min(totalPages.value, start + span - 1)
  start = Math.max(1, end - span + 1)
  return Array.from({ length: end - start + 1 }, (_, index) => start + index)
})

const totalViews = computed(() => articles.value.reduce((sum, item) => sum + item.viewCount, 0))
const latestUpdated = computed(() => articles.value[0]?.createdAt || '')

/** 归档分桶：按年月聚合当前列表 */
const archiveBuckets = computed(() => {
  const buckets = new Map<string, number>()
  articles.value.forEach((article) => {
    const date = new Date(article.createdAt)
    if (Number.isNaN(date.getTime())) return
    const key = `${date.getFullYear()}-${date.getMonth()}`
    buckets.set(key, (buckets.get(key) || 0) + 1)
  })
  return Array.from(buckets.entries())
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .slice(0, 6)
    .map(([key, count]) => {
      const [yearStr, monthStr] = key.split('-')
      const date = new Date(Number(yearStr), Number(monthStr), 1)
      return { key, label: `${yearStr} 年 ${date.getMonth() + 1} 月`, count }
    })
})

const heroStyle = {
  backgroundImage: 'url(/img/mc_background.jpg)',
}

async function loadArticles() {
  loading.value = true
  errorMessage.value = ''
  try {
    if (isMine.value) {
      if (!userStore.isLoggedIn) {
        articles.value = []
        total.value = 0
        return
      }
      // 页面刷新后登录态可能尚未恢复，等待恢复拿到用户名
      if (!userStore.userInfo) await userStore.restoreSession()
      const myName = userStore.userName
      if (!myName) {
        articles.value = []
        total.value = 0
        return
      }
      // 并行拉取自己的公开文章与私密文章，合并后按 id 倒序展示
      const [publicRes, privateRes] = await Promise.all([
        getArticleList({
          page: page.value,
          pageSize,
          title: keyword.value.trim() || undefined,
          userName: myName,
        }),
        getMyPrivateArticles({
          page: page.value,
          pageSize,
          title: keyword.value.trim() || undefined,
        }),
      ])
      const merged = [...publicRes.list, ...privateRes.list].sort((a, b) => b.id - a.id)
      articles.value = merged.slice(0, pageSize)
      total.value = publicRes.total + privateRes.total
      return
    }
    // 后端列表支持标题/作者名检索；置顶、有封面筛选在当前页客户端过滤
    const res = await getArticleList({
      page: page.value,
      pageSize,
      title: keyword.value.trim() || undefined,
      userName: authorName.value || undefined,
    })
    articles.value = res.list
    total.value = res.total
  } catch (error: unknown) {
    errorMessage.value = error instanceof Error ? error.message : '文章加载失败，请稍后重试。'
    articles.value = []
    total.value = 0
  } finally {
    loading.value = false
  }
}

function switchMode(mode: ViewMode) {
  if (viewMode.value === mode) return
  viewMode.value = mode
}

watch(keyword, () => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    page.value = 1
    loadArticles()
  }, 350)
})

watch(activeFilter, () => {
  page.value = 1
  loadArticles()
})

watch(viewMode, () => {
  page.value = 1
  loadArticles()
})

function changePage(next: number) {
  if (next < 1 || next > totalPages.value || next === page.value) return
  page.value = next
  loadArticles()
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

function clearAuthor() {
  authorName.value = ''
  page.value = 1
  loadArticles()
}

function clearFilters() {
  keyword.value = ''
  activeFilter.value = 'all'
  authorName.value = ''
  page.value = 1
  loadArticles()
}

onMounted(() => {
  ui.setPageHasHero(true)
  if (typeof route.query.user === 'string') authorName.value = route.query.user
  loadArticles()
  if (route.query.focus === '1') {
    window.setTimeout(() => searchInput.value?.focus(), 400)
  }
})

onBeforeUnmount(() => {
  ui.setPageHasHero(false)
})
</script>

<template>
  <div class="articles-page">
    <header class="not-home-page" id="page-header" :style="heroStyle">
      <div id="page-site-info">
        <h1 id="site-title">{{ isMine ? '我的文章' : '文章' }}</h1>
      </div>
    </header>

    <main class="layout" id="content-inner">
      <div class="recent-posts" id="recent-posts">
        <div class="archive-toolbar">
          <div class="mode-tabs" role="tablist" aria-label="文章范围切换">
            <button
              class="mode-tab"
              role="tab"
              type="button"
              :aria-selected="!isMine"
              :class="{ active: !isMine }"
              @click="switchMode('all')"
            >
              全部文章
            </button>
            <button
              class="mode-tab"
              role="tab"
              type="button"
              :aria-selected="isMine"
              :class="{ active: isMine }"
              @click="switchMode('mine')"
            >
              我的文章
            </button>
          </div>
          <label class="archive-search">
            <i class="fas fa-search"></i>
            <input
              ref="searchInput"
              v-model="keyword"
              type="search"
              placeholder="搜索标题或摘要"
              aria-label="搜索文章"
            />
          </label>
        </div>

        <div class="archive-meta">
          <span class="archive-count">
            <i class="fas fa-file-alt"></i>
            {{ isMine ? '我写下的文章' : '文章总览' }} - {{ formatNumber(total) }}
          </span>
          <div class="chips" role="group" aria-label="文章筛选">
            <button
              :class="['chip', { active: activeFilter === 'all' }]"
              type="button"
              @click="activeFilter = 'all'"
            >
              全部
            </button>
            <button
              :class="['chip', { active: activeFilter === 'top' }]"
              type="button"
              @click="activeFilter = 'top'"
            >
              置顶
            </button>
            <button
              :class="['chip', { active: activeFilter === 'covered' }]"
              type="button"
              @click="activeFilter = 'covered'"
            >
              有封面
            </button>
          </div>
        </div>

        <div v-if="!isMine && authorName" class="author-filter">
          <i class="fas fa-user-edit"></i>
          正在浏览 <strong>{{ authorName }}</strong> 的文章
          <button class="text-button" type="button" @click="clearAuthor">清除 ×</button>
        </div>

        <div v-if="loading" class="state-card">
          <div class="state-block">
            <div class="spinner"></div>
            <p>正在读取文章…</p>
          </div>
        </div>
        <div v-else-if="errorMessage" class="state-card">
          <div class="state-block">
            <p class="state-title">加载遇到问题</p>
            <p>{{ errorMessage }}</p>
            <button class="text-button" type="button" style="margin-top: 12px" @click="loadArticles">
              重新加载 →
            </button>
          </div>
        </div>
        <div v-else-if="isMine && !userStore.isLoggedIn" class="state-card">
          <div class="state-block">
            <p class="state-title">登录后查看我的文章</p>
            <p>登录之后，这里会展示你发布过的所有文章（含私密文章）。</p>
            <router-link
              class="btn"
              style="margin-top: 18px"
              :to="{ name: 'login', query: { redirect: route.fullPath } }"
            >
              去登录 →
            </router-link>
          </div>
        </div>
        <template v-else-if="filteredArticles.length">
          <ArticleRow v-for="article in filteredArticles" :key="article.id" :article="article" />

          <nav v-if="totalPages > 1" id="pagination">
            <div class="pagination">
              <a class="extend prev" href="javascript:void(0)" @click="changePage(page - 1)">
                <i class="fas fa-chevron-left fa-fw"></i>
              </a>
              <a
                v-for="num in pageNumbers"
                :key="num"
                class="page-number"
                :class="{ current: num === page }"
                href="javascript:void(0)"
                @click="changePage(num)"
              >
                {{ num }}
              </a>
              <a class="extend next" href="javascript:void(0)" @click="changePage(page + 1)">
                <i class="fas fa-chevron-right fa-fw"></i>
              </a>
            </div>
          </nav>
        </template>
        <div v-else class="state-card">
          <div class="state-block">
            <template v-if="isMine">
              <p class="state-title">还没有文章</p>
              <p>写下第一篇，把今天值得记录的事留下来。</p>
              <router-link class="btn" style="margin-top: 18px" to="/articles/create">
                开始写作 →
              </router-link>
            </template>
            <template v-else>
              <p class="state-title">没有找到文章</p>
              <p>换一个关键词，或清除筛选条件试试。</p>
              <button class="text-button" type="button" style="margin-top: 12px" @click="clearFilters">
                清除筛选 →
              </button>
            </template>
          </div>
        </div>
      </div>

      <AsideCards
        :latest="articles.slice(0, 5)"
        :archives="archiveBuckets"
        :total-posts="total"
        :total-views="totalViews"
        :updated-at="latestUpdated"
      />
    </main>
  </div>
</template>

<style scoped>
.articles-page {
  padding-bottom: 20px;
}

#page-site-info #site-title {
  font-weight: bold;
}

.archive-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  margin-bottom: 16px;
  padding: 10px 18px;
  border-radius: var(--radius);
  background: var(--card-bg);
  box-shadow: var(--card-box-shadow);
}

.mode-tabs {
  display: flex;
  gap: 6px;
}

.mode-tab {
  padding: 3px 16px;
  border-radius: 20px;
  background: var(--sidebar-bg);
  color: var(--font-color);
  font-size: 0.9em;
  transition: all 0.3s;
}

.mode-tab:hover {
  color: var(--btn-bg);
}

.mode-tab.active {
  background: var(--btn-bg);
  color: var(--btn-color);
}

.archive-search {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 230px;
  flex-shrink: 0;
  padding: 4px 14px;
  border-radius: 20px;
  background: var(--sidebar-bg);
  color: var(--muted);
  transition: box-shadow 0.3s;
}

.archive-search:focus-within {
  box-shadow: 0 0 6px rgba(73, 177, 245, 0.4);
}

.archive-search input {
  width: 100%;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--font-color);
  font-size: 0.92em;
}

.archive-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  margin-bottom: 16px;
  color: var(--muted);
  font-size: 0.92em;
}

.archive-count i {
  margin-right: 6px;
  color: var(--btn-bg);
}

.chips {
  display: flex;
  gap: 7px;
  overflow-x: auto;
}

.author-filter {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 16px;
  padding: 8px 16px;
  border-radius: var(--radius);
  background: var(--blockquote-bg);
  color: var(--blockquote-color);
  font-size: 0.92em;
}

.state-card {
  border-radius: var(--radius);
  background: var(--card-bg);
  box-shadow: var(--card-box-shadow);
}

#pagination {
  margin-top: 24px;
}

@media screen and (max-width: 768px) {
  .archive-toolbar {
    flex-direction: column;
    align-items: stretch;
  }

  .archive-search {
    width: 100%;
  }

  .archive-meta {
    flex-direction: column;
    align-items: flex-start;
  }
}
</style>
