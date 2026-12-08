const $ = (selector) => document.querySelector(selector);
const featureGroups = [
  ["Pages", ["Homepage", "About Us page", "Contact page", "Services page", "Pricing page"]],
  ["Connect & grow", ["Online booking", "Customer testimonials", "Photo gallery", "FAQ section", "Google Maps integration", "Contact forms", "Blog"]],
  ["More possibilities", ["Online store", "Customer login", "Custom animations", "Mobile optimization", "SEO optimization"]]
];
const styles = ["Modern", "Minimalist", "Luxury", "Professional", "Creative", "Bold", "Traditional"];
const styleIcons = { Modern: "◒", Minimalist: "◯", Luxury: "✧", Professional: "⌂", Creative: "✳", Bold: "◈", Traditional: "❋" };
const minimumBusinessDescriptionLength = 20;
const state = {
  step: 0,
  style: "Modern",
  color: "#4058d6",
  theme: "light",
  font: "DM Sans",
  features: new Set(["Homepage", "About Us page", "Contact page", "Services page", "Mobile optimization"]),
  additionalPages: 0,
  logo: null,
  images: []
};
let quoteRequestId = 0;
let liveQuoteRequestId = 0;
let liveQuoteTimer;

$("#year").textContent = new Date().getFullYear();
const businessDescription = $("#builder-form").elements.description;
businessDescription.minLength = minimumBusinessDescriptionLength;
businessDescription.placeholder = "Describe what your business does, who you serve, and what makes it unique (20 characters minimum).";

function renderStepper() {
  $("#step-current").textContent = String(state.step + 1);
  $("#step-label").textContent = ["Your business", "Your style", "Your features", "The details", "Your estimate"][state.step];
  $("#progress-fill").style.width = `${(state.step + 1) * 20}%`;
  $("#stepper").innerHTML = Array.from({ length: 5 }, (_, i) => `<span class="${i <= state.step ? "active" : ""}"></span>`).join("");
  document.querySelectorAll(".step-panel").forEach((panel) => panel.classList.toggle("active", Number(panel.dataset.step) === state.step));
  $("#back-button").disabled = state.step === 0;
  $("#next-button").textContent = state.step === 3 ? "See my estimate　→" : "Continue　→";
  $("#wizard-actions").hidden = state.step === 4;
  if (state.step === 4) refreshQuote();
  else {
    quoteRequestId += 1;
    $("#accept-quote").disabled = true;
  }
}

function renderStyleOptions() {
  $("#style-options").innerHTML = styles.map((style) =>
    `<button type="button" class="style-choice ${style === state.style ? "selected" : ""}" data-style="${style}"><span>${styleIcons[style]}</span>${style}</button>`
  ).join("");
}

function renderFeatureOptions() {
  $("#feature-options").innerHTML = featureGroups.map(([group, features]) =>
    `<div class="feature-group"><div class="eyebrow">${group}</div>${features.map((feature) =>
      `<label class="feature-option"><input type="checkbox" value="${feature}" ${state.features.has(feature) ? "checked" : ""} ${feature === "Homepage" ? "disabled" : ""}><span>${feature}${feature === "Homepage" ? " (required)" : ""}</span></label>`
    ).join("")}</div>`
  ).join("");
}

function updatePreview() {
  const business = $("#builder-form").elements.businessName.value.trim();
  const industry = $("#builder-form").elements.industry.value.trim();
  const description = $("#builder-form").elements.description.value.trim();
  const title = business ? `Welcome to ${business}.` : "Your next chapter starts here.";
  $("#preview-brand").textContent = business || "Your Brand";
  $("#preview-url").textContent = business ? `${business.toLowerCase().replace(/[^a-z0-9]+/g, "") || "yourbusiness"}.com` : "yourbusiness.com";
  $("#preview-title").innerHTML = `${escapeHTML(title).replace(/\.$/, "")}<br><i>${escapeHTML(industry ? `Made for ${industry}.` : "made for you.")}</i>`;
  $("#preview-desc").textContent = description || "A thoughtful online home for your one-of-a-kind business.";
  $("#preview-kicker").textContent = industry ? `A FRESH LOOK FOR ${industry.toUpperCase()}` : "MADE WITH INTENTION";
  const page = $("#preview-page");
  page.dataset.style = state.style.toLowerCase();
  page.dataset.theme = state.theme;
  page.style.background = state.theme === "dark" ? "#242b26" : "#e8eddf";
  page.style.color = state.theme === "dark" ? "#f7f5ee" : "#30352f";
  page.style.fontFamily = `"${state.font}", sans-serif`;
  page.style.setProperty("--preview-accent", state.color);
  page.querySelector(".preview-cta").style.background = state.color;
  const pageNames = [...state.features]
    .filter((feature) => ["About Us page", "Services page", "Pricing page", "Contact page"].includes(feature))
    .map((feature) => feature.replace(" page", ""));
  const featureNames = pageNames.length ? pageNames : [...state.features]
    .filter((feature) => ["Online booking", "Blog", "Photo gallery", "Online store"].includes(feature))
    .map((feature) => feature.replace("Online ", ""));
  const nav = page.querySelector(".preview-nav span");
  nav.textContent = featureNames.length ? featureNames.slice(0, 3).join("　 ").toUpperCase() : "ABOUT　 SERVICES　 CONTACT";
  if (state.logo) $("#preview-brand").innerHTML = `<img src="${state.logo.data}" alt="" style="max-width:78px;max-height:20px;object-fit:contain;vertical-align:middle">`;
  else $("#preview-brand").textContent = business || "Your Brand";
  if (state.images[0]) {
    page.querySelector(".preview-art").style.backgroundImage = `linear-gradient(0deg,#17211a20,#17211a20),url("${state.images[0].data}")`;
    page.querySelector(".preview-art").style.backgroundSize = "cover";
    page.querySelector(".preview-art").style.backgroundPosition = "center";
    page.querySelector(".preview-art").querySelectorAll("div").forEach((el) => { el.style.display = "none"; });
  } else {
    page.querySelector(".preview-art").style.backgroundImage = "";
    page.querySelector(".preview-art").querySelectorAll("div").forEach((el) => { el.style.display = ""; });
  }
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function selections() {
  return {
    businessName: $("#builder-form").elements.businessName.value.trim(),
    industry: $("#builder-form").elements.industry.value.trim(),
    description: $("#builder-form").elements.description.value.trim(),
    currentWebsite: $("#builder-form").elements.currentWebsite.value.trim(),
    style: state.style,
    color: state.color,
    theme: state.theme,
    font: state.font,
    features: [...state.features],
    additionalPages: state.additionalPages,
    customFunctionality: $("#custom-functionality").checked,
    inspirationLinks: $("#links-input").value.split(",").map((link) => link.trim()).filter(Boolean),
    vision: $("#vision-input").value.trim(),
    logo: state.logo,
    images: state.images
  };
}

function quoteSelections() {
  return {
    style: state.style,
    features: [...state.features],
    additionalPages: state.additionalPages,
    customFunctionality: $("#custom-functionality").checked
  };
}

function showMessage(element, message, success = false) {
  element.textContent = message;
  element.classList.toggle("success", success);
}

async function requestQuoteWithRetry(body) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let response;
    try {
      response = await fetch("/api/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        signal: AbortSignal.timeout(10000)
      });
    } catch (error) {
      lastError = error;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
      continue;
    }

    let result;
    try {
      result = await response.json();
    } catch {
      lastError = new Error("The quote service returned an unreadable response.");
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
      continue;
    }

    if (response.ok) {
      const validBreakdown = Array.isArray(result.lines)
        && result.lines.length > 0
        && result.lines.every((line) => typeof line.label === "string" && Number.isSafeInteger(line.amount) && line.amount >= 0)
        && result.lines.reduce((sum, line) => sum + line.amount, 0) === result.total;
      if (!Number.isSafeInteger(result.total) || result.total < 0 || !validBreakdown || typeof result.delivery !== "string") {
        lastError = new Error("The quote service returned incomplete pricing details.");
        if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
        continue;
      }
      return result;
    }

    lastError = new Error(result.error || "The quote could not be calculated from these selections.");
    if (response.status < 500 || attempt === 2) throw lastError;
    await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
  }
  throw lastError || new Error("The quote service did not respond.");
}

async function refreshQuote() {
  const requestId = ++quoteRequestId;
  const body = JSON.stringify(quoteSelections());
  $("#quote-total").textContent = "Calculating…";
  $("#quote-status").textContent = "";
  $("#quote-retry").hidden = true;
  $("#quote-lines").textContent = "";
  $("#schedule-note").textContent = "";
  $("#accept-quote").disabled = true;
  try {
    const quote = await requestQuoteWithRetry(body);
    if (requestId !== quoteRequestId) return;
    $("#quote-total").textContent = `$${quote.total.toLocaleString("en-US")}`;
    $("#quote-delivery").textContent = quote.delivery;
    $("#schedule-note").textContent = quote.scheduleNote || "";
    $("#quote-lines").innerHTML = quote.lines.map((line) => `<div class="quote-line"><span>${escapeHTML(line.label)}</span><b>$${line.amount.toLocaleString("en-US")}</b></div>`).join("");
    $("#accept-quote").disabled = false;
  } catch (error) {
    if (requestId !== quoteRequestId) return;
    $("#quote-total").textContent = "—";
    $("#quote-status").textContent = `We couldn't load your quote. ${error.message} Please try again.`;
    $("#quote-retry").hidden = false;
  }
}

function scheduleLiveQuote() {
  clearTimeout(liveQuoteTimer);
  liveQuoteTimer = setTimeout(refreshLiveQuote, 180);
}

async function refreshLiveQuote() {
  const requestId = ++liveQuoteRequestId;
  $("#live-estimate-total").textContent = "Updating…";
  $("#live-estimate-status").textContent = "Updating";
  $("#live-estimate-error").textContent = "";
  $("#live-estimate-lines").textContent = "";
  $("#live-estimate-retry").hidden = true;
  try {
    const quote = await requestQuoteWithRetry(JSON.stringify(quoteSelections()));
    if (requestId !== liveQuoteRequestId) return;
    $("#live-estimate-total").textContent = `$${quote.total.toLocaleString("en-US")}`;
    $("#live-estimate-lines").innerHTML = quote.lines.map((line) => `<div class="live-estimate-line"><span>${escapeHTML(line.label)}</span><b>$${line.amount.toLocaleString("en-US")}</b></div>`).join("");
    $("#live-estimate-status").textContent = "Up to date";
  } catch (error) {
    if (requestId !== liveQuoteRequestId) return;
    $("#live-estimate-total").textContent = "—";
    $("#live-estimate-status").textContent = "Needs another try";
    $("#live-estimate-error").textContent = `We couldn't update your estimate. ${error.message}`;
    $("#live-estimate-retry").hidden = false;
  }
}

function validateStep() {
  if (state.step !== 0) return true;
  const required = ["businessName", "industry", "description"];
  for (const name of required) {
    const field = $("#builder-form").elements[name];
    const value = field.value.trim();
    if (!value || (name === "description" && value.length < minimumBusinessDescriptionLength)) {
      field.focus();
      field.setCustomValidity(name === "description"
        ? `Please describe your business in at least ${minimumBusinessDescriptionLength} characters.`
        : "Please fill in this field.");
      field.reportValidity();
      field.setCustomValidity("");
      return false;
    }
  }
  return true;
}

async function fileAsData(file) {
  if (file.size > 3 * 1024 * 1024) throw new Error("Each image must be smaller than 3 MB.");
  if (!["image/png", "image/jpeg", "image/webp", "image/svg+xml"].includes(file.type)) throw new Error("Please use PNG, JPG, SVG, or WebP images.");
  return { name: file.name.slice(0, 120), type: file.type, data: await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("This image could not be read."));
    reader.readAsDataURL(file);
  }) };
}

renderStyleOptions();
renderFeatureOptions();
renderStepper();
updatePreview();
refreshLiveQuote();
fetch("/api/pricing")
  .then((response) => {
    if (!response.ok) throw new Error("Pricing information is unavailable.");
    return response.json();
  })
  .then((pricing) => {
    $("#custom-functionality-price").textContent = `— estimated +$${pricing.customFunctionality.toLocaleString("en-US")}`;
  })
  .catch((error) => { $("#custom-functionality-price").textContent = error.message; });

$("#style-options").addEventListener("click", (event) => {
  const choice = event.target.closest("[data-style]");
  if (!choice) return;
  state.style = choice.dataset.style;
  renderStyleOptions();
  updatePreview();
  scheduleLiveQuote();
});
$("#feature-options").addEventListener("change", (event) => {
  if (event.target.type !== "checkbox") return;
  if (event.target.checked) state.features.add(event.target.value);
  else state.features.delete(event.target.value);
  updatePreview();
  scheduleLiveQuote();
});
$("#builder-form").addEventListener("input", updatePreview);
$("#color-input").addEventListener("input", (event) => { state.color = event.target.value; updatePreview(); });
$("#theme-input").addEventListener("change", (event) => { state.theme = event.target.value; updatePreview(); });
$("#font-input").addEventListener("change", (event) => { state.font = event.target.value; updatePreview(); });
document.querySelectorAll("[data-pages]").forEach((button) => button.addEventListener("click", () => {
  state.additionalPages = Math.max(0, Math.min(20, state.additionalPages + Number(button.dataset.pages)));
  $("#pages-value").textContent = String(state.additionalPages);
  scheduleLiveQuote();
}));
$("#custom-functionality").addEventListener("change", scheduleLiveQuote);
$("#logo-upload").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    state.logo = await fileAsData(file);
    $("#upload-status").textContent = `Logo added: ${file.name}`;
    updatePreview();
  } catch (error) { $("#upload-status").textContent = error.message; }
});
$("#image-upload").addEventListener("change", async (event) => {
  const files = [...event.target.files];
  if (files.length > 4) { $("#upload-status").textContent = "Please choose up to 4 images."; event.target.value = ""; return; }
  try {
    state.images = await Promise.all(files.map(fileAsData));
    $("#upload-status").textContent = files.length ? `${files.length} inspiration ${files.length === 1 ? "image" : "images"} added.` : "";
    updatePreview();
  } catch (error) { $("#upload-status").textContent = error.message; }
});
$("#back-button").addEventListener("click", () => { if (state.step > 0) { state.step--; renderStepper(); } });
$("#next-button").addEventListener("click", () => {
  if (!validateStep()) return;
  if (state.step < 4) { state.step++; renderStepper(); }
});
$("#edit-selections").addEventListener("click", () => {
  state.step = 3;
  renderStepper();
});
$("#quote-retry").addEventListener("click", refreshQuote);
$("#live-estimate-retry").addEventListener("click", refreshLiveQuote);
$("#accept-quote").addEventListener("click", () => {
  $("#contact-form").hidden = false;
  $("#customer-business").value = $("#builder-form").elements.businessName.value;
  $("#contact-form").scrollIntoView({ behavior: "smooth", block: "nearest" });
});
$("#not-now").addEventListener("click", () => {
  $("#contact-form").hidden = true;
  showMessage($("#form-message"), "");
  document.querySelector("#work").scrollIntoView({ behavior: "smooth" });
});
$("#builder-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if ($("#contact-form").hidden) return;
  const message = $("#form-message");
  const submit = $("#submit-project");
  const emailField = $("#customer-email");
  const body = {
    name: $("#customer-name").value.trim(),
    email: emailField.value.trim(),
    phone: $("#customer-phone").value.trim(),
    businessName: $("#customer-business").value.trim(),
    notes: $("#customer-notes").value.trim(),
    agreed: $("#agreement-check").checked,
    selections: selections()
  };
  if (!body.name || !emailField.checkValidity() || !body.businessName || !body.agreed) {
    showMessage(message, "Please provide your name, a valid business email, your business name, and confirm the estimate terms.");
    if (!body.name) $("#customer-name").focus();
    else if (!emailField.checkValidity()) emailField.reportValidity();
    else if (!body.businessName) $("#customer-business").focus();
    else $("#agreement-check").focus();
    return;
  }
  submit.disabled = true;
  showMessage(message, "Sending your project request…");
  try {
    const response = await fetch("/api/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "We couldn’t send your request.");
    if (!Number.isSafeInteger(result.id) || result.id < 1) throw new Error("Your request may have been received, but we couldn’t confirm it. Please contact us before submitting again.");
    const emailNote = result.notifications.customerSent
      ? "A confirmation email has also been sent."
      : result.notifications.configured
        ? "Your request is saved, but we couldn’t send the automatic confirmation email. We’ll follow up using the email you provided."
        : "We’ll follow up using the email address you provided.";
    const confirmation = $("#submission-confirmation");
    confirmation.innerHTML = `<div class="confirmation-mark" aria-hidden="true">✓</div><div class="eyebrow"><span class="eyebrow-line"></span> REQUEST SUBMITTED</div><h2>Your request is in.</h2><p class="confirmation-lead">Thanks for sharing your project. Request <strong>#${result.id}</strong> has been saved successfully.</p><div class="confirmation-next"><h3>What happens next?</h3><ol><li>We’ll review your project details and estimate.</li><li>We’ll contact you by email if we have questions or need to confirm the scope.</li><li>We’ll confirm the final quote and schedule before any work begins.</li></ol></div><p class="confirmation-email-note">${emailNote}</p><p class="confirmation-note">Submitting does not reserve a start date. Timing depends on project scope and current workload, so your project may take longer than the estimate.</p><a class="button button-dark confirmation-home" href="/">Back to homepage <span>↗</span></a>`;
    $("#customizer .builder-intro").hidden = true;
    $("#customizer .builder-layout").hidden = true;
    confirmation.hidden = false;
    confirmation.focus();
    confirmation.scrollIntoView({ behavior: "smooth", block: "center" });
  } catch (error) {
    showMessage(message, error.message);
    submit.disabled = false;
  }
});
