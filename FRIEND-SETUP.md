# Friend Setup

This file is for streamers using your hosted Stream Jukebox site.

## What They Need

- A Twitch channel with Channel Points enabled
- A Spotify Premium account
- Spotify open on at least one device
- Access to your hosted Stream Jukebox URL

## Their Click Flow

1. Open your Stream Jukebox website
2. Click `Connect Twitch`
3. Approve Twitch access
4. Click `Connect Spotify`
5. Approve Spotify access
6. Pick or leave the Spotify device setting
7. Click `Save Settings`
8. Click `Enable Bot`

That is the whole user flow.

## What Happens After Enable

The site will:

1. Create or update a custom Twitch reward
2. Subscribe to Twitch redemptions for that reward
3. Queue matching songs on their Spotify account
4. Reply in chat when a song is queued or fails

## What They Need To Do In Spotify

- Keep Spotify logged in
- Keep at least one playback device available
- Start playback once if no devices appear in the dashboard

## What They Need To Do In Twitch

Nothing manual if the app is working correctly.

The hosted app creates the reward automatically.

## Spotify Development Mode Warning

As of March 27, 2026, Spotify's current migration docs say Development Mode apps are limited to 5 authorized users and require Spotify Premium.

So if your Spotify app is still in Development Mode, only a small private group should use this.

## Troubleshooting

### Spotify connected but songs do not queue

- Open Spotify
- Start playback on one device
- Refresh the dashboard
- Pick that device and click `Make Device Active`

### Twitch connected but redemptions do nothing

- Make sure the bot is enabled in the dashboard
- Make sure the webhook is publicly reachable
- Check the dashboard status for the latest error

### The site says Spotify isn't allowed

If your Spotify app is still in Development Mode, you may need to manually allowlist that user in the Spotify Developer Dashboard, depending on the current state of Spotify's rollout and your app's age.
