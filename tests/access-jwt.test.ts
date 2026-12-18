import assert from "node:assert/strict";
import test from "node:test";

import { verifyAccessJwt } from "../lib/access-jwt.ts";
import { ownerFromRequest, safeRelativeReturnPath } from "../lib/owner.ts";

const TEAM = "team.cloudflareaccess.com";
const AUD = "aud-tag-123";
const NOW = 1_800_000_000_000;

const pair = (await crypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
  true,
  ["sign", "verify"],
)) as CryptoKeyPair;
const publicJwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "key-1" } as JsonWebKey;

const b64url = (value: string | Uint8Array) => Buffer.from(value).toString("base64url");

async function signToken(claims: Record<string, unknown>, kid = "key-1"): Promise<string> {
  const head = b64url(JSON.stringify({ alg: "RS256", kid, typ: "JWT" }));
  const body = b64url(JSON.stringify(claims));
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(new Uint8Array(signature))}`;
}

const validClaims = {
  aud: [AUD],
  iss: `https://${TEAM}`,
  sub: "user-sub-1",
  email: "owner@example.com",
  iat: NOW / 1000 - 60,
  exp: NOW / 1000 + 600,
};

const opts = { teamDomain: TEAM, aud: AUD, now: NOW, fetchKeys: async () => [publicJwk] };

test("verifyAccessJwt returns sub and email for a valid token", async () => {
  assert.deepEqual(await verifyAccessJwt(await signToken(validClaims), opts), { sub: "user-sub-1", email: "owner@example.com" });
});

test("verifyAccessJwt accepts aud as a single string", async () => {
  assert.deepEqual(await verifyAccessJwt(await signToken({ ...validClaims, aud: AUD }), opts), { sub: "user-sub-1", email: "owner@example.com" });
});

test("verifyAccessJwt rejects a wrong aud", async () => {
  assert.equal(await verifyAccessJwt(await signToken({ ...validClaims, aud: ["other"] }), opts), null);
});

test("verifyAccessJwt rejects a wrong iss", async () => {
  assert.equal(await verifyAccessJwt(await signToken({ ...validClaims, iss: "https://evil.cloudflareaccess.com" }), opts), null);
});

test("verifyAccessJwt rejects an expired token", async () => {
  assert.equal(await verifyAccessJwt(await signToken({ ...validClaims, exp: NOW / 1000 - 1 }), opts), null);
});

test("verifyAccessJwt rejects a token that is not valid yet", async () => {
  assert.equal(await verifyAccessJwt(await signToken({ ...validClaims, nbf: NOW / 1000 + 60 }), opts), null);
});

test("verifyAccessJwt rejects a tampered payload", async () => {
  const [head, , signature] = (await signToken(validClaims)).split(".");
  const forged = b64url(JSON.stringify({ ...validClaims, email: "attacker@example.com" }));
  assert.equal(await verifyAccessJwt(`${head}.${forged}.${signature}`, opts), null);
});

test("verifyAccessJwt rejects a kid that is not in the keys", async () => {
  assert.equal(await verifyAccessJwt(await signToken(validClaims, "key-unknown"), opts), null);
});

test("verifyAccessJwt rejects malformed tokens", async () => {
  assert.equal(await verifyAccessJwt("a.b", opts), null);
  assert.equal(await verifyAccessJwt("", opts), null);
  assert.equal(await verifyAccessJwt("a.b.c", opts), null);
});

test("verifyAccessJwt returns null when fetchKeys rejects", async () => {
  const failing = { ...opts, fetchKeys: async (): Promise<JsonWebKey[]> => { throw new Error("network down"); } };
  assert.equal(await verifyAccessJwt(await signToken(validClaims), failing), null);
});

const ownerEnv = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, OPERATOR_EMAILS: "owner@example.com" };
const certRequests: string[] = [];
globalThis.fetch = (async (input: string | URL | Request) => {
  certRequests.push(String(input));
  return Response.json({ keys: [publicJwk] });
}) as typeof fetch;
const liveToken = await signToken({ ...validClaims, iat: Date.now() / 1000 - 60, exp: Date.now() / 1000 + 600 });

test("ownerFromRequest ignores forged Sites headers outside dev", async () => {
  const headers = new Headers({ "oai-authenticated-user-id": "u1", "oai-authenticated-user-email": "owner@example.com" });
  assert.equal(await ownerFromRequest(headers, ownerEnv, false), null);
});

test("ownerFromRequest accepts Sites mock headers in dev", async () => {
  const headers = new Headers({ "oai-authenticated-user-id": "local_seedy", "oai-authenticated-user-email": "seedy@sites.test" });
  assert.deepEqual(await ownerFromRequest(headers, {}, true), { userId: "local_seedy", email: "seedy@sites.test", displayName: "seedy@sites.test" });
});

test("ownerFromRequest ignores a forged Access email header", async () => {
  assert.equal(await ownerFromRequest(new Headers({ "cf-access-authenticated-user-email": "owner@example.com" }), ownerEnv, false), null);
});

test("ownerFromRequest rejects a valid token for a non-operator", async () => {
  const headers = new Headers({ "cf-access-jwt-assertion": liveToken });
  assert.equal(await ownerFromRequest(headers, { ...ownerEnv, OPERATOR_EMAILS: "someone@example.com" }, false), null);
});

test("ownerFromRequest returns the owner for a valid operator token", async () => {
  const headers = new Headers({ "cf-access-jwt-assertion": liveToken });
  assert.deepEqual(await ownerFromRequest(headers, ownerEnv, false), { userId: "access:user-sub-1", email: "owner@example.com", displayName: "owner@example.com" });
  assert.equal(certRequests[0], `https://${TEAM}/cdn-cgi/access/certs`);
});

test("ownerFromRequest reads the token from the CF_Authorization cookie", async () => {
  const headers = new Headers({ cookie: `theme=dark; CF_Authorization=${liveToken}` });
  assert.deepEqual(await ownerFromRequest(headers, ownerEnv, false), { userId: "access:user-sub-1", email: "owner@example.com", displayName: "owner@example.com" });
});

test("ownerFromRequest returns null without ACCESS_AUD or ACCESS_TEAM_DOMAIN", async () => {
  const headers = new Headers({ "cf-access-jwt-assertion": liveToken });
  assert.equal(await ownerFromRequest(headers, { ...ownerEnv, ACCESS_AUD: undefined }, false), null);
  assert.equal(await ownerFromRequest(headers, { ...ownerEnv, ACCESS_TEAM_DOMAIN: undefined }, false), null);
});

test("ownerFromRequest caches the team's keys", () => {
  assert.equal(certRequests.length, 1);
});

test("safeRelativeReturnPath refuses paths that normalize to protocol-relative URLs", () => {
  for (const value of ["/.//evil.com", "/./\\evil.com", "/a/..//evil.com"]) {
    assert.equal(safeRelativeReturnPath(value), "/", value);
  }
  assert.equal(safeRelativeReturnPath("/plan?tab=week#today"), "/plan?tab=week#today");
});
