import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import { env } from './config/env.js';
import { prisma, disconnectDatabase } from './config/db.js';
import { authRouter } from './routes/auth.js';
import { profileRouter } from './routes/profile.js';
import { discoveryRouter } from './routes/discovery.js';
import { messagesRouter } from './routes/messages.js';
import { errorHandler, notFound } from './middleware/http.js';

const app = express();
const server = createServer(app);
const allowedOrigins = env.FRONTEND_ORIGIN.split(',').map((origin) => origin.trim());

app.set('trust proxy', 1);
app.disable('x-powered-by');
// Correlate logs and client bug reports without exposing internals.
app.use((req, res, next) => {
  const requestId = req.get('x-request-id') || randomUUID();
  req.requestId = requestId;
  res.set('X-Request-Id', requestId);
  next();
});
app.use(helmet());
app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use(morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev'));
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false }));

// Liveness: process is up (no database dependency) — use for platform probes.
app.get('/api/health/live', (req, res) => res.json({ ok: true, service: 'kindmeet-api', status: 'live' }));

app.get('/api/health', async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return res.json({ ok: true, service: 'kindmeet-api', database: 'connected' });
  } catch {
    return res.status(503).json({ ok: false, service: 'kindmeet-api', database: 'unavailable' });
  }
});

app.get('/api/config/public', (req, res) => res.json({ apiVersion: 'v1', features: { auth: true, profiles: true, discovery: true, messaging: true, payments: false, kyc: false, calls: false } }));
app.use('/api/auth', authRouter);
app.use('/api/profile', profileRouter);
app.use('/api/discover', discoveryRouter);
app.use('/api/messages', messagesRouter);

const io = new Server(server, { cors: { origin: allowedOrigins, credentials: true } });
app.set('io', io);
io.use((socket, next) => {
  try {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('AUTH_REQUIRED'));
    socket.user = jwt.verify(token, env.JWT_ACCESS_SECRET);
    return next();
  } catch { return next(new Error('INVALID_ACCESS_TOKEN')); }
});
io.on('connection', (socket) => {
  socket.on('conversation:join', async (conversationId, callback = () => {}) => {
    const member = await prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId, userId: socket.user.sub } } });
    if (!member) return callback({ ok: false, error: 'FORBIDDEN' });
    socket.join(`conversation:${conversationId}`);
    return callback({ ok: true });
  });
});

app.use(notFound);
app.use(errorHandler);

const serverInstance = server.listen(env.PORT, '0.0.0.0', () => console.log(`KindMeet API listening on 0.0.0.0:${env.PORT}`));
async function shutdown(signal) { console.log(`${signal} received; shutting down`); serverInstance.close(async () => { await disconnectDatabase(); process.exit(0); }); }
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
