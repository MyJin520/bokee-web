<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import ArticleEditor from '@/components/ArticleEditor.vue'

const route = useRoute()
const router = useRouter()
const articleId = computed(() => Number(route.params.id))

function onSuccess(id: number) {
  if (id) router.push(`/article/${id}`)
  else router.push('/my-articles')
}
</script>

<template>
  <div class="editor-page">
    <header class="editor-header">
      <span class="eyebrow">Edit article</span>
      <h1>编辑文章</h1>
      <p>修改会在保存后立即生效，文章详情缓存也会同步刷新。</p>
    </header>
    <ArticleEditor :article-id="articleId" @success="onSuccess" />
  </div>
</template>

<style scoped>
.editor-page {
  padding: 36px 0 64px;
}

.editor-header {
  margin-bottom: 22px;
}

.editor-header h1 {
  margin: 8px 0 4px;
  color: var(--text-highlight-color);
  font-size: 1.9em;
  font-weight: 500;
  letter-spacing: 0.01em;
}

.editor-header p {
  margin: 0;
  color: var(--muted);
  font-size: 0.9em;
  line-height: 1.9;
}
</style>
