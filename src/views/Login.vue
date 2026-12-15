<script setup lang="ts">
import { ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useUserStore } from '@/stores/user'
import { useUiStore } from '@/stores/ui'

const router = useRouter()
const route = useRoute()
const userStore = useUserStore()
const ui = useUiStore()

const userName = ref('')
const password = ref('')
const loading = ref(false)
const errorMsg = ref('')

async function handleLogin() {
  errorMsg.value = ''
  if (!userName.value.trim() || !password.value) {
    errorMsg.value = '请输入用户名和密码'
    return
  }
  loading.value = true
  try {
    await userStore.login(userName.value.trim(), password.value)
    ui.toast('登录成功，欢迎回来')
    const redirect = (route.query.redirect as string) || '/'
    router.push(redirect)
  } catch (error: unknown) {
    errorMsg.value = error instanceof Error ? error.message : '登录失败，请稍后重试'
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="auth-page">
    <section class="auth-card">
      <div class="auth-head">
        <router-link class="auth-logo" to="/">
          <i class="fas fa-feather-alt"></i>
          <span>BOKEE</span>
        </router-link>
        <h1>登录</h1>
        <p class="auth-sub">登录后可以收藏文章、管理自己的文章，并继续你的写作。</p>
      </div>

      <form @submit.prevent="handleLogin">
        <label class="field-label" for="login-name">用户名</label>
        <input
          id="login-name"
          v-model="userName"
          class="field-input"
          type="text"
          placeholder="请输入用户名"
          autocomplete="username"
        />

        <label class="field-label" for="login-password">密码</label>
        <input
          id="login-password"
          v-model="password"
          class="field-input"
          type="password"
          placeholder="请输入密码"
          autocomplete="current-password"
        />

        <p v-if="errorMsg" class="form-error">{{ errorMsg }}</p>

        <button class="btn btn-block auth-submit" type="submit" :disabled="loading">
          {{ loading ? '登录中…' : '登 录' }}
        </button>
      </form>

      <p class="auth-switch">
        还没有账户？
        <router-link to="/register">立即注册 →</router-link>
      </p>
    </section>
  </div>
</template>

<style scoped>
.auth-page {
  display: grid;
  flex: 1 0 auto;
  place-items: center;
  padding: 56px 16px 80px;
}

.auth-card {
  width: 100%;
  max-width: 420px;
  padding: 30px 34px 26px;
  border-radius: var(--radius);
  background: var(--card-bg);
  box-shadow: var(--card-box-shadow);
}

.auth-head {
  margin-bottom: 22px;
  text-align: center;
}

.auth-logo {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--btn-bg);
  font-size: 1.05em;
  font-weight: bold;
  letter-spacing: 0.04em;
}

.auth-logo i {
  font-size: 0.95em;
}

.auth-head h1 {
  margin: 12px 0 6px;
  color: var(--text-highlight-color);
  font-size: 1.75em;
  font-weight: 500;
}

.auth-sub {
  margin: 0;
  color: var(--muted);
  font-size: 0.9em;
  line-height: 1.9;
}

.auth-submit {
  margin-top: 24px;
  padding: 9px 20px;
}

.auth-switch {
  margin: 20px 0 0;
  color: var(--muted);
  font-size: 0.9em;
  text-align: center;
}

.auth-switch a {
  color: var(--btn-bg);
  transition: color 0.3s;
}

.auth-switch a:hover {
  color: var(--btn-hover-color);
}
</style>
