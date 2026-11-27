import { NotificationModel } from './model/notification.model.js';
import { CommentModel } from './model/comment.model.js';
import mongoose from 'mongoose';
import { DB_URI } from '../config.js';
export async function bootstrapDB(): Promise<void> {
  mongoose.set('strictQuery', true);
  await mongoose.connect(DB_URI);
  await Promise.all([CommentModel.init(), NotificationModel.init()]);
  // Older comments used postId and all belonged directly to the post.
  await CommentModel.collection.updateMany({ post_id: { $exists: false }, postId: { $exists: true } },
    [{ $set: { post_id: '$postId', parent_id: null, ancestors: [] } }]);
  await NotificationModel.collection.updateMany({ is_seen: { $exists: false } },
    [{ $set: { is_seen: { $ifNull: ['$is_read', false] } } }]);
  console.log('MongoDB connected');
}
