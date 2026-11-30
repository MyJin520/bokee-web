import { http } from './request'
import type { CommentItem, PageData } from '@/types'

/**
 * 文章评论 API
 * 列表公开可读，发表与删除需要登录；写操作走 JSON body，与项目其他模块保持一致。
 */

/** 评论列表（含一级回复），sort: hot 按点赞数倒序、new 按时间倒序 */
export function listArticleComments(params: {
  articleId: number
  page?: number
  pageSize?: number
  sort?: 'hot' | 'new'
}) {
  return http.post<PageData<CommentItem>>('/pub/article_comment/list', {
    articleId: params.articleId,
    page: params.page ?? 1,
    pageSize: params.pageSize ?? 20,
    sort: params.sort ?? 'new',
  })
}

/** 发表评论或回复（需登录；parentId 指向被回复的评论，0 表示直接评论文章），身份由后端从 token 读取，返回新建评论 */
export function createArticleComment(data: {
  articleId: number
  content: string
  parentId?: number
  /** 已上传图片的地址列表，支持图文一起发送 */
  images?: string[]
}) {
  return http.post<CommentItem>('/pri/article_comment/create', {
    articleId: data.articleId,
    parentId: data.parentId ?? 0,
    content: data.content,
    images: data.images ?? [],
  })
}

/** 删除评论（评论人本人或文章作者） */
export function deleteArticleComment(id: number) {
  return http.delete<string>('/pri/article_comment/delete', { id })
}
