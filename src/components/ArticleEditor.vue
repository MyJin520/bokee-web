<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { createArticle, getArticleInfo, updateArticle } from '@/api/article'
import { uploadFiles } from '@/api/file'
import { useUiStore } from '@/stores/ui'
import { renderMarkdown } from '@/utils/markdown'

const props = defineProps<{ articleId?: number }>()
const emit = defineEmits<{ success: [id: number] }>()

const ui = useUiStore()

const isEdit = computed(() => Boolean(props.articleId))
const loading = ref(false)
const submitting = ref(false)
const uploading = ref(false)
const tab = ref<'write' | 'split' | 'preview'>('split')
const previewHtml = ref('')
const editorRef = ref<HTMLTextAreaElement | null>(null)
const previewRef = ref<HTMLElement | null>(null)

const title = ref('')
const summary = ref('')
const cover = ref('')
const content = ref('')
const isTop = ref(false)
const isShow = ref(true)
const coverBroken = ref(false)
const coverUrlInput = ref('')
const fileInput = ref<HTMLInputElement | null>(null)
const errors = ref<{ title?: string; content?: string; cover?: string }>({})

const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']
const MAX_SIZE = 32 * 1024 * 1024

/** 正文字数（不含空白）：给作者一个篇幅参考 */
const wordCount = computed(() => content.value.replace(/\s/g, '').length)

async function loadArticle() {
  if (!props.articleId) return
  loading.value = true
  try {
    const data = await getArticleInfo(props.articleId)
    title.value = data.title
    summary.value = data.summary || ''
    cover.value = data.cover || ''
    coverBroken.value = false
    content.value = data.content
    isTop.value = data.isTop
    isShow.value = data.isShow !== false
  } catch (error: unknown) {
    ui.toastError(error instanceof Error ? error.message : '文章加载失败')
  } finally {
    loading.value = false
  }
}

function pickCover() {
  fileInput.value?.click()
}

async function onCoverChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return

  errors.value.cover = undefined
  if (!ALLOWED_TYPES.includes(file.type)) {
    errors.value.cover = '仅支持 JPG / PNG / GIF / WebP 格式'
    return
  }
  if (file.size > MAX_SIZE) {
    errors.value.cover = '图片大小不能超过 32MB'
    return
  }

  uploading.value = true
  try {
    const files = await uploadFiles([file])
    if (files[0]?.url) {
      cover.value = files[0].url
      coverBroken.value = false
      coverUrlInput.value = ''
      ui.toast('封面上传成功')
    } else {
      ui.toastError('上传返回异常，请改用 URL')
    }
  } catch (error: unknown) {
    ui.toastError(error instanceof Error ? error.message : '封面上传失败')
  } finally {
    uploading.value = false
  }
}

function applyCoverUrl() {
  const url = coverUrlInput.value.trim()
  if (url) {
    cover.value = url
    coverBroken.value = false
    ui.toast('已应用封面地址')
  }
}

function onCoverError() {
  coverBroken.value = true
  cover.value = ''
  ui.toastError('封面图片无法加载，请检查地址或重新上传')
}

function removeCover() {
  cover.value = ''
  coverBroken.value = false
  coverUrlInput.value = ''
}

// —— 分屏实时渲染（IDEA Markdown 编辑器效果）——

// 实时渲染：输入停顿约 150ms 后更新预览，避免每个字符都触发整篇重渲染
let renderTimer: ReturnType<typeof setTimeout> | undefined

async function renderPreview() {
  previewHtml.value = await renderMarkdown(content.value)
}

watch(content, () => {
  if (tab.value === 'write') return
  clearTimeout(renderTimer)
  renderTimer = setTimeout(renderPreview, 150)
})

// 切到分屏/预览时立即渲染一次，保证视图总是最新
watch(tab, (target) => {
  if (target === 'write') return
  clearTimeout(renderTimer)
  renderPreview()
})

// 分屏滚动同步：按两栏可滚动高度的比例互相映射
let syncingScroll = false

function syncScroll(source: 'editor' | 'preview') {
  if (syncingScroll || tab.value !== 'split') return
  const editor = editorRef.value
  const preview = previewRef.value
  if (!editor || !preview) return
  syncingScroll = true
  const from = source === 'editor' ? editor : preview
  const to = source === 'editor' ? preview : editor
  const fromMax = from.scrollHeight - from.clientHeight
  const toMax = to.scrollHeight - to.clientHeight
  if (fromMax > 0) to.scrollTop = (from.scrollTop / fromMax) * toMax
  requestAnimationFrame(() => {
    syncingScroll = false
  })
}

onUnmounted(() => clearTimeout(renderTimer))

function validate(): boolean {
  errors.value = {}
  if (!title.value.trim()) errors.value.title = '请填写文章标题'
  if (!content.value.trim()) errors.value.content = '正文内容不能为空'
  return !errors.value.title && !errors.value.content
}

async function submit() {
  if (!validate()) {
    ui.toastError('请先完善标题与正文')
    return
  }
  submitting.value = true
  try {
    if (isEdit.value && props.articleId) {
      await updateArticle({
        id: props.articleId,
        title: title.value.trim(),
        summary: summary.value.trim(),
        cover: cover.value.trim(),
        content: content.value,
        isTop: isTop.value,
        isShow: isShow.value,
      })
      ui.toast('文章更新成功')
      emit('success', props.articleId)
    } else {
      const data = await createArticle({
        title: title.value.trim(),
        summary: summary.value.trim(),
        cover: cover.value.trim(),
        content: content.value,
        isShow: isShow.value,
      })
      const newId = Number(data)
      ui.toast('文章发表成功')
      emit('success', Number.isFinite(newId) && newId > 0 ? newId : 0)
    }
  } catch (error: unknown) {
    ui.toastError(error instanceof Error ? error.message : '保存失败，请稍后重试')
  } finally {
    submitting.value = false
  }
}

onMounted(loadArticle)
</script>

<template>
  <div v-if="loading" class="state-block">
    <div class="spinner"></div>
    <p>正在载入文章…</p>
  </div>

  <form v-else class="editor" @submit.prevent="submit">
    <div class="editor-grid">
      <!-- 主编辑区：标题、摘要、正文 -->
      <div class="editor-main">
        <section class="panel compose-head">
          <input
            v-model="title"
            class="title-input"
            type="text"
            placeholder="给文章起一个值得回看的标题"
            maxlength="200"
            aria-label="文章标题"
          />
          <p v-if="errors.title" class="form-error">{{ errors.title }}</p>
          <textarea
            v-model="summary"
            class="summary-input"
            rows="2"
            placeholder="用一两句话概括这篇文章（可留空，列表页会展示）"
            maxlength="300"
            aria-label="文章摘要"
          ></textarea>
        </section>

        <section class="panel compose-body">
          <div class="panel-head">
            <div class="panel-title">
              <i class="fas fa-align-left"></i>
              <span>正文</span>
              <em>支持 Markdown</em>
            </div>
            <div class="editor-tabs" role="tablist" aria-label="编辑模式">
              <button
                :class="['tab', { active: tab === 'write' }]"
                type="button"
                role="tab"
                :aria-selected="tab === 'write'"
                @click="tab = 'write'"
              >
                写作
              </button>
              <button
                :class="['tab', { active: tab === 'split' }]"
                type="button"
                role="tab"
                :aria-selected="tab === 'split'"
                @click="tab = 'split'"
              >
                分屏
              </button>
              <button
                :class="['tab', { active: tab === 'preview' }]"
                type="button"
                role="tab"
                :aria-selected="tab === 'preview'"
                @click="tab = 'preview'"
              >
                预览
              </button>
            </div>
          </div>

          <textarea
            v-show="tab === 'write'"
            v-model="content"
            class="content-area"
            rows="24"
            placeholder="# 在这里开始书写&#10;&#10;支持 Markdown 语法：标题、列表、引用、代码块、图片、链接…"
          ></textarea>

          <div v-show="tab === 'split'" class="split-pane">
            <textarea
              ref="editorRef"
              v-model="content"
              class="content-area split-editor"
              placeholder="# 在这里开始书写&#10;&#10;支持 Markdown 语法：标题、列表、引用、代码块、图片、链接…"
              @scroll="syncScroll('editor')"
            ></textarea>
            <div
              ref="previewRef"
              class="markdown-body split-preview"
              v-html="previewHtml"
              @scroll="syncScroll('preview')"
            ></div>
          </div>

          <div v-show="tab === 'preview'" class="markdown-body preview-pane" v-html="previewHtml"></div>
          <p v-if="errors.content" class="form-error">{{ errors.content }}</p>

          <div class="editor-status">
            <span class="status-tip">
              <i class="fas fa-circle-info"></i>
              快捷键：Tab 缩进，支持标题 / 列表 / 引用 / 代码块 / 图片 / 链接
            </span>
            <span class="status-count">{{ wordCount }} 字</span>
          </div>
        </section>
      </div>

      <!-- 侧栏：封面与发布设置 -->
      <aside class="editor-side">
        <section class="panel">
          <div class="panel-title">
            <i class="fas fa-image"></i>
            <span>封面图片</span>
          </div>
          <div class="cover-box" :class="{ 'has-cover': cover && !coverBroken }">
            <img
              v-if="cover && !coverBroken"
              :src="cover"
              alt="封面预览"
              @error="onCoverError"
            />
            <div v-else class="cover-empty" @click="pickCover">
              <i class="fas fa-cloud-upload-alt"></i>
              <span>{{ uploading ? '上传中…' : '点击上传封面' }}</span>
            </div>
          </div>
          <div class="cover-actions">
            <button class="btn btn-outline btn-sm" type="button" :disabled="uploading" @click="pickCover">
              {{ uploading ? '上传中…' : '上传封面' }}
            </button>
            <button v-if="cover && !coverBroken" class="text-button" type="button" @click="removeCover">
              移除
            </button>
          </div>
          <input
            ref="fileInput"
            type="file"
            accept="image/jpeg,image/png,image/gif,image/webp"
            hidden
            @change="onCoverChange"
          />
          <div class="cover-url">
            <input
              v-model="coverUrlInput"
              class="field-input"
              type="url"
              placeholder="或粘贴图片 URL"
              aria-label="封面图片地址"
            />
            <button class="text-button" type="button" @click="applyCoverUrl">应用</button>
          </div>
          <p class="cover-hint">支持 JPG / PNG / GIF / WebP，≤32MB</p>
          <p v-if="errors.cover" class="form-error">{{ errors.cover }}</p>
        </section>

        <section class="panel">
          <div class="panel-title">
            <i class="fas fa-paper-plane"></i>
            <span>发布设置</span>
          </div>
          <label class="toggle-row">
            <input v-model="isShow" type="checkbox" />
            <span>公开文章</span>
            <em>取消后仅自己可见</em>
          </label>
          <label v-if="isEdit" class="toggle-row">
            <input v-model="isTop" type="checkbox" />
            <span>置顶</span>
            <em>首页优先展示</em>
          </label>
          <div class="publish-actions">
            <button class="btn btn-block" type="submit" :disabled="submitting">
              <i :class="submitting ? 'fas fa-spinner fa-spin' : 'fas fa-pen-nib'"></i>
              {{ submitting ? '保存中…' : isEdit ? '保存修改' : '发表文章' }}
            </button>
            <router-link class="btn btn-outline btn-block" to="/my-articles">取消</router-link>
          </div>
          <p class="cover-hint">发表后仍可在「我的文章」里继续编辑。</p>
        </section>

        <section class="panel">
          <div class="panel-title">
            <i class="fas fa-circle-question"></i>
            <span>Markdown 速查</span>
          </div>
          <div class="cheatsheet">
            <div class="cheatsheet-row"><code># 标题</code><span>一级标题</span></div>
            <div class="cheatsheet-row"><code>## 标题</code><span>二级标题</span></div>
            <div class="cheatsheet-row"><code>**加粗**</code><span>加粗</span></div>
            <div class="cheatsheet-row"><code>- 列表</code><span>无序列表</span></div>
            <div class="cheatsheet-row"><code>&gt; 引用</code><span>引用块</span></div>
            <div class="cheatsheet-row"><code>`代码`</code><span>行内代码</span></div>
            <div class="cheatsheet-row"><code>![](url)</code><span>插入图片</span></div>
            <div class="cheatsheet-row"><code>[文字](url)</code><span>插入链接</span></div>
          </div>
        </section>
      </aside>
    </div>
  </form>
</template>

<style scoped>
.editor-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 320px;
  gap: 20px;
  align-items: start;
}

.panel {
  padding: 18px 22px 20px;
  border-radius: var(--radius);
  background: var(--card-bg);
  box-shadow: var(--card-box-shadow);
}

.panel + .panel {
  margin-top: 20px;
}

.panel-title {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-bottom: 12px;
  color: var(--text-highlight-color);
  font-size: 0.95em;
  font-weight: 500;
}

.panel-title i {
  color: var(--btn-bg);
  font-size: 0.95em;
}

.panel-title em {
  margin-left: 4px;
  color: var(--muted);
  font-size: 0.85em;
  font-style: normal;
  font-weight: 400;
}

/* —— 标题与摘要：无边框输入，像一张纸的抬头 —— */
.title-input {
  width: 100%;
  padding: 2px 0 12px;
  border: 0;
  border-bottom: 1px dashed var(--light-grey);
  outline: 0;
  background: transparent;
  color: var(--text-highlight-color);
  font-size: 1.75em;
  font-weight: 500;
  line-height: 1.5;
  transition: border-color 0.3s;
}

.title-input::placeholder {
  color: #c3c8cf;
}

.title-input:focus {
  border-bottom-color: var(--btn-bg);
}

.summary-input {
  width: 100%;
  min-height: 52px;
  margin-top: 14px;
  padding: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--font-color);
  font-size: 0.95em;
  line-height: 1.9;
  resize: vertical;
}

.summary-input::placeholder {
  color: #c3c8cf;
}

/* —— 正文 —— */
.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}

.panel-head .panel-title {
  margin-bottom: 0;
}

.editor-tabs {
  display: inline-flex;
  gap: 2px;
  padding: 3px;
  border-radius: 20px;
  background: var(--sidebar-bg);
}

.tab {
  padding: 3px 16px;
  border-radius: 18px;
  background: transparent;
  color: var(--muted);
  font-size: 0.88em;
  line-height: 1.9;
  transition: all 0.3s;
}

.tab:hover {
  color: var(--btn-bg);
}

.tab.active {
  background: var(--btn-bg);
  color: #fff;
  box-shadow: 0 2px 4px rgba(73, 177, 245, 0.25);
}

.content-area {
  width: 100%;
  height: 620px;
  padding: 14px 16px;
  border: 1px solid var(--light-grey);
  border-radius: var(--radius);
  outline: 0;
  background: #fbfcfd;
  color: var(--font-color);
  font-family: consolas, Menlo, 'PingFang SC', 'Microsoft YaHei', sans-serif;
  font-size: 13px;
  line-height: 1.95;
  resize: vertical;
  transition: border-color 0.3s, box-shadow 0.3s;
}

.content-area:focus {
  border-color: var(--btn-bg);
  box-shadow: 0 0 6px rgba(73, 177, 245, 0.3);
}

.content-area::placeholder {
  color: #b9c0c9;
}

.split-pane {
  display: flex;
  align-items: stretch;
  gap: 14px;
}

.split-editor,
.split-preview {
  flex: 1;
  min-width: 0;
  height: 620px;
}

.split-editor {
  resize: vertical;
}

.split-preview {
  padding: 16px 20px;
  overflow-y: auto;
  border: 1px solid var(--light-grey);
  border-radius: var(--radius);
  background: #fff;
}

.preview-pane {
  min-height: 620px;
  padding: 20px 24px;
  border: 1px solid var(--light-grey);
  border-radius: var(--radius);
  background: #fff;
}

.editor-status {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 10px;
  color: var(--muted);
  font-size: 0.82em;
}

.status-tip i {
  margin-right: 4px;
  color: var(--btn-bg);
}

.status-count {
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}

/* —— 侧栏 —— */
.editor-side {
  position: sticky;
  top: 80px;
}

.cover-box {
  overflow: hidden;
  aspect-ratio: 16 / 9;
  border: 1px dashed var(--light-grey);
  border-radius: var(--radius);
  background: var(--sidebar-bg);
}

.cover-box.has-cover {
  border-style: solid;
}

.cover-box img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.cover-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 100%;
  color: var(--muted);
  font-size: 0.86em;
  cursor: pointer;
  transition: color 0.3s;
}

.cover-empty i {
  font-size: 1.6em;
  color: #c3c8cf;
}

.cover-empty:hover,
.cover-empty:hover i {
  color: var(--btn-bg);
}

.cover-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 10px;
}

.cover-url {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 10px;
}

.cover-url .field-input {
  padding: 5px 12px;
  font-size: 0.88em;
}

.cover-url .text-button {
  flex-shrink: 0;
  white-space: nowrap;
}

/* —— Markdown 速查 —— */
.cheatsheet {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.cheatsheet-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  color: var(--font-color);
  font-size: 0.86em;
}

.cheatsheet-row code {
  padding: 1px 8px;
  border-radius: 4px;
  background: rgba(73, 177, 245, 0.1);
  color: #e56c4a;
  font-family: consolas, Menlo, monospace;
  font-size: 0.92em;
}

.cheatsheet-row span {
  color: var(--muted);
}

.cover-hint {
  margin: 10px 0 0;
  color: var(--muted);
  font-size: 0.8em;
  line-height: 1.7;
}

.toggle-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin: 10px 0;
  color: var(--font-color);
  font-size: 0.9em;
  cursor: pointer;
}

.toggle-row input {
  margin: 0;
  accent-color: var(--btn-bg);
}

.toggle-row em {
  margin-left: auto;
  color: var(--muted);
  font-size: 0.82em;
  font-style: normal;
}

.publish-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 16px;
}

.publish-actions .btn {
  padding: 8px 16px;
}

@media screen and (max-width: 1080px) {
  .editor-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .editor-side {
    position: static;
  }

  .content-area,
  .split-editor,
  .split-preview,
  .preview-pane {
    height: 460px;
    min-height: 0;
  }

  .preview-pane {
    min-height: 320px;
  }
}

@media screen and (max-width: 600px) {
  .title-input {
    font-size: 1.35em;
  }

  .panel {
    padding: 14px 16px 16px;
  }

  .split-pane {
    flex-direction: column;
  }

  .content-area,
  .split-editor,
  .split-preview {
    height: 340px;
  }
}
</style>
