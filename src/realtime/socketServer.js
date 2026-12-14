import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import User from '../models/UserAuth.js';
import RadioListener from '../models/RadioListener.js';
import AnalyticsEvent from '../models/AnalyticsEvent.js';
import { ADMIN_OPS_ROOM, userRoom, radioRoom } from './realtimeHelpers.js';

let ioInstance = null;

const GUEST_SESSION_RE = /^[a-zA-Z0-9_-]{12,100}$/;
const RADIO_SOCKET_TTL_MS = 24 * 60 * 60 * 1000;

export function getIO() {
  return ioInstance;
}

export function emitToUser(userId, event, payload) {
  const room = userRoom(userId);
  if (!ioInstance || !room) return;
  ioInstance.to(room).emit(event, payload);
}

export function emitToUsers(userIds = [], event, payload) {
  if (!ioInstance || !Array.isArray(userIds) || userIds.length === 0) return;
  const rooms = [...new Set(userIds.map((id) => userRoom(id)).filter(Boolean))];
  const chunkSize = 500;
  for (let i = 0; i < rooms.length; i += chunkSize) {
    ioInstance.to(rooms.slice(i, i + chunkSize)).emit(event, payload);
  }
}

export function emitToAdmins(event, payload) {
  if (!ioInstance) return;
  ioInstance.to(ADMIN_OPS_ROOM).emit(event, payload);
}

export function emitRadioPresence(payload = {}) {
  emitToAdmins('radio:presence', payload);
}

async function leaveActiveRadio(socket) {
  const stationId = socket.data?.activeRadioStationId;
  if (!stationId) return;

  const joinedAt = socket.data.radioJoinedAt || Date.now();
  socket.data.activeRadioStationId = null;
  socket.data.radioJoinedAt = null;
  socket.leave(radioRoom(stationId));

  const elapsedSec = Math.max(5, Math.min(86400, Math.round((Date.now() - joinedAt) / 1000)));
  const identity = socket.data.identity || {};
  const stationObjectId = mongoose.isValidObjectId(stationId)
    ? new mongoose.Types.ObjectId(stationId)
    : null;

  if (stationObjectId) {
    void AnalyticsEvent.create({
      eventType: 'radio_heartbeat',
      userId: identity.userId,
      stationId: stationObjectId,
      seconds: elapsedSec,
      source: 'radio',
    }).catch(() => {});

    await RadioListener.deleteOne({
      sessionKey: identity.sessionKey,
      stationId: stationObjectId,
    }).catch(() => {});
  }

  emitRadioPresence({
    stationId: String(stationId),
    action: 'leave',
    timestamp: Date.now(),
  });
}

async function authenticateHandshake(socket) {
  const rawAuthToken = socket.handshake?.auth?.token;
  const rawHeader = socket.handshake?.headers?.authorization;
  const headerToken = typeof rawHeader === 'string' ? rawHeader.match(/^Bearer\s+(.+)$/i)?.[1] : '';
  const token = (typeof rawAuthToken === 'string' && rawAuthToken.trim()) || headerToken || '';

  if (token) {
    const secret = process.env.JWT_SECRET_KEY;
    if (!secret || secret.length < 32) {
      throw new Error('Server auth configuration invalid');
    }
    const decoded = jwt.verify(token, secret, { algorithms: ['HS256'] });
    const user = await User.findById(decoded.userId).select(
      '_id role tokenVersion isDeleted isBan isDeactivated isEmailVerified'
    );
    if (
      !user ||
      user.isDeleted ||
      user.isBan ||
      user.isDeactivated ||
      !user.isEmailVerified ||
      (decoded.tokenVersion ?? 0) !== (user.tokenVersion ?? 0)
    ) {
      throw new Error('Invalid session');
    }
    return {
      kind: 'user',
      userId: String(user._id),
      role: user.role,
      sessionKey: `user:${String(user._id)}`,
    };
  }

  const guestSessionId =
    typeof socket.handshake?.auth?.guestSessionId === 'string'
      ? socket.handshake.auth.guestSessionId.trim()
      : '';
  if (GUEST_SESSION_RE.test(guestSessionId)) {
    return {
      kind: 'guest',
      userId: undefined,
      role: 'guest',
      sessionKey: `guest:${guestSessionId}`,
    };
  }

  throw new Error('UNAUTHENTICATED');
}

export function initSocketServer(httpServer) {
  if (ioInstance) return ioInstance;

  const io = new Server(httpServer, {
    cors: {
      origin: process.env.CORS_ORIGIN || '*',
      credentials: true,
    },
    transports: ['websocket', 'polling'],
    pingInterval: 25000,
    pingTimeout: 20000,
  });

  io.use(async (socket, next) => {
    try {
      socket.data.identity = await authenticateHandshake(socket);
      next();
    } catch {
      next(new Error('UNAUTHENTICATED'));
    }
  });

  io.on('connection', (socket) => {
    const identity = socket.data.identity;
    if (identity?.kind === 'user' && identity.userId) {
      socket.join(userRoom(identity.userId));
      if (identity.role === 'admin') {
        socket.join(ADMIN_OPS_ROOM);
      }
    }

    socket.on('radio:join', async (payload = {}) => {
      const stationId = String(payload?.stationId || '').trim();
      if (!mongoose.isValidObjectId(stationId)) return;

      const now = new Date();
      const stationObjectId = new mongoose.Types.ObjectId(stationId);

      if (socket.data.activeRadioStationId === stationId) {
        await RadioListener.updateOne(
          { sessionKey: identity.sessionKey, stationId: stationObjectId },
          { $set: { lastPingAt: now, expiresAt: new Date(now.getTime() + RADIO_SOCKET_TTL_MS) } }
        ).catch(() => {});
        return;
      }

      await leaveActiveRadio(socket);
      socket.data.activeRadioStationId = stationId;
      socket.data.radioJoinedAt = Date.now();
      socket.join(radioRoom(stationId));

      await RadioListener.findOneAndUpdate(
        { sessionKey: identity.sessionKey },
        {
          $set: {
            stationId: stationObjectId,
            ...(identity.userId ? { userId: identity.userId } : {}),
            lastPingAt: now,
            expiresAt: new Date(now.getTime() + RADIO_SOCKET_TTL_MS),
          },
        },
        { upsert: true }
      ).catch(() => {});

      emitRadioPresence({
        stationId,
        action: 'join',
        timestamp: Date.now(),
      });
    });

    socket.on('radio:leave', () => {
      void leaveActiveRadio(socket);
    });

    socket.on('disconnect', () => {
      void leaveActiveRadio(socket);
    });
  });

  ioInstance = io;
  return io;
}
