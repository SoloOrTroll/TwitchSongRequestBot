import fs from "node:fs";
import path from "node:path";
import { config } from "./config.mjs";
import { decryptSecret, encryptSecret } from "./crypto.mjs";

const secretPaths = [
  ["twitch", "accessToken"],
  ["twitch", "refreshToken"],
  ["spotify", "accessToken"],
  ["spotify", "refreshToken"]
];

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function getAtPath(object, pathParts) {
  return pathParts.reduce((current, key) => current?.[key], object);
}

function setAtPath(object, pathParts, value) {
  let current = object;

  for (let index = 0; index < pathParts.length - 1; index += 1) {
    const key = pathParts[index];
    if (!current[key] || typeof current[key] !== "object" || Array.isArray(current[key])) {
      current[key] = {};
    }
    current = current[key];
  }

  current[pathParts[pathParts.length - 1]] = value;
}

function deepMerge(base, update) {
  if (Array.isArray(update)) {
    return clone(update);
  }

  if (!update || typeof update !== "object") {
    return update;
  }

  const output = {
    ...(base && typeof base === "object" && !Array.isArray(base) ? base : {})
  };

  for (const [key, value] of Object.entries(update)) {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      output[key] = deepMerge(output[key], value);
    } else {
      output[key] = value;
    }
  }

  return output;
}

function decryptStreamerRecord(record) {
  const decrypted = clone(record);

  for (const secretPath of secretPaths) {
    const current = getAtPath(decrypted, secretPath);
    if (typeof current === "string" && current) {
      setAtPath(decrypted, secretPath, decryptSecret(current));
    }
  }

  return decrypted;
}

function encryptStreamerRecord(record) {
  const encrypted = clone(record);

  for (const secretPath of secretPaths) {
    const current = getAtPath(encrypted, secretPath);
    if (typeof current === "string" && current) {
      setAtPath(encrypted, secretPath, encryptSecret(current));
    }
  }

  return encrypted;
}

function defaultStreamer(id) {
  return {
    id,
    twitch: null,
    spotify: null,
    settings: {
      ...config.defaultSettings,
      rewardId: ""
    },
    eventSub: {
      subscriptionId: "",
      status: "disabled",
      connectedAt: ""
    },
    runtime: {
      lastRequestAt: "",
      lastRequestQuery: "",
      lastRequestResult: "",
      lastError: "",
      lastWebhookAt: ""
    },
    createdAt: "",
    updatedAt: ""
  };
}

class StreamerStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.data = this.load();
  }

  ensureDirectory() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
  }

  load() {
    this.ensureDirectory();

    if (!fs.existsSync(this.filePath)) {
      return { streamers: {} };
    }

    const raw = fs.readFileSync(this.filePath, "utf8");
    if (!raw.trim()) {
      return { streamers: {} };
    }

    const parsed = JSON.parse(raw);
    return {
      streamers: parsed?.streamers ?? {}
    };
  }

  save() {
    this.ensureDirectory();
    fs.writeFileSync(this.filePath, `${JSON.stringify(this.data, null, 2)}\n`, "utf8");
  }

  get(id) {
    const current = this.data.streamers[id];
    return current ? decryptStreamerRecord(current) : null;
  }

  list() {
    return Object.values(this.data.streamers).map((record) => decryptStreamerRecord(record));
  }

  upsert(id, patch) {
    const now = new Date().toISOString();
    const current = this.get(id) ?? defaultStreamer(id);
    const next = deepMerge(current, patch);
    next.id = id;
    next.createdAt = current.createdAt || now;
    next.updatedAt = now;

    this.data.streamers[id] = encryptStreamerRecord(next);
    this.save();

    return this.get(id);
  }
}

export const store = new StreamerStore(config.dataFile);
