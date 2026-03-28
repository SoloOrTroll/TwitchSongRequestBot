# Stream Jukebox

Hosted Twitch song request bot for a small group of streamers.

Instead of running a local CLI bot with `spogo`, this version uses:

- Twitch OAuth
- Twitch EventSub webhooks
- Spotify OAuth
- Spotify Web API queue/search endpoints

The goal is simple: a streamer visits your site, clicks through Twitch and Spotify auth, picks a Spotify device, and enables the bot.

## What It Does

- Creates or updates a Twitch custom reward that requires viewer text
- Subscribes to `channel.channel_points_custom_reward_redemption.add`
- Searches Spotify for the viewer's request
- Queues the top Spotify match on the streamer's Spotify account
- Optionally replies in Twitch chat with the queued song

## Current Stack

- Node.js
- Express
- File-based encrypted token storage in `data/streamers.json`
- Server-rendered HTML dashboard

## Files

- `index.mjs` - app entrypoint
- `src/server.mjs` - routes, OAuth callbacks, webhook handling
- `src/twitch.mjs` - Twitch OAuth and API helpers
- `src/spotify.mjs` - Spotify OAuth and API helpers
- `src/store.mjs` - encrypted JSON persistence
- `src/templates.mjs` - dashboard and landing page HTML
- `public/styles.css` - UI styling
- `.env.example` - required environment variables

## Requirements

- Node.js 18+
- A Twitch Developer application
- A Spotify Developer application
- A public HTTPS URL for EventSub webhook verification

For local development, `http://localhost` is fine for OAuth redirects, but Twitch webhook subscriptions still require a public HTTPS callback.

## Environment Variables

Copy `.env.example` to `.env` and fill in:

```bash
PORT=3000
# Optional on Render because Render provides RENDER_EXTERNAL_URL automatically.
APP_BASE_URL=http://localhost:3000
APP_SECRET=change-this-to-a-long-random-string
DATA_DIR=./data
TWITCH_CLIENT_ID=your_twitch_client_id
TWITCH_CLIENT_SECRET=your_twitch_client_secret
SPOTIFY_CLIENT_ID=your_spotify_client_id
SPOTIFY_CLIENT_SECRET=your_spotify_client_secret
```

## OAuth App Setup

### Twitch

Create an app in the Twitch Developer Console.

Use this redirect URI:

```text
https://your-domain.com/auth/twitch/callback
```

For local development:

```text
http://localhost:3000/auth/twitch/callback
```

Scopes requested by this app:

- `channel:manage:redemptions`
- `user:write:chat`

### Spotify

Create an app in the Spotify Developer Dashboard.

Add this redirect URI:

```text
https://your-domain.com/auth/spotify/callback
```

For local development:

```text
http://localhost:3000/auth/spotify/callback
```

Scopes requested by this app:

- `user-read-private`
- `user-read-playback-state`
- `user-modify-playback-state`

## Install

```bash
npm install
```

## Run

```bash
npm start
```

Then open:

```text
http://localhost:3000
```

## Streamer Onboarding Flow

1. Connect Twitch
2. Connect Spotify
3. Save reward settings
4. Pick a Spotify device
5. Optionally click `Make Device Active`
6. Click `Enable Bot`

When the bot is enabled, the app:

1. Creates or updates the Twitch reward
2. Creates an EventSub webhook subscription for that reward
3. Starts processing redemptions

## Hosting Notes

For friends to use this in a few clicks, this app should be deployed to a public HTTPS host.

Good small-project options:

- Railway
- Render
- Fly.io
- a VPS with Nginx or Caddy

You need a public URL because Twitch webhook transport requires HTTPS on port 443 for the callback.

Because this app stores streamer tokens on disk, you should use persistent storage in production.

Recommended simple setup:

- local development: `DATA_DIR=./data`
- Render with persistent disk: set `DATA_DIR` to the mounted disk path, for example `/var/data`

On Render, you can usually leave `APP_BASE_URL` unset and let the app use Render's `RENDER_EXTERNAL_URL` automatically.

## Spotify Limits You Should Know

As of March 27, 2026, Spotify's current official docs say:

- New Development Mode apps created on or after February 11, 2026 are limited to 5 authorized users
- Existing Development Mode apps were migrated on March 9, 2026 to the new account-level restrictions
- Spotify Premium is required for Development Mode playback integrations

Two relevant official Spotify pages currently describe this slightly differently:

- `Quota modes` still describes the older 25-user development-mode allowlist model
- The February 2026 migration guide and February 6, 2026 update describe the newer 5-user cap and Premium requirement

Because Spotify's own docs are currently in transition, plan this app as a small private tool for you plus a few friends, not a wide public rollout.

## Important Behavior Notes

- Chat replies are currently sent as the streamer who authorizes Twitch
- Queueing works against the connected Spotify account
- Spotify queueing works best when the streamer has at least one active Spotify playback device ready
- The app stores tokens in `data/streamers.json` with local encryption derived from `APP_SECRET`

## Legacy Files

The old local-bot files are still in the repo for reference:

- `config.json`
- `config.example.json`

They are not used by the hosted app.

## Sources

- Twitch EventSub: https://dev.twitch.tv/docs/eventsub/
- Twitch webhook handling: https://dev.twitch.tv/docs/eventsub/handling-webhook-events/
- Twitch EventSub transport rules: https://dev.twitch.tv/docs/eventsub/eventsub-reference/
- Twitch OAuth app registration: https://dev.twitch.tv/docs/authentication/register-app
- Twitch scopes: https://dev.twitch.tv/docs/authentication/scopes/
- Twitch webhook/app-token note: https://dev.twitch.tv/docs/chat/authenticating/
- Spotify apps: https://developer.spotify.com/documentation/web-api/concepts/apps
- Spotify Authorization Code flow: https://developer.spotify.com/documentation/web-api/tutorials/getting-started
- Spotify queue/search APIs: https://developer.spotify.com/documentation/web-api/reference/add-to-queue
- Spotify quota modes: https://developer.spotify.com/documentation/web-api/concepts/quota-modes
- Spotify February 2026 migration guide: https://developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide
- Spotify February 6, 2026 update: https://developer.spotify.com/blog/2026-02-06-update-on-developer-access-and-platform-security
