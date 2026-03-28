import crypto from "node:crypto";
import { config } from "./config.mjs";
import { HttpError, request } from "./http.mjs";

let appTokenCache = {
  accessToken: "",
  expiresAt: 0
};

function expiresSoon(expiresAt, cushionMs = 60_000) {
  if (!expiresAt) {
    return true;
  }

  return new Date(expiresAt).getTime() <= Date.now() + cushionMs;
}

function buildUrl(path, query = {}) {
  const url = new URL(`${config.twitch.apiBaseUrl}${path}`);

  for (const [key, value] of Object.entries(query)) {
    if (value == null || value === "") {
      continue;
    }

    url.searchParams.set(key, String(value));
  }

  return url.toString();
}

function twitchHeaders(token, includeJson = false) {
  return {
    Authorization: `Bearer ${token}`,
    "Client-Id": config.twitch.clientId,
    ...(includeJson ? { "Content-Type": "application/json" } : {})
  };
}

async function requestTwitchToken(params) {
  const { data } = await request(config.twitch.tokenUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: new URLSearchParams(params)
  });

  return data;
}

export function buildTwitchAuthorizeUrl(state) {
  const params = new URLSearchParams({
    client_id: config.twitch.clientId,
    redirect_uri: config.twitch.redirectUri,
    response_type: "code",
    scope: config.twitch.scopes.join(" "),
    state,
    force_verify: "true"
  });

  return `${config.twitch.authorizeUrl}?${params.toString()}`;
}

export async function exchangeTwitchCode(code) {
  return requestTwitchToken({
    client_id: config.twitch.clientId,
    client_secret: config.twitch.clientSecret,
    code,
    grant_type: "authorization_code",
    redirect_uri: config.twitch.redirectUri
  });
}

async function refreshTwitchUserToken(refreshToken) {
  return requestTwitchToken({
    client_id: config.twitch.clientId,
    client_secret: config.twitch.clientSecret,
    grant_type: "refresh_token",
    refresh_token: refreshToken
  });
}

export async function fetchTwitchUser(accessToken) {
  const { data } = await request(buildUrl("/users"), {
    headers: twitchHeaders(accessToken)
  });

  return data?.data?.[0] ?? null;
}

async function getAppAccessToken() {
  if (appTokenCache.accessToken && appTokenCache.expiresAt > Date.now() + 60_000) {
    return appTokenCache.accessToken;
  }

  const data = await requestTwitchToken({
    client_id: config.twitch.clientId,
    client_secret: config.twitch.clientSecret,
    grant_type: "client_credentials"
  });

  appTokenCache = {
    accessToken: data.access_token,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000
  };

  return appTokenCache.accessToken;
}

async function ensureTwitchUserToken(store, streamerId, forceRefresh = false) {
  const streamer = store.get(streamerId);
  if (!streamer?.twitch?.refreshToken) {
    throw new Error("Twitch is not connected for this streamer.");
  }

  if (!forceRefresh && !expiresSoon(streamer.twitch.expiresAt)) {
    return streamer.twitch.accessToken;
  }

  const refreshed = await refreshTwitchUserToken(streamer.twitch.refreshToken);

  const updatedStreamer = store.upsert(streamerId, {
    twitch: {
      accessToken: refreshed.access_token,
      refreshToken: refreshed.refresh_token || streamer.twitch.refreshToken,
      expiresAt: new Date(Date.now() + (refreshed.expires_in ?? 3600) * 1000).toISOString(),
      scopes: refreshed.scope ?? streamer.twitch.scopes
    }
  });

  return updatedStreamer.twitch.accessToken;
}

async function twitchUserApi(store, streamerId, path, options = {}) {
  const { method = "GET", query = {}, body, retryOnUnauthorized = true } = options;
  const accessToken = await ensureTwitchUserToken(store, streamerId);
  const url = buildUrl(path, query);

  try {
    const { data } = await request(url, {
      method,
      headers: twitchHeaders(accessToken, Boolean(body)),
      ...(body ? { body: JSON.stringify(body) } : {})
    });

    return data;
  } catch (error) {
    if (error instanceof HttpError && error.status === 401 && retryOnUnauthorized) {
      await ensureTwitchUserToken(store, streamerId, true);
      return twitchUserApi(store, streamerId, path, {
        method,
        query,
        body,
        retryOnUnauthorized: false
      });
    }

    throw error;
  }
}

export async function createOrUpdateReward(store, streamerId) {
  const streamer = store.get(streamerId);
  if (!streamer?.twitch?.id) {
    throw new Error("Connect Twitch before creating a reward.");
  }

  const settings = streamer.settings ?? config.defaultSettings;
  const body = {
    title: settings.rewardTitle,
    cost: Number(settings.rewardCost),
    prompt: settings.rewardPrompt,
    is_user_input_required: true,
    should_redemptions_skip_request_queue: true
  };

  if (settings.rewardId) {
    try {
      const data = await twitchUserApi(store, streamerId, "/channel_points/custom_rewards", {
        method: "PATCH",
        query: {
          broadcaster_id: streamer.twitch.id,
          id: settings.rewardId
        },
        body
      });

      return data?.data?.[0] ?? null;
    } catch (error) {
      if (!(error instanceof HttpError) || (error.status !== 404 && error.status !== 403)) {
        throw error;
      }
    }
  }

  const data = await twitchUserApi(store, streamerId, "/channel_points/custom_rewards", {
    method: "POST",
    query: {
      broadcaster_id: streamer.twitch.id
    },
    body
  });

  return data?.data?.[0] ?? null;
}

export async function createEventSubSubscription(store, streamerId, rewardId) {
  const streamer = store.get(streamerId);
  if (!streamer?.twitch?.id) {
    throw new Error("Connect Twitch before enabling the bot.");
  }

  const appAccessToken = await getAppAccessToken();
  const callback = `${config.appBaseUrl}${config.twitch.webhookPath}`;
  const { data } = await request(buildUrl("/eventsub/subscriptions"), {
    method: "POST",
    headers: twitchHeaders(appAccessToken, true),
    body: JSON.stringify({
      type: "channel.channel_points_custom_reward_redemption.add",
      version: "1",
      condition: {
        broadcaster_user_id: streamer.twitch.id,
        reward_id: rewardId
      },
      transport: {
        method: "webhook",
        callback,
        secret: config.twitch.webhookSecret
      }
    })
  });

  return data?.data?.[0] ?? null;
}

export async function deleteEventSubSubscription(subscriptionId) {
  if (!subscriptionId) {
    return;
  }

  const appAccessToken = await getAppAccessToken();
  await request(buildUrl("/eventsub/subscriptions", { id: subscriptionId }), {
    method: "DELETE",
    headers: twitchHeaders(appAccessToken)
  });
}

export async function sendChatMessage(store, streamerId, message) {
  const streamer = store.get(streamerId);
  if (!streamer?.twitch?.id) {
    throw new Error("Connect Twitch before sending chat messages.");
  }

  await twitchUserApi(store, streamerId, "/chat/messages", {
    method: "POST",
    body: {
      broadcaster_id: streamer.twitch.id,
      sender_id: streamer.twitch.id,
      message
    }
  });
}

export function verifyEventSubSignature(headers, rawBody) {
  const messageId = headers["twitch-eventsub-message-id"];
  const timestamp = headers["twitch-eventsub-message-timestamp"];
  const providedSignature = headers["twitch-eventsub-message-signature"];

  if (!messageId || !timestamp || !providedSignature) {
    return false;
  }

  const ageMs = Math.abs(Date.now() - new Date(timestamp).getTime());
  if (!Number.isFinite(ageMs) || ageMs > 10 * 60 * 1000) {
    return false;
  }

  const expectedSignature =
    "sha256=" +
    crypto
      .createHmac("sha256", config.twitch.webhookSecret)
      .update(messageId + timestamp + rawBody.toString("utf8"))
      .digest("hex");

  const expectedBuffer = Buffer.from(expectedSignature, "utf8");
  const providedBuffer = Buffer.from(String(providedSignature), "utf8");

  if (expectedBuffer.length !== providedBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuffer, providedBuffer);
}
