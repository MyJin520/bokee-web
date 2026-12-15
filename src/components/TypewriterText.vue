<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'

/**
 * 打字机文字：按顺序逐字打出、停留、再逐字删掉，然后打下一句，循环。
 */
const props = withDefaults(
  defineProps<{
    /** 循环打出的句子列表 */
    sentences?: string[]
    /** 每个字的打出间隔（毫秒） */
    typeSpeed?: number
    /** 每个字的删除间隔（毫秒） */
    eraseSpeed?: number
    /** 整句打完后的停留时间（毫秒） */
    holdTime?: number
    /** 清空后到下一句开始的间隔（毫秒） */
    gap?: number
  }>(),
  {
    sentences: () => [],
    typeSpeed: 110,
    eraseSpeed: 45,
    holdTime: 2200,
    gap: 420,
  },
)

const text = ref('')
let timer: number | undefined
let lineIndex = 0
let charCount = 0
let erasing = false
let stopped = false

function schedule(delay: number) {
  timer = window.setTimeout(tick, delay)
}

function tick() {
  if (stopped) return
  const current = props.sentences[lineIndex] ?? ''

  if (!erasing) {
    charCount += 1
    text.value = current.slice(0, charCount)
    if (charCount >= current.length) {
      erasing = true
      schedule(props.holdTime)
      return
    }
    schedule(props.typeSpeed)
    return
  }

  charCount -= 1
  text.value = current.slice(0, Math.max(charCount, 0))
  if (charCount <= 0) {
    erasing = false
    charCount = 0
    lineIndex = (lineIndex + 1) % Math.max(props.sentences.length, 1)
    schedule(props.gap)
    return
  }
  schedule(props.eraseSpeed)
}

onMounted(() => {
  if (!props.sentences.length) return
  // 关闭动效偏好时直接显示第一句，不做动画
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    text.value = props.sentences[0] ?? ''
    return
  }
  schedule(500)
})

onBeforeUnmount(() => {
  stopped = true
  if (timer) window.clearTimeout(timer)
})
</script>

<template>
  <span class="typewriter">
    <span class="typewriter-text">{{ text }}</span>
    <span class="typewriter-caret" aria-hidden="true"></span>
  </span>
</template>

<style scoped>
.typewriter {
  display: inline-block;
  max-width: 100%;
  vertical-align: baseline;
}

.typewriter-text {
  white-space: pre-wrap;
}

.typewriter-caret {
  display: inline-block;
  width: 2px;
  height: 1em;
  margin-left: 2px;
  background-color: currentColor;
  vertical-align: -0.12em;
  animation: typewriter-blink 1s steps(1, end) infinite;
}

@keyframes typewriter-blink {
  0%,
  50% {
    opacity: 1;
  }

  50.01%,
  100% {
    opacity: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .typewriter-caret {
    animation: none;
  }
}
</style>
