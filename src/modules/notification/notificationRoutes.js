import express from 'express';
import authorizeUser from '../../middlewares/authorizeUser.js';
import notificationController from './notificationControllers.js';

const router = express.Router();
router.use(authorizeUser);

const action = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

router.get('/', action(notificationController.getUserNotifications));
router.patch('/read-all', action(notificationController.markAllAsRead));
router.patch('/:id/read', action(notificationController.markAsRead));
router.delete('/', action(notificationController.clearAllNotifications));
router.delete('/:id', action(notificationController.deleteNotification));

export default router;
