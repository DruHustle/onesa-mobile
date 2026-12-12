import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { SignJWT, type JWTPayload } from "jose";
import { AuthService, type AuthConfig } from "../src/auth/service.ts";
import { ManagedAccess } from "../src/auth/managed-access.ts";

const issuer = "https://authority.example.test/";
const origin = "https://mobile.example.test";
const audience = "https://api.pasofi.mobile.onesa.eu";
const scope = "https://onesa.eu/claims/";
const config = {
  issuer,
  audience,
  clientId: "synthetic_mobile_client",
  clientSecret: randomBytes(48).toString("hex"),
  redirectUri: origin + "/api/v1/auth/onesa/callback",
};
const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwks = {
  keys: [
    {
      ...keys.publicKey.export({ format: "jwk" }),
      kid: "fixture",
      alg: "RS256",
      use: "sig",
    },
  ],
};
const uid = randomUUID(),
  subject = "provider|controlled-test";
const jwt = (payload: JWTPayload) =>
  new SignJWT(payload)
    .setProtectedHeader({ alg: "RS256", kid: "fixture" })
    .sign(keys.privateKey);
const access = (extra: JWTPayload = {}) => {
  const now = Math.floor(Date.now() / 1000);
  return jwt({
    iss: issuer,
    aud: audience,
    sub: subject,
    iat: now,
    exp: now + 180,
    [scope + "user_id"]: uid,
    [scope + "roles"]: ["customer"],
    [scope + "products"]: ["mobile"],
    ...extra,
  });
};
test("managed Mobile web callback returns to its section, retains the stable account and reads its session after an offline API restart", async () => {
  let grant:JWTPayload={};
  const issuedIdTokens: string[] = [];
  const root = mkdtempSync(join(tmpdir(), "onesa-mobile-oidc-"));
  const options: AuthConfig = {
    mode: "production",
    publicOrigin: origin,
    allowedOrigins: [origin],
    encryptionKey: randomBytes(32).toString("hex"),
    databasePath: join(root, "accounts.sqlite"),
    onesa: { ...config, browserLogout: true, directSignup: true },
  };
  let auth = new AuthService(options),
    online = true,
    query = new URLSearchParams();
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (!online) throw new Error("Synthetic issuer offline");
    const url = new URL(String(input));
    if (url.pathname === "/.well-known/openid-configuration")
      return Response.json({
        issuer,
        authorization_endpoint: issuer + "authorize",
        token_endpoint: issuer + "oauth/token",
        jwks_uri: issuer + ".well-known/jwks.json",
        response_types_supported: ["code"],
        subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["RS256"],
        token_endpoint_auth_methods_supported: ["client_secret_basic"],
        code_challenge_methods_supported: ["S256"],
      });
    if (url.pathname === "/.well-known/jwks.json") return Response.json(jwks);
    assert.equal(url.pathname, "/oauth/token");
    assert.match(String(init?.body), /code_verifier=/);
    const now = Math.floor(Date.now() / 1000);
    const id = await jwt({
      iss: issuer,
      aud: config.clientId,
      sub: subject,
      nonce: query.get("nonce"),
      auth_time: now,
      iat: now,
      exp: now + 180,
    });
    issuedIdTokens.push(id);
    return Response.json({
      token_type: "Bearer",
      id_token: id,
      access_token: await access(grant),
    });
  };
  try {
    await assert.rejects(auth.beginOnesa({surface:"staff",signup:true}), {code:"SIGNUP_UNAVAILABLE"});
    const start = await auth.beginOnesa({
      surface: "customer",
      section: "help",
      signup: true,
    });
    query = new URL(start.redirectUrl).searchParams;
    assert.equal(new URL(start.redirectUrl).pathname, "/authorize");
    assert.equal(query.get("audience"), audience);
    assert.equal(query.get("ext-onesa-product"), "mobile");
    assert.equal(query.get("code_challenge_method"), "S256");
    assert.equal(query.get("screen_hint"), "signup");
    const callback = new URL(config.redirectUri);
    callback.search = new URLSearchParams({
      code: "controlled",
      state: query.get("state")!,
    }).toString();
    const result = await auth.completeOnesa({
      url: callback,
      flowCookie: start.flowCookie,
    });
    const browserIdToken = issuedIdTokens.at(-1)!;
    const hints = () => Number(auth.store.db.prepare("SELECT count(*) AS n FROM mobile_auth_logout_hints").get()?.n);
    assert.equal(hints(), 1);
    // Stored sealed, never as the raw token.
    assert.doesNotMatch(String(auth.store.db.prepare("SELECT id_token FROM mobile_auth_logout_hints").get()?.id_token), /^eyJ/);
    assert.equal(result.returnTo, "/account/#help");
    assert.equal(result.session.subject, uid);
    const verifier = randomBytes(32).toString("base64url"),
      nativeState = randomBytes(32).toString("base64url");
    grant={[scope+"roles"]:["admin"],[scope+"mfa_time"]:Math.floor(Date.now()/1000)};
    const handoff = await auth.beginOnesa({
      surface: "customer",
      native: {
        state: nativeState,
        codeChallenge: createHash("sha256")
          .update(verifier)
          .digest("base64url"),
      },
    });
    query = new URL(handoff.redirectUrl).searchParams;
    callback.search = new URLSearchParams({
      code: "synthetic-native",
      state: query.get("state")!,
    }).toString();
    const finished = await auth.completeOnesa({
      url: callback,
      flowCookie: handoff.flowCookie,
    });
    const redirect = new URL(finished.nativeRedirect!);
    assert.equal(redirect.protocol, "onesamobile:");
    // The native app never signs out through Auth0's browser page.
    assert.equal(hints(), 1);
    const code = redirect.searchParams.get("code")!;
    const nativeSession = await auth.exchangeNative({
      code,
      state: nativeState,
      verifier,
    });
    assert.equal(nativeSession.session.subject, uid);
    assert.equal(nativeSession.session.role,"customer");
    assert.equal((await auth.authenticate({authorization:"Bearer "+nativeSession.token}))?.role,"customer");
    const staff=await auth.beginOnesa({surface:"staff",section:"audit"});
    query=new URL(staff.redirectUrl).searchParams;
    const staffCallback=new URL(config.redirectUri);
    staffCallback.search=new URLSearchParams({state:query.get("state")!,code:"fresh-staff"}).toString();
    const staffLogin=await auth.completeOnesa({url:staffCallback,flowCookie:staff.flowCookie});
    assert.equal(staffLogin.session.role,"admin");
    assert.equal(staffLogin.session.subject,uid);
    assert.equal((await auth.authenticate({cookie:"__Host-onesa_mobile_session="+staffLogin.token}))?.role,"admin");
    assert.equal(hints(), 2);
    await assert.rejects(
      auth.exchangeNative({ code, state: nativeState, verifier }),
    );
    auth.close();
    online = false;
    auth = new AuthService(options);
    const session = await auth.authenticate({
      cookie: "__Host-onesa_mobile_session=" + result.token,
    });
    assert.equal(session?.subject, uid);
    assert.equal(session?.role, "customer");
    await assert.rejects(
      auth.beginOnesa({ surface: "staff" }),
      (e: unknown) => (e as { status: number }).status === 503,
    );
    const presented = { cookie: "__Host-onesa_mobile_session=" + result.token };
    await assert.rejects(auth.logoutPresented(presented, { origin }), { code: "CSRF_INVALID" });
    assert.equal((await auth.authenticate(presented))?.subject, uid);
    const signedOut = await auth.logoutPresented(presented, {
      origin,
      csrfToken: session?.csrfToken,
    });
    assert.equal(signedOut.centralRevocation, "not_applicable");
    const browserLogout = new URL(signedOut.browserLogoutUrl!);
    assert.equal(browserLogout.origin + browserLogout.pathname, issuer + "oidc/logout");
    assert.deepEqual(Object.fromEntries(browserLogout.searchParams), {
      id_token_hint: browserIdToken,
      client_id: config.clientId,
      post_logout_redirect_uri: origin + "/",
    });
    assert.equal(await auth.authenticate(presented), null);
    // The signed-out session's hint is gone; the staff browser session keeps its own.
    assert.equal(hints(), 1);
    assert.deepEqual(await auth.logoutPresented(presented, { origin }), { centralRevocation: "not_applicable" });
    assert.deepEqual(await auth.logoutPresented({ authorization: "Bearer " + nativeSession.token }, {}), {
      centralRevocation: "not_applicable",
    });
  } finally {
    globalThis.fetch = original;
    auth.close();
    rmSync(root, { recursive: true, force: true });
  }
});
test("managed Mobile checks its dedicated audience, stable subject, factor proof, expiry and requested surface", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const db = new DatabaseSync(":memory:");
  try {
    const service = new ManagedAccess(config, db, async () =>
      Response.json(jwks),
    );
    const now = Math.floor(Date.now() / 1000);
    for (const invalid of [
      { aud: "other" },
      { sub: "wrong" },
      { exp: now - 1 },
      { exp: now + 2000 },
      { [scope + "roles"]: ["viewer"] },
      { [scope + "user_id"]: "email@example.test" },
      { [scope + "products"]: ["farmer"] },
    ])
      await assert.rejects(service.verify(await access(invalid), subject));
    await assert.rejects(
      service.verify(await access({ [scope + "roles"]: ["support"] })),
      (e: unknown) => (e as { status: number }).status === 403,
    );
    // An access token can outlive the short MFA freshness window. Rechecking
    // it must not turn an old factor event into current staff authentication.
    for (const invalidClaims of [
      { [scope + "mfa_time"]: now - 301 },
      { [scope + "mfa_time"]: now + 1 },
      // MFA evidence cannot postdate issuance of the access token.
      { iat: now - 60, [scope + "mfa_time"]: now - 1 },
    ]) {
      await assert.rejects(
        service.verify(await access({
          [scope + "roles"]: ["support"],
          ...invalidClaims,
        })),
        (e: unknown) => (e as { status: number }).status === 403,
      );
    }
    const support = await service.verify(
      await access({
        [scope + "roles"]: ["support"],
        [scope + "mfa_time"]: now - 12,
      }),
    );
    assert.equal(support.mfa, true);
    assert.equal(support.authenticatedAt, now - 12);
    assert.equal(support.subject, uid);
  } finally {
    db.close();
  }
});

test("a delayed JWKS refresh cannot make an expired staff MFA proof appear fresh", async () => {
  const originalNow = Date.now;
  const startedAt = originalNow();
  const startedSeconds = Math.floor(startedAt / 1000);
  const db = new DatabaseSync(":memory:");
  try {
    Date.now = () => startedAt;
    const token = await access({
      [scope + "roles"]: ["support"],
      [scope + "mfa_time"]: startedSeconds - 299,
    });
    const service = new ManagedAccess(config, db, async () => {
      // The initial check sees a 299-second-old proof; the provider response
      // crosses the 300-second boundary before signature/claim validation.
      Date.now = () => startedAt + 3_000;
      return Response.json(jwks);
    });
    await assert.rejects(
      service.verify(token),
      (error: unknown) => (error as { status: number }).status === 403,
    );
  } finally {
    Date.now = originalNow;
    db.close();
  }
});

test("empty, unusable and ambiguous JWKS refreshes never replace the last verified key cache", async () => {
  const token = await access();
  const invalidSets = [
    { keys: [] },
    { keys: [{ kty: "EC", kid: "unsupported" }] },
    { keys: [{ ...jwks.keys[0], kid: "" }] },
    { keys: [jwks.keys[0], { ...jwks.keys[0] }] },
  ];
  for (const invalid of invalidSets) {
    const db = new DatabaseSync(":memory:");
    try {
      const initial = new ManagedAccess(config, db, async () =>
        Response.json(jwks),
      );
      assert.equal((await initial.verify(token)).subject, uid);
      // Simulate a cache old enough to require refresh without waiting.
      db.prepare(
        "UPDATE mobile_provider_keys SET updated=? WHERE issuer=?",
      ).run(Math.floor(Date.now() / 1000) - 300, issuer);
      const refreshed = new ManagedAccess(config, db, async () =>
        Response.json(invalid),
      );
      assert.equal((await refreshed.verify(token)).subject, uid);
      const row = db
        .prepare("SELECT jwks FROM mobile_provider_keys WHERE issuer=?")
        .get(issuer);
      assert.equal(JSON.parse(String(row?.jwks)).keys[0].kid, "fixture");
    } finally {
      db.close();
    }
  }
});

test("managed customer sessions renew through the provider policy, share one renewal and end when it refuses", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const root = mkdtempSync(join(tmpdir(), "onesa-mobile-renewal-"));
  const options: AuthConfig = {
    mode: "production",
    publicOrigin: origin,
    allowedOrigins: [origin],
    encryptionKey: randomBytes(32).toString("hex"),
    databasePath: join(root, "accounts.sqlite"),
    onesa: config,
  };
  const auth = new AuthService(options);
  const original = globalThis.fetch;
  const refreshes: string[] = [], revoked: string[] = [];
  let query = new URLSearchParams(), issued = 0, refusal: number | null = null, offline = false, revokeStatus = 200, grant: JWTPayload = {};
  const tokenResponse = async (extra: Record<string, unknown> = {}) => {
    const now = Math.floor(Date.now() / 1000);
    return Response.json({
      token_type: "Bearer",
      id_token: await jwt({ iss: issuer, aud: config.clientId, sub: subject, nonce: query.get("nonce"), auth_time: now, iat: now, exp: now + 180 }),
      access_token: await access(grant),
      ...extra,
    });
  };
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/.well-known/openid-configuration")
      return Response.json({
        issuer,
        authorization_endpoint: issuer + "authorize",
        token_endpoint: issuer + "oauth/token",
        jwks_uri: issuer + ".well-known/jwks.json",
        response_types_supported: ["code"],
        subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["RS256"],
        token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post"],
        code_challenge_methods_supported: ["S256"],
      });
    if (url.pathname === "/.well-known/jwks.json") return Response.json(jwks);
    if (url.pathname === "/oauth/revoke") {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.client_id, config.clientId);
      revoked.push(body.token);
      return new Response(null, { status: revokeStatus });
    }
    assert.equal(url.pathname, "/oauth/token");
    const form = new URLSearchParams(String(init?.body));
    if (form.get("grant_type") === "authorization_code")
      return tokenResponse({ refresh_token: "synthetic-refresh-" + ++issued });
    assert.equal(form.get("grant_type"), "refresh_token");
    assert.equal(form.get("onesa_product"), "mobile", "a renewal names Mobile on the shared PasoFi audience");
    refreshes.push(form.get("refresh_token")!);
    if (offline) throw new TypeError("Synthetic provider outage");
    if (refusal !== null) return Response.json({ error: "access_denied", error_description: "Synthetic policy refusal" }, { status: refusal });
    // A rotating provider returns a new refresh token with each renewal.
    return tokenResponse({ refresh_token: "synthetic-refresh-" + ++issued });
  };
  const signIn = async (surface: "customer" | "staff" = "customer") => {
    const start = await auth.beginOnesa({ surface });
    query = new URL(start.redirectUrl).searchParams;
    const callback = new URL(config.redirectUri);
    callback.search = new URLSearchParams({ code: "synthetic", state: query.get("state")! }).toString();
    return { scope: query.get("scope"), result: await auth.completeOnesa({ url: callback, flowCookie: start.flowCookie }) };
  };
  const cookie = (token: string) => ({ cookie: "__Host-onesa_mobile_session=" + token });
  const renewals = () => Number(auth.store.db.prepare("SELECT count(*) AS n FROM mobile_auth_renewals").get()?.n);
  try {
    const first = await signIn();
    assert.equal(first.scope, "openid profile offline_access");
    const signedInAt = first.result.session.authenticatedAt;
    // The session outlives its 180-second access token, up to the eight-hour sign-in limit.
    assert.equal(first.result.session.expiresAt, signedInAt + 28_800);
    assert.equal((await auth.authenticate(cookie(first.result.token)))?.subject, uid);
    assert.deepEqual(refreshes, []);

    // Close to expiry, concurrent requests share one renewal of the rotating token.
    t.mock.timers.tick(170_000);
    const [a, b] = await Promise.all([auth.authenticate(cookie(first.result.token)), auth.authenticate(cookie(first.result.token))]);
    assert.deepEqual(refreshes, ["synthetic-refresh-1"]);
    for (const renewed of [a, b]) {
      assert.equal(renewed?.subject, uid);
      assert.equal(renewed?.role, "customer");
      // Renewal is not a new sign-in, so fresh-action checks keep the original time.
      assert.equal(renewed?.authenticatedAt, signedInAt);
      assert.equal(renewed?.expiresAt, signedInAt + 28_800);
    }
    assert.equal((await auth.authenticate(cookie(first.result.token)))?.subject, uid);
    assert.equal(refreshes.length, 1, "a renewed token is reused until it nears expiry");

    // A provider outage keeps a still-valid token and waits before retrying.
    t.mock.timers.tick(160_000);
    offline = true;
    const during = await auth.authenticate(cookie(first.result.token));
    assert.equal(during?.subject, uid);
    // 330 seconds after sign-in: a renewed token does not count as a fresh sign-in.
    assert.throws(() => auth.requireFresh(during!), { code: "REAUTHENTICATION_REQUIRED" });
    assert.equal((await auth.authenticate(cookie(first.result.token)))?.subject, uid);
    assert.deepEqual(refreshes, ["synthetic-refresh-1", "synthetic-refresh-2"]);
    // Once the token has expired, an outage cannot be mistaken for access.
    t.mock.timers.tick(30_000);
    await assert.rejects(auth.authenticate(cookie(first.result.token)), { status: 503, code: "AUTH_PROVIDER_UNAVAILABLE" });
    offline = false;
    // Retries wait ten seconds after a failed renewal, so a recovering provider is not flooded.
    await assert.rejects(auth.authenticate(cookie(first.result.token)), { status: 503 });
    t.mock.timers.tick(10_000);
    assert.equal((await auth.authenticate(cookie(first.result.token)))?.subject, uid);
    assert.equal(refreshes.at(-1), "synthetic-refresh-2", "the stored token rotated only after a successful renewal");

    // The provider's live policy removes access: the session ends and its renewal is deleted.
    t.mock.timers.tick(200_000);
    refusal = 403;
    assert.equal(await auth.authenticate(cookie(first.result.token)), null);
    assert.equal(await auth.authenticate(cookie(first.result.token)), null);
    assert.equal(renewals(), 0);
    refusal = null;

    // Sign-out deletes the local session and revokes the provider grant.
    const second = await signIn();
    const session = await auth.authenticate(cookie(second.result.token));
    const stored = refreshes.length;
    assert.deepEqual(await auth.logoutPresented(cookie(second.result.token), { origin, csrfToken: session!.csrfToken }), { centralRevocation: "confirmed" });
    assert.equal(revoked.at(-1), "synthetic-refresh-" + issued);
    assert.equal(await auth.authenticate(cookie(second.result.token)), null);
    assert.equal(refreshes.length, stored);
    revokeStatus = 503;
    const third = await signIn();
    const thirdSession = await auth.authenticate(cookie(third.result.token));
    assert.deepEqual(await auth.logoutPresented(cookie(third.result.token), { origin, csrfToken: thirdSession!.csrfToken }), { centralRevocation: "unavailable" });
    assert.equal(await auth.authenticate(cookie(third.result.token)), null, "local sign-out does not depend on the provider");

    // Staff never request offline access, and a refresh token returned anyway is not kept:
    // every staff request needs a factor less than 300 seconds old.
    grant = { [scope + "roles"]: ["support"], [scope + "mfa_time"]: Math.floor(Date.now() / 1000) };
    const staff = await signIn("staff");
    assert.equal(staff.scope, "openid profile");
    assert.equal(staff.result.session.role, "support");
    assert.ok(staff.result.session.expiresAt <= Math.floor(Date.now() / 1000) + 180);
    assert.equal(renewals(), 0);
  } finally {
    globalThis.fetch = original;
    auth.close();
    rmSync(root, { recursive: true, force: true });
  }
});
