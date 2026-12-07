import { http } from './request'
import type { CommentCreateResult, CommentLikeResult, CommentThread, PageData } from '@/types'

/**
 * 文章评论 API
 * 列表公开可读，发表与删除需要登录；list / create 走 JSON body，delete 用查询参数 id。
 */

/** 评论列表：后端按顶级评论分页，每条顶级评论带出其下未删除的回复（按发表时间升序） */
export function listArticleComments(params: {
  articleId: number
  page?: number
  pageSize?: number
}) {
  return http.post<PageData<CommentThread>>('/pub/article_comment/list', {
    articleId: params.articleId,
    page: params.page ?? 1,
    pageSize: params.pageSize ?? 20,
  })
}

/**
 * 发表评论或回复（需登录，身份由后端从 token 读取）
 * parentId 指向被回复的评论，0 表示直接评论文章；后端只返回 commentId 与 rootId
 */
export function createArticleComment(data: {
  articleId: number
  content: string
  parentId?: number
  /** 已上传图片的地址列表，支持图文一起发送 */
  images?: string[]
}) {
  return http.post<CommentCreateResult>('/pri/article_comment/create', {
    articleId: data.articleId,
    parentId: data.parentId ?? 0,
    content: data.content,
    images: data.images ?? [],
  })
}

/** 删除评论（超管、评论人本人或文章作者可删，后端只删这一条，回复不级联删除） */
export function deleteArticleComment(id: number) {
  return http.delete<string>('/pri/article_comment/delete', { id })
}

/**
 * 点赞 / 取消点赞评论（需登录，身份由后端从 token 读取）
 * 后端按「同一个人重复点赞只算一次」处理，返回该评论最新的点赞总数
 */
export function likeArticleComment(data: { commentId: number; action: 'like' | 'unlike' }) {
  return http.post<CommentLikeResult>('/pri/article_comment/like', {
    commentId: data.commentId,
    action: data.action,
  })
}
