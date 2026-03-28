import { config } from "./config.mjs";
import { HttpError, request } from "./http.mjs";

function expiresSoon(expiresAt, cushionMs = 60_000) {
  if (!expiresAt) {
    return true;
  }

  return new Date(expiresAt).getTime() <= Date.now() + cushionMs;
}

function spotifyBasicAuth() {
  return Buffer.from(
    `${config.spotify.clientId}:${config.spotify.clientSecret}`,
    "utf8"
  ).toString("base64");
}

function buildQueryString(entries) {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(entries)) {
    if (value == null || value === "") {
      continue;
    }

    params.set(key, String(value));
  }

  return params.toString();
}

async function requestSpotifyToken(params) {
  const { data } = await request(config.spotify.tokenUrl, {
    method: "POST",
    headers: {
      Authorization: `Basic ${spotifyBasicAuth()}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: new URLSearchParams(params)
  });

  return data;
}

export function buildSpotifyAuthorizeUrl(state) {
  const params = new URLSearchParams({
    client_id: config.spotify.clientId,
    response_type: "code",
    redirect_uri: config.spotify.redirectUri,
    scope: config.spotify.scopes.join(" "),
    state,
    show_dialog: "true"
  });

  return `${config.spotify.authorizeUrl}?${params.toString()}`;
}

export async function exchangeSpotifyCode(code) {
  return requestSpotifyToken({
    grant_type: "authorization_code",
    code,
    redirect_uri: config.spotify.redirectUri
  });
}

async function refreshSpotifyAccessToken(refreshToken) {
  return requestSpotifyToken({
    grant_type: "refresh_token",
    refresh_token: refreshToken
  });
}

export async function fetchSpotifyProfile(accessToken) {
  const { data } = await request(`${config.spotify.apiBaseUrl}/me`, {
    headers: {
      Authorization: `Bearer ${accessToken}`
    }
  });

  return data;
}

async function ensureSpotifyAccessToken(store, streamerId, forceRefresh = false) {
  const streamer = store.get(streamerId);
  if (!streamer?.spotify?.refreshToken) {
    throw new Error("Spotify is not connected for this streamer.");
  }

  if (!forceRefresh && !expiresSoon(streamer.spotify.expiresAt)) {
    return streamer.spotify.accessToken;
  }

  const refreshed = await refreshSpotifyAccessToken(streamer.spotify.refreshToken);

  const updatedStreamer = store.upsert(streamerId, {
    spotify: {
      accessToken: refreshed.access_token,
      refreshToken: refreshed.refresh_token || streamer.spotify.refreshToken,
      expiresAt: new Date(Date.now() + (refreshed.expires_in ?? 3600) * 1000).toISOString(),
      scopes: refreshed.scope ? refreshed.scope.split(" ") : streamer.spotify.scopes
    }
  });

  return updatedStreamer.spotify.accessToken;
}

async function spotifyApi(store, streamerId, path, options = {}) {
  const {
    method = "GET",
    query = {},
    body,
    retryOnUnauthorized = true,
    expectNoContent = false
  } = options;

  const accessToken = await ensureSpotifyAccessToken(store, streamerId);
  const queryString = buildQueryString(query);
  const url = `${config.spotify.apiBaseUrl}${path}${queryString ? `?${queryString}` : ""}`;

  try {
    const { data } = await request(url, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(body ? { "Content-Type": "application/json" } : {})
      },
      ...(body ? { body: JSON.stringify(body) } : {})
    });

    return expectNoContent ? null : data;
  } catch (error) {
    if (error instanceof HttpError && error.status === 401 && retryOnUnauthorized) {
      await ensureSpotifyAccessToken(store, streamerId, true);
      return spotifyApi(store, streamerId, path, {
        method,
        query,
        body,
        retryOnUnauthorized: false,
        expectNoContent
      });
    }

    throw error;
  }
}

export async function getSpotifyDevices(store, streamerId) {
  const data = await spotifyApi(store, streamerId, "/me/player/devices");
  return data?.devices ?? [];
}

export async function transferSpotifyPlayback(store, streamerId, deviceId) {
  if (!deviceId) {
    throw new Error("Choose a Spotify device first.");
  }

  await spotifyApi(store, streamerId, "/me/player", {
    method: "PUT",
    body: {
      device_ids: [deviceId],
      play: false
    },
    expectNoContent: true
  });
}

export async function searchSpotifyTrack(store, streamerId, query) {
  const data = await spotifyApi(store, streamerId, "/search", {
    query: {
      q: query,
      type: "track",
      limit: "1"
    }
  });

  return data?.tracks?.items?.[0] ?? null;
}

export async function queueSpotifyTrack(store, streamerId, trackUri, deviceId = "") {
  await spotifyApi(store, streamerId, "/me/player/queue", {
    method: "POST",
    query: {
      uri: trackUri,
      device_id: deviceId
    },
    expectNoContent: true
  });
}
