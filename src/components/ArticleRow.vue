<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import type { ArticleListItem } from '@/types'
import { useReactions } from '@/composables/useReactions'
import { useUserStore } from '@/stores/user'
import { useUiStore } from '@/stores/ui'
import { formatNumber, initialOf } from '@/utils/format'

const props = defineProps<{
  article: ArticleListItem
}>()

const router = useRouter()
const ui = useUiStore()
const userStore = useUserStore()
const { isLiked, isSaved, toggleLiked, toggleSaved, ensureReactions } = useReactions()

const liked = computed(() => isLiked(props.article.id))
const saved = computed(() => isSaved(props.article.id))
const reacting = ref(false)
const coverFailed = ref(false)

/** 模板的文章卡片用 2026-11-02 这种短格式 */
const dateLabel = computed(() => (props.article.createdAt || '').slice(0, 10))
const hasCover = computed(() => Boolean(props.article.cover) && !coverFailed.value)
/** 无封面时用文章 id 推导一个稳定的冷色渐变，保证卡片仍是「左图右文」结构 */
const FALLBACK_HUES = [200, 208, 193, 214, 186]
const fallbackStyle = computed(() => {
  const hue = FALLBACK_HUES[props.article.id % FALLBACK_HUES.length]
  return {
    backgroundImage: `linear-gradient(135deg, hsl(${hue} 30% 88%), hsl(${hue} 26% 76%))`,
  }
})

onMounted(() => {
  // 同步当前用户的点赞/收藏状态（已加载则跳过）
  ensureReactions().catch(() => {})
})

function openArticle() {
  router.push(`/article/${props.article.id}`)
}

/** 未登录时提示并跳转登录页 */
function requireLogin(): boolean {
  if (userStore.isLoggedIn) return true
  ui.toast('请先登录后再操作')
  router.push({ path: '/login', query: { redirect: router.currentRoute.value.fullPath } })
  return false
}

async function onLike(event: MouseEvent) {
  event.stopPropagation()
  if (!requireLogin() || reacting.value) return
  reacting.value = true
  try {
    const nowLiked = await toggleLiked(props.article.id)
    // 本地同步点赞数：点赞 +1，取消 -1
    props.article.likeCount = Math.max(0, props.article.likeCount + (nowLiked ? 1 : -1))
    ui.toast(nowLiked ? '已点赞这篇文章' : '已取消点赞')
  } catch (error: unknown) {
    ui.toastError(error instanceof Error ? error.message : '操作失败，请稍后重试')
  } finally {
    reacting.value = false
  }
}

async function onSave(event: MouseEvent) {
  event.stopPropagation()
  if (!requireLogin() || reacting.value) return
  reacting.value = true
  try {
    const nowSaved = await toggleSaved(props.article.id)
    // 后端已同步收藏数，前端乐观 ±1 保持一致
    props.article.favoriteCount = Math.max(0, props.article.favoriteCount + (nowSaved ? 1 : -1))
    ui.toast(nowSaved ? '已收藏这篇文章' : '已取消收藏')
  } catch (error: unknown) {
    ui.toastError(error instanceof Error ? error.message : '操作失败，请稍后重试')
  } finally {
    reacting.value = false
  }
}
</script>

<template>
  <div class="recent-post-item bokee-post" @click="openArticle">
    <div class="post_cover left">
      <img
        v-if="hasCover"
        class="post-bg"
        :src="article.cover"
        :alt="article.title"
        loading="lazy"
        @error="coverFailed = true"
      />
      <div v-else class="cover-fallback" :style="fallbackStyle">
        <span class="cover-fallback-text">{{ initialOf(article.title) }}</span>
      </div>
    </div>

    <div class="recent-post-info">
      <a class="article-title" href="javascript:void(0)" :title="article.title" @click.prevent="openArticle">
        <i v-if="article.isTop" class="fas fa-thumbtack sticky" title="置顶文章"></i>{{ article.title }}
      </a>

      <div class="article-meta-wrap">
        <span class="post-meta-date">
          <i class="far fa-calendar-alt"></i>
          <span class="article-meta-label">发表于</span>
          <time>{{ dateLabel }}</time>
        </span>
        <span class="article-meta">
          <span class="article-meta-separator">|</span>
          <i class="far fa-eye"></i>
          <span>{{ formatNumber(article.viewCount) }}</span>
        </span>
        <span class="article-meta">
          <span class="article-meta-separator">|</span>
          <i class="far fa-thumbs-up"></i>
          <span>{{ formatNumber(article.likeCount) }}</span>
        </span>
        <span class="article-meta">
          <span class="article-meta-separator">|</span>
          <i class="far fa-star"></i>
          <span>{{ formatNumber(article.favoriteCount) }}</span>
        </span>
        <span v-if="article.isShow === false" class="article-meta">
          <span class="article-meta-separator">|</span>
          <i class="fas fa-lock"></i>
          <span>私密</span>
        </span>
      </div>

      <div class="content">{{ article.summary || '暂无摘要，点击阅读全文。' }}</div>

      <div class="post-actions" @click.stop>
        <slot name="actions">
          <button
            :class="['post-action', { saved }]"
            type="button"
            :disabled="reacting"
            :title="saved ? '取消收藏' : '收藏'"
            :aria-label="saved ? '取消收藏' : '收藏文章'"
            @click="onSave"
          >
            <i :class="saved ? 'fas fa-star' : 'far fa-star'"></i>
            <span>{{ formatNumber(article.favoriteCount) }}</span>
          </button>
          <button
            :class="['post-action', { liked }]"
            type="button"
            :disabled="reacting"
            :title="liked ? '取消点赞' : '点赞'"
            :aria-label="liked ? '取消点赞' : '点赞文章'"
            @click="onLike"
          >
            <i :class="liked ? 'fas fa-heart' : 'far fa-heart'"></i>
            <span>{{ formatNumber(article.likeCount) }}</span>
          </button>
        </slot>
      </div>
    </div>
  </div>
</template>

<style scoped>
.cover-fallback-text {
  color: #fff;
  font-size: 4.4em;
  font-weight: bold;
  opacity: 0.42;
  text-shadow: 0 2px 12px rgba(29, 76, 102, 0.18);
  text-transform: uppercase;
}

.post-actions {
  position: absolute;
  right: 22px;
  bottom: 12px;
  display: flex;
  align-items: center;
  gap: 12px;
}

.post-action {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  background: transparent;
  color: #b4b8c0;
  font-size: 0.86em;
  line-height: 1.6;
  transition: color 0.3s;
}

.post-action:hover {
  color: var(--btn-bg);
}

.post-action.liked,
.post-action.saved {
  color: var(--btn-hover-color);
}

.post-action:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

@media screen and (max-width: 768px) {
  .post-actions {
    position: static;
    margin-top: 10px;
  }
}
</style>
