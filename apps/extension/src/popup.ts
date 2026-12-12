import type { ExtractionResult } from "./content";
import { UNKNOWN_COMPANY, UNTITLED_JOB, type JDCreate, type RoleCategory } from "./extractors";

type Locale = "zh" | "en";
type Copy = Record<Locale, string>;

const form = document.querySelector<HTMLFormElement>("#clip")!;
const toggle = document.querySelector<HTMLButtonElement>("#locale")!;
const preview = document.querySelector<HTMLFieldSetElement>("#preview")!;
const source = document.querySelector<HTMLElement>("#source")!;
const title = document.querySelector<HTMLInputElement>("#title")!;
const company = document.querySelector<HTMLInputElement>("#company")!;
const role = document.querySelector<HTMLSelectElement>("#role")!;
const tags = document.querySelector<HTMLInputElement>("#tags")!;
const content = document.querySelector<HTMLTextAreaElement>("#content")!;
const api = document.querySelector<HTMLInputElement>("#api-base-url")!;
const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const status = document.querySelector<HTMLElement>("#status")!;
const reviewMessages = {
  selection: {
    zh: "已提取你选中的职位描述，核对后点击剪藏。",
    en: "Captured your selected text. Review before saving.",
  },
  site: { zh: "请核对职位信息，确认后保存到本机。", en: "Review the listing before saving it locally." },
  fallback: {
    zh: "未找到准确的职位描述区域，已提取页面正文。请划选 JD 正文后重新打开剪藏工具，或在上方精简内容。",
    en: "No site-specific job description found. Using page content. Highlight the JD text and reopen the clipper, or trim the text above.",
  },
};
let extractionMode: keyof typeof reviewMessages = "site";
let locale: Locale = "zh";

// Only replace captions. Draft values and the current save state survive a language change.
const captions = new Map<HTMLElement, Copy>();
for (const element of document.querySelectorAll<HTMLElement>("[data-en]")) {
  captions.set(element, { zh: element.textContent!, en: element.dataset.en! });
}
const clipLabel = captions.get(submit)!;

function setCaption(element: HTMLElement, text: Copy): void {
  captions.set(element, text);
  element.textContent = text[locale];
}

function setLocale(next: Locale): void {
  locale = next;
  document.documentElement.lang = locale;
  for (const [element, text] of captions) element.textContent = text[locale];
  title.placeholder = locale === "zh" ? "未命名职位" : UNTITLED_JOB;
  company.placeholder = locale === "zh" ? "未知" : UNKNOWN_COMPANY;
  toggle.title = locale === "zh" ? "切换到英文" : "Switch to Chinese";
  toggle.setAttribute("aria-label", toggle.title);
}

function show(message: Copy, state: "info" | "warning" | "error" | "success" = "info"): void {
  setCaption(status, message);
  status.dataset.state = state;
}

function showReview(): void {
  show(reviewMessages[extractionMode], extractionMode === "fallback" ? "warning" : "info");
}

toggle.addEventListener("click", async () => {
  setLocale(locale === "zh" ? "en" : "zh");
  try {
    await chrome.storage.local.set({ uiLocale: locale });
  } catch {
    show({
      zh: "无法保存语言偏好，请检查 Chrome 扩展存储。",
      en: "Could not save the language. Check Chrome extension storage.",
    }, "error");
  }
});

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
  show({
    zh: "请输入本地 HTTP 或 HTTPS 地址，例如 http://127.0.0.1:8000。",
    en: "Use a local HTTP or HTTPS URL such as http://127.0.0.1:8000.",
  }, "error");
  return null;
}

api.addEventListener("change", async () => {
  const apiBaseUrl = localApiBase();
  if (!apiBaseUrl) return;
  api.value = apiBaseUrl;
  if (!submit.disabled) showReview();
  try {
    await chrome.storage.local.set({ apiBaseUrl });
  } catch {
    show({
      zh: "无法保存 API 地址，请检查 Chrome 扩展存储。",
      en: "Could not remember the API address. Check Chrome extension storage.",
    }, "error");
  }
});

async function openPopup(): Promise<void> {
  const settings = await chrome.storage.local.get(["apiBaseUrl", "uiLocale"]).catch(() => null);
  setLocale(settings?.uiLocale === "en" ? "en" : "zh");
  toggle.disabled = false;
  if (typeof settings?.apiBaseUrl === "string") api.value = settings.apiBaseUrl;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) throw new Error("No active tab");
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
  const result: ExtractionResult = await chrome.tabs.sendMessage(tab.id, { type: "EXTRACT_JD" });
  if ("error" in result) {
    show(result.error === "noDescription" ? {
      zh: "未找到职位描述，请展开完整内容后重新打开剪藏工具。",
      en: "No description found. Expand the full listing and reopen the clipper.",
    } : {
      zh: "无法读取该职位，请刷新页面后重试。",
      en: "Could not read this listing. Refresh the page and try again.",
    }, "error");
    return;
  }

  const { jd, mode } = result;
  extractionMode = mode;
  source.textContent = new URL(jd.source_url).hostname;
  source.title = jd.source_url;
  // Show extracted defaults as localized placeholders, keeping the API values unchanged.
  title.required = jd.title !== UNTITLED_JOB;
  title.value = title.required ? jd.title : "";
  company.value = jd.company === UNKNOWN_COMPANY ? "" : jd.company;
  role.value = jd.role_category;
  tags.value = jd.tags.join(", ");
  content.value = jd.raw_content;
  preview.disabled = false;
  submit.disabled = false;
  if (settings) showReview();
  else show({
    zh: "无法读取设置，请在保存前确认默认 API 地址。",
    en: "Could not read settings. Check the default API address before saving.",
  }, "error");
}

const fieldNames = new Map([
  ["title", "职位名称"], ["company", "公司名称"], ["role_category", "岗位类别"], ["tags", "标签"],
  ["raw_content", "职位描述"], ["source_url", "来源网址"], ["source_type", "来源类型"],
]);

async function createJD(baseUrl: string, payload: JDCreate): Promise<string | Copy> {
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
    return {
      zh: "无法连接到 custom-kit，请检查本地 API 地址并确认服务已启动。",
      en: "Cannot reach custom-kit. Check the local API address and that the server is running.",
    };
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = body?.detail;
    const issue = Array.isArray(detail) ? detail[0] : null;
    const field = Array.isArray(issue?.loc) ? issue.loc.at(-1) : undefined;
    const reason = typeof issue?.msg === "string"
      ? [field, issue.msg].filter(Boolean).join(" — ")
      : typeof detail === "string" ? detail : "Check the API address and listing fields.";
    return {
      zh: `API 错误（${response.status}），请检查${fieldNames.get(field) ?? "本地 API 地址和职位信息"}。`,
      en: `API error (${response.status}) ${reason}`,
    };
  }
  if (typeof body?.id !== "string" || !body.id) {
    return {
      zh: "未收到职位 ID，请先查看已保存的职位，避免重复剪藏。",
      en: "No JD ID returned. Check the saved listings before retrying.",
    };
  }
  return body.id;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (submit.disabled) return;
  const baseUrl = localApiBase();
  if (!baseUrl) return;
  const payload: JDCreate = {
    title: title.value.trim() || (title.required ? "" : UNTITLED_JOB),
    company: company.value.trim() || UNKNOWN_COMPANY,
    role_category: role.value as RoleCategory,
    tags: [...new Set(tags.value.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean))],
    raw_content: content.value.trim(),
    source_type: "browser_extension",
    source_url: source.title,
  };
  if (!payload.title || Array.from(payload.raw_content).length < 10) {
    show({
      zh: "请填写职位名称，并输入至少 10 个字符的职位描述。",
      en: "Enter a title and at least 10 characters of job description.",
    }, "error");
    return;
  }
  if (Array.from(payload.title).length > 200 || Array.from(payload.company).length > 200) {
    show({
      zh: "职位名称和公司名称各不能超过 200 个字符。",
      en: "Keep the title and company to 200 characters each.",
    }, "error");
    return;
  }
  submit.disabled = true;
  preview.disabled = true;
  setCaption(submit, { zh: "保存中…", en: "Saving…" });
  show({ zh: "正在保存到本机…", en: "Saving locally…" });
  const result = await createJD(baseUrl, payload);
  if (typeof result !== "string") {
    submit.disabled = false;
    preview.disabled = false;
    setCaption(submit, clipLabel);
    show(result, "error");
    return;
  }
  setCaption(submit, { zh: "已剪藏", en: "Clipped" });
  show({ zh: "已保存职位 " + result, en: "Saved JD " + result }, "success");
});

void openPopup().catch(() => {
  show({
    zh: "请在普通网页标签页中打开职位详情，等待加载完成后重新打开剪藏工具。",
    en: "Open a job listing in a regular web tab, wait for it to load, then reopen the clipper.",
  }, "error");
});
