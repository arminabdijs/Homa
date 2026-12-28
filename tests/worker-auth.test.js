import test from "node:test";
import assert from "node:assert/strict";
import worker from "../cloudflare-worker/yt-proxy.js";

class MemoryKV {
  constructor() {
    this.values = new Map();
  }

  async get(key) {
    const entry = this.values.get(key);
    if (!entry) return null;
    if (entry.expiresAt && entry.expiresAt <= Date.now()) {
      this.values.delete(key);
      return null;
    }
    return entry.value;
  }

  async put(key, value, options = {}) {
    const ttl = Number(options.expirationTtl) || 0;
    this.values.set(key, {
      value: String(value),
      expiresAt: ttl ? Date.now() + ttl * 1000 : 0,
    });
  }

  async list({ prefix = "" } = {}) {
    return {
      keys: Array.from(this.values.keys())
        .filter((key) => key.startsWith(prefix))
        .map((name) => ({ name })),
      list_complete: true,
    };
  }
}

function makeRequest(path, { method = "GET", body, token, ip = "192.0.2.10" } = {}) {
  const headers = new Headers({
    Origin: "https://app.example.test",
    "CF-Connecting-IP": ip,
  });
  if (body !== undefined) headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return new Request(`https://worker.example.test${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
  });
}

async function json(response) {
  return response.json();
}

test("worker handles CORS preflight without touching KV", async () => {
  const response = await worker.fetch(
    makeRequest("/api/auth/login", { method: "OPTIONS" }),
    {},
    {}
  );
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "https://app.example.test");
});

test("cloud account registration, JWT validation, login, and cloud-state round trip", async () => {
  const kv = new MemoryKV();
  const env = { SB_KV: kv };

  const registrationResponse = await worker.fetch(
    makeRequest("/api/auth/register", {
      method: "POST",
      body: {
        identifier: "worker-test@example.test",
        password: "correct-horse-battery",
        displayName: "Worker Test",
      },
    }),
    env,
    {}
  );
  assert.equal(registrationResponse.status, 201);
  const registration = await json(registrationResponse);
  assert.equal(registration.ok, true);
  assert.ok(registration.token);
  assert.equal(registration.user.identifier, "worker-test@example.test");

  const savedJwtSecret = await kv.get("sys:jwt_secret");
  assert.ok(savedJwtSecret);
  assert.notEqual(savedJwtSecret, "sb-fallback-dev-secret-change-me");

  const meResponse = await worker.fetch(
    makeRequest("/api/auth/me", { token: registration.token }),
    env,
    {}
  );
  assert.equal(meResponse.status, 200);
  const me = await json(meResponse);
  assert.equal(me.user.uid, registration.user.uid);

  const tokenParts = registration.token.split(".");
  tokenParts[2] = `${tokenParts[2].slice(0, -1)}${tokenParts[2].endsWith("A") ? "B" : "A"}`;
  const tamperedResponse = await worker.fetch(
    makeRequest("/api/auth/me", { token: tokenParts.join(".") }),
    env,
    {}
  );
  assert.equal(tamperedResponse.status, 401);

  const loginResponse = await worker.fetch(
    makeRequest("/api/auth/login", {
      method: "POST",
      body: {
        identifier: "worker-test@example.test",
        password: "correct-horse-battery",
      },
      ip: "192.0.2.11",
    }),
    env,
    {}
  );
  assert.equal(loginResponse.status, 200);
  const login = await json(loginResponse);
  assert.equal(login.user.uid, registration.user.uid);
  assert.ok(login.token);

  const badLoginResponse = await worker.fetch(
    makeRequest("/api/auth/login", {
      method: "POST",
      body: {
        identifier: "worker-test@example.test",
        password: "not-the-password",
      },
      ip: "192.0.2.12",
    }),
    env,
    {}
  );
  assert.equal(badLoginResponse.status, 401);

  const state = {
    version: 2,
    updatedAt: Date.now(),
    deviceId: "test-device",
    settings: { onboarded: true },
    youtubeHistory: [],
  };
  const putResponse = await worker.fetch(
    makeRequest("/api/cloud/state", {
      method: "PUT",
      body: { state, dayTag: "2026-12-28" },
      token: login.token,
    }),
    env,
    {}
  );
  assert.equal(putResponse.status, 200);

  const getResponse = await worker.fetch(
    makeRequest("/api/cloud/state", { token: login.token }),
    env,
    {}
  );
  assert.equal(getResponse.status, 200);
  const cloud = await json(getResponse);
  assert.equal(cloud.state.deviceId, "test-device");
  assert.equal(cloud.state.settings.onboarded, true);
});

test("cloud-state endpoint rejects malformed JSON and non-object state", async () => {
  const kv = new MemoryKV();
  const env = { SB_KV: kv };
  const registrationResponse = await worker.fetch(
    makeRequest("/api/auth/register", {
      method: "POST",
      body: {
        identifier: "invalid-state@example.test",
        password: "correct-horse-battery",
      },
    }),
    env,
    {}
  );
  const registration = await json(registrationResponse);
  assert.equal(registrationResponse.status, 201);

  const malformedResponse = await worker.fetch(
    makeRequest("/api/cloud/state", {
      method: "PUT",
      body: "{invalid-json",
      token: registration.token,
    }),
    env,
    {}
  );
  assert.equal(malformedResponse.status, 400);

  const invalidStateResponse = await worker.fetch(
    makeRequest("/api/cloud/state", {
      method: "PUT",
      body: { state: null },
      token: registration.token,
    }),
    env,
    {}
  );
  assert.equal(invalidStateResponse.status, 400);
});


test("Google ID tokens require the configured audience and keep a stable UID when email changes", async () => {
  const kv = new MemoryKV();
  const env = {
    SB_KV: kv,
    GOOGLE_CLIENT_ID: "test-google-client.apps.googleusercontent.com",
  };
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => Response.json({
      iss: "https://accounts.google.com",
      aud: env.GOOGLE_CLIENT_ID,
      sub: "stable-google-subject-123",
      email: "first-address@example.test",
      email_verified: true,
      name: "Google Test",
      picture: "https://lh3.googleusercontent.com/test",
    });

    const firstResponse = await worker.fetch(
      makeRequest("/api/auth/google", {
        method: "POST",
        body: { credential: "header.payload.signature" },
      }),
      env,
      {}
    );
    assert.equal(firstResponse.status, 200);
    const first = await json(firstResponse);
    assert.ok(first.token);
    const firstUid = first.user.uid;

    globalThis.fetch = async () => Response.json({
      iss: "https://accounts.google.com",
      aud: env.GOOGLE_CLIENT_ID,
      sub: "stable-google-subject-123",
      email: "renamed-address@example.test",
      email_verified: true,
      name: "Google Test",
    });

    const secondResponse = await worker.fetch(
      makeRequest("/api/auth/google", {
        method: "POST",
        body: { credential: "header.payload.signature" },
      }),
      env,
      {}
    );
    assert.equal(secondResponse.status, 200);
    const second = await json(secondResponse);
    assert.equal(second.user.uid, firstUid);
    assert.equal(second.user.identifier, "renamed-address@example.test");

    globalThis.fetch = async () => Response.json({
      iss: "https://accounts.google.com",
      aud: "another-client.apps.googleusercontent.com",
      sub: "wrong-audience-subject",
      email: "wrong-audience@example.test",
      email_verified: true,
    });

    const invalidAudienceResponse = await worker.fetch(
      makeRequest("/api/auth/google", {
        method: "POST",
        body: { credential: "header.payload.signature" },
      }),
      env,
      {}
    );
    assert.equal(invalidAudienceResponse.status, 401);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("registration rejects passwords shorter than eight characters", async () => {
  const response = await worker.fetch(
    makeRequest("/api/auth/register", {
      method: "POST",
      body: {
        identifier: "short-password@example.test",
        password: "1234567",
      },
    }),
    { SB_KV: new MemoryKV() },
    {}
  );
  assert.equal(response.status, 400);
});

test("cloud state is isolated between two authenticated accounts", async () => {
  const kv = new MemoryKV();
  const env = { SB_KV: kv };

  async function register(identifier) {
    const response = await worker.fetch(
      makeRequest("/api/auth/register", {
        method: "POST",
        body: { identifier, password: "correct-horse-battery" },
      }),
      env,
      {}
    );
    assert.equal(response.status, 201);
    return (await json(response)).token;
  }

  const tokenA = await register("account-a@example.test");
  const tokenB = await register("account-b@example.test");

  const writeB = await worker.fetch(
    makeRequest("/api/cloud/state", {
      method: "PUT",
      token: tokenB,
      body: { state: { owner: "account-b", privateNote: "B-only" } },
    }),
    env,
    {}
  );
  assert.equal(writeB.status, 200);

  const readA = await worker.fetch(
    makeRequest("/api/cloud/state", { token: tokenA }),
    env,
    {}
  );
  assert.equal(readA.status, 200);
  assert.equal((await json(readA)).state, null);

  const readB = await worker.fetch(
    makeRequest("/api/cloud/state", { token: tokenB }),
    env,
    {}
  );
  assert.equal((await json(readB)).state.privateNote, "B-only");
});

test("auth endpoints reject oversized request bodies before doing account work", async () => {
  const kv = new MemoryKV();
  const response = await worker.fetch(
    makeRequest("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({
        identifier: "payload-limit@example.test",
        password: "A".repeat(17_000),
      }),
    }),
    { SB_KV: kv },
    {}
  );
  assert.equal(response.status, 413);
  assert.equal(await kv.get("user:payload-limit@example.test"), null);
});

test("invalid JWT signing configuration does not leave an orphaned account", async () => {
  const kv = new MemoryKV();
  const response = await worker.fetch(
    makeRequest("/api/auth/register", {
      method: "POST",
      body: {
        identifier: "orphan-check@example.test",
        password: "correct-horse-battery",
      },
    }),
    { SB_KV: kv, AUTH_SECRET: "too-short" },
    {}
  );

  assert.equal(response.status, 502);
  assert.equal(await kv.get("user:orphan-check@example.test"), null);
});
