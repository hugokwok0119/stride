import { env } from "cloudflare:workers";

import { getOwner } from "../../owner-auth";
import { journalGet, journalPost } from "../../../lib/journal-api";

export const dynamic = "force-dynamic";

function database(): D1Database {
  if (!env.DB) throw new Error("Database is unavailable");
  return env.DB;
}

async function ownerId(): Promise<string | null> {
  return (await getOwner())?.userId ?? null;
}

export async function GET(request: Request) {
  return journalGet(request, await ownerId(), database);
}

export async function POST(request: Request) {
  return journalPost(request, await ownerId(), database);
}
