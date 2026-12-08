export const SCHEDULE_NOTE = "Delivery timeframes are rough estimates, not guaranteed start or completion dates. Projects may take longer depending on their scope and current workload. Availability and a realistic schedule will be confirmed after reviewing your request.";

function validUpload(file) {
  if (!file || typeof file !== "object" || typeof file.data !== "string" || typeof file.type !== "string") return false;
  if (!["image/png", "image/jpeg", "image/webp", "image/svg+xml"].includes(file.type)) return false;
  const match = file.data.match(/^data:(image\/(?:png|jpeg|webp|svg\+xml));base64,([A-Za-z0-9+/=]+)$/);
  if (!match || match[1] !== file.type) return false;
  try {
    return atob(match[2]).length <= 3 * 1024 * 1024;
  } catch {
    return false;
  }
}

export function normalizeSelections(input, pricing, { requireBusinessDetails = true } = {}) {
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

export function calculateQuote(specs, pricing) {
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
  return { total: lines.reduce((sum, line) => sum + line.amount, 0), lines, delivery: tier.delivery, tier: tier.label, scheduleNote: SCHEDULE_NOTE };
}
