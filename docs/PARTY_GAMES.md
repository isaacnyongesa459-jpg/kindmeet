# KindMeet Party Rooms & Multiplayer Games

## What ships today (demo)

KindMeet is currently a frontend-only demonstration on GitHub Pages.
`games.html` (rendered by `assets/js/party.js`, styled by
`assets/css/party.css`) integrates Party & Games into the existing app:

- Bottom navigation (mobile): Home, Discover, **Games**, Messages, Profile.
- Explore/Mine tabs, interest categories, recommended/featured/trending
  rooms, country + category filters, and search across rooms, hosts, games.
- Seeded fictional rooms plus user-created public/private rooms (invite code),
  host/speakers/listeners, mute state, raise-hand flow, in-room chat with
  simulated replies and anti-spam rate limiting, follow/friend/profile/
  message actions, host moderator assignment, remove/block/report, and
  community guidelines with an 18+ notice.
- Playable games with real logic: quick Ludo (dice, base exit on six,
  captures, safe cells, extra turns, win), chess (legal moves, castling,
  en passant, promotion, check/checkmate/stalemate, simple demo opponent or
  pass-and-play), timed trivia, memory cards, word scramble, number guessing.
  Scores and leaderboards persist in `localStorage` (`kindmeet_party_v1`).
- Coins, gifts and rewards reuse the existing demo wallet
  (`kindmeet_wallet_v1`, shared with `premium.js`). Gift sending deducts
  coins, host rewards are recorded, and game-win rewards use unique reward
  IDs so they cannot be claimed twice. No real money moves.

**Honest limits of the demo:** there is no real voice (the microphone button
only tests browser permission locally and stops immediately; nothing is
transmitted or recorded), participants/opponents/replies are simulated,
online counts are labelled demo counts, and all state lives in one browser.

## Production architecture (not yet connected)

Do not present the demo as production. A real launch needs, at minimum:

### Supabase (auth, database, realtime)

Use Supabase for authentication (replacing simulated sessions), Postgres
tables (`profiles`, `rooms`, `room_participants`, `room_messages`,
`game_sessions`, `game_moves`, `scores`, `gifts`, `wallet_ledger`,
`reports`, `blocks`), Row Level Security on every table, and Realtime
channels for room presence, chat, hand-raises, and game state sync.
Game moves and rewards must be validated server-side (Edge Functions or the
existing backend) — never trust client-reported wins, scores, or balances.

Environment variables (server-side / build-time public keys only):

| Variable | Where | Purpose |
| --- | --- | --- |
| `SUPABASE_URL` | public config | Project URL |
| `SUPABASE_ANON_KEY` | public config | RLS-protected client access |
| `SUPABASE_SERVICE_ROLE_KEY` | **server only, never in frontend** | Privileged writes, reward grants |

### ZEGOCLOUD (real voice rooms)

Use ZEGOCLOUD Express Audio (or an equivalent SFU such as LiveKit/Daily) for
live voice. The browser joins with a short-lived token minted by your
server; the app secret never ships in frontend code. Map KindMeet roles to
SDK roles: host/moderator = publisher + admin actions, speakers = publisher,
listeners = audience. Enforce mute/remove/block server-side so a modified
client cannot bypass moderation.

| Variable | Where | Purpose |
| --- | --- | --- |
| `ZEGOCLOUD_APP_ID` | public config | Application ID |
| `ZEGOCLOUD_SERVER_SECRET` | **server only, never in frontend** | Token generation |

### Cloudinary (media)

Profile and room cover images via signed uploads; store only the returned
public IDs/URLs in Supabase. Moderate uploads before they become public.

| Variable | Where | Purpose |
| --- | --- | --- |
| `CLOUDINARY_CLOUD_NAME` | public config | Cloud name |
| `CLOUDINARY_API_KEY` | server / signed-upload config | Upload signing |
| `CLOUDINARY_API_SECRET` | **server only, never in frontend** | Upload signing |

### Payments, wallet, rewards

Reuse the existing wallet/payment architecture — do not create a second
wallet. Coin purchases go through the configured payment provider with
server-side webhook verification; every coin movement is an append-only
`wallet_ledger` row with a unique idempotency key (the demo already models
this with unique reward IDs). Gifts debit the sender and credit the host's
pending balance in one server transaction, with anti-fraud checks
(self-gifting, velocity limits, chargeback clawback) before any payout.
Withdrawals require KYC and manual review.

### Safety & moderation for launch

- Age assurance (18+) at registration; rooms inherit the restriction.
- Human moderation queue for user/room reports, with audit logs.
- Host/moderator permissions enforced server-side; block lists applied to
  discovery, rooms, games, and messages consistently.
- Anti-spam: rate limits on chat, invites, friend requests, and room
  creation; link/phone-number filtering in room chat.
- Scam warnings around gifts/coins; coins are virtual items with no cash
  value unless a compliant payout programme is explicitly launched.
