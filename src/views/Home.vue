<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { getArticleList } from '@/api/article'
import { useUiStore } from '@/stores/ui'
import type { ArticleListItem } from '@/types'
import ArticleRow from '@/components/ArticleRow.vue'
import AsideCards from '@/components/AsideCards.vue'
import TypewriterText from '@/components/TypewriterText.vue'
import { formatNumber } from '@/utils/format'

type FilterKey = 'all' | 'top' | 'covered'

const router = useRouter()
const ui = useUiStore()

const articles = ref<ArticleListItem[]>([])
const statsArticles = ref<ArticleListItem[]>([])
const feedTotal = ref(0)
const loading = ref(true)
const errorMessage = ref('')
const searchTitle = ref('')
const activeFilter = ref<FilterKey>('all')
const searchInput = ref<HTMLInputElement | null>(null)
let searchTimer: ReturnType<typeof setTimeout> | undefined

/** 首页只展示最新的若干篇，其余进文章归档页 */
const HOME_LIMIT = 8

const filteredArticles = computed(() =>
  articles.value.filter((article) => {
    const keyword = searchTitle.value.trim().toLowerCase()
    const text = `${article.title} ${article.summary || ''}`.toLowerCase()
    const matchesQuery = !keyword || text.includes(keyword)
    const matchesFilter =
      activeFilter.value === 'all' ||
      (activeFilter.value === 'top' ? article.isTop : Boolean(article.cover))
    return matchesQuery && matchesFilter
  }),
)

const totalViews = computed(() =>
  statsArticles.value.reduce((sum, item) => sum + item.viewCount, 0),
)
const latestUpdated = computed(() => statsArticles.value[0]?.createdAt || '')

interface ArchiveBucket {
  key: string
  label: string
  count: number
}

/** 归档分桶：按年月聚合，取最近的几个月 */
const archiveBuckets = computed<ArchiveBucket[]>(() => {
  const buckets = new Map<string, number>()
  statsArticles.value.forEach((article) => {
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
      return {
        key,
        label: `${yearStr} 年 ${date.getMonth() + 1} 月`,
        count,
      }
    })
})

const heroStyle = {
  backgroundImage: 'url(/img/mc_background.jpg)',
}

/** 首屏副标题：打字机循环打出的两句话 */
const typewriterLines = ['慢下来，记录身边的生活。', '也许在某一时刻，有人做着与你相同的瞬间。']

async function loadArticles() {
  loading.value = true
  errorMessage.value = ''
  try {
    const keyword = searchTitle.value.trim() || undefined
    const feed = await getArticleList({ page: 1, pageSize: HOME_LIMIT, title: keyword })
    articles.value = feed.list
    feedTotal.value = feed.total
  } catch (error: unknown) {
    errorMessage.value = error instanceof Error ? error.message : '文章加载失败，请稍后重试。'
    articles.value = []
  } finally {
    loading.value = false
  }
}

/** 侧栏统计数据：只在首屏拉一次，用于总阅读量与归档分桶，不随搜索变化 */
async function loadStats() {
  try {
    const stats = await getArticleList({ page: 1, pageSize: 100 })
    statsArticles.value = stats.list
    if (!feedTotal.value) feedTotal.value = stats.total
  } catch {
    statsArticles.value = []
  }
}

/** 搜索输入防抖后请求后端标题模糊查询 */
watch(searchTitle, () => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(loadArticles, 350)
})

function selectFilter(filter: FilterKey) {
  activeFilter.value = filter
}

function openArticle(id: number) {
  router.push(`/article/${id}`)
}

/** 首屏向下箭头：平滑滚动到正文 */
function scrollToContent() {
  document.getElementById('content-inner')?.scrollIntoView({ behavior: 'smooth' })
}

onMounted(() => {
  ui.setPageHasHero(true)
  loadArticles()
  loadStats()
})

onBeforeUnmount(() => {
  ui.setPageHasHero(false)
})

// 头部搜索按钮：滚动到列表并聚焦搜索框
watch(
  () => ui.homeSearchSignal,
  () => {
    window.setTimeout(() => searchInput.value?.focus(), 350)
  },
)
</script>

<template>
  <div class="home-page">
    <!-- 全屏头图：站点标题 / 副标题 / 社交图标 / 向下箭头 -->
    <header class="full_page" id="page-header" :style="heroStyle">
      <div id="site-info">
        <h1 id="site-title">BOKEE</h1>
        <div id="site-subtitle"><TypewriterText :sentences="typewriterLines" /></div>
        <div id="site_social_icons">
          <a class="social-icon" href="https://github.com" target="_blank" rel="noopener" title="Github">
            <i class="fab fa-github"></i>
          </a>
          <a class="social-icon" href="mailto:hello@bokee.local" title="Email">
            <i class="fas fa-envelope"></i>
          </a>
          <a class="social-icon" href="javascript:void(0)" title="文章" @click="scrollToContent">
            <i class="fas fa-rss"></i>
          </a>
        </div>
      </div>
      <div id="scroll-down" @click="scrollToContent">
        <i class="fas fa-angle-down scroll-down-effects"></i>
      </div>
    </header>

    <main class="layout" id="content-inner">
      <div class="recent-posts" id="recent-posts">
        <div class="home-toolbar">
          <div class="filters" role="group" aria-label="文章筛选">
            <button
              :class="['chip', { active: activeFilter === 'all' }]"
              type="button"
              @click="selectFilter('all')"
            >
              全部
            </button>
            <button
              :class="['chip', { active: activeFilter === 'top' }]"
              type="button"
              @click="selectFilter('top')"
            >
              置顶
            </button>
            <button
              :class="['chip', { active: activeFilter === 'covered' }]"
              type="button"
              @click="selectFilter('covered')"
            >
              有封面
            </button>
          </div>
          <label class="home-search">
            <i class="fas fa-search"></i>
            <input
              ref="searchInput"
              v-model="searchTitle"
              type="search"
              placeholder="搜索文章标题"
              aria-label="搜索文章"
            />
          </label>
        </div>

        <div v-if="loading" class="state-card">
          <div class="state-block">
            <div class="spinner"></div>
            <p>正在读取最新文章…</p>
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
        <template v-else-if="filteredArticles.length">
          <ArticleRow v-for="article in filteredArticles" :key="article.id" :article="article" />
          <div class="more-wrap">
            <router-link class="btn" to="/articles">
              查看全部文章
              <i class="fas fa-angle-right"></i>
            </router-link>
            <span class="more-count">共 {{ formatNumber(feedTotal) }} 篇文章</span>
          </div>
        </template>
        <div v-else class="state-card">
          <div class="state-block">
            <p class="state-title">没有找到匹配的文章</p>
            <p>换一个关键词，或清除筛选条件试试。</p>
            <button
              class="text-button"
              type="button"
              style="margin-top: 12px"
              @click="searchTitle = ''; selectFilter('all')"
            >
              清除筛选 →
            </button>
          </div>
        </div>
      </div>

      <AsideCards
        :latest="statsArticles.slice(0, 5)"
        :archives="archiveBuckets"
        :total-posts="feedTotal"
        :total-views="totalViews"
        :updated-at="latestUpdated"
      />
    </main>
  </div>
</template>

<style scoped>
.home-page {
  padding-bottom: 20px;
}

#page-header #site-title {
  font-weight: bold;
}

#page-header #site-subtitle {
  margin-top: 6px;
  font-weight: 400;
}

/* 头图上的社交图标：模板默认只在移动端显示，这里桌面端也保留 */
#page-header #site_social_icons {
  display: block;
  margin-top: 18px;
}

#page-header #site_social_icons .social-icon {
  margin: 0 10px;
  color: #fff;
  font-size: 1.3em;
  opacity: 0.85;
  text-shadow: 2px 2px 4px rgba(0, 0, 0, 0.25);
  transition: opacity 0.3s, transform 0.3s;
}

#page-header #site_social_icons .social-icon:hover {
  opacity: 1;
  transform: translateY(-2px);
}

#page-header #scroll-down {
  color: #fff;
}

#scroll-down {
  animation: scroll-down 1.6s ease-in-out infinite;
}

@keyframes scroll-down {
  0%,
  100% {
    transform: translateY(0);
    opacity: 0.9;
  }
  50% {
    transform: translateY(8px);
    opacity: 0.5;
  }
}

.home-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  margin-bottom: 20px;
  padding: 10px 18px;
  border-radius: var(--radius);
  background: var(--card-bg);
  box-shadow: var(--card-box-shadow);
}

.filters {
  display: flex;
  align-items: center;
  gap: 8px;
  overflow-x: auto;
}

.home-search {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 220px;
  flex-shrink: 0;
  padding: 4px 14px;
  border-radius: 20px;
  background: var(--sidebar-bg);
  color: var(--muted);
  transition: box-shadow 0.3s;
}

.home-search:focus-within {
  box-shadow: 0 0 6px rgba(73, 177, 245, 0.4);
}

.home-search input {
  width: 100%;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--font-color);
  font-size: 0.92em;
}

.state-card {
  border-radius: var(--radius);
  background: var(--card-bg);
  box-shadow: var(--card-box-shadow);
}

.more-wrap {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  margin-top: 24px;
}

.more-count {
  color: var(--muted);
  font-size: 0.9em;
}

@media screen and (max-width: 768px) {
  .home-toolbar {
    flex-direction: column;
    align-items: stretch;
  }

  .home-search {
    width: 100%;
  }

  #site_social_icons {
    margin-top: 12px;
  }
}
</style>
