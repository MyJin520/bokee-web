<script setup lang="ts">
import { reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { register } from '@/api/user'
import { useUiStore } from '@/stores/ui'

const router = useRouter()
const ui = useUiStore()

const form = reactive({
  userName: '',
  password: '',
  confirmPassword: '',
  email: '',
  phone: '',
})
const loading = ref(false)
const errors = reactive<Record<string, string>>({})

function validate(): boolean {
  Object.keys(errors).forEach((key) => delete errors[key])

  if (!form.userName.trim()) {
    errors.userName = '请输入用户名'
  } else if (form.userName.trim().length < 2 || form.userName.trim().length > 10) {
    errors.userName = '用户名长度需为 2-10 个字符'
  }
  if (!form.password) {
    errors.password = '请输入密码'
  } else if (form.password.length < 6) {
    errors.password = '密码长度至少 6 位'
  }
  if (form.confirmPassword !== form.password) {
    errors.confirmPassword = '两次输入的密码不一致'
  }
  if (!form.email.trim() && !form.phone.trim()) {
    errors.email = '邮箱与手机号至少填写一项'
  }
  if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
    errors.email = '邮箱格式不正确'
  }
  if (form.phone.trim() && !/^1\d{10}$/.test(form.phone.trim())) {
    errors.phone = '请输入正确的 11 位手机号'
  }
  return Object.keys(errors).length === 0
}

async function handleRegister() {
  if (!validate()) return
  loading.value = true
  try {
    await register({
      name: form.userName.trim(),
      password: form.password,
      email: form.email.trim() || undefined,
      phone: form.phone.trim() || undefined,
    })
    ui.toast('注册成功，请登录')
    router.push('/login')
  } catch (error: unknown) {
    ui.toastError(error instanceof Error ? error.message : '注册失败，请稍后重试')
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
        <h1>注册</h1>
        <p class="auth-sub">注册后即可发表文章、上传封面，并拥有自己的写作主页。</p>
      </div>

      <form @submit.prevent="handleRegister" novalidate>
        <label class="field-label" for="reg-name">用户名</label>
        <input
          id="reg-name"
          v-model="form.userName"
          class="field-input"
          type="text"
          placeholder="2-10 个字符"
          autocomplete="username"
        />
        <p v-if="errors.userName" class="form-error">{{ errors.userName }}</p>

        <label class="field-label" for="reg-password">密码</label>
        <input
          id="reg-password"
          v-model="form.password"
          class="field-input"
          type="password"
          placeholder="至少 6 位"
          autocomplete="new-password"
        />
        <p v-if="errors.password" class="form-error">{{ errors.password }}</p>

        <label class="field-label" for="reg-confirm">确认密码</label>
        <input
          id="reg-confirm"
          v-model="form.confirmPassword"
          class="field-input"
          type="password"
          placeholder="再次输入密码"
          autocomplete="new-password"
        />
        <p v-if="errors.confirmPassword" class="form-error">{{ errors.confirmPassword }}</p>

        <label class="field-label" for="reg-email">
          邮箱<span class="field-optional">（与手机号至少填一项）</span>
        </label>
        <input
          id="reg-email"
          v-model="form.email"
          class="field-input"
          type="email"
          placeholder="you@example.com"
          autocomplete="email"
        />
        <p v-if="errors.email" class="form-error">{{ errors.email }}</p>

        <label class="field-label" for="reg-phone">手机号</label>
        <input
          id="reg-phone"
          v-model="form.phone"
          class="field-input"
          type="tel"
          placeholder="11 位手机号"
          autocomplete="tel"
        />
        <p v-if="errors.phone" class="form-error">{{ errors.phone }}</p>

        <button class="btn btn-block auth-submit" type="submit" :disabled="loading">
          {{ loading ? '注册中…' : '注 册' }}
        </button>
      </form>

      <p class="auth-switch">
        已有账户？
        <router-link to="/login">返回登录 →</router-link>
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
  max-width: 460px;
  padding: 30px 34px 26px;
  border-radius: var(--radius);
  background: var(--card-bg);
  box-shadow: var(--card-box-shadow);
}

.auth-head {
  margin-bottom: 20px;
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

.field-optional {
  margin-left: 2px;
  color: var(--muted);
  font-size: 0.92em;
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
