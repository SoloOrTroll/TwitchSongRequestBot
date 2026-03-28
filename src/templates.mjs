function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatDate(value) {
  if (!value) {
    return "Not yet";
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return "Not yet";
  }

  return parsed.toLocaleString();
}

function flashBanner(flash) {
  if (!flash?.message) {
    return "";
  }

  return `
    <div class="flash flash-${escapeHtml(flash.kind || "info")}">
      ${escapeHtml(flash.message)}
    </div>
  `;
}

function layout({ title, body, streamer, flash }) {
  const statusLabel = streamer?.settings?.enabled ? "Live" : "Offline";

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(title)}</title>
    <link rel="stylesheet" href="/styles.css">
  </head>
  <body>
    <div class="page-shell">
      <header class="topbar">
        <a class="brand" href="/">
          <span class="brand-mark">SJ</span>
          <span class="brand-copy">
            <strong>Stream Jukebox</strong>
            <small>Twitch rewards to Spotify queue</small>
          </span>
        </a>
        <div class="topbar-actions">
          ${
            streamer
              ? `<a class="topbar-link" href="/dashboard">${escapeHtml(
                  streamer.twitch?.displayName ?? streamer.twitch?.login ?? "Dashboard"
                )}</a>
                 <span class="pill">${escapeHtml(statusLabel)}</span>`
              : `<a class="topbar-link" href="/dashboard">Dashboard</a>`
          }
        </div>
      </header>
      <main class="main">
        ${flashBanner(flash)}
        ${body}
      </main>
    </div>
  </body>
</html>`;
}

export function renderHome({ streamer, flash }) {
  const primaryCta = streamer
    ? `<a class="button button-primary" href="/dashboard">Open Dashboard</a>`
    : `<a class="button button-primary" href="/auth/twitch/start">Connect Twitch</a>`;

  const secondaryCta = streamer
    ? `<form method="post" action="/dashboard/signout"><button class="button button-secondary" type="submit">Switch Account</button></form>`
    : `<a class="button button-secondary" href="#how-it-works">See Setup Flow</a>`;

  return layout({
    title: "Stream Jukebox",
    streamer,
    flash,
    body: `
      <section class="hero">
        <div class="hero-copy">
          <p class="eyebrow">Hosted Song Requests</p>
          <h1>Turn a single reward redemption into a live Spotify queue.</h1>
          <p class="hero-text">
            Streamers connect Twitch and Spotify, pick a playback device, and click enable.
            After that, viewers redeem a custom reward with song text and the top Spotify match gets queued automatically.
          </p>
          <div class="hero-actions">
            ${primaryCta}
            ${secondaryCta}
          </div>
        </div>
        <div class="hero-panel">
          <div class="metric-card">
            <span>OAuth</span>
            <strong>Twitch + Spotify</strong>
          </div>
          <div class="metric-card">
            <span>Listening</span>
            <strong>EventSub Webhooks</strong>
          </div>
          <div class="metric-card">
            <span>Queue Target</span>
            <strong>Spotify Premium</strong>
          </div>
        </div>
      </section>
      <section class="grid two-up" id="how-it-works">
        <article class="card">
          <h2>Streamer Flow</h2>
          <ol class="steps">
            <li>Connect Twitch</li>
            <li>Connect Spotify</li>
            <li>Choose a device</li>
            <li>Create or update the reward</li>
            <li>Enable the bot</li>
          </ol>
        </article>
        <article class="card">
          <h2>Viewer Flow</h2>
          <ol class="steps">
            <li>Redeem the song request reward</li>
            <li>Type Artist - Song Title</li>
            <li>Bot finds the best Spotify match</li>
            <li>Song is queued and confirmed in chat</li>
          </ol>
        </article>
      </section>
    `
  });
}

export function renderDashboard({ streamer, devices, flash }) {
  const selectedDeviceId = streamer?.settings?.preferredDeviceId ?? "";
  const selectedDeviceName = streamer?.settings?.preferredDeviceName ?? "";
  const twitchConnected = Boolean(streamer?.twitch?.id);
  const spotifyConnected = Boolean(streamer?.spotify?.id);
  const rewardReady = Boolean(streamer?.settings?.rewardId);

  const deviceOptions = [
    `<option value="">Use current active device</option>`,
    ...devices.map((device) => {
      const selected = device.id === selectedDeviceId ? " selected" : "";
      const suffix = device.is_active ? " (active)" : "";
      return `<option value="${escapeHtml(device.id)}"${selected}>${escapeHtml(
        `${device.name} - ${device.type}${suffix}`
      )}</option>`;
    })
  ].join("");

  const warning = !spotifyConnected
    ? ""
    : streamer.spotify.product !== "premium"
      ? `<div class="inline-note warn">Spotify queueing requires Spotify Premium. Current account: ${escapeHtml(
          streamer.spotify.product || "unknown"
        )}.</div>`
      : "";

  return layout({
    title: "Dashboard",
    streamer,
    flash,
    body: `
      <section class="dashboard-hero">
        <div>
          <p class="eyebrow">Streamer Dashboard</p>
          <h1>${escapeHtml(streamer.twitch?.displayName ?? streamer.twitch?.login ?? "Your setup")}</h1>
          <p class="hero-text">
            Connect both accounts, keep one Spotify device ready, and this app will handle redemptions for you.
          </p>
        </div>
        <div class="status-stack">
          <span class="pill ${streamer.settings?.enabled ? "pill-live" : ""}">
            ${escapeHtml(streamer.settings?.enabled ? "Bot Enabled" : "Bot Disabled")}
          </span>
          <span class="pill">${escapeHtml(streamer.eventSub?.status || "Not subscribed")}</span>
        </div>
      </section>
      <section class="grid two-up">
        <article class="card">
          <h2>Twitch</h2>
          <p class="muted">Chat replies are sent as the streamer who authorizes this app.</p>
          <div class="account-row">
            <strong>${twitchConnected ? escapeHtml(streamer.twitch.displayName || streamer.twitch.login) : "Not connected"}</strong>
            <a class="button button-secondary" href="/auth/twitch/start">${twitchConnected ? "Reconnect Twitch" : "Connect Twitch"}</a>
          </div>
          <dl class="facts">
            <div><dt>Channel</dt><dd>${escapeHtml(streamer.twitch?.login ?? "Not connected")}</dd></div>
            <div><dt>Reward ID</dt><dd>${escapeHtml(streamer.settings?.rewardId || "Not created yet")}</dd></div>
          </dl>
        </article>
        <article class="card">
          <h2>Spotify</h2>
          <p class="muted">Queueing uses the connected account and whichever device you choose below.</p>
          <div class="account-row">
            <strong>${spotifyConnected ? escapeHtml(streamer.spotify.displayName || streamer.spotify.id) : "Not connected"}</strong>
            ${
              twitchConnected
                ? `<a class="button button-secondary" href="/auth/spotify/start">${spotifyConnected ? "Reconnect Spotify" : "Connect Spotify"}</a>`
                : `<button class="button button-secondary" type="button" disabled>Connect Twitch First</button>`
            }
          </div>
          <dl class="facts">
            <div><dt>Plan</dt><dd>${escapeHtml(streamer.spotify?.product ?? "Unknown")}</dd></div>
            <div><dt>Preferred Device</dt><dd>${escapeHtml(selectedDeviceName || "Use current active device")}</dd></div>
          </dl>
          ${warning}
        </article>
      </section>
      <section class="grid two-up">
        <article class="card">
          <h2>Reward Settings</h2>
          <form class="stack-form" method="post" action="/dashboard/settings">
            <label>
              <span>Reward title</span>
              <input name="rewardTitle" maxlength="45" value="${escapeHtml(
                streamer.settings?.rewardTitle ?? "Song Request"
              )}" required>
            </label>
            <label>
              <span>Point cost</span>
              <input name="rewardCost" type="number" min="1" value="${escapeHtml(
                streamer.settings?.rewardCost ?? 1000
              )}" required>
            </label>
            <label>
              <span>Viewer prompt</span>
              <input name="rewardPrompt" maxlength="200" value="${escapeHtml(
                streamer.settings?.rewardPrompt ?? "Enter Artist - Song Title"
              )}" required>
            </label>
            <label>
              <span>Spotify device</span>
              <select name="preferredDeviceId">
                ${deviceOptions}
              </select>
            </label>
            <label class="checkbox-row">
              <input name="replyInChat" type="checkbox" ${
                streamer.settings?.replyInChat ? "checked" : ""
              }>
              <span>Reply in chat after queueing or failure</span>
            </label>
            <div class="action-row">
              <button class="button button-primary" type="submit">Save Settings</button>
              <button class="button button-secondary" type="submit" formaction="/dashboard/activate-device">Make Device Active</button>
            </div>
          </form>
        </article>
        <article class="card">
          <h2>Bot Status</h2>
          <dl class="facts">
            <div><dt>Reward ready</dt><dd>${rewardReady ? "Yes" : "No"}</dd></div>
            <div><dt>Subscription</dt><dd>${escapeHtml(streamer.eventSub?.subscriptionId || "Not subscribed")}</dd></div>
            <div><dt>Last request</dt><dd>${escapeHtml(streamer.runtime?.lastRequestQuery || "None yet")}</dd></div>
            <div><dt>Last result</dt><dd>${escapeHtml(streamer.runtime?.lastRequestResult || "Nothing queued yet")}</dd></div>
            <div><dt>Last webhook</dt><dd>${escapeHtml(formatDate(streamer.runtime?.lastWebhookAt))}</dd></div>
            <div><dt>Last error</dt><dd>${escapeHtml(streamer.runtime?.lastError || "None")}</dd></div>
          </dl>
          <div class="action-row action-row-tight">
            <form method="post" action="/dashboard/enable">
              <button class="button button-primary" type="submit" ${
                !twitchConnected || !spotifyConnected ? "disabled" : ""
              }>Enable Bot</button>
            </form>
            <form method="post" action="/dashboard/disable">
              <button class="button button-secondary" type="submit">Disable Bot</button>
            </form>
            <form method="post" action="/dashboard/signout">
              <button class="button button-ghost" type="submit">Switch Account</button>
            </form>
          </div>
        </article>
      </section>
    `
  });
}
