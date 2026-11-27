import type { Types } from 'mongoose';
import { PostModel, type IPostRaw } from '../../DB/model/post.model.js';
import { DatabaseRepository } from './base.repository.js';

export class PostRepository extends DatabaseRepository<IPostRaw> {
  constructor() { super(PostModel); }

  findFeed(authorIds: Types.ObjectId[], limit: number, cursor?: { createdAt: Date; id: string }) {
    const boundary = cursor ? {
      $or: [
        { createdAt: { $lt: cursor.createdAt } },
        { createdAt: cursor.createdAt, _id: { $lt: cursor.id } }
      ]
    } : {};
    return this.model.find({ userId: { $in: authorIds }, ...boundary })
      .sort({ createdAt: -1, _id: -1 }).limit(limit).lean();
  }

  findByUserId(userId: string) {
    return this.model.find({ userId }).sort({ createdAt: -1 });
  }
}

export const postRepository = new PostRepository();
