# game.kindmeet.love — Tap Game subdomain

Goal: `https://game.kindmeet.love` opens the KindMeet Tap Game. The game
itself already lives on the main site at `https://kindmeet.love/games.html`
(same account, same game-coin balance, same tasks), so the subdomain is a
redirect-ready landing page — no second copy of the game to keep in sync.

Ready-made files are in `docs/game-subdomain/`:

- `index.html` — redirects to `https://kindmeet.love/games.html`
  (meta refresh + script + a tap-here link).
- `CNAME` — contains `game.kindmeet.love` (GitHub Pages custom domain).

## Steps for Isaac

1. **Create the repository** (GitHub → New repository):
   - Owner: `isaacnyongesa459-jpg`
   - Name: `kindmeet-game`
   - Public, with a README is fine.
   - Tick/include the new repo in Muse's GitHub App selection if you
     want Muse to push the files for you; otherwise upload the two
     files from `docs/game-subdomain/` to the repo root yourself
     (GitHub → Add file → Upload files).
2. **Turn on GitHub Pages** in `kindmeet-game`:
   - Settings → Pages → Build and deployment → Source: *Deploy from a branch*
   - Branch: `main`, folder: `/ (root)` → Save.
   - Under *Custom domain*, enter `game.kindmeet.love` → Save
     (the `CNAME` file in the repo root does the same thing).
3. **Add the DNS record** at the registrar where `kindmeet.love` is managed:
   - Type: `CNAME`
   - Host/Name: `game`
   - Value/Target: `isaacnyongesa459-jpg.github.io`
   - TTL: default (or 3600).
   - Do not touch the existing records for `kindmeet.love` itself.
4. **Wait and verify** (DNS usually takes minutes, can take a few hours):
   - Open `https://game.kindmeet.love` — it should land on the Tap Game.
   - In `kindmeet-game` → Settings → Pages, tick **Enforce HTTPS**
     once GitHub offers it (after the certificate is issued).
   - If GitHub says the domain is already taken, check that no other
     repository (including the main KindMeet repo) claims
     `game.kindmeet.love` in its Pages settings/CNAME file.

## Notes

- The redirect keeps one source of truth: game coins, leagues, tasks and
  admin approvals all stay on `kindmeet.love` with the existing backend.
  Nothing about balances or accounts changes.
- If a standalone game site is wanted later, the same repo + DNS setup
  can host it; the API origin/CORS (`FRONTEND_ORIGIN` on Render) would
  then need `https://game.kindmeet.love` added before logins work there.
- Until the DNS step is done, `game.kindmeet.love` will not open —
  that part can only be done in the registrar account.
