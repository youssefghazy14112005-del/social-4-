import { model, Schema, Types } from 'mongoose';

export interface ICommentRaw {
  post_id: Types.ObjectId;
  userId: Types.ObjectId;
  parent_id: Types.ObjectId | null;
  ancestors: Types.ObjectId[];
  deleting?: boolean;
  content: string;
  createdAt: Date;
  updatedAt: Date;
}

const commentSchema = new Schema<ICommentRaw>({
  post_id: { type: Schema.Types.ObjectId, ref: 'Post', required: true, immutable: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true, immutable: true },
  parent_id: { type: Schema.Types.ObjectId, ref: 'Comment', default: null, immutable: true },
  ancestors: { type: [Schema.Types.ObjectId], default: [], immutable: true },
  deleting: Boolean,
  content: { type: String, required: true, trim: true, minlength: 1, maxlength: 2000 }
}, { timestamps: true });

commentSchema.index({ post_id: 1, parent_id: 1, createdAt: 1, _id: 1 });
commentSchema.index({ ancestors: 1 });

export const CommentModel = model<ICommentRaw>('Comment', commentSchema);
