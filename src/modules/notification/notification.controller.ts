import { Router } from 'express';
import { z } from 'zod';
import { authMiddleware } from '../../middleware/auth.middleware.js';
import { responseFormatter } from '../../middleware/response.middleware.js';
import { validation } from '../../middleware/validation.middleware.js';
import { notificationService } from '../../common/service/notification.service.js';

const idSchema = z.object({ notificationId: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid notification id') });
const router = Router();
router.use(authMiddleware);

router.get('/', responseFormatter((req) => notificationService.list(req.auth!.userId)));
router.patch('/seen', responseFormatter((req) => notificationService.markAllSeen(req.auth!.userId)));
router.patch('/:notificationId/seen', validation(idSchema, 'params'), responseFormatter((req) =>
  notificationService.markSeen(req.auth!.userId, String(req.params.notificationId))));
router.delete('/:notificationId', validation(idSchema, 'params'), responseFormatter((req) =>
  notificationService.delete(req.auth!.userId, String(req.params.notificationId))));

export default router;
