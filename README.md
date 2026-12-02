# MigrateAU (migrate-au)

Australian migration news, points calculator and visa assistant — Expo / React Native app backed by Firebase (`swift-shore-238707`).

**Read [DIAGNOSIS.md](DIAGNOSIS.md) before deploying anything, especially Cloud Functions.**

## How the pieces fit

| Piece | Where | What it does |
|---|---|---|
| Mobile app | `app/`, `components/`, `utils/` | Expo Router tabs: Home, Today, Explore, AI (Aria), Updates, Profile + hub screens (calculator, rounds, states, occupations…) |
| Change detection | `backend/` (Python) | Scrapers for Home Affairs, ANZSCO lists, state nominations, RSS news, processing times. Run by `.github/workflows/scraper.yml` every 3 hours; writes drafts/news/briefings to Firestore |
| Push sending | `functions/` (Cloud Functions) | `processFcmTrigger` watches `fcm_triggers` and sends FCM topic pushes; admin approve/reject callables power the in-app Admin Action Center; `ariaChat` proxies Gemini |
| In-app feed | Firestore `notifications` + `news_items` | App reads broadcasts (`userId == null`) + the user's own watchlist alerts |
| Sibling repo | **migration-au** (different repo!) | State-news scraper + Telegram/Facebook pipeline for the same Firebase project. ⚠️ Near-identical name — double-check which repo you are in before running anything. Historically the Cloud Functions source lived there; it has now been restored into this repo's `functions/` (see DIAGNOSIS.md). |

## Notification flow (the core promise)

Scraper detects a change → draft in `notifications_draft` → admin approves in the app
(Admin Action Center) → `approveNotification` publishes to `notifications` and writes an
`approval_*` doc to `fcm_triggers` → `processFcmTrigger` sends the push to topic
`au_migration` (+ `state_XX`) → devices subscribed in `utils/notifications.ts` receive it.
Auto-published news items skip the approval step and create their `approval_*_auto`
trigger directly from `backend/notify.py`. The daily briefing is in-app only (no push);
the weekly digest pushes via the scheduled `weeklyDigestNotification` function.

## Develop

```bash
npm install
npm start            # Expo dev server
npx tsc --noEmit     # typecheck (currently clean)
cd functions && npm install && npm run test:admin   # functions tests
```

## Build & release

EAS (project `d89609e7-a74f-4146-9eb2-0e8387e71fd2`, owner `moataz.alsbak`):

```bash
eas build --platform android --profile production
eas build --platform ios --profile production
eas submit --platform ios   # Android submit profile is not configured in eas.json
```

See DIAGNOSIS.md §7 for the account/signing steps only Mo can do.
