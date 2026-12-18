import { isDevServer, safeRelativeReturnPath } from "../owner-auth";

export const dynamic = "force-dynamic";

// A Cloudflare Access application protects this path, so reaching it means the owner signed in.
export function GET(request: Request): Response {
  const returnTo = safeRelativeReturnPath(new URL(request.url).searchParams.get("return_to") ?? "/");
  // Under `vite dev` the Sites mock plugin owns sign-in, so hand over to it.
  const location = isDevServer ? `/signin-with-chatgpt?return_to=${encodeURIComponent(returnTo)}` : returnTo;
  return new Response(null, { status: 302, headers: { location, "cache-control": "private, no-store" } });
}
