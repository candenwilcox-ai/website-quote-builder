import pricing from "./data/pricing.json" with { type: "json" };
import { calculateQuote, normalizeSelections, SCHEDULE_NOTE } from "./pricing-engine.js";

const statuses = ["New Request", "Reviewing", "Quote Sent", "Approved", "In Progress", "Completed", "Declined"];
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const sessionDuration = 8 * 60 * 60 * 1000;
const maxUploadBytes = 3 * 1024 * 1024;
const defaultStorageBucket = "customer-uploads";

function jsonResponse(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers }
  });
}

function errorResponse(error) {
  return jsonResponse({ error: error.message || "Something went wrong. Please try again." }, error.status || 500);
}

function getSupabaseConfig(env) {
  const rawUrl = String(env.SUPABASE_URL || "").replace(/\/+$/, "");
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  const bucket = String(env.SUPABASE_BUCKET || defaultStorageBucket);
  if (!rawUrl || !serviceKey) {
    throw Object.assign(new Error("Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY."), { status: 503 });
  }
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw Object.assign(new Error("SUPABASE_URL must be a valid HTTPS URL."), { status: 503 });
  }
  if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) {
    throw Object.assign(new Error("SUPABASE_URL must use HTTPS."), { status: 503 });
  }
  if (!/^[a-z0-9][a-z0-9_-]{1,61}[a-z0-9]$/.test(bucket)) {
    throw Object.assign(new Error("SUPABASE_BUCKET is invalid."), { status: 503 });
  }
  return { baseUrl: rawUrl, serviceKey, bucket };
}

async function supabaseFetch(env, path, options = {}) {
  const { baseUrl, serviceKey } = getSupabaseConfig(env);
  const response = await fetch(`${baseUrl}/${path}`, {
    ...options,
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      ...(options.headers || {})
    }
  });
  if (!response.ok) {
    throw Object.assign(new Error(`Supabase request failed (${response.status}).`), {
      status: response.status === 404 ? 404 : 502
    });
  }
  return response;
}

async function supabaseJson(env, path, options = {}) {
  const response = await supabaseFetch(env, path, options);
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error("Supabase returned an invalid response."), { status: 502 });
  }
}

function storageObjectPath(bucket, key) {
  const encodedKey = key.split("/").map((part) => encodeURIComponent(part)).join("/");
  return `storage/v1/object/${encodeURIComponent(bucket)}/${encodedKey}`;
}

async function deleteStoredUploads(env, uploads) {
  if (!uploads.length) return;
  const { bucket } = getSupabaseConfig(env);
  await supabaseJson(env, `storage/v1/object/${encodeURIComponent(bucket)}`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prefixes: uploads.map(({ key }) => key) })
  });
}

async function readJson(request, maxBytes = 24 * 1024 * 1024) {
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    throw Object.assign(new Error("Request must use JSON."), { status: 415 });
  }
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > maxBytes) throw Object.assign(new Error("Request is too large."), { status: 413 });
  try {
    return JSON.parse(decoder.decode(bytes));
  } catch {
    throw Object.assign(new Error("Request body must be valid JSON."), { status: 400 });
  }
}

function formatProjectSummary(project, specs, breakdown) {
  return [
    `PROJECT REQUEST #${project.id} — ${project.business_name}`,
    `Submitted: ${project.created_at}`,
    "",
    "CUSTOMER",
    `Name: ${project.customer_name}`,
    `Business email: ${project.customer_email}`,
    `Phone: ${project.phone || "Not provided"}`,
    "",
    "BUSINESS",
    `Business name: ${project.business_name}`,
    `Industry: ${specs.industry}`,
    `Description: ${specs.description}`,
    `Existing website: ${specs.currentWebsite || "Not provided"}`,
    "",
    "DESIGN PREFERENCES",
    `Style: ${specs.style}`,
    `Theme: ${specs.theme}`,
    `Color: ${specs.color}`,
    `Font: ${specs.font}`,
    "",
    "WEBSITE REQUIREMENTS",
    `Selected pages and features: ${specs.features.join(", ")}`,
    `Additional pages: ${specs.additionalPages}`,
    `Custom functionality / integration: ${specs.customFunctionality ? "Requested" : "Not requested"}`,
    `Design inspiration links: ${specs.inspirationLinks.join(", ") || "Not provided"}`,
    `Logo file: ${specs.logo?.name || "Not provided"}`,
    `Inspiration images: ${specs.images.map((image) => image.name).join(", ") || "Not provided"}`,
    `What the customer wants: ${specs.vision || "No additional design notes provided."}`,
    `Additional customer notes: ${project.notes || "None provided."}`,
    "",
    "ESTIMATED QUOTE",
    ...breakdown.lines.map((line) => `${line.label}: $${line.amount.toLocaleString("en-US")}`),
    `Estimated total: $${project.quote.toLocaleString("en-US")}`,
    `Estimated delivery: ${breakdown.delivery}`,
    SCHEDULE_NOTE,
    "Final price and scope must be confirmed before work begins."
  ].join("\n");
}

function base64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - base64.length % 4) % 4);
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

async function sessionKey(password) {
  return crypto.subtle.importKey("raw", encoder.encode(password), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

function cookieValue(request, name) {
  const prefix = `${name}=`;
  return (request.headers.get("cookie") || "").split(";").map((part) => part.trim()).find((part) => part.startsWith(prefix))?.slice(prefix.length);
}

async function createSession(password) {
  const payload = `${Date.now() + sessionDuration}:${crypto.randomUUID()}`;
  const key = await sessionKey(password);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(payload)));
  return `${base64Url(encoder.encode(payload))}.${base64Url(signature)}`;
}

async function hasAdminSession(request, env) {
  const token = cookieValue(request, "studio_session");
  if (!token || !env.ADMIN_PASSWORD || env.ADMIN_PASSWORD.length < 12) return false;
  const [encodedPayload, encodedSignature, extra] = token.split(".");
  if (!encodedPayload || !encodedSignature || extra !== undefined) return false;
  try {
    const payload = decoder.decode(fromBase64Url(encodedPayload));
    const expires = Number(payload.split(":")[0]);
    if (!Number.isSafeInteger(expires) || expires <= Date.now()) return false;
    const key = await sessionKey(env.ADMIN_PASSWORD);
    return crypto.subtle.verify("HMAC", key, fromBase64Url(encodedSignature), encoder.encode(payload));
  } catch {
    return false;
  }
}

async function constantTimeEqual(left, right) {
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(String(left ?? ""))),
    crypto.subtle.digest("SHA-256", encoder.encode(String(right ?? "")))
  ]);
  const first = new Uint8Array(a);
  const second = new Uint8Array(b);
  let difference = 0;
  for (let index = 0; index < first.length; index += 1) difference |= first[index] ^ second[index];
  return difference === 0;
}

async function hashIp(ip, password) {
  const bytes = await crypto.subtle.digest("SHA-256", encoder.encode(`${password}:${ip}`));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function decodeUpload(file) {
  const base64 = file.data.slice(file.data.indexOf(",") + 1);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function handleLogin(request, env) {
  if (!env.ADMIN_PASSWORD || env.ADMIN_PASSWORD.length < 12) {
    return jsonResponse({ error: "Owner sign-in is disabled. Configure an ADMIN_PASSWORD with at least 12 characters." }, 503);
  }
  const body = await readJson(request, 2048);
  const ipHash = await hashIp(request.headers.get("CF-Connecting-IP") || "unknown", env.ADMIN_PASSWORD);
  const cutoff = Date.now() - 5 * 60 * 1000;
  const recentAttempts = await supabaseJson(env,
    `rest/v1/login_attempts?select=id&ip_hash=eq.${ipHash}&attempted_at=gt.${cutoff}&limit=5`);
  if (recentAttempts.length >= 5) {
    return jsonResponse({ error: "Too many attempts. Please wait a few minutes." }, 429);
  }
  const usernameMatches = await constantTimeEqual(body.username, env.ADMIN_USERNAME || "admin");
  const passwordMatches = await constantTimeEqual(body.password, env.ADMIN_PASSWORD);
  if (!usernameMatches || !passwordMatches) {
    await supabaseJson(env, "rest/v1/login_attempts", {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ ip_hash: ipHash, attempted_at: Date.now() })
    });
    await supabaseJson(env, `rest/v1/login_attempts?attempted_at=lt.${Date.now() - 24 * 60 * 60 * 1000}`, {
      method: "DELETE",
      headers: { Prefer: "return=minimal" }
    });
    return jsonResponse({ error: "Those sign-in details don’t match." }, 401);
  }
  await supabaseJson(env, `rest/v1/login_attempts?ip_hash=eq.${ipHash}`, {
    method: "DELETE",
    headers: { Prefer: "return=minimal" }
  });
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  const token = await createSession(env.ADMIN_PASSWORD);
  return jsonResponse({ ok: true }, 200, {
    "Set-Cookie": `studio_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${secure}`
  });
}

async function getProject(env, id) {
  const projects = await supabaseJson(env, `rest/v1/projects?id=eq.${id}&select=*`);
  return projects[0] || null;
}

function projectSummary(project) {
  const breakdown = typeof project.quote_breakdown === "string" ? JSON.parse(project.quote_breakdown) : project.quote_breakdown;
  const specifications = typeof project.specifications === "string" ? JSON.parse(project.specifications) : project.specifications;
  return {
    ...project,
    quote_breakdown: breakdown,
    specifications,
    project_summary: formatProjectSummary(project, specifications, breakdown)
  };
}

async function handleProjectSubmission(request, env) {
  const body = await readJson(request);
  const specs = normalizeSelections(body.selections, pricing);
  const name = String(body.name || "").trim().slice(0, 120);
  const email = String(body.email || "").trim().slice(0, 254);
  const phone = String(body.phone || "").trim().slice(0, 50);
  const businessName = String(body.businessName || "").trim().slice(0, 120);
  const notes = String(body.notes || "").trim().slice(0, 2000);
  if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !businessName || body.agreed !== true) {
    return jsonResponse({ error: "Enter your name, a valid business email, your business name, and confirm the estimate terms." }, 400);
  }
  const quote = calculateQuote(specs, pricing);
  const uploadFiles = [];
  if (specs.logo) uploadFiles.push({ slot: "logo", item: specs.logo, bytes: decodeUpload(specs.logo) });
  specs.images.forEach((item, index) => uploadFiles.push({ slot: `image-${index}`, item, bytes: decodeUpload(item) }));
  if (uploadFiles.some(({ bytes }) => bytes.byteLength > maxUploadBytes)) {
    return jsonResponse({ error: "Each uploaded image must be smaller than 3 MB." }, 413);
  }
  const uploadPrefix = `projects/${crypto.randomUUID()}`;
  const uploads = uploadFiles.map(({ slot, item, bytes }) => {
    const key = `${uploadPrefix}/${slot}`;
    if (slot === "logo") {
      specs.logo = { name: item.name, type: item.type, key };
    } else {
      const index = Number(slot.slice("image-".length));
      specs.images[index] = { name: item.name, type: item.type, key };
    }
    return { key, item, bytes };
  });
  if (uploads.length) {
    const uploadResults = await Promise.allSettled(uploads.map(async ({ key, item, bytes }) => {
      const { bucket } = getSupabaseConfig(env);
      const response = await supabaseFetch(env, storageObjectPath(bucket, key), {
        method: "POST",
        headers: { "Content-Type": item.type, "x-upsert": "false" },
        body: bytes
      });
      await response.body?.cancel();
    }));
    const failedUpload = uploadResults.find((result) => result.status === "rejected");
    if (failedUpload) {
      try {
        await deleteStoredUploads(env, uploads);
      } catch (cleanupError) {
        console.error("Failed to remove incomplete Supabase uploads:", cleanupError.message);
      }
      throw failedUpload.reason;
    }
  }
  let inserted;
  try {
    inserted = await supabaseJson(env, "rest/v1/projects?select=id", {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({
        customer_name: name,
        customer_email: email,
        phone,
        business_name: businessName,
        notes,
        quote: quote.total,
        quote_breakdown: quote,
        specifications: specs
      })
    });
  } catch (error) {
    try {
      await deleteStoredUploads(env, uploads);
    } catch (cleanupError) {
      console.error("Failed to remove uploads after an unsuccessful project save:", cleanupError.message);
    }
    throw error;
  }
  const id = Number(inserted?.[0]?.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    throw Object.assign(new Error("Supabase did not confirm the project was saved."), { status: 502 });
  }
  return jsonResponse({
    id,
    notifications: { configured: false, customerSent: false, ownerSent: false },
    scheduleNote: SCHEDULE_NOTE,
    message: "Your project request is safely saved."
  }, 201);
}

async function handleAdminRequest(request, env, url) {
  if (request.method === "GET" && url.pathname === "/api/admin/session") {
    return jsonResponse({ authenticated: await hasAdminSession(request, env) });
  }
  if (request.method === "POST" && url.pathname === "/api/admin/logout") {
    return jsonResponse({ ok: true }, 200, {
      "Set-Cookie": "studio_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0; Secure"
    });
  }
  if (!(await hasAdminSession(request, env))) return jsonResponse({ error: "Please sign in again." }, 401);
  if (request.method === "GET" && url.pathname === "/api/admin/projects") {
    const projects = await supabaseJson(env, "rest/v1/projects?select=id,created_at,status,customer_name,customer_email,phone,business_name,quote&order=id.desc");
    return jsonResponse(projects || []);
  }
  const uploadMatch = url.pathname.match(/^\/api\/admin\/projects\/(\d+)\/uploads\/(logo|image-\d+)$/);
  if (uploadMatch && request.method === "GET") {
    const project = await getProject(env, Number(uploadMatch[1]));
    if (!project) return jsonResponse({ error: "Project not found." }, 404);
    const specifications = typeof project.specifications === "string"
      ? JSON.parse(project.specifications)
      : project.specifications;
    const upload = uploadMatch[2] === "logo"
      ? specifications.logo
      : specifications.images[Number(uploadMatch[2].slice("image-".length))];
    if (!upload?.key || !["image/png", "image/jpeg", "image/webp", "image/svg+xml"].includes(upload.type)) {
      return jsonResponse({ error: "Image not found." }, 404);
    }
    const { bucket } = getSupabaseConfig(env);
    let object;
    try {
      object = await supabaseFetch(env, storageObjectPath(bucket, upload.key));
    } catch (error) {
      if (error.status === 404) return jsonResponse({ error: "Image not found." }, 404);
      throw error;
    }
    return new Response(object.body, {
      headers: {
        "Content-Type": upload.type,
        "Cache-Control": "private, no-store",
        "Content-Disposition": "inline",
        "X-Content-Type-Options": "nosniff"
      }
    });
  }
  const statusMatch = url.pathname.match(/^\/api\/admin\/projects\/(\d+)\/status$/);
  if (statusMatch && request.method === "PATCH") {
    const body = await readJson(request, 2048);
    if (!statuses.includes(body.status)) return jsonResponse({ error: "Choose a valid project status." }, 400);
    const result = await supabaseJson(env, `rest/v1/projects?id=eq.${Number(statusMatch[1])}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({ status: body.status })
    });
    if (!result?.length) return jsonResponse({ error: "Project not found." }, 404);
    return jsonResponse({ ok: true });
  }
  const projectMatch = url.pathname.match(/^\/api\/admin\/projects\/(\d+)$/);
  if (projectMatch && request.method === "GET") {
    const project = await getProject(env, Number(projectMatch[1]));
    if (!project) return jsonResponse({ error: "Project not found." }, 404);
    const result = projectSummary(project);
    if (result.specifications.logo?.key) {
      result.specifications.logo.url = `/api/admin/projects/${project.id}/uploads/logo`;
    }
    result.specifications.images = result.specifications.images.map((image, index) => ({
      ...image,
      url: `/api/admin/projects/${project.id}/uploads/image-${index}`
    }));
    return jsonResponse(result);
  }
  return jsonResponse({ error: "Admin endpoint not found." }, 404);
}

async function handleApi(request, env, url) {
  if (request.method === "GET" && url.pathname === "/api/pricing") return jsonResponse(pricing);
  if (request.method === "POST" && url.pathname === "/api/quote") {
    try {
      const body = await readJson(request);
      return jsonResponse(calculateQuote(normalizeSelections(body, pricing, { requireBusinessDetails: false }), pricing));
    } catch (error) {
      return errorResponse(error);
    }
  }
  if (request.method === "POST" && url.pathname === "/api/projects") {
    try {
      return await handleProjectSubmission(request, env);
    } catch (error) {
      console.error("Project submission failed:", error.message);
      return jsonResponse({ error: error.status ? error.message : "Your request could not be saved. Please try again." }, error.status || 500);
    }
  }
  if (request.method === "POST" && url.pathname === "/api/admin/login") {
    try {
      return await handleLogin(request, env);
    } catch (error) {
      return errorResponse(error);
    }
  }
  if (url.pathname.startsWith("/api/admin/")) {
    try {
      return await handleAdminRequest(request, env, url);
    } catch (error) {
      console.error("Admin request failed:", error.message);
      return errorResponse(error);
    }
  }
  return jsonResponse({ error: "API endpoint not found." }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) return handleApi(request, env, url);
    if (request.method !== "GET" && request.method !== "HEAD") {
      return jsonResponse({ error: "Method not allowed." }, 405);
    }
    return env.ASSETS.fetch(request);
  }
};
