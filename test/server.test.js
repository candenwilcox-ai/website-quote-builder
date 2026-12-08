import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";

const root = fileURLToPath(new URL("..", import.meta.url));
const temporaryDirectory = await mkdtemp(join(tmpdir(), "crafted-studio-test-"));
const databasePath = join(temporaryDirectory, "projects.sqlite");
let child;
let origin;
let output = "";

async function freePort() {
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise((resolve, reject) => probe.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function startServer({ adminEnabled = true } = {}) {
  const port = await freePort();
  origin = `http://127.0.0.1:${port}`;
  const env = {
    ...process.env,
    PORT: String(port),
    DATABASE_PATH: databasePath,
    SMTP_HOST: "",
    OWNER_EMAIL: "",
    EMAIL_FROM: ""
  };
  if (adminEnabled) {
    env.ADMIN_USERNAME = "studio-owner";
    env.ADMIN_PASSWORD = "integration-test-password-2026";
  } else {
    env.ADMIN_USERNAME = "";
    env.ADMIN_PASSWORD = "";
  }
  child = spawn(process.execPath, [join(root, "server.js")], {
    cwd: root,
    env,
    stdio: ["ignore", "pipe", "pipe"]
  });
  child.stdout.on("data", (chunk) => { output += chunk.toString(); });
  child.stderr.on("data", (chunk) => { output += chunk.toString(); });
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Server exited during startup:\n${output}`);
    try {
      const response = await fetch(`${origin}/api/pricing`);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Server did not start:\n${output}`);
}

async function stopServer() {
  if (!child || child.exitCode !== null) return;
  const exited = once(child, "exit");
  child.kill();
  await exited;
}

test("customers can request an estimate and owners can manage persisted submissions", async (t) => {
  t.after(async () => {
    await stopServer();
    await rm(temporaryDirectory, { recursive: true, force: true });
  });

  await startServer();
  assert.equal((await fetch(`${origin}/`)).status, 200);
  assert.equal((await fetch(`${origin}/admin`)).status, 200);

  const quickEstimate = await fetch(`${origin}/api/quote`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ style: "Minimalist", features: ["Homepage"], additionalPages: 0 })
  });
  const quickEstimateQuote = await quickEstimate.json();
  assert.equal(quickEstimate.status, 200);
  assert.equal(quickEstimateQuote.total, 300);
  assert.equal(quickEstimateQuote.tier, "Basic");

  const selections = {
    businessName: "Integration Bakery",
    industry: "Bakery",
    description: "Small-batch neighborhood bread.",
    style: "Creative",
    color: "#4058d6",
    theme: "light",
    font: "DM Sans",
    features: ["Homepage", "Contact page", "SEO optimization"],
    additionalPages: 1,
    inspirationLinks: [],
    vision: "Warm, welcoming, and easy to browse."
  };
  const quoteResponse = await fetch(`${origin}/api/quote`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(selections)
  });
  const quote = await quoteResponse.json();
  assert.equal(quoteResponse.status, 200);
  assert.equal(quote.total, 500);
  assert.match(quote.scheduleNote, /rough estimates, not guaranteed start or completion dates/i);
  assert.match(quote.scheduleNote, /current workload/i);
  assert.deepEqual(quote.lines.map((line) => line.amount), [300, 100, 100]);

  const pricingResponse = await fetch(`${origin}/api/pricing`);
  const pricing = await pricingResponse.json();
  const getQuote = async (overrides) => {
    const response = await fetch(`${origin}/api/quote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...selections, ...overrides })
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  const pageOptions = ["Homepage", "About Us page", "Contact page", "Services page", "Pricing page"];
  const pageBoundaries = [
    { count: 3, tier: "basic" },
    { count: 4, tier: "standard" },
    { count: 5, tier: "standard" },
    { count: 6, tier: "professional" },
    { count: 8, tier: "professional" },
    { count: 9, tier: "advanced" },
    { count: 13, tier: "advanced" }
  ];
  for (const { count, tier } of pageBoundaries) {
    const quote = await getQuote({
      style: "Traditional",
      features: pageOptions.slice(0, Math.min(count, pageOptions.length)),
      additionalPages: Math.max(0, count - pageOptions.length)
    });
    const packageDetails = pricing.tiers[tier];
    const overage = Math.max(0, count - packageDetails.pages) * pricing.additionalPage;
    assert.equal(quote.tier, packageDetails.label, `${count} pages should use ${tier}`);
    assert.equal(quote.total, packageDetails.price + overage, `${count}-page estimate should include only pages beyond the package`);
    assert.equal(quote.delivery, packageDetails.delivery);
    assert.equal(quote.lines[0].label, `${packageDetails.label} website package (up to ${packageDetails.pages} pages)`);
    assert.equal(quote.total, quote.lines.reduce((sum, line) => sum + line.amount, 0));
  }

  for (const [feature, price] of Object.entries(pricing.features)) {
    const functionality = pricing.functionalityFeatures.includes(feature);
    const quote = await getQuote({
      style: "Minimalist",
      features: ["Homepage", feature],
      additionalPages: 0
    });
    const expectedPackage = functionality ? pricing.tiers.standard : pricing.tiers.basic;
    assert.equal(quote.total, expectedPackage.price + price, `${feature} should add its configured cost exactly once`);
    assert.equal(quote.lines.some((line) => line.label === feature), price > 0, `${feature} should show only if it has an additional price`);
    assert.equal(quote.total, quote.lines.reduce((sum, line) => sum + line.amount, 0));
  }

  for (const [style, price] of Object.entries(pricing.complexity)) {
    const quote = await getQuote({ style, features: ["Homepage"], additionalPages: 0 });
    assert.equal(quote.total, pricing.tiers.basic.price + price, `${style} design cost should match pricing configuration`);
    assert.equal(quote.total, quote.lines.reduce((sum, line) => sum + line.amount, 0));
  }

  const complexFunctionalityQuote = await getQuote({
    style: "Minimalist",
    features: ["Homepage", "Online booking", "Blog"],
    customFunctionality: true,
    additionalPages: 0
  });
  assert.equal(complexFunctionalityQuote.tier, "Professional");
  assert.equal(complexFunctionalityQuote.total, pricing.tiers.professional.price + pricing.features["Online booking"] + pricing.features.Blog + pricing.customFunctionality);

  const manySimpleFeatures = ["Homepage", "About Us page", "Contact page", "Services page", "Pricing page", "Customer testimonials", "Photo gallery", "FAQ section", "Google Maps integration", "Contact forms", "SEO optimization", "Mobile optimization", "Custom animations"];
  const simpleFeatureQuote = await getQuote({ style: "Minimalist", features: manySimpleFeatures, additionalPages: 0 });
  const simpleFeatureCosts = manySimpleFeatures.reduce((sum, feature) => sum + pricing.features[feature], 0);
  assert.equal(simpleFeatureQuote.tier, "Standard");
  assert.equal(simpleFeatureQuote.total, pricing.tiers.standard.price + simpleFeatureCosts);

  const customQuoteResponse = await fetch(`${origin}/api/quote`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...selections, customFunctionality: true })
  });
  const customQuote = await customQuoteResponse.json();
  assert.equal(customQuote.total, 700);
  assert.equal(customQuote.lines[2].label, "Custom functionality / integration");

  const invalidQuote = await fetch(`${origin}/api/quote`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...selections, features: ["Arbitrary feature"] })
  });
  assert.equal(invalidQuote.status, 400);
  const invalidPageQuote = await fetch(`${origin}/api/quote`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...selections, additionalPages: 21 })
  });
  assert.equal(invalidPageQuote.status, 400);
  for (const invalidSelection of [
    { style: "__proto__" },
    { color: "red" },
    { theme: "sepia" },
    { font: "Comic Sans" },
    { additionalPages: "2" },
    { customFunctionality: "yes" },
    { features: ["Homepage", "__proto__"] },
    { features: ["Contact page"] }
  ]) {
    const response = await fetch(`${origin}/api/quote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...selections, ...invalidSelection })
    });
    assert.equal(response.status, 400, `invalid quote input should be rejected: ${JSON.stringify(invalidSelection)}`);
  }

  const unconfirmedProject = await fetch(`${origin}/api/projects`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Taylor Customer", email: "taylor@example.com", businessName: "Integration Bakery", agreed: false, selections })
  });
  assert.equal(unconfirmedProject.status, 400);

  for (const description of ["", "Bakery"]) {
    const invalidDescription = await fetch(`${origin}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Taylor Customer",
        email: "taylor@example.com",
        businessName: "Integration Bakery",
        agreed: true,
        selections: { ...selections, description }
      })
    });
    assert.equal(invalidDescription.status, 400);
  }

  for (const contact of [
    { name: "", email: "taylor@example.com" },
    { name: "Taylor Customer", email: "" },
    { name: "Taylor Customer", email: "not-an-email" }
  ]) {
    const invalidContact = await fetch(`${origin}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...contact,
        businessName: "Integration Bakery",
        agreed: true,
        selections
      })
    });
    assert.equal(invalidContact.status, 400);
  }

  const projectResponse = await fetch(`${origin}/api/projects`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Taylor Customer",
      email: "taylor@example.com",
      phone: "555-0101",
      businessName: "Integration Bakery",
      notes: "Please reach out by email.",
      agreed: true,
      quote: 1,
      selections
    })
  });
  const project = await projectResponse.json();
  assert.equal(projectResponse.status, 201);
  assert.equal(project.notifications.configured, false);
  assert.match(project.scheduleNote, /may take longer/i);

  const wrongLogin = await fetch(`${origin}/api/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "studio-owner", password: "wrong-password" })
  });
  assert.equal(wrongLogin.status, 401);

  const loginResponse = await fetch(`${origin}/api/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "studio-owner", password: "integration-test-password-2026" })
  });
  assert.equal(loginResponse.status, 200);
  const cookie = loginResponse.headers.get("set-cookie").split(";")[0];

  const listResponse = await fetch(`${origin}/api/admin/projects`, { headers: { Cookie: cookie } });
  const projects = await listResponse.json();
  assert.equal(projects.length, 1);
  assert.equal(projects[0].quote, 500);
  assert.equal(projects[0].business_name, "Integration Bakery");

  const updateResponse = await fetch(`${origin}/api/admin/projects/${project.id}/status`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ status: "Reviewing" })
  });
  assert.equal(updateResponse.status, 200);
  const detail = await fetch(`${origin}/api/admin/projects/${project.id}`, { headers: { Cookie: cookie } });
  const saved = await detail.json();
  assert.equal(saved.status, "Reviewing");
  assert.equal(saved.specifications.vision, selections.vision);
  assert.equal(saved.quote_breakdown.total, 500);
  assert.match(saved.project_summary, /PROJECT REQUEST #\d+ — Integration Bakery/);
  assert.match(saved.project_summary, /Selected pages and features: Homepage, Contact page, SEO optimization/);
  assert.match(saved.project_summary, /Estimated total: \$500/);
  assert.match(saved.project_summary, /Name: Taylor Customer/);

  await stopServer();
  await startServer();
  const loginAgain = await fetch(`${origin}/api/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "studio-owner", password: "integration-test-password-2026" })
  });
  const newCookie = loginAgain.headers.get("set-cookie").split(";")[0];
  const afterRestart = await fetch(`${origin}/api/admin/projects`, { headers: { Cookie: newCookie } });
  assert.equal((await afterRestart.json()).length, 1);

  await stopServer();
  await startServer({ adminEnabled: false });
  const publicQuote = await fetch(`${origin}/api/quote`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ style: "Minimalist", features: ["Homepage"], additionalPages: 0 })
  });
  assert.equal(publicQuote.status, 200);
  assert.equal((await publicQuote.json()).total, 300);
  const disabledAdminLogin = await fetch(`${origin}/api/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "admin", password: "not-configured" })
  });
  assert.equal(disabledAdminLogin.status, 503);
});
