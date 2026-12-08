import { createServer } from "node:http";
import { createReadStream, existsSync, readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import nodemailer from "nodemailer";

const root = fileURLToPath(new URL(".", import.meta.url));
const publicDir = join(root, "public");
const dataDir = join(root, "data");
if (existsSync(join(root, ".env"))) process.loadEnvFile(join(root, ".env"));
const pricing = JSON.parse(readFileSync(join(dataDir, "pricing.json"), "utf8"));
const port = Number(process.env.PORT || 3000);
const databasePath = process.env.DATABASE_PATH || join(dataDir, "projects.sqlite");
const adminPassword = process.env.ADMIN_PASSWORD;
const adminEnabled = Boolean(adminPassword && adminPassword.length >= 12 && adminPassword !== "replace-with-a-long-unique-password");
const scheduleNote = "Delivery timeframes are rough estimates, not guaranteed start or completion dates. Projects may take longer depending on their scope and current workload. Availability and a realistic schedule will be confirmed after reviewing your request.";
const sessions = new Map();
const loginAttempts = new Map();
const statuses = ["New Request", "Reviewing", "Quote Sent", "Approved", "In Progress", "Completed", "Declined"];
const emailReady = Boolean(process.env.SMTP_HOST && process.env.OWNER_EMAIL && process.env.EMAIL_FROM);
const mailer = emailReady
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === "true",
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } : undefined
    })
  : null;

await mkdir(dataDir, { recursive: true });
await mkdir(dirname(databasePath), { recursive: true });
const db = new DatabaseSync(databasePath);
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'New Request',
    customer_name TEXT NOT NULL,
    customer_email TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    business_name TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    quote INTEGER NOT NULL,
    quote_breakdown TEXT NOT NULL,
    specifications TEXT NOT NULL
  );
`);

const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp"
};

function respond(res, status, data, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers });
  res.end(JSON.stringify(data));
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function readBody(req, maxBytes = 24 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let body = "";
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error("Request is too large."), { status: 413 }));
        req.destroy();
        return;
      }
      body += chunk;
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(body || "{}"));
      } catch {
        reject(Object.assign(new Error("Request body must be valid JSON."), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function validUpload(file) {
  if (!file) return false;
  if (typeof file !== "object" || typeof file.data !== "string" || typeof file.type !== "string") return false;
  if (!["image/png", "image/jpeg", "image/webp", "image/svg+xml"].includes(file.type)) return false;
  const match = file.data.match(/^data:(image\/(?:png|jpeg|webp|svg\+xml));base64,([A-Za-z0-9+/=]+)$/);
  if (!match || match[1] !== file.type) return false;
  return Buffer.from(match[2], "base64").length <= 3 * 1024 * 1024;
}

function normalizeSelections(input, { requireBusinessDetails = true } = {}) {
  if (!input || typeof input !== "object") throw Object.assign(new Error("Website selections are required."), { status: 400 });
  const features = Array.isArray(input.features) ? [...new Set(input.features)] : [];
  if (!features.length || features.length > 30 || !features.includes("Homepage") || features.some((item) => typeof item !== "string" || !Object.hasOwn(pricing.features, item))) {
    throw Object.assign(new Error("Choose valid website features."), { status: 400 });
  }
  const rawPages = input.additionalPages === undefined ? 0 : input.additionalPages;
  if (typeof rawPages !== "number") {
    throw Object.assign(new Error("Additional pages must be a whole number."), { status: 400 });
  }
  if (!Number.isInteger(rawPages) || rawPages < 0 || rawPages > 20) {
    throw Object.assign(new Error("Choose between 0 and 20 additional pages."), { status: 400 });
  }
  const pages = rawPages;
  const hasInvalidImages = input.images !== undefined && (
    !Array.isArray(input.images) || input.images.length > 4 || !input.images.every(validUpload)
  );
  const hasInvalidLogo = input.logo !== undefined && input.logo !== null && !validUpload(input.logo);
  const style = input.style === undefined ? "Modern" : input.style;
  if (typeof style !== "string" || !Object.hasOwn(pricing.complexity, style)) {
    throw Object.assign(new Error("Choose a valid design style."), { status: 400 });
  }
  const color = input.color === undefined ? "#4058d6" : input.color;
  if (typeof color !== "string" || !/^#[\da-f]{6}$/i.test(color)) {
    throw Object.assign(new Error("Choose a valid six-digit hex color."), { status: 400 });
  }
  const theme = input.theme === undefined ? "light" : input.theme;
  if (theme !== "light" && theme !== "dark") {
    throw Object.assign(new Error("Choose either a light or dark theme."), { status: 400 });
  }
  const font = input.font === undefined ? "DM Sans" : input.font;
  if (typeof font !== "string" || !["DM Sans", "Playfair Display", "Manrope", "Lora", "Space Grotesk"].includes(font)) {
    throw Object.assign(new Error("Choose a supported font."), { status: 400 });
  }
  const customFunctionality = input.customFunctionality === undefined ? false : input.customFunctionality;
  if (typeof customFunctionality !== "boolean") {
    throw Object.assign(new Error("Custom functionality must be selected as yes or no."), { status: 400 });
  }
  const links = Array.isArray(input.inspirationLinks)
    ? input.inspirationLinks.map((item) => String(item).trim()).filter((item) => item && /^https?:\/\//i.test(item)).slice(0, 5)
    : [];
  const cleanText = (value, max) => String(value || "").trim().slice(0, max);
  const specs = {
    businessName: cleanText(input.businessName, 120),
    industry: cleanText(input.industry, 100),
    description: cleanText(input.description, 1000),
    currentWebsite: cleanText(input.currentWebsite, 300),
    style,
    color,
    theme,
    font,
    features,
    additionalPages: pages,
    customFunctionality,
    inspirationLinks: links,
    vision: cleanText(input.vision, 2000),
    logo: input.logo ? input.logo : null,
    images: Array.isArray(input.images) && input.images.length <= 4 && input.images.every(validUpload) ? input.images : []
  };
  if (requireBusinessDetails && (!specs.businessName || !specs.industry || specs.description.length < 20)) {
    throw Object.assign(new Error("Add your business name, industry, and a business description of at least 20 characters."), { status: 400 });
  }
  if (hasInvalidLogo || hasInvalidImages) {
    throw Object.assign(new Error("Uploads must be PNG, JPG, WebP, or SVG images under 3 MB each."), { status: 400 });
  }
  return specs;
}

function calculateQuote(specs) {
  const requestedPages = specs.features.filter((feature) => ["Homepage", "About Us page", "Contact page", "Services page", "Pricing page"].includes(feature)).length + specs.additionalPages;
  const paidFeatures = specs.features.filter((feature) => pricing.features[feature] > 0);
  const functionalityCount = specs.features.filter((feature) => pricing.functionalityFeatures.includes(feature)).length;
  const tier = Object.values(pricing.tiers).find((candidate) =>
    requestedPages <= candidate.pages && functionalityCount <= candidate.maxFunctionalFeatures
  ) || Object.values(pricing.tiers).at(-1);
  const extraPages = Math.max(0, requestedPages - tier.pages);
  const pageCost = extraPages * pricing.additionalPage;
  const complexityCost = pricing.complexity[specs.style] || 0;
  const customFunctionalityCost = specs.customFunctionality ? pricing.customFunctionality : 0;
  const lines = [
    { label: `${tier.label} website package (up to ${tier.pages} pages)`, amount: tier.price },
    ...(pageCost ? [{ label: `${extraPages} additional ${extraPages === 1 ? "page" : "pages"}`, amount: pageCost }] : []),
    ...paidFeatures.map((feature) => ({ label: feature, amount: pricing.features[feature] })),
    ...(customFunctionalityCost ? [{ label: "Custom functionality / integration", amount: customFunctionalityCost }] : []),
    ...(complexityCost ? [{ label: `${specs.style} design direction`, amount: complexityCost }] : [])
  ];
  return { total: lines.reduce((sum, line) => sum + line.amount, 0), lines, delivery: tier.delivery, tier: tier.label, scheduleNote };
}

function isAdmin(req) {
  const token = (req.headers.cookie || "").split(";").map((part) => part.trim()).find((part) => part.startsWith("studio_session="))?.slice("studio_session=".length);
  const expires = token && sessions.get(token);
  if (!expires || expires < Date.now()) {
    if (token) sessions.delete(token);
    return false;
  }
  return true;
}

function checkCredentials(username, password) {
  const expectedUser = process.env.ADMIN_USERNAME || "admin";
  const safeEqual = (left, right) => {
    const a = createHash("sha256").update(String(left)).digest();
    const b = createHash("sha256").update(String(right)).digest();
    return timingSafeEqual(a, b);
  };
  return safeEqual(username, expectedUser) && safeEqual(password, process.env.ADMIN_PASSWORD);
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
    scheduleNote,
    "Final price and scope must be confirmed before work begins."
  ].join("\n");
}

function emailText(project, specs, breakdown) {
  return [
    `Hello ${project.customer_name},`,
    "",
    `Thank you for sharing your vision for ${project.business_name}. Your project request has been received.`,
    `Estimated quote: $${project.quote.toLocaleString("en-US")} · ${breakdown.delivery} estimated delivery`,
    scheduleNote,
    "",
    `Business type: ${specs.industry}`,
    `Business description: ${specs.description}`,
    `Existing website: ${specs.currentWebsite || "Not provided"}`,
    `Style: ${specs.style} · ${specs.theme} theme · ${specs.font} font · ${specs.color}`,
    `Features: ${specs.features.join(", ")}`,
    `Additional pages: ${specs.additionalPages}`,
    `Custom functionality: ${specs.customFunctionality ? "Yes" : "No"}`,
    `Inspiration: ${specs.inspirationLinks.join(", ") || "Not provided"}`,
    `Logo: ${specs.logo?.name || "Not provided"}`,
    `Inspiration images: ${specs.images.map((image) => image.name).join(", ") || "Not provided"}`,
    `Design notes: ${specs.vision || "Not provided"}`,
    "",
    "Estimate breakdown:",
    ...breakdown.lines.map((line) => `  ${line.label}: $${line.amount.toLocaleString("en-US")}`),
    "",
    "This estimate is not a final offer. We will confirm the final scope and price with you before any work begins.",
    "— Crafted Studio"
  ].join("\n");
}

async function sendNotifications(project, specs, breakdown) {
  if (!mailer) return { configured: false, customerSent: false, ownerSent: false };
  const quoteText = emailText(project, specs, breakdown);
  const projectSummary = formatProjectSummary(project, specs, breakdown);
  const results = await Promise.allSettled([
    mailer.sendMail({ from: process.env.EMAIL_FROM, to: project.customer_email, subject: `Your website project request — ${project.business_name.replace(/[\r\n]/g, " ").slice(0, 120)}`, text: quoteText }),
    mailer.sendMail({
      from: process.env.EMAIL_FROM,
      to: process.env.OWNER_EMAIL,
      replyTo: project.customer_email,
      subject: `New project request: ${project.business_name.replace(/[\r\n]/g, " ").slice(0, 100)}`,
      text: projectSummary,
      html: `<pre style="font:14px/1.6 sans-serif;white-space:pre-wrap">${escapeHtml(projectSummary)}</pre>`
    })
  ]);
  results.forEach((result) => {
    if (result.status === "rejected") console.error("Project notification email failed:", result.reason.message);
  });
  return {
    configured: true,
    customerSent: results[0].status === "fulfilled",
    ownerSent: results[1].status === "fulfilled"
  };
}

async function route(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  if (req.method === "GET" && url.pathname === "/api/pricing") return respond(res, 200, pricing);
  if (req.method === "POST" && url.pathname === "/api/quote") {
    try {
      const body = await readBody(req);
      const specs = normalizeSelections(body, { requireBusinessDetails: false });
      return respond(res, 200, calculateQuote(specs));
    } catch (error) {
      return respond(res, error.status || 400, { error: error.message });
    }
  }
  if (req.method === "POST" && url.pathname === "/api/projects") {
    try {
      const body = await readBody(req);
      const specs = normalizeSelections(body.selections);
      const name = String(body.name || "").trim().slice(0, 120);
      const email = String(body.email || "").trim().slice(0, 254);
      const phone = String(body.phone || "").trim().slice(0, 50);
      const businessName = String(body.businessName || "").trim().slice(0, 120);
      const notes = String(body.notes || "").trim().slice(0, 2000);
      if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !businessName || body.agreed !== true) {
        return respond(res, 400, { error: "Enter your name, a valid business email, your business name, and confirm the estimate terms." });
      }
      const quote = calculateQuote(specs);
      const result = db.prepare(`INSERT INTO projects
        (created_at, customer_name, customer_email, phone, business_name, notes, quote, quote_breakdown, specifications)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(new Date().toISOString(), name, email, phone, businessName, notes, quote.total, JSON.stringify(quote), JSON.stringify(specs));
      const project = { id: Number(result.lastInsertRowid), customer_name: name, customer_email: email, business_name: businessName, quote: quote.total };
      const notifications = await sendNotifications(project, specs, quote);
      return respond(res, 201, { id: project.id, notifications, scheduleNote, message: "Your project request is safely saved." });
    } catch (error) {
      console.error("Project submission failed:", error.message);
      return respond(res, error.status || 500, { error: error.status ? error.message : "Your request could not be saved. Please try again." });
    }
  }
  if (req.method === "POST" && url.pathname === "/api/admin/login") {
    if (!adminEnabled) return respond(res, 503, { error: "Owner sign-in is disabled. Set a unique ADMIN_PASSWORD with at least 12 characters to enable the dashboard." });
    const ip = req.socket.remoteAddress || "unknown";
    const attempt = loginAttempts.get(ip) || { count: 0, until: 0 };
    if (attempt.until > Date.now()) return respond(res, 429, { error: "Too many attempts. Please wait a few minutes." });
    try {
      const body = await readBody(req, 2048);
      if (!checkCredentials(body.username, body.password)) {
        attempt.count += 1;
        if (attempt.count >= 5) { attempt.count = 0; attempt.until = Date.now() + 5 * 60 * 1000; }
        loginAttempts.set(ip, attempt);
        return respond(res, 401, { error: "Those sign-in details don’t match." });
      }
      loginAttempts.delete(ip);
      const token = randomBytes(32).toString("hex");
      sessions.set(token, Date.now() + 8 * 60 * 60 * 1000);
      return respond(res, 200, { ok: true }, { "Set-Cookie": `studio_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${process.env.NODE_ENV === "production" ? "; Secure" : ""}` });
    } catch (error) {
      return respond(res, error.status || 400, { error: error.message });
    }
  }
  if (req.method === "GET" && url.pathname === "/api/admin/session") return respond(res, 200, { authenticated: isAdmin(req) });
  if (req.method === "POST" && url.pathname === "/api/admin/logout") {
    const token = (req.headers.cookie || "").split(";").map((part) => part.trim()).find((part) => part.startsWith("studio_session="))?.slice("studio_session=".length);
    if (token) sessions.delete(token);
    return respond(res, 200, { ok: true }, { "Set-Cookie": "studio_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0" });
  }
  if (url.pathname.startsWith("/api/admin/")) {
    if (!isAdmin(req)) return respond(res, 401, { error: "Please sign in again." });
    if (req.method === "GET" && url.pathname === "/api/admin/projects") {
      const rows = db.prepare("SELECT id, created_at, status, customer_name, customer_email, phone, business_name, quote FROM projects ORDER BY id DESC").all();
      return respond(res, 200, rows);
    }
    const projectMatch = url.pathname.match(/^\/api\/admin\/projects\/(\d+)$/);
    if (projectMatch && req.method === "GET") {
      const project = db.prepare("SELECT * FROM projects WHERE id = ?").get(Number(projectMatch[1]));
      if (!project) return respond(res, 404, { error: "Project not found." });
      const quoteBreakdown = JSON.parse(project.quote_breakdown);
      const specifications = JSON.parse(project.specifications);
      return respond(res, 200, {
        ...project,
        quote_breakdown: quoteBreakdown,
        specifications,
        project_summary: formatProjectSummary(project, specifications, quoteBreakdown)
      });
    }
    const statusMatch = url.pathname.match(/^\/api\/admin\/projects\/(\d+)\/status$/);
    if (statusMatch && req.method === "PATCH") {
      try {
        const body = await readBody(req, 2048);
        if (!statuses.includes(body.status)) return respond(res, 400, { error: "Choose a valid project status." });
        const result = db.prepare("UPDATE projects SET status = ? WHERE id = ?").run(body.status, Number(statusMatch[1]));
        if (!result.changes) return respond(res, 404, { error: "Project not found." });
        return respond(res, 200, { ok: true });
      } catch (error) {
        return respond(res, error.status || 400, { error: error.message });
      }
    }
    return respond(res, 404, { error: "Admin endpoint not found." });
  }
  if (req.method !== "GET" && req.method !== "HEAD") return respond(res, 405, { error: "Method not allowed." });
  const pathname = url.pathname === "/" ? "/index.html" : url.pathname === "/admin" ? "/admin.html" : url.pathname;
  const file = normalize(join(publicDir, pathname));
  if (!file.startsWith(publicDir) || !existsSync(file)) return respond(res, 404, { error: "Page not found." });
  res.writeHead(200, { "Content-Type": mimeTypes[extname(file)] || "application/octet-stream", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "strict-origin-when-cross-origin" });
  if (req.method === "HEAD") return res.end();
  createReadStream(file).pipe(res);
}

const server = createServer((req, res) => {
  route(req, res).catch((error) => {
    console.error("Request failed:", error.message);
    if (!res.headersSent) respond(res, 500, { error: "Something went wrong. Please try again." });
    else res.destroy();
  });
});

server.listen(port, () => {
  console.log(`Crafted Studio is running at http://localhost:${port}`);
  if (!adminEnabled) console.warn("Owner dashboard sign-in is disabled until a unique ADMIN_PASSWORD of at least 12 characters is configured.");
  if (!mailer) console.warn("Email is disabled. Configure SMTP_HOST, OWNER_EMAIL, and EMAIL_FROM to enable notifications.");
});
