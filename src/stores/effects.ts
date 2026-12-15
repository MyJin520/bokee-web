import { defineStore } from 'pinia'
import { ref } from 'vue'

/** 点击特效可选项 */
export type EffectKey = 'random' | 'star' | 'candy' | 'bubble' | 'sakura' | 'festival' | 'off'

export interface EffectOption {
  key: EffectKey
  label: string
  icon: string
  desc: string
}

/** 除「随机」「关闭」外，可以被盲盒随机抽到的具体效果 */
export const CONCRETE_EFFECTS: Exclude<EffectKey, 'random' | 'off'>[] = [
  'star',
  'candy',
  'bubble',
  'sakura',
  'festival',
]

export const EFFECT_OPTIONS: EffectOption[] = [
  { key: 'random', label: '随机盲盒', icon: 'fas fa-shuffle', desc: '每次点击随机触发一种' },
  { key: 'star', label: '星光爆炸', icon: 'fas fa-star', desc: '四角星飞散旋转并闪烁' },
  { key: 'candy', label: '糖果爆炸', icon: 'fas fa-cookie-bite', desc: '糖果与糖针轻微下坠' },
  { key: 'bubble', label: '彩虹颜料泡', icon: 'fas fa-droplet', desc: '气泡扩散后破裂成颜料' },
  { key: 'sakura', label: '樱花飞舞', icon: 'fas fa-fan', desc: '粉色花瓣随风飘落' },
  { key: 'festival', label: '烟花盛典', icon: 'fas fa-fire', desc: '粒子光效与赛博故障混合' },
  { key: 'off', label: '关闭特效', icon: 'fas fa-ban', desc: '点击不再触发任何效果' },
]

const STORAGE_KEY = 'click-effect'

function readSaved(): EffectKey {
  const saved = localStorage.getItem(STORAGE_KEY)
  const valid = EFFECT_OPTIONS.some((item) => item.key === saved)
  return valid ? (saved as EffectKey) : 'random'
}

export const useEffectStore = defineStore('effects', () => {
  /** 当前选中的特效，默认随机盲盒 */
  const current = ref<EffectKey>(readSaved())

  function setEffect(key: EffectKey) {
    current.value = key
    localStorage.setItem(STORAGE_KEY, key)
  }

  /** 实际要播放的效果：随机模式时临时抽一个，关闭时返回 null */
  function resolve(): Exclude<EffectKey, 'random' | 'off'> | null {
    if (current.value === 'off') return null
    if (current.value === 'random') {
      return CONCRETE_EFFECTS[Math.floor(Math.random() * CONCRETE_EFFECTS.length)] ?? 'star'
    }
    return current.value
  }

  return { current, setEffect, resolve }
})
