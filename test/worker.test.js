import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.js";

function jsonResponse(data, status = 200) {
  return new Response(data === null ? null : JSON.stringify(data), {
    status,
    headers: data === null ? {} : { "Content-Type": "application/json" }
  });
}

test("Cloudflare API stores Supabase projects and private uploads and protects owner actions", async (t) => {
  const originalFetch = globalThis.fetch;
  const serviceKey = "test-service-role-key";
  const projects = [];
  const attempts = [];
  const objects = new Map();
  let failNextProjectInsert = false;
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(input);
    const headers = new Headers(options.headers);
    assert.equal(headers.get("apikey"), serviceKey);
    assert.equal(headers.get("authorization"), `Bearer ${serviceKey}`);

    if (url.pathname === "/rest/v1/login_attempts") {
      if (options.method === "POST") {
        attempts.push({ ...JSON.parse(options.body), id: attempts.length + 1 });
        return jsonResponse(null, 201);
      }
      if (options.method === "DELETE") {
        const hash = url.searchParams.get("ip_hash")?.replace("eq.", "");
        const before = url.searchParams.get("attempted_at")?.replace("lt.", "");
        for (let index = attempts.length - 1; index >= 0; index -= 1) {
          if ((hash && attempts[index].ip_hash === hash) || (before && attempts[index].attempted_at < Number(before))) {
            attempts.splice(index, 1);
          }
        }
        return jsonResponse(null, 204);
      }
      const hash = url.searchParams.get("ip_hash")?.replace("eq.", "");
      const after = Number(url.searchParams.get("attempted_at")?.replace("gt.", ""));
      return jsonResponse(attempts.filter((attempt) => attempt.ip_hash === hash && attempt.attempted_at > after).slice(0, 5));
    }

    if (url.pathname === "/rest/v1/projects") {
      if (options.method === "POST") {
        if (failNextProjectInsert) {
          failNextProjectInsert = false;
          return jsonResponse({ message: "simulated database failure" }, 500);
        }
        const project = {
          id: projects.length + 1,
          created_at: new Date().toISOString(),
          status: "New Request",
          ...JSON.parse(options.body)
        };
        projects.push(project);
        return jsonResponse([{ id: project.id }], 201);
      }
      const id = url.searchParams.get("id")?.replace("eq.", "");
      if (options.method === "PATCH") {
        const project = projects.find((item) => item.id === Number(id));
        if (!project) return jsonResponse([]);
        Object.assign(project, JSON.parse(options.body));
        return jsonResponse([project]);
      }
      const rows = id
        ? projects.filter((project) => project.id === Number(id))
        : [...projects].sort((a, b) => b.id - a.id);
      if (url.searchParams.get("select")?.startsWith("id,created_at")) {
        return jsonResponse(rows.map(({ id: projectId, created_at, status, customer_name, customer_email, phone, business_name, quote }) => ({
          id: projectId, created_at, status, customer_name, customer_email, phone, business_name, quote
        })));
      }
      return jsonResponse(rows);
    }

    const storagePrefix = "/storage/v1/object/customer-uploads";
    if (url.pathname === storagePrefix && options.method === "DELETE") {
      const { prefixes } = JSON.parse(options.body);
      for (const prefix of prefixes) {
        for (const key of objects.keys()) if (key.startsWith(`${prefix}/`) || key === prefix) objects.delete(key);
      }
      return jsonResponse(null, 200);
    }
    if (url.pathname.startsWith(`${storagePrefix}/`)) {
      const key = url.pathname.slice(`${storagePrefix}/`.length).split("/").map(decodeURIComponent).join("/");
      const method = options.method || "GET";
      if (method === "POST") {
        objects.set(key, { bytes: new Uint8Array(options.body), type: headers.get("content-type") });
        return jsonResponse({ Key: key }, 200);
      }
      if (method === "GET") {
        const object = objects.get(key);
        return object ? new Response(object.bytes, { headers: { "Content-Type": object.type } }) : jsonResponse(null, 404);
      }
    }

    throw new Error(`Unexpected Supabase request: ${options.method || "GET"} ${url.pathname}`);
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const env = {
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: serviceKey,
    SUPABASE_BUCKET: "customer-uploads",
    ADMIN_USERNAME: "studio-owner",
    ADMIN_PASSWORD: "integration-test-password-2026"
  };
  const request = (path, { method = "GET", body, headers = {} } = {}) => worker.fetch(new Request(`https://studio.example${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  }), env);

  const selections = {
    businessName: "Integration Bakery",
    industry: "Bakery",
    description: "Small-batch neighborhood bread.",
    style: "Creative",
    color: "#4058d6",
    theme: "light",
    font: "DM Sans",
    features: ["Homepage", "Contact page"],
    additionalPages: 0,
    inspirationLinks: [],
    vision: "Warm, welcoming, and easy to browse.",
    logo: { name: "logo.png", type: "image/png", data: "data:image/png;base64,aGVsbG8=" },
    images: [{ name: "reference.webp", type: "image/webp", data: "data:image/webp;base64,aGVsbG8=" }]
  };
  const invalid = await request("/api/projects", {
    method: "POST",
    body: { name: "Taylor Customer", email: "taylor@example.com", businessName: "Integration Bakery", agreed: false, selections }
  });
  assert.equal(invalid.status, 400);
  assert.equal(projects.length, 0);

  const submission = await request("/api/projects", {
    method: "POST",
    body: {
      name: "Taylor Customer",
      email: "taylor@example.com",
      phone: "555-0101",
      businessName: "Integration Bakery",
      notes: "Please reach out by email.",
      agreed: true,
      selections
    }
  });
  const submitted = await submission.json();
  assert.equal(submission.status, 201);
  assert.equal(submitted.id, 1);
  assert.equal(projects[0].quote, 400);
  assert.equal(projects[0].specifications.logo.name, "logo.png");
  assert.equal(objects.size, 2);

  const denied = await request("/api/admin/projects");
  assert.equal(denied.status, 401);
  const wrongLogin = await request("/api/admin/login", {
    method: "POST",
    headers: { "CF-Connecting-IP": "192.0.2.10" },
    body: { username: "studio-owner", password: "wrong-password" }
  });
  assert.equal(wrongLogin.status, 401);
  const login = await request("/api/admin/login", {
    method: "POST",
    headers: { "CF-Connecting-IP": "192.0.2.10" },
    body: { username: "studio-owner", password: "integration-test-password-2026" }
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];

  const list = await request("/api/admin/projects", { headers: { Cookie: cookie } });
  assert.equal((await list.json())[0].business_name, "Integration Bakery");
  const detail = await request("/api/admin/projects/1", { headers: { Cookie: cookie } });
  const saved = await detail.json();
  assert.equal(saved.specifications.vision, selections.vision);
  assert.match(saved.project_summary, /PROJECT REQUEST #1 — Integration Bakery/);
  assert.match(saved.specifications.logo.url, /\/uploads\/logo$/);

  const image = await request("/api/admin/projects/1/uploads/logo", { headers: { Cookie: cookie } });
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("content-type"), "image/png");
  assert.equal(await image.text(), "hello");

  const update = await request("/api/admin/projects/1/status", {
    method: "PATCH",
    headers: { Cookie: cookie },
    body: { status: "Reviewing" }
  });
  assert.equal(update.status, 200);
  assert.equal(projects[0].status, "Reviewing");

  failNextProjectInsert = true;
  const failedSave = await request("/api/projects", {
    method: "POST",
    body: {
      name: "Taylor Customer",
      email: "taylor@example.com",
      businessName: "Integration Bakery",
      agreed: true,
      selections
    }
  });
  assert.equal(failedSave.status, 502);
  assert.equal(objects.size, 2, "uploads for the failed insert should be cleaned up");
});
