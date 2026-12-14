# KindMeet API

The API is an Express service under `backend/`. Protected routes require a short-lived Bearer access token. Refresh tokens are rotated in an HTTP-only cookie scoped to `/api/auth`. Authenticated requests and Socket.IO handshakes recheck that the account is active.

## Implemented endpoints

- `GET /api/health` — database-backed health check; returns `503` when PostgreSQL is unavailable.
- `GET /api/config/public` — non-secret feature flags.
- `POST /api/auth/register` — creates an adult user, profile, and preference record; hashes the password and issues a session.
- `POST /api/auth/login` — verifies credentials and issues a session.
- `POST /api/auth/refresh` — rotates the refresh session.
- `POST /api/auth/logout` — revokes the current refresh session.
- `GET /api/auth/me` — returns the authenticated account and photos.
- `GET /api/profile/me` — returns the authenticated profile.
- `PATCH /api/profile/me` — validates and persists supported profile fields.
- `DELETE /api/profile/me` — marks the account deleted and revokes refresh sessions.
- `GET /api/profile/preferences` — returns the authenticated user's discovery preferences.
- `PATCH /api/profile/preferences` — updates supported age, country, and distance preferences; rejects an invalid age range. Gender preferences are not presented as an active filter because profiles do not yet contain a gender field.
- `GET /api/discover` — returns eligible persisted profiles, excluding prior swipes and either-direction blocks. It applies age and country preferences, applies distance when coordinates exist for both the viewer and candidate, and prioritizes overlapping interests and nearby city/country. If viewer coordinates are missing, the response reports `filters.distanceApplied: false` and does not claim the distance filter was applied.
- `GET /api/discover/likes` — returns active members who have sent the authenticated user a Like or Super Like that has not already been answered, excluding blocked accounts.
- `POST /api/discover/swipes` — persists a pass, like, or super-like and creates a mutual match when applicable; rejects self-swipes and interactions across blocks.
- `GET /api/discover/matches` — returns the authenticated user's active matches.
- `POST /api/discover/blocks` — persists a block and marks an existing match as unmatched.
- `POST /api/discover/reports` — creates a moderation report for an existing active member.
- `GET /api/messages/conversations` — returns active matched conversations for the authenticated user.
- `GET /api/messages/conversations/:conversationId/messages` — returns authorized message history for active matches.
- `POST /api/messages/conversations/:conversationId/messages` — persists an authorized message and emits it to the Socket.IO room.

Public discovery and match responses omit exact birth dates, coordinates, account metadata, and private photo storage keys. Only approved photo metadata and public URLs are returned.

## Socket.IO

The Socket.IO handshake requires the access token in `socket.auth.token` and rejects unavailable accounts. A user can join only a conversation where they have a `ConversationMember` record and the related match is active. Message events are emitted as `message:new` after persistence.

## Not enabled yet

Payments, subscription entitlements, boosts, media uploads, email/SMS verification, push notifications, voice messages, calls, and admin operations are not exposed as successful routes. KYC, media moderation, message read receipts, typing indicators, and operational moderation workflows also require additional models or providers. They must be implemented and acceptance-tested with required credentials, signed callbacks, audit trails, and privacy controls before their feature flags are enabled.
