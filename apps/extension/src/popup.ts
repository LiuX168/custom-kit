import type { ExtractionResult } from "./content";
import type { JDCreate, RoleCategory } from "./extractors";

const form = document.querySelector<HTMLFormElement>("#clip")!;
const preview = document.querySelector<HTMLFieldSetElement>("#preview")!;
const source = document.querySelector<HTMLElement>("#source")!;
const title = document.querySelector<HTMLInputElement>("#title")!;
const company = document.querySelector<HTMLInputElement>("#company")!;
const role = document.querySelector<HTMLSelectElement>("#role")!;
const tags = document.querySelector<HTMLInputElement>("#tags")!;
const content = document.querySelector<HTMLTextAreaElement>("#content")!;
const api = document.querySelector<HTMLInputElement>("#api-base-url")!;
const submit = document.querySelector<HTMLButtonElement>("button")!;
const status = document.querySelector<HTMLElement>("#status")!;
const reviewMessage = "Review the listing before saving it locally.";

function show(message: string, state: "info" | "error" | "success" = "info"): void {
  status.textContent = message;
  status.dataset.state = state;
}

function localApiBase(): string | null {
  try {
    const url = new URL(api.value);
    if (
      ["http:", "https:"].includes(url.protocol) &&
      ["127.0.0.1", "localhost"].includes(url.hostname) &&
      !url.username && !url.password && !url.href.includes("?") && !url.href.includes("#")
    ) {
      return url.href.replace(/\/+$/, "");
    }
  } catch {
    // Show the same guidance for malformed and non-local URLs.
  }
  show("Use a local HTTP or HTTPS URL such as http://127.0.0.1:8000.", "error");
  return null;
}

api.addEventListener("change", async () => {
  const apiBaseUrl = localApiBase();
  if (!apiBaseUrl) return;
  api.value = apiBaseUrl;
  if (!submit.disabled) show(reviewMessage);
  try {
    await chrome.storage.local.set({ apiBaseUrl });
  } catch {
    show("Could not remember the API address. Check Chrome extension storage.", "error");
  }
});

async function openPopup(): Promise<void> {
  const settings = await chrome.storage.local.get("apiBaseUrl").catch(() => null);
  if (typeof settings?.apiBaseUrl === "string") api.value = settings.apiBaseUrl;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) throw new Error("No active tab");
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
  const result: ExtractionResult = await chrome.tabs.sendMessage(tab.id, { type: "EXTRACT_JD" });
  if ("error" in result) {
    show(result.error, "error");
    return;
  }

  source.textContent = new URL(result.source_url).hostname;
  source.title = result.source_url;
  title.value = result.title;
  company.value = result.company;
  role.value = result.role_category;
  tags.value = result.tags.join(", ");
  content.value = result.raw_content;
  preview.disabled = false;
  submit.disabled = false;
  if (settings) show(reviewMessage);
  else show("Could not read settings. Check the default API address before saving.", "error");
}

async function createJD(baseUrl: string, payload: JDCreate): Promise<string> {
  let response: Response;
  try {
    response = await fetch(baseUrl + "/api/v1/jds", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error("Cannot reach custom-kit. Check the local API address and that the server is running.");
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = body?.detail;
    const issue = Array.isArray(detail) ? detail[0] : null;
    const reason = issue?.msg
      ? [issue.loc?.at(-1), issue.msg].filter(Boolean).join(" — ")
      : typeof detail === "string" ? detail : "Check the API address and listing fields.";
    throw new Error("API error (" + response.status + ") " + reason);
  }
  if (typeof body?.id !== "string" || !body.id) {
    throw new Error("No JD ID returned. Check the saved listings before retrying.");
  }
  return body.id;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (submit.disabled) return;
  const baseUrl = localApiBase();
  if (!baseUrl) return;
  const payload: JDCreate = {
    title: title.value.trim(),
    company: company.value.trim() || "Unknown",
    role_category: role.value as RoleCategory,
    tags: [...new Set(tags.value.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean))],
    raw_content: content.value.trim(),
    source_type: "browser_extension",
    source_url: source.title,
  };
  if (!payload.title || Array.from(payload.raw_content).length < 10) {
    show("Enter a title and at least 10 characters of job description.", "error");
    return;
  }
  if (Array.from(payload.title).length > 200 || Array.from(payload.company).length > 200) {
    show("Keep the title and company to 200 characters each.", "error");
    return;
  }
  submit.disabled = true;
  preview.disabled = true;
  show("Saving locally…");
  try {
    const id = await createJD(baseUrl, payload);
    show("Saved JD " + id, "success");
    submit.textContent = "Clipped";
  } catch (error) {
    submit.disabled = false;
    preview.disabled = false;
    show(error instanceof Error ? error.message : "Check the local API and retry.", "error");
  }
});

void openPopup().catch(() => {
  show("Open a job listing in a regular web tab, wait for it to load, then reopen the clipper.", "error");
});
