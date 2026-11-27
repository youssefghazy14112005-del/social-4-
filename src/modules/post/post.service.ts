import { Types } from 'mongoose';
import { ForbiddenException, NotFoundException } from '../../common/exception/domain.exception.js';
import { commentRepository } from '../../common/repository/comment.repository.js';
import { notificationRepository } from '../../common/repository/notification.repository.js';
import { postRepository } from '../../common/repository/post.repository.js';
import { followRepository } from '../../common/repository/follow.repository.js';
import { userRepository } from '../../common/repository/user.repository.js';
import type { FeedQuery } from './post.validation.js';
import type { CreatePostDto, UpdatePostDto } from './dto/post.dto.js';

class PostService {
  async create(userId: string, data: CreatePostDto) {
    const post = await postRepository.createOne({ userId: new Types.ObjectId(userId), content: data.content });
    return this.toPost(post);
  }

  async getMyPosts(userId: string) {
    const posts = await postRepository.findByUserId(userId);
    return posts.map((post) => this.toPost(post));
  }

  async getFeed(userId: string, { cursor, limit }: FeedQuery) {
    const viewer = new Types.ObjectId(userId);
    const following = await followRepository.followingIds(viewer);
    const authors = await userRepository.activeIds([viewer, ...following]);
    const rows = await postRepository.findFeed(authors, limit + 1, cursor);
    const posts = rows.slice(0, limit);
    const last = posts.at(-1);
    const nextCursor = rows.length > limit && last
      ? `${last.createdAt.toISOString()},${last._id}`
      : null;
    return { posts: posts.map((post) => this.toPost(post)), nextCursor };
  }

  async getById(postId: string) {
    const post = await postRepository.findById(postId);
    if (!post) throw new NotFoundException('Post not found');
    return this.toPost(post);
  }

  async update(userId: string, postId: string, data: UpdatePostDto) {
    const post = await postRepository.findById(postId);
    if (!post) throw new NotFoundException('Post not found');
    if (post.userId.toString() !== userId) throw new ForbiddenException('Only the post owner can update this post');
    Object.assign(post, data);
    await post.save();
    return this.toPost(post);
  }

  async delete(userId: string, postId: string) {
    const post = await postRepository.findById(postId);
    if (!post) throw new NotFoundException('Post not found');
    if (post.userId.toString() !== userId) throw new ForbiddenException('Only the post owner can delete this post');
    await postRepository.findOneAndUpdate({ _id: post._id }, { $set: { deleting: true } });
    await notificationRepository.removeForPost(post._id);
    await commentRepository.removeByPost(post._id);
    await postRepository.deleteOne({ _id: post._id });
    return { id: post._id.toString() };
  }

  private toPost(post: { _id: Types.ObjectId; userId: Types.ObjectId; content: string; createdAt?: Date; updatedAt?: Date }) {
    return {
      id: post._id.toString(),
      userId: post.userId.toString(),
      content: post.content,
      createdAt: post.createdAt,
      updatedAt: post.updatedAt
    };
  }
}

export const postService = new PostService();
