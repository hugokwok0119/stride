import { env } from "cloudflare:workers";
import { headers } from "next/headers";

import { ownerFromRequest, type Owner } from "../lib/owner";

export { ownerSignInPath, ownerSignOutPath, safeRelativeReturnPath, type Owner } from "../lib/owner";

// Vite sets this to true only under `vite dev`; `node --test` has no import.meta.env.
export const isDevServer = (import.meta as { env?: { DEV?: boolean } }).env?.DEV === true;

export async function getOwner(): Promise<Owner | null> {
  return ownerFromRequest(await headers(), env, isDevServer);
}
