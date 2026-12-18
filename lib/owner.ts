import { verifyAccessJwt } from "./access-jwt.ts";
import { isOperator } from "./operators.ts";

export type Owner = { userId: string; email: string; displayName: string };

export type OwnerEnv = { ACCESS_TEAM_DOMAIN?: string; ACCESS_AUD?: string; OPERATOR_EMAILS?: string };

const SIGN_IN_PATH = "/owner";
const SIGN_OUT_PATH = "/cdn-cgi/access/logout";
const ACCESS_COOKIE = "CF_Authorization";

/** The owner is whoever holds a verified Cloudflare Access token for an operator email; Sites mock headers count only in dev. */
export async function ownerFromRequest(headers: Headers, env: OwnerEnv, dev: boolean): Promise<Owner | null> {
  if (dev) {
    const mock = devMockOwner(headers);
    if (mock) return mock;
  }
  const teamDomain = env.ACCESS_TEAM_DOMAIN?.trim();
  const aud = env.ACCESS_AUD?.trim();
  if (!teamDomain || !aud) return null;
  const token = headers.get("cf-access-jwt-assertion") ?? cookieValue(headers.get("cookie"), ACCESS_COOKIE);
  if (!token) return null;
  const identity = await verifyAccessJwt(token, { teamDomain, aud });
  if (!identity || !isOperator(identity.email, env.OPERATOR_EMAILS)) return null;
  return { userId: `access:${identity.sub}`, email: identity.email, displayName: identity.email };
}

export function ownerSignInPath(returnTo: string): string {
  return `${SIGN_IN_PATH}?return_to=${encodeURIComponent(safeRelativeReturnPath(returnTo))}`;
}

export function ownerSignOutPath(): string {
  return SIGN_OUT_PATH;
}

export function safeRelativeReturnPath(value: string): string {
  if (!value.startsWith("/") || value.startsWith("//")) return "/";

  let url: URL;
  try {
    url = new URL(value, "https://app.local");
  } catch {
    return "/";
  }
  if (url.origin !== "https://app.local") return "/";
  if (url.pathname === SIGN_IN_PATH || url.pathname === SIGN_OUT_PATH) return "/";
  // Dot segments and backslashes can normalize to "//host", which a browser treats as another site.
  if (url.pathname.startsWith("//")) return "/";

  return `${url.pathname}${url.search}${url.hash}`;
}

// Injected by build/sites-vite-plugin.ts under `vite dev` only; anyone can send them to a deployed Worker.
function devMockOwner(headers: Headers): Owner | null {
  const userId = headers.get("oai-authenticated-user-id");
  const email = headers.get("oai-authenticated-user-email");
  if (!userId || !email) return null;
  const encodedFullName = headers.get("oai-authenticated-user-full-name");
  const fullName =
    encodedFullName && headers.get("oai-authenticated-user-full-name-encoding") === "percent-encoded-utf-8"
      ? safeDecodeURIComponent(encodedFullName)
      : null;
  return { userId, email, displayName: fullName ?? email };
}

function cookieValue(cookieHeader: string | null, name: string): string | null {
  for (const part of (cookieHeader ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=") || null;
  }
  return null;
}

function safeDecodeURIComponent(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}
