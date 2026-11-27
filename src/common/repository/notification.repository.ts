import type { Types } from 'mongoose';
import { NotificationModel, type INotificationRaw } from '../../DB/model/notification.model.js';
import { DatabaseRepository } from './base.repository.js';

class NotificationRepository extends DatabaseRepository<INotificationRaw> {
  constructor() { super(NotificationModel); }

  inbox(recipient: string) {
    return this.model.find({ recipient_id: recipient }).sort({ created_at: -1, _id: -1 })
      .select('-_id').lean();
  }

  removeForComments(ids: Types.ObjectId[]) {
    return this.model.deleteMany({ comment_id: { $in: ids } });
  }

  removeForPost(id: Types.ObjectId) {
    return this.model.deleteMany({ target_id: id, type: { $in: ['comment', 'reply'] } });
  }
}

export const notificationRepository = new NotificationRepository();
