// PROTOTYPE (wayfinder #21), throwaway. Signs a Knock user token for the
// DevUI user so the browser can read only that user's Notification Feed.
import { createSign } from "node:crypto";

try {
  process.loadEnvFile(".env");
} catch {}

export type KnockFeedConfig = {
  userId: string;
  userToken: string;
  publicKey: string;
  channelId: string;
};

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");

export function getKnockFeedConfig(userId: number): KnockFeedConfig | null {
  const { KNOCK_SIGNING_KEY, KNOCK_PUBLIC_API_KEY, KNOCK_FEED_CHANNEL_ID } =
    process.env;
  if (!KNOCK_SIGNING_KEY || !KNOCK_PUBLIC_API_KEY || !KNOCK_FEED_CHANNEL_ID)
    return null;
  const pem = Buffer.from(KNOCK_SIGNING_KEY, "base64").toString("utf8");
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({
    sub: String(userId),
    iat: now,
    exp: now + 60 * 60,
  })}`;
  const sig = createSign("RSA-SHA256")
    .update(unsigned)
    .sign(pem)
    .toString("base64url");
  return {
    userId: String(userId),
    userToken: `${unsigned}.${sig}`,
    publicKey: KNOCK_PUBLIC_API_KEY,
    channelId: KNOCK_FEED_CHANNEL_ID,
  };
}
