# KindMeet API

The API is an Express service under `backend/`. Protected routes require a short-lived Bearer access token. Refresh tokens are rotated in an HTTP-only cookie scoped to `/api/auth`.

## Implemented endpoints

- `GET /api/health` — database-backed health check; returns `503` when PostgreSQL is unavailable.
- `GET /api/config/public` — non-secret feature flags.
- `POST /api/auth/register` — creates an adult user, profile, and preference record; hashes the password and issues a session.
- `POST /api/auth/login` — verifies credentials and issues a session.
- `POST /api/auth/refresh` — rotates the refresh session.
- `POST /api/auth/logout` — revokes the current refresh session.
- `GET /api/auth/me` — returns the authenticated account and photos.
- `GET /api/profile/me` — returns the authenticated profile.
- `PATCH /api/profile/me` — validates and persists profile changes.
- `DELETE /api/profile/me` — marks the account deleted and invalidates its credentials.
- `GET /api/discover` — returns eligible persisted profiles, excluding prior swipes and blocks.
- `POST /api/discover/swipes` — persists a pass, like, or super-like and creates a mutual match when applicable.
- `GET /api/discover/matches` — returns the authenticated user’s active matches.
- `POST /api/discover/blocks` — persists a block.
- `POST /api/discover/reports` — persists a moderation report.
- `GET /api/messages/conversations` — returns conversations the authenticated user belongs to.
- `GET /api/messages/conversations/:conversationId/messages` — returns authorized message history.
- `POST /api/messages/conversations/:conversationId/messages` — persists an authorized message and emits it to the Socket.IO room.

## Socket.IO

The Socket.IO handshake requires the access token in `socket.auth.token`. A user can join only a conversation where they have a `ConversationMember` record. Message events are emitted as `message:new` after persistence.

## Not enabled yet

Payments, KYC, media uploads, email/SMS verification, push notifications, calls, and admin operations are not exposed as successful routes yet. They must be implemented with provider credentials, signed callbacks, audit trails, and acceptance tests before their feature flags are enabled.
