<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useUserStore } from '@/stores/user'
import { useImStore } from '@/stores/im'
import { useReactions } from '@/composables/useReactions'
import AppHeader from '@/components/AppHeader.vue'
import AppToast from '@/components/AppToast.vue'
import AppConfirm from '@/components/AppConfirm.vue'
import ClickFireworks from '@/components/ClickFireworks.vue'

const route = useRoute()
const userStore = useUserStore()
const imStore = useImStore()
const { ensureReactions, resetReactions } = useReactions()

/** 带全屏头图的页面由页面自己占满顶部，其余页面需要让出固定导航的高度 */
const hasBanner = computed(() => Boolean(route.meta.banner))

onMounted(() => {
  userStore.restoreSession()
})

// 登录态变化时同步点赞/收藏/关注状态与私信连接：登录后加载，登出后清空
watch(
  () => userStore.userInfo?.id,
  (id) => {
    if (id) {
      ensureReactions().catch(() => {})
      imStore.start().catch(() => {})
    } else {
      resetReactions()
      imStore.stop()
    }
  },
)
</script>

<template>
  <div class="page" id="body-wrap">
    <AppHeader />
    <div class="app-main" :class="{ 'app-main--banner': hasBanner }">
      <router-view />
    </div>

    <footer id="footer">
      <div id="footer-wrap">
        <div class="copyright">© 2026 By BOKEE · 写给愿意慢下来的人</div>
        <div class="framework-info">
          <span>框架 </span>
          <a href="https://cn.vuejs.org" target="_blank" rel="noopener">Vue</a>
          <span class="footer-separator">|</span>
          <span>主题 </span>
          <a
            href="https://github.com/jerryc127/hexo-theme-butterfly"
            target="_blank"
            rel="noopener"
            >Butterfly</a
          >
        </div>
      </div>
    </footer>

    <AppToast />
    <AppConfirm />
    <ClickFireworks />
  </div>
</template>

<style>
.app-main {
  display: flex;
  flex: 1 0 auto;
  flex-direction: column;
  padding-top: 60px;
}

/* 非头图页面：统一收进模板的 1200px 内容宽度，避免内容贴着屏幕左缘 */
.app-main:not(.app-main--banner) {
  box-sizing: border-box;
  width: 100%;
  max-width: var(--max);
  margin: 0 auto;
  padding: 60px 15px 0;
}

.app-main--banner {
  padding-top: 0;
}

#footer-wrap .framework-info {
  font-size: 0.9em;
  line-height: 1.9;
}

#footer-wrap .copyright {
  font-size: 0.95em;
}
</style>
