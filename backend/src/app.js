import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import { createServer } from 'node:http';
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
app.use(helmet());
app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use(morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev'));
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false }));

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
io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('AUTH_REQUIRED'));
    socket.user = jwt.verify(token, env.JWT_ACCESS_SECRET);
    const account = await prisma.user.findUnique({ where: { id: socket.user.sub }, select: { status: true } });
    if (!account || account.status !== 'ACTIVE') return next(new Error('ACCOUNT_UNAVAILABLE'));
    return next();
  } catch (error) {
    return next(new Error(error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError' ? 'INVALID_ACCESS_TOKEN' : 'AUTHENTICATION_UNAVAILABLE'));
  }
});
io.on('connection', (socket) => {
  socket.on('conversation:join', async (conversationId, callback = () => {}) => {
    try {
      const member = await prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId, userId: socket.user.sub } }, include: { conversation: { include: { match: true } } } });
      if (!member || member.conversation.match.status !== 'ACTIVE') return callback({ ok: false, error: 'FORBIDDEN' });
      socket.join(`conversation:${conversationId}`);
      return callback({ ok: true });
    } catch {
      return callback({ ok: false, error: 'JOIN_UNAVAILABLE' });
    }
  });
});

app.use(notFound);
app.use(errorHandler);

const serverInstance = server.listen(env.PORT, () => console.log(`KindMeet API listening on ${env.PORT}`));
async function shutdown(signal) { console.log(`${signal} received; shutting down`); serverInstance.close(async () => { await disconnectDatabase(); process.exit(0); }); }
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
