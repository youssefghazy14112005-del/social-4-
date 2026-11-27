import { Types } from 'mongoose';
import { CommentModel, type ICommentRaw } from '../../DB/model/comment.model.js';
import { DatabaseRepository } from './base.repository.js';

class CommentRepository extends DatabaseRepository<ICommentRaw> {
  constructor() { super(CommentModel); }

  list(postId: string, parentId: string | null) {
    return this.model.find({ post_id: postId, parent_id: parentId, deleting: { $ne: true } })
      .sort({ createdAt: 1, _id: 1 });
  }

  async subtreeIds(root: Types.ObjectId) {
    return this.model.find({ $or: [{ _id: root }, { ancestors: root }] }).distinct('_id');
  }

  removeDescendants(root: Types.ObjectId) {
    return this.model.deleteMany({ ancestors: root });
  }

  removeByPost(postId: Types.ObjectId) {
    return this.model.deleteMany({ post_id: postId });
  }
}

export const commentRepository = new CommentRepository();
