<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useUserStore } from '@/stores/user'
import { useUiStore } from '@/stores/ui'
import { useImStore } from '@/stores/im'
import { EFFECT_OPTIONS, useEffectStore, type EffectKey } from '@/stores/effects'
import FeedbackModal from '@/components/FeedbackModal.vue'

const router = useRouter()
const route = useRoute()
const userStore = useUserStore()
const ui = useUiStore()
const imStore = useImStore()
const effectsStore = useEffectStore()
const menuOpen = ref(false)
/** 「更多」里的点击特效选择面板 */
const effectMenuOpen = ref(false)
const effectMenuRef = ref<HTMLElement | null>(null)
/** 反馈弹窗开关：头部「反馈」按钮直接唤起提交表单 */
const feedbackOpen = ref(false)
/** 是否已滚过首屏头图：滚过后导航由透明转为白色吸顶条 */
const scrolled = ref(false)

const displayName = computed(
  () => userStore.userInfo?.name || localStorage.getItem('userName') || '我的账户',
)
const avatarUrl = computed(() => userStore.userInfo?.avatar || '')
/** 未读私信角标：超过 99 显示 99+ */
const unreadBadge = computed(() =>
  imStore.unreadTotal > 99 ? '99+' : String(imStore.unreadTotal),
)
/** 有头图的页面（首页 / 文章列表 / 详情）导航初始为透明叠在头图上 */
const hasBanner = computed(() => Boolean(route.meta.banner))
const isClear = computed(() => hasBanner.value && ui.pageHasHero && !scrolled.value)

interface NavItem {
  label: string
  icon: string
  to: string
  /** 需登录才展示的导航项（如作者发现依赖私有接口） */
  requiresAuth?: boolean
  match: (path: string) => boolean
}

const navItems: NavItem[] = [
  { label: '首页', icon: 'fas fa-home', to: '/', match: (path: string) => path === '/' },
  {
    label: '文章',
    icon: 'fas fa-archive',
    to: '/articles',
    match: (path: string) => path.startsWith('/article'),
  },
  {
    label: '作者',
    icon: 'fas fa-users',
    to: '/authors',
    requiresAuth: true,
    match: (path: string) => path.startsWith('/authors'),
  },
  {
    label: '反馈',
    icon: 'fas fa-comment-dots',
    to: '/feedback',
    requiresAuth: true,
    match: (path: string) => path.startsWith('/feedback'),
  },
]

const visibleNavItems = computed(() =>
  navItems.filter((item) => !item.requiresAuth || userStore.isLoggedIn),
)

function isActive(item: NavItem) {
  return item.match(route.path)
}

/** 头像 / 昵称直达个人中心（未登录先去登录） */
function enterProfile() {
  menuOpen.value = false
  go(userStore.isLoggedIn ? '/profile' : '/login')
}

/** 切换点击特效并给出反馈 */
function selectEffect(key: EffectKey) {
  effectsStore.setEffect(key)
  effectMenuOpen.value = false
  const label = EFFECT_OPTIONS.find((option) => option.key === key)?.label ?? ''
  if (key === 'off') ui.toast('点击特效已关闭')
  else ui.toast(`点击特效：${label}`)
}

/** 点击面板外部时收起 */
function onDocumentPointerDown(event: MouseEvent) {
  if (!effectMenuOpen.value) return
  const panel = effectMenuRef.value
  if (panel && event.target instanceof Node && panel.contains(event.target)) return
  effectMenuOpen.value = false
}

function onScroll() {
  scrolled.value = window.scrollY > 60
}

function go(path: string) {
  menuOpen.value = false
  if (path.includes('#')) {
    const [routePath, hash] = path.split('#')
    router.push({ path: routePath || '/', hash: `#${hash}` })
    return
  }
  router.push(path)
}

/** 头部搜索：首页内滚动聚焦搜索框，其他页面进入文章归档页并聚焦 */
function focusSearch() {
  menuOpen.value = false
  if (route.path === '/') {
    document.getElementById('latest')?.scrollIntoView({ behavior: 'smooth' })
    ui.focusHomeSearch()
  } else {
    router.push({ path: '/articles', query: { focus: '1' } })
  }
}

async function logout() {
  menuOpen.value = false
  const ok = await ui.confirm({
    title: '退出登录',
    message: '确定要退出当前账号吗？',
    confirmText: '退出',
    danger: true,
  })
  if (!ok) return
  await userStore.doLogout()
  ui.toast('已退出登录')
  go('/')
}

onMounted(() => {
  window.addEventListener('scroll', onScroll, { passive: true })
  document.addEventListener('mousedown', onDocumentPointerDown)
  onScroll()
})

onBeforeUnmount(() => {
  window.removeEventListener('scroll', onScroll)
  document.removeEventListener('mousedown', onDocumentPointerDown)
})

// 切换页面后菜单自动收起
watch(
  () => route.fullPath,
  () => {
    menuOpen.value = false
    onScroll()
  },
)
</script>

<template>
  <div>
    <header id="site-nav" :class="['nav-bar', { 'is-clear': isClear }]">
      <div id="blog-info">
        <a class="site-name" href="/" title="BOKEE" @click.prevent="go('/')">
          <i class="fas fa-feather-alt site-icon"></i>
          <span>BOKEE</span>
        </a>
      </div>

      <div id="menus" class="nav-menus">
        <div class="menus_items">
          <span
            v-for="item in visibleNavItems"
            :key="item.label"
            class="menus_item"
            :class="{ active: isActive(item) }"
          >
            <a class="site-page" href="javascript:void(0)" @click="go(item.to)">
              <i :class="['fa-fw', item.icon]"></i>
              <span>{{ item.label }}</span>
            </a>
          </span>
          <span class="menus_item">
            <a class="site-page" href="javascript:void(0)" title="搜索文章" @click="focusSearch">
              <i class="fas fa-search fa-fw"></i>
              <span>搜索</span>
            </a>
          </span>
          <span ref="effectMenuRef" class="menus_item nav-more" :class="{ active: effectMenuOpen }">
            <a
              class="site-page"
              href="javascript:void(0)"
              title="点击特效"
              @click="effectMenuOpen = !effectMenuOpen"
            >
              <i class="fas fa-wand-magic-sparkles fa-fw"></i>
              <span>更多</span>
              <i class="fas fa-angle-down nav-more-arrow"></i>
            </a>
            <div v-if="effectMenuOpen" class="effect-panel">
              <div class="effect-panel-title">点击特效</div>
              <a
                v-for="option in EFFECT_OPTIONS"
                :key="option.key"
                class="effect-option"
                :class="{ active: effectsStore.current === option.key }"
                href="javascript:void(0)"
                @click="selectEffect(option.key)"
              >
                <i :class="option.icon"></i>
                <span class="effect-option-text">
                  <strong>{{ option.label }}</strong>
                  <em>{{ option.desc }}</em>
                </span>
                <i v-if="effectsStore.current === option.key" class="fas fa-check effect-check"></i>
              </a>
            </div>
          </span>
          <template v-if="userStore.isLoggedIn">
            <span class="menus_item">
              <a
                class="site-page"
                href="javascript:void(0)"
                title="私信"
                @click="go('/messages')"
              >
                <i class="fas fa-envelope fa-fw"></i>
                <span>私信</span>
                <em v-if="imStore.unreadTotal > 0" class="nav-badge">{{ unreadBadge }}</em>
              </a>
            </span>
            <span class="menus_item">
              <a
                class="site-page nav-write"
                href="javascript:void(0)"
                @click="go('/articles/create')"
              >
                <i class="fas fa-pen-nib fa-fw"></i>
                <span>写文章</span>
              </a>
            </span>
            <span class="menus_item">
              <a
                class="site-page nav-account"
                href="javascript:void(0)"
                title="进入个人中心"
                @click="enterProfile"
              >
                <span class="nav-avatar">
                  <img v-if="avatarUrl" :src="avatarUrl" :alt="displayName" />
                  <template v-else>{{ displayName.slice(0, 1) }}</template>
                </span>
                <span class="nav-name">{{ displayName }}</span>
              </a>
            </span>
            <span class="menus_item">
              <a class="site-page" href="javascript:void(0)" title="退出登录" @click="logout">
                <i class="fas fa-sign-out-alt fa-fw"></i>
              </a>
            </span>
          </template>
          <span v-else class="menus_item">
            <a class="site-page nav-login" href="javascript:void(0)" @click="go('/login')">
              <i class="fas fa-user fa-fw"></i>
              <span>登录</span>
            </a>
          </span>
        </div>
        <div id="toggle-menu">
          <a class="site-page" href="javascript:void(0)" @click="menuOpen = true">
            <i class="fas fa-bars fa-fw"></i>
          </a>
        </div>
      </div>
    </header>

    <!-- 移动端抽屉菜单：沿用模板的 #sidebar 结构 -->
    <div id="sidebar">
      <div id="menu-mask" :style="{ display: menuOpen ? 'block' : 'none' }" @click="menuOpen = false"></div>
      <div id="sidebar-menus" :class="{ open: menuOpen }">
        <a
          class="avatar-img is-center"
          href="javascript:void(0)"
          :title="userStore.isLoggedIn ? '进入个人中心' : '登录'"
          @click="enterProfile"
        >
          <img v-if="avatarUrl" :src="avatarUrl" :alt="displayName" />
          <i v-else class="fas fa-user"></i>
        </a>
        <div class="sidebar-site-data site-data is-center">
          <a href="javascript:void(0)" @click="go('/articles')">
            <div class="headline">文章</div>
            <div class="length-num">
              <i class="fas fa-rss"></i>
            </div>
          </a>
          <a href="javascript:void(0)" @click="go('/articles')">
            <div class="headline">归档</div>
            <div class="length-num">
              <i class="fas fa-box-archive"></i>
            </div>
          </a>
          <a href="javascript:void(0)" @click="go('/profile')">
            <div class="headline">我的</div>
            <div class="length-num">
              <i class="fas fa-id-card"></i>
            </div>
          </a>
        </div>
        <hr class="custom-hr" />
        <div class="menus_items">
          <div v-for="item in visibleNavItems" :key="item.label" class="menus_item">
            <a class="site-page" href="javascript:void(0)" @click="go(item.to)">
              <i :class="['fa-fw', item.icon]"></i>
              <span>{{ item.label }}</span>
            </a>
          </div>
          <template v-if="userStore.isLoggedIn">
            <div class="menus_item">
              <a class="site-page" href="javascript:void(0)" @click="go('/articles/create')">
                <i class="fas fa-pen-nib fa-fw"></i>
                <span>写文章</span>
              </a>
            </div>
            <div class="menus_item">
              <a class="site-page" href="javascript:void(0)" @click="go('/my-articles')">
                <i class="fas fa-book fa-fw"></i>
                <span>我的文章</span>
              </a>
            </div>
            <div class="menus_item">
              <a class="site-page" href="javascript:void(0)" @click="go('/my/bookmarks')">
                <i class="fas fa-bookmark fa-fw"></i>
                <span>我的收藏</span>
              </a>
            </div>
            <div class="menus_item">
              <a class="site-page" href="javascript:void(0)" @click="go('/my/follows')">
                <i class="fas fa-user-friends fa-fw"></i>
                <span>我的关注</span>
              </a>
            </div>
            <div class="menus_item">
              <a class="site-page" href="javascript:void(0)" @click="go('/messages')">
                <i class="fas fa-envelope fa-fw"></i>
                <span>私信</span>
              </a>
            </div>
            <div class="menus_item">
              <a class="site-page" href="javascript:void(0)" @click="go('/profile')">
                <i class="fas fa-id-card fa-fw"></i>
                <span>个人中心</span>
              </a>
            </div>
            <div v-if="userStore.isAdmin" class="menus_item">
              <a class="site-page" href="javascript:void(0)" @click="go('/users')">
                <i class="fas fa-user-cog fa-fw"></i>
                <span>用户管理</span>
              </a>
            </div>
            <div class="menus_item">
              <a class="site-page" href="javascript:void(0)" @click="logout">
                <i class="fas fa-sign-out-alt fa-fw"></i>
                <span>退出登录</span>
              </a>
            </div>
          </template>
          <template v-else>
            <div class="menus_item">
              <a class="site-page" href="javascript:void(0)" @click="go('/login')">
                <i class="fas fa-user fa-fw"></i>
                <span>登录</span>
              </a>
            </div>
            <div class="menus_item">
              <a class="site-page" href="javascript:void(0)" @click="go('/register')">
                <i class="fas fa-user-plus fa-fw"></i>
                <span>注册</span>
              </a>
            </div>
          </template>
        </div>
        <hr class="custom-hr" />
        <div class="drawer-effect">
          <div class="drawer-effect-title">点击特效</div>
          <div class="drawer-effect-list">
            <a
              v-for="option in EFFECT_OPTIONS"
              :key="option.key"
              class="drawer-effect-item"
              :class="{ active: effectsStore.current === option.key }"
              href="javascript:void(0)"
              @click="selectEffect(option.key)"
            >
              <i :class="option.icon"></i>
              <span>{{ option.label }}</span>
            </a>
          </div>
        </div>
      </div>
    </div>

    <FeedbackModal :open="feedbackOpen" @close="feedbackOpen = false" />
  </div>
</template>

<style scoped>
.nav-bar {
  position: fixed;
  top: 0;
  left: 0;
  z-index: 100;
  display: flex;
  align-items: center;
  padding: 0 36px;
  width: 100%;
  height: 60px;
  background: rgba(255, 255, 255, 0.8);
  box-shadow: 0 5px 6px -5px rgba(133, 133, 133, 0.6);
  color: var(--font-color);
  transition: background 0.3s, box-shadow 0.3s, color 0.3s;
  -webkit-backdrop-filter: blur(6px);
  backdrop-filter: blur(6px);
}

/* 叠在头图之上时：透明底 + 白字，与模板首屏一致 */
.nav-bar.is-clear {
  background: transparent;
  box-shadow: none;
  color: var(--light-grey);
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
}

#blog-info {
  flex: 1;
  min-width: 0;
}

#blog-info .site-name {
  display: inline-flex;
  align-items: center;
  color: inherit;
  font-size: 1.3em;
  font-weight: bold;
  letter-spacing: 0.02em;
  text-shadow: 0 1px 6px rgba(0, 0, 0, 0.45), 0 0 2px rgba(0, 0, 0, 0.3);
}

.nav-bar:not(.is-clear) #blog-info .site-name {
  text-shadow: none;
}

#blog-info .site-icon {
  margin-right: 8px;
  font-size: 0.9em;
  color: var(--btn-bg);
}

.nav-menus {
  display: flex;
  align-items: center;
}

.menus_items {
  display: flex;
  align-items: center;
}

.menus_item {
  display: inline-block;
  padding-left: 14px;
}

.site-page {
  position: relative;
  /* 用块级 flex 而不是 inline-flex：inline-flex 的基线取首个子项的基线，
     头像这种无文字的子项会把整块往上顶，导致头像/昵称比旁边文字高一截 */
  display: flex;
  align-items: center;
  gap: 5px;
  padding-bottom: 4px;
  color: inherit;
  font-size: 0.92em;
  white-space: nowrap;
  text-shadow: 0 1px 6px rgba(0, 0, 0, 0.5), 0 0 2px rgba(0, 0, 0, 0.35);
}

.nav-bar:not(.is-clear) .site-page {
  text-shadow: none;
}

.site-page i {
  font-size: 0.95em;
}

/* 悬停/选中下划线，与模板菜单同款 */
.site-page::after {
  content: '';
  position: absolute;
  bottom: 0;
  left: 0;
  width: 0;
  height: 3px;
  background: var(--hr-before-color);
  transition: width 0.3s ease-in-out;
}

.site-page:hover::after,
.menus_item.active .site-page::after {
  width: 100%;
}

.site-page:hover {
  color: var(--white);
}

.nav-bar:not(.is-clear) .site-page:hover {
  color: var(--btn-bg);
}

.menus_item.active .site-page {
  color: var(--white);
}

.nav-bar:not(.is-clear) .menus_item.active .site-page {
  color: var(--btn-bg);
}

.nav-badge {
  min-width: 15px;
  margin-left: 2px;
  padding: 0 4px;
  border-radius: 8px;
  background: var(--btn-hover-color);
  color: #fff;
  font-size: 0.72em;
  font-style: normal;
  line-height: 15px;
  text-align: center;
  text-shadow: none;
}

.nav-write {
  padding: 3px 14px;
  border-radius: 6px;
  background: var(--btn-bg);
  color: var(--white);
  box-shadow: 0 2px 4px rgba(73, 177, 245, 0.24);
  transition: background 0.3s, box-shadow 0.3s;
}

.nav-write:hover,
.nav-bar:not(.is-clear) .nav-write:hover {
  background: var(--btn-hover-color);
  color: var(--white);
  box-shadow: 0 4px 10px rgba(255, 114, 66, 0.26);
}

/* 写文章按钮不再使用下划线指示 */
.nav-write::after {
  display: none;
}

.nav-avatar {
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  overflow: hidden;
  border-radius: 50%;
  background: var(--btn-bg);
  color: #fff;
  font-size: 0.8em;
  text-shadow: none;
}

.nav-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

/* 头像 26px 的圆比旁边文字的行盒高，昵称与圆在同一 flex 行内居中，
   整体与导航项共用一条中心线，不需要额外的位移补偿 */
.nav-account .nav-avatar,
.nav-account .nav-name {
  align-self: center;
}

.nav-name {
  max-width: 96px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.nav-login {
  color: inherit;
}

#toggle-menu {
  display: none;
  padding-left: 14px;
}

/* 抽屉里的头像：没有头像时用浅蓝底 + 图标占位 */
#sidebar-menus .avatar-img {
  display: grid;
  place-items: center;
  background: rgba(73, 177, 245, 0.16);
  color: var(--btn-bg);
  font-size: 34px;
}

#toggle-menu .site-page {
  font-size: 1.1em;
}

/* ---------- 「更多」下拉：点击特效选择 ---------- */
.nav-more {
  position: relative;
}

.nav-more.active::after,
.nav-more:hover::after {
  width: 100%;
}

.nav-more-arrow {
  margin-left: 3px;
  font-size: 0.75em;
  transition: transform 0.25s ease;
}

.nav-more.active .nav-more-arrow {
  transform: rotate(180deg);
}

.effect-panel {
  position: absolute;
  top: calc(100% + 12px);
  right: 0;
  z-index: 1300;
  width: 268px;
  padding: 8px;
  border-radius: 10px;
  background: var(--card-bg, #fff);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.18);
  color: var(--font-color, #4c4948);
  text-align: left;
  text-shadow: none;
  font-weight: 400;
}

.effect-panel::before {
  content: '';
  position: absolute;
  top: -6px;
  right: 22px;
  width: 12px;
  height: 12px;
  border-radius: 2px;
  background: inherit;
  transform: rotate(45deg);
}

.effect-panel-title {
  padding: 2px 10px 8px;
  color: var(--second-text-color, #858585);
  font-size: 12px;
  letter-spacing: 0.04em;
}

.effect-option {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 7px;
  color: inherit;
  font-size: 13px;
  line-height: 1.35;
  text-decoration: none;
  transition: background 0.2s ease, color 0.2s ease;
}

.effect-option::after {
  display: none;
}

.effect-option > i:first-child {
  width: 16px;
  flex: 0 0 16px;
  text-align: center;
  color: var(--btn-bg, #49b1f5);
  font-size: 14px;
}

.effect-option-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.effect-option-text strong {
  font-weight: 600;
}

.effect-option-text em {
  color: var(--second-text-color, #858585);
  font-size: 11px;
  font-style: normal;
}

.effect-option:hover {
  background: rgba(73, 177, 245, 0.1);
}

.effect-option.active {
  background: rgba(73, 177, 245, 0.14);
  color: var(--btn-bg, #49b1f5);
}

.effect-option.active .effect-option-text em {
  color: inherit;
  opacity: 0.75;
}

.effect-check {
  margin-left: auto;
  font-size: 12px;
}

/* 移动端抽屉里的特效选择 */
.drawer-effect {
  padding: 4px 14px 18px;
}

.drawer-effect-title {
  margin-bottom: 8px;
  color: var(--second-text-color, #858585);
  font-size: 12px;
}

.drawer-effect-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.drawer-effect-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 10px;
  border-radius: 6px;
  background: rgba(127, 127, 127, 0.1);
  color: inherit;
  font-size: 13px;
}

.drawer-effect-item i {
  width: 14px;
  text-align: center;
}

.drawer-effect-item.active {
  background: rgba(73, 177, 245, 0.16);
  color: var(--btn-bg, #49b1f5);
}

@media screen and (max-width: 1100px) {
  .nav-name {
    display: none;
  }
}

/* 中等宽度先收起文字，只留图标，避免导航挤成两行 */
@media screen and (max-width: 980px) {
  .nav-menus .menus_items .site-page span {
    display: none;
  }

  .nav-write {
    padding: 3px 10px;
  }
}

@media screen and (max-width: 768px) {
  .nav-bar {
    padding: 0 16px;
  }

  .nav-menus .menus_items {
    display: none;
  }

  #toggle-menu {
    display: block;
  }
}
</style>
