import type { Server as HttpServer } from 'http';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import jwt from 'jsonwebtoken';
import { env } from '@config/env';
import type { JwtPayload } from '@shared/middlewares/auth.middleware';
import { ALL_ADMINS, SUPER_ADMIN } from '@shared/utils/roles';
import { logger } from '@shared/utils/logger';

export type AuditSeverity = 'info' | 'warning' | 'critical';

export interface AuditNotificationEvent {
  id: string;
  store_id: string;
  recipient_user_id: string;
  audit_log_id: string;
  actor_user_id: string | null;
  actor_name: string;
  actor_role: string;
  entity_type: string;
  entity_id: string;
  action: string;
  title: string;
  message: string;
  severity: AuditSeverity;
  metadata: Record<string, unknown> | null;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
}

const ADMIN_SOCKET_ROLES = new Set<string>([...ALL_ADMINS, SUPER_ADMIN, 'Administrador']);

let io: SocketIOServer | null = null;

export function initSocketServer(httpServer: HttpServer): SocketIOServer {
  if (io) return io;

  io = new SocketIOServer(httpServer, {
    cors: {
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (
          origin.startsWith('http://localhost:') ||
          origin.startsWith('http://127.0.0.1:') ||
          origin.endsWith('.vercel.app') ||
          env.cors.origin.includes(origin) ||
          env.nodeEnv === 'development'
        ) {
          return callback(null, true);
        }
        callback(null, true);
      },
      credentials: true,
    },
    transports: ['websocket', 'polling'],
  });

  // Autenticación JWT en el handshake
  io.use((socket: Socket, next) => {
    try {
      const authToken =
        (socket.handshake.auth?.token as string | undefined) ||
        (socket.handshake.headers.authorization?.replace(/^Bearer\s+/i, '') ?? undefined);

      if (!authToken) {
        return next(new Error('Token requerido'));
      }

      const decoded = jwt.verify(authToken, env.jwt.secret) as Omit<JwtPayload, 'id'>;
      socket.data.user = { ...decoded, id: decoded.userId } as JwtPayload;
      next();
    } catch {
      next(new Error('Token inválido o expirado'));
    }
  });

  io.on('connection', (socket: Socket) => {
    const user = socket.data.user as JwtPayload | undefined;
    if (!user) {
      socket.disconnect(true);
      return;
    }

    if (ADMIN_SOCKET_ROLES.has(user.role)) {
      socket.join(`user:${user.id}`);
      if (user.storeId) {
        socket.join(`store-admins:${user.storeId}`);
      }
      logger.info(`🔔 Socket admin conectado: ${user.email} (${user.role})`);
    }

    socket.on('disconnect', () => {
      // Limpieza automática de rooms por Socket.IO
    });
  });

  logger.info('🔌 Socket.IO inicializado para notificaciones en tiempo real');
  return io;
}

export function getSocketServer(): SocketIOServer | null {
  return io;
}

export function emitAuditNotification(
  recipientUserId: string,
  notification: AuditNotificationEvent
): void {
  if (!io) return;
  io.to(`user:${recipientUserId}`).emit('audit:notification', notification);
}
