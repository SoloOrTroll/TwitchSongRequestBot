import crypto from "node:crypto";
import { config } from "./config.mjs";

const encryptionKey = crypto.createHash("sha256").update(config.appSecret).digest();

function sign(value) {
  return crypto.createHmac("sha256", config.appSecret).update(value).digest("base64url");
}

export function createSignedToken(payload, maxAgeMs = config.oauthStateMaxAgeMs) {
  const enriched = {
    ...payload,
    exp: Date.now() + maxAgeMs
  };

  const encoded = Buffer.from(JSON.stringify(enriched), "utf8").toString("base64url");
  const signature = sign(encoded);
  return `${encoded}.${signature}`;
}

export function readSignedToken(token) {
  if (!token || !token.includes(".")) {
    return null;
  }

  const [encoded, providedSignature] = token.split(".");
  const expectedSignature = sign(encoded);

  const providedBuffer = Buffer.from(providedSignature, "utf8");
  const expectedBuffer = Buffer.from(expectedSignature, "utf8");

  if (
    providedBuffer.length !== expectedBuffer.length ||
    !crypto.timingSafeEqual(providedBuffer, expectedBuffer)
  ) {
    return null;
  }

  try {
    const decoded = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (!decoded?.exp || decoded.exp < Date.now()) {
      return null;
    }

    return decoded;
  } catch {
    return null;
  }
}

export function encryptSecret(value) {
  if (!value) {
    return "";
  }

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey, iv);
  const ciphertext = Buffer.concat([cipher.update(String(value), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  return [iv.toString("base64url"), tag.toString("base64url"), ciphertext.toString("base64url")].join(
    "."
  );
}

export function decryptSecret(value) {
  if (!value) {
    return "";
  }

  const parts = value.split(".");
  if (parts.length !== 3) {
    return value;
  }

  const [ivPart, tagPart, ciphertextPart] = parts;
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    encryptionKey,
    Buffer.from(ivPart, "base64url")
  );
  decipher.setAuthTag(Buffer.from(tagPart, "base64url"));

  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextPart, "base64url")),
    decipher.final()
  ]).toString("utf8");
}
