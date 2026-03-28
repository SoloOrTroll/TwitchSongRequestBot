import "dotenv/config";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");

function required(name) {
  const value = process.env[name];
  if (!value || !value.trim()) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value.trim();
}

function optionalNumber(value, fallback) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function optionalPath(value, fallback) {
  const normalized = String(value ?? "").trim();
  return normalized ? path.resolve(normalized) : fallback;
}

function resolveAppBaseUrl() {
  const explicitUrl = String(process.env.APP_BASE_URL ?? "").trim();
  const renderUrl = String(process.env.RENDER_EXTERNAL_URL ?? "").trim();
  const value = explicitUrl || renderUrl;

  if (!value) {
    throw new Error("Missing required environment variable: APP_BASE_URL");
  }

  return value.replace(/\/+$/, "");
}

const appBaseUrl = resolveAppBaseUrl();
const appSecret = required("APP_SECRET");
const dataDir = optionalPath(process.env.DATA_DIR, path.join(rootDir, "data"));
const dataFile = optionalPath(process.env.DATA_FILE, path.join(dataDir, "streamers.json"));

export const config = Object.freeze({
  rootDir,
  port: optionalNumber(process.env.PORT, 3000),
  appBaseUrl,
  appSecret,
  isProduction: process.env.NODE_ENV === "production",
  dataDir,
  dataFile,
  cookieName: "stream_jukebox_session",
  oauthStateMaxAgeMs: 10 * 60 * 1000,
  sessionMaxAgeMs: 30 * 24 * 60 * 60 * 1000,
  defaultSettings: {
    rewardTitle: "Song Request",
    rewardCost: 1000,
    rewardPrompt: "Enter Artist - Song Title",
    replyInChat: true,
    enabled: false,
    preferredDeviceId: "",
    preferredDeviceName: ""
  },
  twitch: {
    clientId: required("TWITCH_CLIENT_ID"),
    clientSecret: required("TWITCH_CLIENT_SECRET"),
    authorizeUrl: "https://id.twitch.tv/oauth2/authorize",
    tokenUrl: "https://id.twitch.tv/oauth2/token",
    apiBaseUrl: "https://api.twitch.tv/helix",
    redirectUri: `${appBaseUrl}/auth/twitch/callback`,
    webhookPath: "/webhooks/twitch/eventsub",
    webhookSecret: crypto
      .createHash("sha256")
      .update(`${appSecret}:twitch-eventsub`)
      .digest("hex"),
    scopes: ["channel:manage:redemptions", "user:write:chat"]
  },
  spotify: {
    clientId: required("SPOTIFY_CLIENT_ID"),
    clientSecret: required("SPOTIFY_CLIENT_SECRET"),
    authorizeUrl: "https://accounts.spotify.com/authorize",
    tokenUrl: "https://accounts.spotify.com/api/token",
    apiBaseUrl: "https://api.spotify.com/v1",
    redirectUri: `${appBaseUrl}/auth/spotify/callback`,
    scopes: ["user-read-private", "user-read-playback-state", "user-modify-playback-state"]
  }
});
