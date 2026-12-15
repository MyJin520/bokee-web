<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'

/**
 * 点击烟花特效（对齐 hexo-theme-butterfly 主题里 butterfly-extsrc 的 fireworks 点击效果）
 * 在页面上按下鼠标时，从光标位置炸开一簇彩色粒子 + 一圈扩散光环。
 * 画布整屏铺满、pointer-events: none，不影响任何交互。
 */

const canvasRef = ref<HTMLCanvasElement | null>(null)

const COLORS = ['#FF1461', '#18FF92', '#5A87FF', '#FBF38C']
const PARTICLE_COUNT = 30
const TRAVEL_MIN = 50
const TRAVEL_MAX = 180
const RADIUS_MIN = 16
const RADIUS_MAX = 32
/** 命中这些元素时不出特效：链接、图片、表单控件与导航抽屉 */
const SKIP_SELECTOR = 'a, img, button, input, textarea, select, label, .no-fireworks, #sidebar, #toggle-menu'

interface Particle {
  x0: number
  y0: number
  x1: number
  y1: number
  radius: number
  color: string
}

interface Ring {
  x: number
  y: number
  radiusMax: number
}

interface Burst {
  start: number
  duration: number
  particles: Particle[]
  ring: Ring
  ringDuration: number
}

let ctx: CanvasRenderingContext2D | null = null
let bursts: Burst[] = []
let rafId = 0
let reduceMotion = false

const rand = (min: number, max: number) => Math.random() * (max - min) + min

/** easeOutExpo，与主题里 anime.js 的缓动一致 */
const easeOutExpo = (t: number) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t))

function resize() {
  const canvas = canvasRef.value
  if (!canvas) return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  canvas.width = Math.floor(window.innerWidth * dpr)
  canvas.height = Math.floor(window.innerHeight * dpr)
  canvas.style.width = `${window.innerWidth}px`
  canvas.style.height = `${window.innerHeight}px`
  ctx = canvas.getContext('2d')
  ctx?.setTransform(dpr, 0, 0, dpr, 0, 0)
}

function draw() {
  const canvas = canvasRef.value
  if (!canvas || !ctx) {
    rafId = 0
    return
  }

  ctx.clearRect(0, 0, canvas.width, canvas.height)
  const now = performance.now()
  const alive: Burst[] = []

  for (const burst of bursts) {
    const elapsed = now - burst.start

    // 粒子：从落点向四周飞散
    for (const p of burst.particles) {
      const progress = Math.min(elapsed / burst.duration, 1)
      const ease = easeOutExpo(progress)
      const x = p.x0 + (p.x1 - p.x0) * ease
      const y = p.y0 + (p.y1 - p.y0) * ease
      ctx.beginPath()
      ctx.arc(x, y, p.radius, 0, Math.PI * 2, true)
      ctx.fillStyle = p.color
      ctx.fill()
    }

    // 光环：快速扩散并淡出
    const ringProgress = Math.min(elapsed / burst.ringDuration, 1)
    if (ringProgress < 1) {
      const ringEase = easeOutExpo(ringProgress)
      ctx.globalAlpha = 0.5 * (1 - ringProgress)
      ctx.beginPath()
      ctx.arc(burst.ring.x, burst.ring.y, burst.ring.radiusMax * ringEase, 0, Math.PI * 2, true)
      ctx.lineWidth = 6 * (1 - ringProgress)
      ctx.strokeStyle = '#FF1461'
      ctx.stroke()
      ctx.globalAlpha = 1
    }

    if (elapsed < Math.max(burst.duration, burst.ringDuration)) alive.push(burst)
  }

  bursts = alive
  if (bursts.length) {
    rafId = requestAnimationFrame(draw)
  } else {
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    rafId = 0
  }
}

function spawn(x: number, y: number) {
  const count = window.innerWidth < 620 ? Math.round(PARTICLE_COUNT * 0.6) : PARTICLE_COUNT
  const particles: Particle[] = []
  for (let i = 0; i < count; i++) {
    const angle = rand(0, 360) * (Math.PI / 180)
    const travel = rand(TRAVEL_MIN, TRAVEL_MAX) * (Math.random() < 0.5 ? -1 : 1)
    particles.push({
      x0: x,
      y0: y,
      x1: x + travel * Math.cos(angle),
      y1: y + travel * Math.sin(angle),
      radius: rand(RADIUS_MIN, RADIUS_MAX),
      color: COLORS[Math.floor(Math.random() * COLORS.length)] as string,
    })
  }

  bursts.push({
    start: performance.now(),
    duration: rand(1200, 1800),
    particles,
    ring: { x, y, radiusMax: rand(80, 160) },
    ringDuration: rand(600, 800),
  })

  // 粒子各自时长为随机值，这里用最长可能时长控制存活判断
  if (!rafId) rafId = requestAnimationFrame(draw)
}

function handlePointer(e: MouseEvent) {
  if (e.button !== 0) return
  const target = e.target as Element | null
  if (target && target.closest(SKIP_SELECTOR)) return
  spawn(e.clientX, e.clientY)
}

onMounted(() => {
  reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (reduceMotion) return
  resize()
  window.addEventListener('resize', resize)
  document.addEventListener('mousedown', handlePointer)
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', resize)
  document.removeEventListener('mousedown', handlePointer)
  if (rafId) cancelAnimationFrame(rafId)
  rafId = 0
  bursts = []
})
</script>

<template>
  <canvas ref="canvasRef" class="click-fireworks" aria-hidden="true"></canvas>
</template>

<style scoped>
.click-fireworks {
  position: fixed;
  top: 0;
  left: 0;
  z-index: 1200;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
</style>
