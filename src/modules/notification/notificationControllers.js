import mongoose from 'mongoose';
import Notification from '../../models/Notification.js';
import { httpError } from '../../utils/security.js';

export const getUserNotifications = async (req, res) => {
  const userId = req.user.userId;
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));

  const [notifications, unreadCount, total] = await Promise.all([
    Notification.find({ userId })
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Notification.countDocuments({ userId, isRead: false }),
    Notification.countDocuments({ userId }),
  ]);

  res.json({
    data: {
      notifications,
      unreadCount,
      total,
      page,
      hasMore: total > page * limit,
    },
  });
};

export const markAsRead = async (req, res) => {
  const userId = req.user.userId;
  const { id } = req.params;

  if (!mongoose.isValidObjectId(id)) {
    throw httpError(400, 'Invalid notification ID.');
  }

  const notification = await Notification.findOneAndUpdate(
    { _id: id, userId },
    { $set: { isRead: true } },
    { new: true }
  );

  if (!notification) {
    throw httpError(404, 'Notification not found.');
  }

  const unreadCount = await Notification.countDocuments({ userId, isRead: false });

  res.json({
    data: {
      notification,
      unreadCount,
    },
    message: 'Notification marked as read',
  });
};

export const markAllAsRead = async (req, res) => {
  const userId = req.user.userId;

  await Notification.updateMany({ userId, isRead: false }, { $set: { isRead: true } });

  res.json({
    data: { unreadCount: 0 },
    message: 'All notifications marked as read',
  });
};

export const deleteNotification = async (req, res) => {
  const userId = req.user.userId;
  const { id } = req.params;

  if (!mongoose.isValidObjectId(id)) {
    throw httpError(400, 'Invalid notification ID.');
  }

  const deleted = await Notification.findOneAndDelete({ _id: id, userId });
  if (!deleted) {
    throw httpError(404, 'Notification not found.');
  }

  const unreadCount = await Notification.countDocuments({ userId, isRead: false });

  res.json({
    data: { deleted: true, unreadCount },
    message: 'Notification deleted',
  });
};

export default {
  getUserNotifications,
  markAsRead,
  markAllAsRead,
  deleteNotification,
};
