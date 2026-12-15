<script setup lang="ts">
import { computed } from 'vue'
import type { IMConversation } from '@/types/im'
import { initialOf } from '@/utils/format'
import { formatConversationTime, messageBriefPreview } from '@/utils/im'

const props = defineProps<{
  conversation: IMConversation
  active: boolean
  /** 当前登录用户 ID，用于把最后一条消息区分成「我：…」 */
  myId: number
}>()

const preview = computed(() => {
  const last = props.conversation.lastMessage
  if (!last) return '还没有消息，打个招呼吧'
  const prefix = last.senderId === props.myId ? '我：' : ''
  const body = messageBriefPreview(last)
  if (last.replyToContent && !last.recalled) return `${prefix}引用：${body}`
  return `${prefix}${body}`
})

const time = computed(() => formatConversationTime(props.conversation.lastMessageAt))
const badge = computed(() =>
  props.conversation.unread > 99 ? '99+' : String(props.conversation.unread),
)
</script>

<template>
  <button
    :class="['conv-item', { active, unread: conversation.unread > 0 }]"
    type="button"
    @click="$emit('select', conversation)"
  >
    <span class="conv-avatar">
      <img
        v-if="conversation.peer.avatar"
        :src="conversation.peer.avatar"
        :alt="conversation.peer.name"
      />
      <template v-else>{{ initialOf(conversation.peer.name) }}</template>
    </span>

    <span class="conv-main">
      <span class="conv-top">
        <span class="conv-name">{{ conversation.peer.name }}</span>
        <span class="conv-time">{{ time }}</span>
      </span>
      <span class="conv-bottom">
        <span class="conv-preview">{{ preview }}</span>
        <span v-if="conversation.unread > 0" class="conv-badge">{{ badge }}</span>
        <span v-else-if="conversation.status === 'stranger'" class="conv-tag">陌生</span>
      </span>
    </span>
  </button>
</template>

<style scoped>
/* 会话行：微信列表的「头像 + 昵称/时间 + 摘要/未读」，选中整行变绿、文字转白 */
.conv-item {
  width: calc(100% - 12px);
  margin: 0 6px 2px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  text-align: left;
  transition: background 0.15s ease;
}

.conv-item:hover {
  background: #ececec;
}

.conv-item.active,
.conv-item.active:hover {
  background: #07c160;
}

.conv-avatar {
  width: 42px;
  height: 42px;
  flex-shrink: 0;
  display: grid;
  place-items: center;
  border-radius: 4px;
  overflow: hidden;
  background: #c9c9c9;
  color: #fff;
  font-size: 15px;
  font-weight: 600;
}

.conv-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.conv-main {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.conv-top,
.conv-bottom {
  display: flex;
  align-items: center;
  gap: 8px;
}

.conv-top {
  justify-content: space-between;
}

.conv-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #191919;
  font-size: 14px;
  font-weight: 500;
}

.conv-time {
  flex-shrink: 0;
  color: #a8a8a8;
  font-size: 11px;
}

.conv-bottom {
  justify-content: space-between;
}

.conv-preview {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #999;
  font-size: 12.5px;
}

.conv-item.unread .conv-preview {
  color: #5c5c5c;
}

.conv-badge {
  flex-shrink: 0;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 9px;
  background: #fa5151;
  color: #fff;
  font-size: 11px;
  font-weight: 500;
  line-height: 18px;
  text-align: center;
}

.conv-tag {
  flex-shrink: 0;
  padding: 0 5px;
  border-radius: 3px;
  background: #ebebeb;
  color: #999;
  font-size: 10px;
  line-height: 16px;
}

/* 选中行整行反白 */
.conv-item.active .conv-name {
  color: #fff;
}

.conv-item.active .conv-time {
  color: rgba(255, 255, 255, 0.72);
}

.conv-item.active .conv-preview,
.conv-item.active.unread .conv-preview {
  color: rgba(255, 255, 255, 0.88);
}

.conv-item.active .conv-badge {
  background: #fff;
  color: #07c160;
  font-weight: 600;
}

.conv-item.active .conv-tag {
  background: rgba(255, 255, 255, 0.22);
  color: #fff;
}

.conv-item.active .conv-avatar {
  box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.35);
}
</style>
