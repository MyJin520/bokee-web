<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useEffectStore } from '@/stores/effects'

/**
 * 点击特效引擎：在页面上按下鼠标时，从光标位置播放当前选中的特效。
 * 画布整屏铺满、pointer-events: none，不影响任何交互。
 * 支持：星光爆炸 / 糖果爆炸 / 彩虹颜料泡 / 樱花飞舞 / 烟花盛典（含赛博故障），默认随机盲盒。
 */

const effectsStore = useEffectStore()
const canvasRef = ref<HTMLCanvasElement | null>(null)

/** 命中这些元素时不出特效：链接、图片、表单控件、导航抽屉与特效选择面板 */
const SKIP_SELECTOR =
  'a, img, button, input, textarea, select, label, .no-fireworks, #sidebar, #toggle-menu, .effect-panel'

const rand = (min: number, max: number) => Math.random() * (max - min) + min
const pick = <T,>(list: readonly T[], fallback: T): T =>
  list[Math.floor(Math.random() * list.length)] ?? fallback
const easeOutExpo = (t: number) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t))

const STAR_COLORS = ['#ffe066', '#fff3b0', '#8fe3ff', '#ffffff', '#ffc078']
const CANDY_COLORS = ['#ff5d8f', '#ff9ebb', '#ffd166', '#8ecae6', '#b388ff', '#7ee787']
const BUBBLE_COLORS = ['#ff6b6b', '#f7b267', '#ffe066', '#4ecdc4', '#5a87ff', '#c77dff']
const SAKURA_COLORS = ['#ffd3e0', '#ffc2d1', '#ffb3c6', '#ff9ebb', '#ffe3ec']
const FESTIVAL_COLORS = ['#ff1461', '#18ff92', '#5a87ff', '#fbf38c', '#00fff9', '#ff00d4']

/**
 * 特效体量基准：五种特效共用同一套数值，保证「扩散范围」和「粒子大小」彼此一致，
 * 不会出现星星特别大、气泡特别散的情况。要整体放大或缩小，只改 SCALE 即可。
 */
const SCALE = 0.34
/** 主体粒子（星星 / 爱心 / 甜甜圈）的基准半径 */
const BASE_SIZE = 11 * SCALE
/** 小颗粒（火花 / 糖针 / 故障块）的基准半径，比例略高于主体，避免缩小后看不见 */
const SMALL_SIZE = 4.2 * SCALE
/** 单次特效的视觉半径，粒子位移与光环半径都在这个量级内 */
const REACH = 150 * SCALE
/** 初速度下限 / 上限（px 每秒），决定扩散范围 */
const SPEED_MIN = 170 * SCALE
const SPEED_MAX = 400 * SCALE
/** 下坠重力基准（px 每二次方秒），糖果类与烟花以此为参照 */
const GRAVITY = 900 * SCALE
/** 光环线宽，缩到很小后保留 2px 下限，否则会细到看不见 */
const RING_WIDTH = Math.max(2, 3.4 * SCALE)

interface Particle {
  /** 出场延迟（秒），用于让一簇粒子错峰出现 */
  delay: number
  /** 已存活时间（秒），由渲染循环统一累加 */
  age: number
  dead: boolean
  update: (this: Particle, dt: number, push: (p: Particle) => void) => void
  draw: (this: Particle, ctx: CanvasRenderingContext2D) => void
}

type ParticleFactory = (x: number, y: number) => Particle
type ConcreteEffect = 'star' | 'candy' | 'bubble' | 'sakura' | 'festival'

/** 把 with 状态挂到粒子上的通用外壳 */
function particle(init: {
  delay?: number
  update: Particle['update']
  draw: Particle['draw']
}): Particle {
  return { delay: init.delay ?? 0, age: 0, dead: false, update: init.update, draw: init.draw }
}

// ---------- 星星 ----------

function starPath(ctx: CanvasRenderingContext2D, points: number, radius: number) {
  const inner = radius * (points === 4 ? 0.32 : 0.44)
  ctx.beginPath()
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? radius : inner
    const angle = (Math.PI / points) * i - Math.PI / 2
    const px = Math.cos(angle) * r
    const py = Math.sin(angle) * r
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.closePath()
}

function createStar(
  x: number,
  y: number,
  options: { points: number; size: number; color: string; speed: number; spin: number; ttl: number; glow: number },
): Particle {
  const angle = rand(0, Math.PI * 2)
  let vx = Math.cos(angle) * options.speed
  let vy = Math.sin(angle) * options.speed
  let rot = rand(0, Math.PI * 2)
  return particle({
    delay: rand(0, 0.06),
    update(dt) {
      vx *= 0.968
      vy *= 0.968
      x += vx * dt
      y += vy * dt
      rot += options.spin * dt
      if (this.age > options.ttl) this.dead = true
    },
    draw(ctx) {
      const progress = Math.min(this.age / options.ttl, 1)
      const alpha = progress < 0.72 ? 1 : 1 - (progress - 0.72) / 0.28
      const blink = 0.78 + 0.22 * Math.sin(this.age * 20 + rot)
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(rot)
      ctx.globalAlpha = Math.max(alpha, 0) * blink
      ctx.fillStyle = options.color
      ctx.shadowColor = options.color
      ctx.shadowBlur = options.glow
      starPath(ctx, options.points, options.size)
      ctx.fill()
      ctx.restore()
    },
  })
}

// ---------- 光点 / 火花 ----------

function createSpark(
  x: number,
  y: number,
  options: { color: string; size: number; speed: number; ttl: number; gravity?: number },
): Particle {
  const angle = rand(0, Math.PI * 2)
  let vx = Math.cos(angle) * options.speed
  let vy = Math.sin(angle) * options.speed
  const gravity = options.gravity ?? GRAVITY * 0.25
  return particle({
    update(dt) {
      vx *= 0.968
      vy = vy * 0.968 + gravity * dt
      x += vx * dt
      y += vy * dt
      if (this.age > options.ttl) this.dead = true
    },
    draw(ctx) {
      const alpha = Math.max(1 - this.age / options.ttl, 0)
      ctx.save()
      ctx.globalAlpha = alpha
      ctx.beginPath()
      ctx.arc(x, y, options.size * (0.45 + alpha * 0.55), 0, Math.PI * 2)
      ctx.fillStyle = options.color
      ctx.shadowColor = options.color
      ctx.shadowBlur = options.size * 4
      ctx.fill()
      ctx.restore()
    },
  })
}

// ---------- 光环 ----------

function createRing(
  x: number,
  y: number,
  options: { color: string; radius: number; ttl: number; width?: number },
): Particle {
  return particle({
    update() {
      if (this.age > options.ttl) this.dead = true
    },
    draw(ctx) {
      const progress = Math.min(this.age / options.ttl, 1)
      const radius = options.radius * easeOutExpo(progress)
      ctx.save()
      ctx.beginPath()
      ctx.arc(x, y, Math.max(radius, 0.5), 0, Math.PI * 2)
      ctx.globalAlpha = Math.max(0.55 * (1 - progress), 0)
      ctx.lineWidth = (options.width ?? 6) * (1 - progress)
      ctx.strokeStyle = options.color
      ctx.stroke()
      ctx.restore()
    },
  })
}

// ---------- 糖果：爱心 / 甜甜圈 / 糖针 ----------

function createHeart(x: number, y: number, color: string, size: number): Particle {
  const angle = rand(0, Math.PI * 2)
  let vx = Math.cos(angle) * rand(SPEED_MIN * 0.8, SPEED_MAX * 0.75)
  let vy = Math.sin(angle) * rand(SPEED_MIN * 0.8, SPEED_MAX * 0.75) - SPEED_MAX * 0.42
  let rot = rand(-0.4, 0.4)
  const ttl = rand(1.1, 1.7)
  return particle({
    delay: rand(0, 0.1),
    update(dt) {
      vx *= 0.985
      vy += GRAVITY * dt
      x += vx * dt
      y += vy * dt
      rot += dt * 1.6
      if (this.age > ttl) this.dead = true
    },
    draw(ctx) {
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(rot)
      ctx.globalAlpha = Math.max(1 - this.age / ttl, 0)
      ctx.beginPath()
      ctx.moveTo(0, size * 0.4)
      ctx.bezierCurveTo(size * 1.05, -size * 0.35, size * 0.55, -size * 1.05, 0, -size * 0.45)
      ctx.bezierCurveTo(-size * 0.55, -size * 1.05, -size * 1.05, -size * 0.35, 0, size * 0.4)
      ctx.closePath()
      ctx.fillStyle = color
      ctx.fill()
      ctx.restore()
      ctx.globalAlpha = 1
    },
  })
}

function createDonut(x: number, y: number, color: string, size: number): Particle {
  const angle = rand(0, Math.PI * 2)
  let vx = Math.cos(angle) * rand(SPEED_MIN * 0.75, SPEED_MAX * 0.7)
  let vy = Math.sin(angle) * rand(SPEED_MIN * 0.75, SPEED_MAX * 0.7) - SPEED_MAX * 0.5
  let rot = rand(0, Math.PI * 2)
  const ttl = rand(1.2, 1.8)
  const sprinkles = Array.from({ length: 6 }, () => ({
    a: rand(0, Math.PI * 2),
    r: size * rand(0.3, 0.62),
    color: pick(CANDY_COLORS, '#ff5d8f'),
  }))
  return particle({
    delay: rand(0, 0.1),
    update(dt) {
      vx *= 0.985
      vy += GRAVITY * dt
      x += vx * dt
      y += vy * dt
      rot += dt * 2
      if (this.age > ttl) this.dead = true
    },
    draw(ctx) {
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(rot)
      ctx.globalAlpha = Math.max(1 - this.age / ttl, 0)
      ctx.beginPath()
      ctx.arc(0, 0, size, 0, Math.PI * 2)
      ctx.fillStyle = color
      ctx.fill()
      ctx.beginPath()
      ctx.arc(0, 0, size * 0.36, 0, Math.PI * 2)
      ctx.fillStyle = '#ffffff'
      ctx.fill()
      for (const sprinkle of sprinkles) {
        ctx.beginPath()
        ctx.arc(Math.cos(sprinkle.a) * sprinkle.r, Math.sin(sprinkle.a) * sprinkle.r, size * 0.11, 0, Math.PI * 2)
        ctx.fillStyle = sprinkle.color
        ctx.fill()
      }
      ctx.restore()
      ctx.globalAlpha = 1
    },
  })
}

function createSprinkle(x: number, y: number): Particle {
  const color = pick(CANDY_COLORS, '#ffd166')
  const angle = rand(0, Math.PI * 2)
  let vx = Math.cos(angle) * rand(SPEED_MIN * 0.9, SPEED_MAX)
  let vy = Math.sin(angle) * rand(SPEED_MIN * 0.9, SPEED_MAX) - SPEED_MAX * 0.55
  let rot = rand(0, Math.PI * 2)
  const ttl = rand(0.9, 1.5)
  const width = rand(SMALL_SIZE * 0.7, SMALL_SIZE * 1.1)
  const height = rand(SMALL_SIZE * 2, SMALL_SIZE * 3.3)
  return particle({
    delay: rand(0, 0.12),
    update(dt) {
      vx *= 0.99
      vy += GRAVITY * 1.12 * dt
      x += vx * dt
      y += vy * dt
      rot += dt * 6
      if (this.age > ttl) this.dead = true
    },
    draw(ctx) {
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(rot)
      ctx.globalAlpha = Math.max(1 - this.age / ttl, 0)
      ctx.fillStyle = color
      ctx.fillRect(-width / 2, -height / 2, width, height)
      ctx.restore()
      ctx.globalAlpha = 1
    },
  })
}

// ---------- 彩虹颜料泡 ----------

function createBubble(x: number, y: number, color: string): Particle {
  const angle = rand(0, Math.PI * 2)
  const distance = rand(REACH * 0.3, REACH * 0.85)
  const targetX = x + Math.cos(angle) * distance
  const targetY = y + Math.sin(angle) * distance
  const maxRadius = rand(BASE_SIZE * 1.1, BASE_SIZE * 1.7)
  const growTime = 0.34
  const holdTime = rand(0.12, 0.3)
  const total = growTime + holdTime
  let popped = false
  return particle({
    delay: rand(0, 0.1),
    update(dt, push) {
      if (popped) return
      if (this.age >= total) {
        popped = true
        for (let i = 0; i < 10; i++) {
          push(
            createSpark(targetX, targetY, {
              color,
              size: rand(SMALL_SIZE * 0.6, SMALL_SIZE * 1.1),
              speed: rand(SPEED_MIN, SPEED_MAX * 0.9),
              ttl: rand(0.35, 0.7),
              gravity: GRAVITY * 0.55,
            }),
          )
        }
        this.dead = true
      }
    },
    draw(ctx) {
      const grow = Math.min(this.age / growTime, 1)
      const radius = Math.max(maxRadius * easeOutExpo(grow), 0.5)
      const cx = x + (targetX - x) * grow
      const cy = y + (targetY - y) * grow
      const gradient = ctx.createRadialGradient(
        cx - radius * 0.3,
        cy - radius * 0.35,
        radius * 0.1,
        cx,
        cy,
        radius,
      )
      gradient.addColorStop(0, 'rgba(255,255,255,0.92)')
      gradient.addColorStop(0.4, color)
      gradient.addColorStop(1, 'rgba(255,255,255,0.12)')
      ctx.save()
      ctx.globalAlpha = 0.55
      ctx.beginPath()
      ctx.arc(cx, cy, radius, 0, Math.PI * 2)
      ctx.fillStyle = gradient
      ctx.fill()
      ctx.globalAlpha = 0.75
      ctx.lineWidth = 1.4
      ctx.strokeStyle = color
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(cx - radius * 0.32, cy - radius * 0.36, radius * 0.18, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(255,255,255,0.9)'
      ctx.fill()
      ctx.restore()
    },
  })
}

// ---------- 樱花花瓣 ----------

function createPetal(x: number, y: number, color: string): Particle {
  const angle = rand(0, Math.PI * 2)
  const speed = rand(SPEED_MIN * 1.05, SPEED_MAX * 0.95)
  let vx = Math.cos(angle) * speed
  let vy = Math.sin(angle) * speed - SPEED_MAX * 0.15
  let rot = rand(0, Math.PI * 2)
  const spin = rand(-2.2, 2.2)
  const ttl = rand(2.4, 3.6)
  const size = rand(BASE_SIZE * 0.7, BASE_SIZE * 1.1)
  const swayPhase = rand(0, Math.PI * 2)
  const swaySpeed = rand(1.6, 3.2)
  return particle({
    delay: rand(0, 0.25),
    update(dt) {
      vx *= 0.985
      vy = vy * 0.985 + GRAVITY * 0.06 * dt
      const sway = Math.sin(this.age * swaySpeed + swayPhase) * REACH * 0.2
      x += (vx + sway) * dt
      y += vy * dt
      rot += spin * dt
      if (this.age > ttl) this.dead = true
    },
    draw(ctx) {
      const fadeStart = ttl * 0.7
      const alpha = this.age < fadeStart ? 1 : Math.max(1 - (this.age - fadeStart) / (ttl - fadeStart), 0)
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(rot)
      ctx.globalAlpha = alpha
      ctx.beginPath()
      ctx.moveTo(0, -size)
      ctx.bezierCurveTo(size * 0.9, -size * 0.6, size * 0.75, size * 0.55, 0, size)
      ctx.bezierCurveTo(-size * 0.75, size * 0.55, -size * 0.9, -size * 0.6, 0, -size)
      ctx.closePath()
      ctx.fillStyle = color
      ctx.fill()
      ctx.restore()
      ctx.globalAlpha = 1
    },
  })
}

// ---------- 赛博故障块 ----------

function createGlitch(x: number, y: number, color: string): Particle {
  const width = rand(REACH * 0.15, REACH * 0.5)
  const height = rand(SMALL_SIZE * 0.6, SMALL_SIZE * 1.4)
  const offsetY = rand(-REACH * 0.28, REACH * 0.28)
  const ttl = rand(0.3, 0.6)
  return particle({
    delay: rand(0, 0.08),
    update() {
      if (this.age > ttl) this.dead = true
    },
    draw(ctx) {
      const jitter = Math.sin(this.age * 60 + offsetY) * SMALL_SIZE * 1.6
      ctx.save()
      ctx.globalAlpha = 0.85 * Math.max(1 - this.age / ttl, 0)
      ctx.fillStyle = color
      ctx.fillRect(x - width / 2 + jitter, y + offsetY, width, height)
      ctx.restore()
    },
  })
}

// ---------- 五种特效的粒子配方 ----------

function repeat(count: number, factory: () => ParticleFactory): ParticleFactory[] {
  return Array.from({ length: count }, factory)
}

const EFFECT_SPAWNERS: Record<ConcreteEffect, ParticleFactory[]> = {
  star: [
    (x, y) => createRing(x, y, { color: '#ffe066', radius: rand(REACH * 0.7, REACH * 0.95), ttl: 0.6, width: RING_WIDTH }),
    ...repeat(
      8,
      () => (x, y) =>
        createStar(x, y, {
          points: 4,
          size: rand(BASE_SIZE, BASE_SIZE * 1.35),
          color: pick(STAR_COLORS, '#ffe066'),
          speed: rand(SPEED_MIN, SPEED_MAX),
          spin: rand(-3.4, 3.4),
          ttl: rand(1.1, 1.8),
          glow: BASE_SIZE * 1.9,
        }),
    ),
    ...repeat(
      6,
      () => (x, y) =>
        createStar(x, y, {
          points: 5,
          size: rand(BASE_SIZE * 0.75, BASE_SIZE * 1.05),
          color: pick(STAR_COLORS, '#ffffff'),
          speed: rand(SPEED_MIN * 1.2, SPEED_MAX * 1.15),
          spin: rand(-5, 5),
          ttl: rand(1, 1.6),
          glow: BASE_SIZE * 1.7,
        }),
    ),
    ...repeat(
      12,
      () => (x, y) =>
        createSpark(x, y, {
          color: pick(STAR_COLORS, '#fff3b0'),
          size: rand(SMALL_SIZE * 0.65, SMALL_SIZE),
          speed: rand(SPEED_MIN * 1.15, SPEED_MAX * 1.3),
          ttl: rand(0.6, 1.1),
          gravity: GRAVITY * 0.045,
        }),
    ),
  ],

  candy: [
    ...repeat(
      7,
      () => (x, y) =>
        createHeart(x, y, pick(CANDY_COLORS, '#ff5d8f'), rand(BASE_SIZE * 0.95, BASE_SIZE * 1.3)),
    ),
    ...repeat(
      6,
      () => (x, y) =>
        createDonut(x, y, pick(CANDY_COLORS, '#ffd166'), rand(BASE_SIZE * 0.95, BASE_SIZE * 1.35)),
    ),
    ...repeat(22, () => (x, y) => createSprinkle(x, y)),
    (x, y) => createRing(x, y, { color: '#ff9ebb', radius: rand(REACH * 0.5, REACH * 0.8), ttl: 0.5, width: RING_WIDTH }),
  ],

  bubble: [
    ...repeat(
      14,
      () => (x, y) => createBubble(x, y, pick(BUBBLE_COLORS, '#5a87ff')),
    ),
    (x, y) => createRing(x, y, { color: '#ffffff', radius: rand(REACH * 0.45, REACH * 0.75), ttl: 0.55, width: RING_WIDTH * 0.8 }),
  ],

  sakura: [
    ...repeat(
      26,
      () => (x, y) => createPetal(x, y, pick(SAKURA_COLORS, '#ffc2d1')),
    ),
    ...repeat(
      8,
      () => (x, y) =>
        createSpark(x, y, {
          color: pick(SAKURA_COLORS, '#ffe3ec'),
          size: rand(SMALL_SIZE * 0.55, SMALL_SIZE * 0.9),
          speed: rand(SPEED_MIN * 0.6, SPEED_MAX * 0.6),
          ttl: rand(0.7, 1.2),
          gravity: GRAVITY * 0.035,
        }),
    ),
  ],

  festival: [
    (x, y) => createRing(x, y, { color: '#00fff9', radius: rand(REACH * 0.95, REACH * 1.25), ttl: 0.65, width: RING_WIDTH * 1.3 }),
    ...repeat(
      34,
      () => (x, y) =>
        createSpark(x, y, {
          color: pick(FESTIVAL_COLORS, '#ff1461'),
          size: rand(SMALL_SIZE * 0.7, SMALL_SIZE * 1.2),
          speed: rand(SPEED_MIN * 1.2, SPEED_MAX * 1.4),
          ttl: rand(1, 1.9),
          gravity: GRAVITY * 0.18,
        }),
    ),
    ...repeat(
      7,
      () => (x, y) =>
        createStar(x, y, {
          points: 4,
          size: rand(BASE_SIZE * 0.7, BASE_SIZE * 1.05),
          color: pick(FESTIVAL_COLORS, '#fbf38c'),
          speed: rand(SPEED_MIN, SPEED_MAX),
          spin: rand(-6, 6),
          ttl: rand(0.8, 1.4),
          glow: BASE_SIZE * 2,
        }),
    ),
    ...repeat(
      8,
      () => (x, y) => createGlitch(x, y, pick(['#00fff9', '#ff00d4', '#ffffff'], '#00fff9')),
    ),
  ],
}

// ---------- 渲染循环 ----------

let ctx: CanvasRenderingContext2D | null = null
let particles: Particle[] = []
let rafId = 0
let lastFrame = 0
let reduceMotion = false

function resize() {
  const canvas = canvasRef.value
  if (!canvas) return
  const ratio = Math.min(window.devicePixelRatio || 1, 2)
  canvas.width = Math.floor(window.innerWidth * ratio)
  canvas.height = Math.floor(window.innerHeight * ratio)
  canvas.style.width = `${window.innerWidth}px`
  canvas.style.height = `${window.innerHeight}px`
  ctx = canvas.getContext('2d')
  ctx?.setTransform(ratio, 0, 0, ratio, 0, 0)
}

function frame(time: number) {
  const canvas = canvasRef.value
  if (!canvas || !ctx) {
    rafId = 0
    return
  }
  const dt = lastFrame ? Math.min((time - lastFrame) / 1000, 0.05) : 0.016
  lastFrame = time

  ctx.clearRect(0, 0, canvas.width, canvas.height)

  const additions: Particle[] = []
  for (const item of particles) {
    item.age += dt
    if (item.age < item.delay) continue
    item.update(dt, (created) => additions.push(created))
    if (!item.dead) item.draw(ctx)
  }
  if (additions.length) particles.push(...additions)
  particles = particles.filter((item) => !item.dead)

  if (particles.length) {
    rafId = requestAnimationFrame(frame)
  } else {
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    rafId = 0
    lastFrame = 0
  }
}

function spawnEffect(effect: ConcreteEffect, x: number, y: number) {
  for (const factory of EFFECT_SPAWNERS[effect]) particles.push(factory(x, y))
  if (!rafId) {
    lastFrame = 0
    rafId = requestAnimationFrame(frame)
  }
}

function handlePointer(event: MouseEvent) {
  if (event.button !== 0) return
  const target = event.target as Element | null
  if (target?.closest(SKIP_SELECTOR)) return
  const effect = effectsStore.resolve()
  if (!effect) return
  spawnEffect(effect, event.clientX, event.clientY)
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
  particles = []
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
