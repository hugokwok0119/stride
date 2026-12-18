export type AccessIdentity = { sub: string; email: string };

type VerifyOptions = {
  teamDomain: string;
  aud: string;
  /** Milliseconds since the epoch; defaults to Date.now(). */
  now?: number;
  fetchKeys?: () => Promise<JsonWebKey[]>;
};

const KEY_TTL_MS = 10 * 60 * 1000;
const keyCache = new Map<string, { keys: JsonWebKey[]; expires: number }>();
const ALGORITHM = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };

/** Verifies a Cloudflare Access JWT (RS256) and returns its subject and email, or null on any failure. */
export async function verifyAccessJwt(token: string, opts: VerifyOptions): Promise<AccessIdentity | null> {
  try {
    const parts = token.split(".");
    if (parts.length !== 3 || parts.some((part) => part === "")) return null;
    const [head, body, signature] = parts;
    const header = JSON.parse(decodeText(head));
    const claims = JSON.parse(decodeText(body));
    if (header?.alg !== "RS256" || typeof header.kid !== "string") return null;

    const jwk = (await (opts.fetchKeys ?? (() => cachedKeys(opts.teamDomain)))()).find((key) => (key as { kid?: string }).kid === header.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey("jwk", jwk, ALGORITHM, false, ["verify"]);
    const valid = await crypto.subtle.verify(ALGORITHM, key, decodeBytes(signature), new TextEncoder().encode(`${head}.${body}`));
    if (!valid) return null;

    const now = (opts.now ?? Date.now()) / 1000;
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!audiences.includes(opts.aud)) return null;
    if (claims.iss !== `https://${opts.teamDomain}`) return null;
    if (typeof claims.exp !== "number" || claims.exp <= now) return null;
    if (claims.nbf !== undefined && (typeof claims.nbf !== "number" || claims.nbf > now)) return null;
    if (typeof claims.sub !== "string" || !claims.sub || typeof claims.email !== "string" || !claims.email) return null;
    return { sub: claims.sub, email: claims.email };
  } catch {
    return null;
  }
}

async function cachedKeys(teamDomain: string): Promise<JsonWebKey[]> {
  const hit = keyCache.get(teamDomain);
  if (hit && hit.expires > Date.now()) return hit.keys;
  const response = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`);
  if (!response.ok) throw new Error(`Access certs request failed: ${response.status}`);
  const { keys } = (await response.json()) as { keys?: JsonWebKey[] };
  if (!Array.isArray(keys)) throw new Error("Access certs response has no keys.");
  keyCache.set(teamDomain, { keys, expires: Date.now() + KEY_TTL_MS });
  return keys;
}

function decodeBytes(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));
}

function decodeText(value: string): string {
  return new TextDecoder().decode(decodeBytes(value));
}
