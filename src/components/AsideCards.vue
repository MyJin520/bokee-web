<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import type { ArticleListItem } from '@/types'
import { useUserStore } from '@/stores/user'
import { formatDate, formatNumber, initialOf } from '@/utils/format'

const props = withDefaults(
  defineProps<{
    /** 最新文章（用于「最新文章」卡片） */
    latest?: ArticleListItem[]
    /** 归档分桶 */
    archives?: { key: string; label: string; count: number }[]
    /** 文章总数 */
    totalPosts?: number
    /** 总阅读量 */
    totalViews?: number
    /** 最近更新时间 */
    updatedAt?: string
  }>(),
  {
    latest: () => [],
    archives: () => [],
    totalPosts: 0,
    totalViews: 0,
    updatedAt: '',
  },
)

const router = useRouter()
const userStore = useUserStore()

const displayName = computed(() => userStore.userInfo?.name || 'BOKEE 读者')
const avatarUrl = computed(() => userStore.userInfo?.avatar || '')
const description = computed(() =>
  userStore.isLoggedIn ? '今天你写代码了吗？' : '把日常写成值得回看的事',
)
const updatedLabel = computed(() =>
  props.updatedAt ? formatDate(props.updatedAt).replace(/年|月/g, '-').replace('日', '') : '刚刚',
)

function go(path: string) {
  router.push(path)
}
</script>

<template>
  <div class="aside-content" id="aside-content">
    <!-- 作者卡片 -->
    <div class="card-widget card-info">
      <div class="is-center">
        <a
          class="author-entry"
          href="javascript:void(0)"
          :title="userStore.isLoggedIn ? '进入个人中心' : '登录后进入个人中心'"
          @click="go(userStore.isLoggedIn ? '/profile' : '/login')"
        >
          <div class="avatar-img">
            <img v-if="avatarUrl" :src="avatarUrl" :alt="displayName" />
            <span v-else class="avatar-text">{{ initialOf(displayName) }}</span>
          </div>
          <div class="author-info__name">{{ displayName }}</div>
        </a>
        <div class="author-info__description">{{ description }}</div>
      </div>
      <div class="card-info-data site-data is-center">
        <a href="javascript:void(0)" @click="go('/articles')">
          <div class="headline">文章</div>
          <div class="length-num">{{ formatNumber(totalPosts) }}</div>
        </a>
        <a href="javascript:void(0)" @click="go('/articles')">
          <div class="headline">阅读</div>
          <div class="length-num">{{ formatNumber(totalViews) }}</div>
        </a>
        <a href="javascript:void(0)" @click="go('/articles')">
          <div class="headline">归档</div>
          <div class="length-num">{{ archives.length }}</div>
        </a>
      </div>
      <a
        id="card-info-btn"
        href="javascript:void(0)"
        @click="go(userStore.isLoggedIn ? '/articles/create' : '/login')"
      >
        <i class="fas fa-pen-nib"></i>
        <span>{{ userStore.isLoggedIn ? '开始写作' : '登录 / 注册' }}</span>
      </a>
      <div class="card-info-social-icons is-center">
        <a
          class="social-icon"
          href="https://github.com"
          target="_blank"
          rel="noopener"
          title="Github"
        >
          <i class="fab fa-github"></i>
        </a>
        <a class="social-icon" href="mailto:hello@bokee.local" title="Email">
          <i class="fas fa-envelope"></i>
        </a>
        <a class="social-icon" href="javascript:void(0)" title="RSS" @click="go('/articles')">
          <i class="fas fa-rss"></i>
        </a>
      </div>
    </div>

    <!-- 公告 -->
    <div class="card-widget card-announcement">
      <div class="item-headline">
        <i class="fas fa-bullhorn fa-shake"></i>
        <span>公告</span>
      </div>
      <div class="announcement_content">
        欢迎来到 BOKEE。这里记录产品、技术与生活里的小发现，慢慢写，也欢迎你一起写。
      </div>
    </div>

    <div class="sticky_layout">
      <!-- 最新文章 -->
      <div v-if="latest.length" class="card-widget card-recent-post">
        <div class="item-headline">
          <i class="fas fa-history"></i>
          <span>最新文章</span>
        </div>
        <div class="aside-list">
          <div
            v-for="item in latest"
            :key="item.id"
            class="aside-list-item"
            :class="{ 'no-cover': !item.cover }"
          >
            <a
              v-if="item.cover"
              class="thumbnail"
              href="javascript:void(0)"
              :title="item.title"
              @click="go(`/article/${item.id}`)"
            >
              <img :src="item.cover" :alt="item.title" />
            </a>
            <div class="content">
              <a
                class="title"
                href="javascript:void(0)"
                :title="item.title"
                @click="go(`/article/${item.id}`)"
                >{{ item.title }}</a
              >
              <time>{{ (item.createdAt || '').slice(0, 10) }}</time>
            </div>
          </div>
        </div>
      </div>

      <!-- 归档 -->
      <div v-if="archives.length" class="card-widget card-archives">
        <div class="item-headline">
          <i class="fas fa-archive"></i>
          <span>归档</span>
        </div>
        <ul class="card-archive-list">
          <li v-for="bucket in archives" :key="bucket.key" class="card-archive-list-item">
            <a
              class="card-archive-list-link"
              href="javascript:void(0)"
              @click="go('/articles')"
            >
              <span class="card-archive-list-date">{{ bucket.label }}</span>
              <span class="card-archive-list-count">{{ bucket.count }}</span>
            </a>
          </li>
        </ul>
      </div>

      <!-- 网站资讯 -->
      <div class="card-widget card-webinfo">
        <div class="item-headline">
          <i class="fas fa-chart-line"></i>
          <span>网站资讯</span>
        </div>
        <div class="webinfo">
          <div class="webinfo-item">
            <div class="item-name">文章数目 :</div>
            <div class="item-count">{{ formatNumber(totalPosts) }}</div>
          </div>
          <div class="webinfo-item">
            <div class="item-name">本站总访问量 :</div>
            <div class="item-count">{{ formatNumber(totalViews) }}</div>
          </div>
          <div class="webinfo-item">
            <div class="item-name">最后更新时间 :</div>
            <div class="item-count">{{ updatedLabel }}</div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 头像 + 昵称整体可点，进入个人中心 */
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

.card-info-social-icons .social-icon {
  color: var(--font-color);
}
</style>
