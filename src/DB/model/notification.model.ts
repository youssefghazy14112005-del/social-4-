import { model, Schema, Types } from 'mongoose';

const notificationTypes = ['follow', 'comment', 'reply', 'login'] as const;

export interface INotificationRaw {
  notification_id: Types.ObjectId;
  recipient_id: Types.ObjectId;
  sender_id: Types.ObjectId;
  type: typeof notificationTypes[number];
  target_id: Types.ObjectId;
  comment_id?: Types.ObjectId;
  is_seen: boolean;
  is_read: boolean;
  created_at: Date;
}

const notificationSchema = new Schema<INotificationRaw>({
  notification_id: { type: Schema.Types.ObjectId, required: true, unique: true, immutable: true, default: () => new Types.ObjectId() },
  recipient_id: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  sender_id: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  type: { type: String, enum: notificationTypes, required: true, immutable: true },
  target_id: {
    type: Schema.Types.ObjectId, required: true, immutable: true,
    ref(this: INotificationRaw) { return (this.type === 'comment' || this.type === 'reply') ? 'Post' : 'User'; }
  },
  comment_id: { type: Schema.Types.ObjectId, ref: 'Comment', immutable: true, index: true },
  is_seen: { type: Boolean, required: true, default: function () { return this.is_read ?? false; } },
  is_read: { type: Boolean, required: true, default: false },
  created_at: { type: Date, required: true, immutable: true, default: Date.now }
}, { collection: 'notifications', versionKey: false });

notificationSchema.index({ recipient_id: 1, created_at: -1 });
export const NotificationModel = model<INotificationRaw>('Notification', notificationSchema);
