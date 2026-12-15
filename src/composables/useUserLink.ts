import { useRouter } from 'vue-router'
import { useUserStore } from '@/stores/user'

/**
 * 统一的「点头像 / 昵称进主页」跳转：
 * 点到自己直接进个人中心，点到别人进对方主页。
 * 缺少用户 ID（匿名、脏数据）时返回 null，调用方可用它决定是否渲染链接。
 */
export function useUserLink() {
  const router = useRouter()
  const userStore = useUserStore()

  function userPath(userId?: number | null): string | null {
    if (!userId || userId <= 0) return null
    const me = userStore.userInfo?.id
    return me && me === userId ? '/profile' : `/user/${userId}`
  }

  function openUser(userId?: number | null): void {
    const path = userPath(userId)
    if (path) router.push(path)
  }

  return { userPath, openUser }
}
