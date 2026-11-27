import { Types } from 'mongoose';
import type { ICommentRaw } from '../../DB/model/comment.model.js';
import { ForbiddenException, NotFoundException } from '../../common/exception/domain.exception.js';
import { commentRepository } from '../../common/repository/comment.repository.js';
import { notificationRepository } from '../../common/repository/notification.repository.js';
import { postRepository } from '../../common/repository/post.repository.js';
import type { CreateCommentDto, UpdateCommentDto } from './dto/comment.dto.js';

type Comment = ICommentRaw & { _id: Types.ObjectId };

class CommentService {
  async create(userId: string, postId: string, data: CreateCommentDto) {
    const post = await postRepository.findOne({ _id: postId, deleting: { $ne: true } });
    if (!post) throw new NotFoundException('Post not found');
    const parent = data.parent_id ? await this.findComment(data.parent_id) : null;
    if (parent && !parent.post_id.equals(post._id)) throw new NotFoundException('Parent comment not found on this post');

    const ancestors = parent ? [...parent.ancestors, parent._id] : [];
    const comment = await commentRepository.createOne({
      post_id: post._id, userId: new Types.ObjectId(userId), parent_id: parent?._id ?? null,
      ancestors, content: data.content
    });
    const recipient = parent?.userId ?? post.userId;
    try {
      if (!recipient.equals(comment.userId)) {
        await notificationRepository.createOne({
          sender_id: comment.userId, recipient_id: recipient, type: parent ? 'reply' : 'comment',
          target_id: post._id, comment_id: comment._id
        });
      }
      // A post or ancestor may have been removed while the two records were written.
      const [activePost, activeAncestors] = await Promise.all([
        postRepository.findOne({ _id: post._id, deleting: { $ne: true } }).select('_id'),
        commentRepository.find({ _id: { $in: ancestors }, deleting: { $ne: true } }).countDocuments()
      ]);
      if (!activePost || activeAncestors !== ancestors.length) throw new NotFoundException('Comment thread was deleted');
    } catch (error) {
      await this.removeSubtree(comment._id);
      throw error;
    }
    return this.toComment(comment);
  }

  async getByPostId(postId: string) {
    if (!await postRepository.findOne({ _id: postId, deleting: { $ne: true } })) throw new NotFoundException('Post not found');
    return (await commentRepository.list(postId, null)).map(this.toComment);
  }

  async getReplies(commentId: string) {
    const parent = await this.findComment(commentId);
    return (await commentRepository.list(parent.post_id.toString(), commentId)).map(this.toComment);
  }

  async getById(commentId: string) {
    return this.toComment(await this.findComment(commentId));
  }

  async update(userId: string, commentId: string, data: UpdateCommentDto) {
    const comment = await this.findComment(commentId);
    if (!comment.userId.equals(userId)) throw new ForbiddenException('Only the comment owner can update this comment');
    const updated = await commentRepository.findOneAndUpdate({ _id: commentId, deleting: { $ne: true } }, { $set: { content: data.content } });
    if (!updated) throw new NotFoundException('Comment not found');
    return this.toComment(updated);
  }

  async delete(userId: string, commentId: string) {
    const comment = await commentRepository.findById(commentId);
    if (!comment) throw new NotFoundException('Comment not found');
    const post = await postRepository.findById(comment.post_id.toString());
    if (!post) throw new NotFoundException('Post not found');
    if (!comment.userId.equals(userId) && !post.userId.equals(userId)) {
      throw new ForbiddenException('Only the comment owner or post owner can delete this comment');
    }
    await this.removeSubtree(comment._id);
    return { id: commentId };
  }

  private async removeSubtree(root: Types.ObjectId) {
    await commentRepository.findOneAndUpdate({ _id: root }, { $set: { deleting: true } });
    const ids = await commentRepository.subtreeIds(root);
    await notificationRepository.removeForComments([root, ...ids]);
    await commentRepository.removeDescendants(root);
    await commentRepository.deleteOne({ _id: root });
  }

  private async findComment(id: string) {
    const comment = await commentRepository.findOne({ _id: id, deleting: { $ne: true } });
    if (!comment) throw new NotFoundException('Comment not found');
    return comment;
  }

  private toComment(comment: Comment) {
    return {
      id: comment._id.toString(), postId: comment.post_id.toString(), post_id: comment.post_id.toString(),
      parent_id: comment.parent_id?.toString() ?? null, userId: comment.userId.toString(),
      content: comment.content, createdAt: comment.createdAt, updatedAt: comment.updatedAt
    };
  }
}

export const commentService = new CommentService();
