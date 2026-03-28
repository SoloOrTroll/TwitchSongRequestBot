import express from "express";
import path from "node:path";
import { config } from "./config.mjs";
import { createSignedToken, readSignedToken } from "./crypto.mjs";
import { store } from "./store.mjs";
import {
  buildSpotifyAuthorizeUrl,
  exchangeSpotifyCode,
  fetchSpotifyProfile,
  getSpotifyDevices,
  queueSpotifyTrack,
  searchSpotifyTrack,
  transferSpotifyPlayback
} from "./spotify.mjs";
import {
  buildTwitchAuthorizeUrl,
  createEventSubSubscription,
  createOrUpdateReward,
  deleteEventSubSubscription,
  exchangeTwitchCode,
  fetchTwitchUser,
  sendChatMessage,
  verifyEventSubSignature
} from "./twitch.mjs";
import { renderDashboard, renderHome } from "./templates.mjs";
import { HttpError } from "./http.mjs";

function parseCookies(request) {
  const raw = request.headers.cookie ?? "";
  const cookies = {};

  for (const part of raw.split(";")) {
    const [name, ...valueParts] = part.trim().split("=");
    if (!name) {
      continue;
    }

    cookies[name] = decodeURIComponent(valueParts.join("="));
  }

  return cookies;
}

function setCookie(response, name, value, maxAgeMs) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.floor(maxAgeMs / 1000)}`
  ];

  if (config.isProduction) {
    parts.push("Secure");
  }

  response.append("Set-Cookie", parts.join("; "));
}

function clearCookie(response, name) {
  const parts = [`${name}=`, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"];
  if (config.isProduction) {
    parts.push("Secure");
  }
  response.append("Set-Cookie", parts.join("; "));
}

function getSessionStreamer(request) {
  const cookies = parseCookies(request);
  const payload = readSignedToken(cookies[config.cookieName]);
  if (!payload?.streamerId) {
    return null;
  }

  return store.get(String(payload.streamerId));
}

function requireSessionStreamer(request) {
  const streamer = getSessionStreamer(request);
  if (!streamer) {
    throw new Error("Connect Twitch first.");
  }

  return streamer;
}

function redirectWithFlash(response, pathname, message, kind = "info") {
  const url = new URL(pathname, config.appBaseUrl);
  url.searchParams.set("notice", message);
  url.searchParams.set("kind", kind);
  response.redirect(url.pathname + url.search);
}

function getFlash(request) {
  const notice = request.query.notice;
  if (!notice) {
    return null;
  }

  return {
    message: String(notice),
    kind: String(request.query.kind || "info")
  };
}

function normalizeRewardTitle(value) {
  const title = String(value ?? "").trim();
  return title.slice(0, 45) || config.defaultSettings.rewardTitle;
}

function normalizeRewardPrompt(value) {
  const prompt = String(value ?? "").trim();
  return prompt.slice(0, 200) || config.defaultSettings.rewardPrompt;
}

function normalizeRewardCost(value) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : config.defaultSettings.rewardCost;
}

async function saveSettings(streamerId, body) {
  const current = store.get(streamerId);
  if (!current) {
    throw new Error("Connect Twitch first.");
  }

  let preferredDeviceId = String(body.preferredDeviceId ?? "").trim();
  let preferredDeviceName = "";

  if (preferredDeviceId && current.spotify?.id) {
    try {
      const devices = await getSpotifyDevices(store, streamerId);
      const selected = devices.find((device) => device.id === preferredDeviceId);
      preferredDeviceName = selected?.name ?? "";
      if (!selected) {
        preferredDeviceId = "";
      }
    } catch {
      preferredDeviceId = "";
    }
  }

  return store.upsert(streamerId, {
    settings: {
      rewardTitle: normalizeRewardTitle(body.rewardTitle),
      rewardCost: normalizeRewardCost(body.rewardCost),
      rewardPrompt: normalizeRewardPrompt(body.rewardPrompt),
      preferredDeviceId,
      preferredDeviceName,
      replyInChat: body.replyInChat === "on"
    }
  });
}

function formatTrackSummary(track) {
  const artists = (track?.artists ?? []).map((artist) => artist.name).filter(Boolean).join(", ");
  const album = track?.album?.name ? ` (${track.album.name})` : "";
  return `${track?.name ?? "Unknown track"} - ${artists || "Unknown artist"}${album}`;
}

function truncateChatMessage(message, maxLength = 460) {
  const normalized = String(message ?? "").replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }

  return `${normalized.slice(0, maxLength - 3)}...`;
}

async function handleRedemption(payload) {
  const event = payload?.event;
  if (!event?.broadcaster_user_id) {
    return;
  }

  const streamerId = String(event.broadcaster_user_id);
  const streamer = store.get(streamerId);
  if (!streamer?.settings?.enabled) {
    return;
  }

  store.upsert(streamerId, {
    runtime: {
      lastWebhookAt: new Date().toISOString()
    }
  });

  const rewardId = String(event.reward?.id ?? "");
  const query = String(event.user_input ?? "").trim();

  if (!query) {
    return;
  }

  if (streamer.settings?.rewardId && rewardId !== streamer.settings.rewardId) {
    return;
  }

  const chatter = String(event.user_login ?? event.user_name ?? "viewer").trim() || "viewer";

  try {
    const track = await searchSpotifyTrack(store, streamerId, query);

    if (!track?.uri) {
      store.upsert(streamerId, {
        runtime: {
          lastRequestAt: new Date().toISOString(),
          lastRequestQuery: query,
          lastRequestResult: "",
          lastError: "No Spotify match found."
        }
      });

      if (streamer.settings?.replyInChat) {
        await sendChatMessage(
          store,
          streamerId,
          truncateChatMessage(`@${chatter} I couldn't find a Spotify match for "${query}".`)
        );
      }

      return;
    }

    const summary = formatTrackSummary(track);
    await queueSpotifyTrack(store, streamerId, track.uri, streamer.settings?.preferredDeviceId || "");

    store.upsert(streamerId, {
      runtime: {
        lastRequestAt: new Date().toISOString(),
        lastRequestQuery: query,
        lastRequestResult: summary,
        lastError: ""
      }
    });

    if (streamer.settings?.replyInChat) {
      await sendChatMessage(
        store,
        streamerId,
        truncateChatMessage(`@${chatter} Queued: ${summary}`)
      );
    }
  } catch (error) {
    const message =
      error instanceof HttpError
        ? error.data?.error?.message ?? error.data?.message ?? error.message
        : error instanceof Error
          ? error.message
          : String(error);

    store.upsert(streamerId, {
      runtime: {
        lastRequestAt: new Date().toISOString(),
        lastRequestQuery: query,
        lastRequestResult: "",
        lastError: message
      }
    });

    if (streamer.settings?.replyInChat) {
      try {
        await sendChatMessage(
          store,
          streamerId,
          truncateChatMessage(`@${chatter} I couldn't queue that song right now.`)
        );
      } catch (chatError) {
        console.error("Failed to send Twitch chat reply", chatError);
      }
    }

    console.error("Failed to process redemption", {
      streamerId,
      query,
      error: message
    });
  }
}

export async function startServer() {
  const app = express();

  app.disable("x-powered-by");
  app.use(express.static(path.join(config.rootDir, "public")));

  app.post(
    config.twitch.webhookPath,
    express.raw({ type: "application/json" }),
    async (request, response) => {
      const rawBody = Buffer.isBuffer(request.body) ? request.body : Buffer.from("");

      if (!verifyEventSubSignature(request.headers, rawBody)) {
        response.status(403).send("Invalid signature");
        return;
      }

      const messageType = request.header("Twitch-Eventsub-Message-Type");
      const payload = JSON.parse(rawBody.toString("utf8"));

      if (messageType === "webhook_callback_verification") {
        const streamerId = String(payload?.subscription?.condition?.broadcaster_user_id ?? "");
        if (streamerId) {
          store.upsert(streamerId, {
            eventSub: {
              subscriptionId: payload?.subscription?.id ?? "",
              status: payload?.subscription?.status ?? "enabled",
              connectedAt: new Date().toISOString()
            }
          });
        }

        response.status(200).type("text/plain").send(payload.challenge);
        return;
      }

      if (messageType === "revocation") {
        const streamerId = String(payload?.subscription?.condition?.broadcaster_user_id ?? "");
        if (streamerId) {
          store.upsert(streamerId, {
            settings: {
              enabled: false
            },
            eventSub: {
              subscriptionId: payload?.subscription?.id ?? "",
              status: payload?.subscription?.status ?? "revoked"
            }
          });
        }

        response.sendStatus(204);
        return;
      }

      response.sendStatus(204);

      handleRedemption(payload).catch((error) => {
        console.error("Unhandled redemption error", error);
      });
    }
  );

  app.use(express.urlencoded({ extended: false }));

  app.get("/", async (request, response) => {
    const streamer = getSessionStreamer(request);
    response.status(200).send(renderHome({ streamer, flash: getFlash(request) }));
  });

  app.get("/dashboard", async (request, response) => {
    const streamer = getSessionStreamer(request);
    if (!streamer) {
      response.status(200).send(renderHome({ streamer: null, flash: getFlash(request) }));
      return;
    }

    let devices = [];
    let flash = getFlash(request);

    if (streamer.spotify?.id) {
      try {
        devices = await getSpotifyDevices(store, streamer.id);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        flash ??= {
          message: `Spotify connected, but devices could not be loaded yet: ${message}`,
          kind: "info"
        };
      }
    }

    response.status(200).send(renderDashboard({ streamer, devices, flash }));
  });

  app.get("/auth/twitch/start", async (_request, response) => {
    const state = createSignedToken({ provider: "twitch" });
    response.redirect(buildTwitchAuthorizeUrl(state));
  });

  app.get("/auth/twitch/callback", async (request, response) => {
    try {
      const state = readSignedToken(String(request.query.state ?? ""));
      if (!state || state.provider !== "twitch") {
        throw new Error("The Twitch login state was invalid or expired.");
      }

      if (request.query.error) {
        throw new Error(String(request.query.error_description ?? request.query.error));
      }

      const code = String(request.query.code ?? "");
      if (!code) {
        throw new Error("Missing Twitch authorization code.");
      }

      const token = await exchangeTwitchCode(code);
      const profile = await fetchTwitchUser(token.access_token);

      if (!profile?.id) {
        throw new Error("Twitch login completed, but no streamer profile was returned.");
      }

      store.upsert(profile.id, {
        twitch: {
          id: profile.id,
          login: profile.login,
          displayName: profile.display_name,
          accessToken: token.access_token,
          refreshToken: token.refresh_token,
          expiresAt: new Date(Date.now() + (token.expires_in ?? 3600) * 1000).toISOString(),
          scopes: token.scope ?? config.twitch.scopes
        }
      });

      setCookie(
        response,
        config.cookieName,
        createSignedToken({ streamerId: profile.id }, config.sessionMaxAgeMs),
        config.sessionMaxAgeMs
      );

      redirectWithFlash(response, "/dashboard", "Twitch connected. Next: connect Spotify.", "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      redirectWithFlash(response, "/", message, "error");
    }
  });

  app.get("/auth/spotify/start", async (request, response) => {
    try {
      const streamer = requireSessionStreamer(request);
      const state = createSignedToken({
        provider: "spotify",
        streamerId: streamer.id
      });

      response.redirect(buildSpotifyAuthorizeUrl(state));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      redirectWithFlash(response, "/", message, "error");
    }
  });

  app.get("/auth/spotify/callback", async (request, response) => {
    try {
      const state = readSignedToken(String(request.query.state ?? ""));
      if (!state || state.provider !== "spotify" || !state.streamerId) {
        throw new Error("The Spotify login state was invalid or expired.");
      }

      if (request.query.error) {
        throw new Error(String(request.query.error_description ?? request.query.error));
      }

      const code = String(request.query.code ?? "");
      if (!code) {
        throw new Error("Missing Spotify authorization code.");
      }

      const existingStreamer = store.get(String(state.streamerId));
      if (!existingStreamer) {
        throw new Error("Connect Twitch again before connecting Spotify.");
      }

      const token = await exchangeSpotifyCode(code);
      const profile = await fetchSpotifyProfile(token.access_token);

      store.upsert(existingStreamer.id, {
        spotify: {
          id: profile.id,
          displayName: profile.display_name || profile.id,
          product: profile.product || "unknown",
          accessToken: token.access_token,
          refreshToken: token.refresh_token,
          expiresAt: new Date(Date.now() + (token.expires_in ?? 3600) * 1000).toISOString(),
          scopes: token.scope ? token.scope.split(" ") : config.spotify.scopes
        }
      });

      redirectWithFlash(response, "/dashboard", "Spotify connected. Save settings and enable the bot when you're ready.", "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      redirectWithFlash(response, "/dashboard", message, "error");
    }
  });

  app.post("/dashboard/settings", async (request, response) => {
    try {
      const streamer = requireSessionStreamer(request);
      await saveSettings(streamer.id, request.body);
      redirectWithFlash(response, "/dashboard", "Settings saved.", "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      redirectWithFlash(response, "/dashboard", message, "error");
    }
  });

  app.post("/dashboard/activate-device", async (request, response) => {
    try {
      const streamer = requireSessionStreamer(request);
      const updatedStreamer = await saveSettings(streamer.id, request.body);
      const deviceId = updatedStreamer.settings?.preferredDeviceId || "";

      if (!deviceId) {
        throw new Error("Pick a Spotify device before trying to activate it.");
      }

      await transferSpotifyPlayback(store, streamer.id, deviceId);
      redirectWithFlash(response, "/dashboard", "Spotify device activated.", "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      redirectWithFlash(response, "/dashboard", message, "error");
    }
  });

  app.post("/dashboard/enable", async (request, response) => {
    try {
      const streamer = requireSessionStreamer(request);
      const current = store.get(streamer.id);

      if (!current?.twitch?.id) {
        throw new Error("Connect Twitch before enabling the bot.");
      }

      if (!current?.spotify?.id) {
        throw new Error("Connect Spotify before enabling the bot.");
      }

      const reward = await createOrUpdateReward(store, streamer.id);
      if (!reward?.id) {
        throw new Error("Twitch did not return a reward ID.");
      }

      if (current.eventSub?.subscriptionId) {
        try {
          await deleteEventSubSubscription(current.eventSub.subscriptionId);
        } catch (error) {
          if (!(error instanceof HttpError) || error.status !== 404) {
            throw error;
          }
        }
      }

      const subscription = await createEventSubSubscription(store, streamer.id, reward.id);

      store.upsert(streamer.id, {
        settings: {
          rewardId: reward.id,
          enabled: true
        },
        eventSub: {
          subscriptionId: subscription?.id ?? "",
          status: subscription?.status ?? "webhook_callback_verification_pending",
          connectedAt: new Date().toISOString()
        },
        runtime: {
          lastError: ""
        }
      });

      redirectWithFlash(
        response,
        "/dashboard",
        "Bot enabled. Twitch will verify the webhook, then redemptions will start queueing songs.",
        "success"
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      redirectWithFlash(response, "/dashboard", message, "error");
    }
  });

  app.post("/dashboard/disable", async (request, response) => {
    try {
      const streamer = requireSessionStreamer(request);
      if (streamer.eventSub?.subscriptionId) {
        try {
          await deleteEventSubSubscription(streamer.eventSub.subscriptionId);
        } catch (error) {
          if (!(error instanceof HttpError) || error.status !== 404) {
            throw error;
          }
        }
      }

      store.upsert(streamer.id, {
        settings: {
          enabled: false
        },
        eventSub: {
          subscriptionId: "",
          status: "disabled"
        }
      });

      redirectWithFlash(response, "/dashboard", "Bot disabled.", "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      redirectWithFlash(response, "/dashboard", message, "error");
    }
  });

  app.post("/dashboard/signout", async (_request, response) => {
    clearCookie(response, config.cookieName);
    redirectWithFlash(response, "/", "Signed out.", "success");
  });

  app.get("/health", async (_request, response) => {
    response.json({
      ok: true,
      appBaseUrl: config.appBaseUrl,
      webhookPath: config.twitch.webhookPath
    });
  });

  app.listen(config.port, () => {
    console.log(`Stream Jukebox running on ${config.appBaseUrl}`);
    console.log(`Dashboard: ${config.appBaseUrl}/dashboard`);
    console.log(`EventSub webhook: ${config.appBaseUrl}${config.twitch.webhookPath}`);
  });
}
