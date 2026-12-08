const $ = (selector) => document.querySelector(selector);
const statuses = ["New Request", "Reviewing", "Quote Sent", "Approved", "In Progress", "Completed", "Declined"];
let selectedProject = null;
let refreshTimer = null;
let loadingProjects = false;

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function money(value) {
  return `$${Number(value).toLocaleString("en-US")}`;
}

async function api(url, options = {}) {
  const response = await fetch(url, { ...options, headers: { "Content-Type": "application/json", ...(options.headers || {}) } });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "Something went wrong.");
  return body;
}

function showLogin(message = "") {
  if (refreshTimer) {
    window.clearInterval(refreshTimer);
    refreshTimer = null;
  }
  $("#login-view").hidden = false;
  $("#dashboard-view").hidden = true;
  $("#logout-button").hidden = true;
  $("#login-message").textContent = message;
}

function showDashboard() {
  $("#login-view").hidden = true;
  $("#dashboard-view").hidden = false;
  $("#logout-button").hidden = false;
  loadProjects();
  if (refreshTimer) window.clearInterval(refreshTimer);
  refreshTimer = window.setInterval(() => {
    if (!document.hidden && !$("#dashboard-view").hidden) loadProjects({ preserveDetail: true });
  }, 10000);
}

function statusPill(status) {
  return `<span class="status-pill">${escapeHTML(status)}</span>`;
}

async function loadProjects({ preserveDetail = false } = {}) {
  if (loadingProjects) return;
  loadingProjects = true;
  const list = $("#project-list-items");
  if (!preserveDetail) list.innerHTML = `<div class="empty-list">Loading projects…</div>`;
  try {
    const projects = await api("/api/admin/projects");
    $("#request-count").textContent = `${projects.length} ${projects.length === 1 ? "PROJECT" : "PROJECTS"}`;
    if (!projects.length) {
      selectedProject = null;
      list.innerHTML = `<div class="empty-list">No requests yet. Good things are on the way.</div>`;
      $("#project-detail").innerHTML = `<div class="empty-detail"><span>✳</span><h2>Good things start here.</h2><p>Your first project request will appear here.</p></div>`;
      return;
    }
    list.innerHTML = projects.map((project) => `<article class="project-list-item ${selectedProject === project.id ? "selected" : ""}" data-project="${project.id}">
      <h3>${escapeHTML(project.business_name)}</h3><p>${escapeHTML(project.customer_name)} · ${escapeHTML(project.customer_email)}</p>
      <div><span>${new Date(project.created_at).toLocaleDateString()}</span><span>${money(project.quote)}</span></div><div style="margin-top:8px">${statusPill(project.status)}</div></article>`).join("");
    list.querySelectorAll("[data-project]").forEach((item) => item.addEventListener("click", () => openProject(Number(item.dataset.project))));
    if (selectedProject && projects.some((project) => project.id === selectedProject)) {
      if (!preserveDetail) await openProject(selectedProject);
    } else await openProject(projects[0].id);
  } catch (error) {
    list.innerHTML = `<div class="empty-list admin-error">${escapeHTML(error.message)}</div>`;
    if (error.message.includes("sign in")) showLogin(error.message);
  } finally {
    loadingProjects = false;
  }
}

function detailField(label, value) {
  return `<div class="detail-field"><small>${escapeHTML(label)}</small><span>${escapeHTML(value || "Not provided")}</span></div>`;
}

async function openProject(id) {
  selectedProject = id;
  const project = await api(`/api/admin/projects/${id}`);
  const specs = project.specifications;
  const breakdown = project.quote_breakdown;
  const links = specs.inspirationLinks || [];
  const images = [...(specs.logo ? [specs.logo] : []), ...(specs.images || [])];
  $("#project-detail").innerHTML = `<div class="detail-heading"><div><div class="eyebrow"><span class="eyebrow-line"></span> PROJECT #${project.id} · ${new Date(project.created_at).toLocaleString()}</div><h2>${escapeHTML(project.business_name)}</h2><p>${escapeHTML(project.customer_name)} · ${escapeHTML(project.customer_email)}</p></div>
    <select id="status-select" aria-label="Project status">${statuses.map((status) => `<option ${status === project.status ? "selected" : ""}>${escapeHTML(status)}</option>`).join("")}</select></div>
    <section class="project-brief"><div class="project-brief-heading"><h3>COMPLETE PROJECT SUMMARY</h3><button type="button" class="copy-summary-button" id="copy-summary">Copy summary</button></div><p>Everything the customer requested, together in one shareable brief.</p><textarea id="project-summary" class="project-summary-text" readonly aria-label="Complete project summary"></textarea><div id="copy-summary-status" class="copy-summary-status" role="status"></div></section>
    <section class="detail-section"><h3>CONTACT DETAILS</h3><div class="detail-grid">${detailField("Customer", project.customer_name)}${detailField("Business email", project.customer_email)}${detailField("Phone", project.phone)}${detailField("Business", project.business_name)}${detailField("Business type", specs.industry)}${detailField("Existing website", specs.currentWebsite)}</div></section>
    <section class="detail-section"><h3>THE WEBSITE THEY HAVE IN MIND</h3><div class="detail-grid">${detailField("Design style", specs.style)}${detailField("Theme", specs.theme)}${detailField("Color", specs.color)}${detailField("Font", specs.font)}${detailField("Additional pages", specs.additionalPages)}${detailField("Custom functionality", specs.customFunctionality ? "Requested" : "No")}${detailField("Description", specs.description)}</div></section>
    <section class="detail-section"><h3>SELECTED FEATURES</h3><div class="detail-tags">${specs.features.map((feature) => `<span>${escapeHTML(feature)}</span>`).join("")}</div></section>
    ${links.length ? `<section class="detail-section"><h3>INSPIRATION LINKS</h3><div class="detail-links">${links.map((link) => `<a href="${escapeHTML(link)}" target="_blank" rel="noopener noreferrer">${escapeHTML(link)} ↗</a>`).join("")}</div></section>` : ""}
    ${images.length ? `<section class="detail-section"><h3>UPLOADED IMAGES</h3><div class="detail-media">${images.map((image) => `<img src="${escapeHTML(image.url || image.data)}" alt="${escapeHTML(image.name || "Customer upload")}">`).join("")}</div></section>` : ""}
    <section class="detail-section"><h3>ESTIMATED PROJECT QUOTE</h3>${breakdown.lines.map((line) => `<div class="detail-cost"><span>${escapeHTML(line.label)}</span><b>${money(line.amount)}</b></div>`).join("")}<div class="detail-cost detail-total"><span>Estimated total · ${escapeHTML(breakdown.delivery)}</span><b>${money(project.quote)}</b></div></section>
    <section class="detail-section"><h3>WHAT THEY’RE PICTURING</h3><p class="detail-notes">${escapeHTML(specs.vision || "No additional design notes provided.")}</p></section>
    <section class="detail-section"><h3>ADDITIONAL NOTES</h3><p class="detail-notes">${escapeHTML(project.notes || "No additional notes provided.")}</p></section>`;
  $("#project-summary").value = project.project_summary;
  $("#copy-summary").addEventListener("click", async () => {
    const summary = $("#project-summary");
    const status = $("#copy-summary-status");
    try {
      await navigator.clipboard.writeText(project.project_summary);
      status.textContent = "Project summary copied.";
    } catch {
      summary.focus();
      summary.select();
      status.textContent = "Summary selected. Copy it with Ctrl+C (or Command+C).";
    }
  });
  $("#status-select").addEventListener("change", async (event) => {
    const select = event.currentTarget;
    const status = select.value;
    select.disabled = true;
    try { await api(`/api/admin/projects/${id}/status`, { method: "PATCH", body: JSON.stringify({ status }) }); await loadProjects(); }
    catch (error) { window.alert(error.message); select.disabled = false; }
  });
  $("#project-list-items").querySelectorAll("[data-project]").forEach((item) => item.classList.toggle("selected", Number(item.dataset.project) === id));
}

$("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const formElement = event.currentTarget;
  const form = new FormData(formElement);
  try {
    await api("/api/admin/login", { method: "POST", body: JSON.stringify({ username: form.get("username"), password: form.get("password") }) });
    formElement.reset();
    showDashboard();
  } catch (error) { $("#login-message").textContent = error.message; }
});
$("#logout-button").addEventListener("click", async () => {
  try { await api("/api/admin/logout", { method: "POST", body: "{}" }); showLogin(); }
  catch (error) { $("#login-message").textContent = error.message; }
});
$("#refresh-button").addEventListener("click", loadProjects);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !$("#dashboard-view").hidden) loadProjects({ preserveDetail: true });
});
api("/api/admin/session").then((session) => session.authenticated ? showDashboard() : showLogin()).catch(() => showLogin());
