import test from 'node:test';
import assert from 'node:assert/strict';
import Notification from '../src/models/Notification.js';
import { clearAllNotifications } from '../src/modules/notification/notificationControllers.js';

test('clearAllNotifications deletes only the authenticated user notifications and zeroes unreadCount', async (t) => {
  let capturedFilter = null;
  t.mock.method(Notification, 'deleteMany', async (filter) => {
    capturedFilter = filter;
    return { deletedCount: 4 };
  });

  const req = { user: { userId: '6798abf100123456789abcde' } };
  let jsonBody = null;
  const res = {
    json(payload) {
      jsonBody = payload;
    },
  };

  await clearAllNotifications(req, res);

  assert.deepEqual(capturedFilter, { userId: '6798abf100123456789abcde' });
  assert.deepEqual(jsonBody, {
    data: {
      cleared: true,
      deletedCount: 4,
      unreadCount: 0,
    },
    message: 'All notifications cleared',
  });
});

test('clearAllNotifications handles empty inbox gracefully', async (t) => {
  t.mock.method(Notification, 'deleteMany', async () => ({ deletedCount: 0 }));

  const req = { user: { userId: '6798abf100123456789abcdf' } };
  let jsonBody = null;
  const res = {
    json(payload) {
      jsonBody = payload;
    },
  };

  await clearAllNotifications(req, res);

  assert.deepEqual(jsonBody, {
    data: {
      cleared: true,
      deletedCount: 0,
      unreadCount: 0,
    },
    message: 'All notifications cleared',
  });
});
