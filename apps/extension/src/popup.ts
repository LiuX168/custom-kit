import type { DetailResult, ExtractionResult, ListResult } from "./content";
import { UNKNOWN_COMPANY, UNTITLED_JOB, type JDCreate, type JobCardCandidate, type RoleCategory } from "./extractors";

type Locale = "zh" | "en";
type Copy = Record<Locale, string>;
type State = "info" | "warning" | "error" | "success";

const form = document.querySelector<HTMLFormElement>("#clip")!;
const toggle = document.querySelector<HTMLButtonElement>("#locale")!;
const preview = document.querySelector<HTMLFieldSetElement>("#preview")!;
const source = document.querySelector<HTMLElement>("#source")!;
const title = document.querySelector<HTMLInputElement>("#title")!;
const company = document.querySelector<HTMLInputElement>("#company")!;
const city = document.querySelector<HTMLInputElement>("#location")!;
const salary = document.querySelector<HTMLInputElement>("#salary_range")!;
const role = document.querySelector<HTMLSelectElement>("#role")!;
const tags = document.querySelector<HTMLInputElement>("#tags")!;
const content = document.querySelector<HTMLTextAreaElement>("#content")!;
const api = document.querySelector<HTMLInputElement>("#api-base-url")!;
const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const status = document.querySelector<HTMLElement>("#status")!;
const singleTab = document.querySelector<HTMLButtonElement>("#single-tab")!;
const batchTab = document.querySelector<HTMLButtonElement>("#batch-tab")!;
const batch = document.querySelector<HTMLFieldSetElement>("#batch")!;
const filter = document.querySelector<HTMLInputElement>("#exclude-outsourcing")!;
const eligible = document.querySelector<HTMLElement>("#eligible")!;
const excluded = document.querySelector<HTMLElement>("#excluded")!;
const selectionCount = document.querySelector<HTMLElement>("#selection-count")!;
const start = document.querySelector<HTMLButtonElement>("#batch-start")!;
const stop = document.querySelector<HTMLButtonElement>("#stop")!;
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
let tabId: number;
let singleNotice: { message: Copy; state: State };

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

function show(message: Copy, state: State = "info"): void {
  if (batch.hidden) singleNotice = { message, state };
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
  if (batch.hidden && !submit.disabled) showReview();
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
  tabId = tab.id;
  await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
  const result: ExtractionResult = await chrome.tabs.sendMessage(tabId, { type: "EXTRACT_JD" });
  batchTab.disabled = false;
  if ("error" in result) {
    if (tab.url) source.textContent = new URL(tab.url).hostname;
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
  city.value = jd.location ?? "";
  salary.value = jd.salary_range ?? "";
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
  ["location", "城市"], ["salary_range", "薪资"],
  ["raw_content", "职位描述"], ["source_url", "来源网址"], ["source_type", "来源类型"],
]);

function requestJDs(baseUrl: string, path: string, payload?: JDCreate | { jd_ids: string[]; use_llm: false }): Promise<Response> {
  return fetch(baseUrl + "/api/v1/jds" + path, {
    method: payload ? "POST" : "GET",
    headers: payload ? { "Content-Type": "application/json" } : {},
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify(payload),
  });
}

async function createJD(baseUrl: string, payload: JDCreate): Promise<string | Copy> {
  let response: Response;
  try {
    response = await requestJDs(baseUrl, "", payload);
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
  if (submit.disabled || !batch.hidden) return;
  const baseUrl = localApiBase();
  if (!baseUrl) return;
  const payload: JDCreate = {
    title: title.value.trim() || (title.required ? "" : UNTITLED_JOB),
    company: company.value.trim() || UNKNOWN_COMPANY,
    location: city.value.trim() || undefined,
    salary_range: salary.value.trim() || undefined,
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
  if ([city.value, salary.value].some((value) => Array.from(value.trim()).length > 100)) {
    show({
      zh: "城市和薪资各不能超过 100 个字符。",
      en: "Keep the city and salary to 100 characters each.",
    }, "error");
    return;
  }
  batchTab.disabled = true;
  submit.disabled = true;
  preview.disabled = true;
  setCaption(submit, { zh: "保存中…", en: "Saving…" });
  show({ zh: "正在保存到本机…", en: "Saving locally…" });
  const result = await createJD(baseUrl, payload);
  batchTab.disabled = false;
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

const cards: JobCardCandidate[] = [];
const unchecked = new Set<JobCardCandidate>();

function selectedCards(): JobCardCandidate[] {
  return cards.filter((card) => !(filter.checked && card.outsourcingReason) && !unchecked.has(card));
}

function updateSelection(): void {
  const n = selectedCards().length;
  const total = eligible.childElementCount;
  setCaption(selectionCount, { zh: `已选 ${n} / ${total}`, en: `${n} of ${total} selected` });
  start.disabled = !n;
}

function renderCards(): void {
  eligible.replaceChildren();
  excluded.replaceChildren();
  for (const card of cards) {
    const reason = filter.checked && card.outsourcingReason;
    const row = document.createElement(reason ? "div" : "label");
    row.className = "job";
    row.title = card.summary;
    const text = document.createElement("span");
    text.textContent = card.title;
    const meta = document.createElement("small");
    meta.textContent = [card.company, card.location, card.salary_range].filter(Boolean).join(" · ");
    text.append(meta);
    row.append(text);
    if (reason) {
      const match = document.createElement("small");
      match.className = "reason";
      match.textContent = reason;
      row.append(match);
      excluded.append(row);
    } else {
      const check = document.createElement("input");
      check.type = "checkbox";
      check.checked = !unchecked.has(card);
      check.addEventListener("change", () => {
        if (check.checked) unchecked.delete(card);
        else unchecked.add(card);
        updateSelection();
      });
      row.prepend(check);
      eligible.append(row);
    }
  }
  const n = excluded.childElementCount;
  document.querySelector<HTMLElement>("#excluded-group")!.hidden = !n;
  document.querySelector("#excluded-count")!.textContent = `(${n})`;
  updateSelection();
  if (!cards.length) {
    show({
      zh: "未找到岗位。请登录 Boss直聘，打开搜索或推荐列表，等待加载后重新打开扩展。",
      en: "No jobs found. Sign in to Boss, load search results or recommendations, then reopen the clipper.",
    }, "warning");
  } else {
    show({
      zh: "仅拉取当前页勾选的岗位。拉取期间请保持弹窗打开。",
      en: "Only checked jobs on this page will be imported. Keep the popup open.",
    });
  }
}

function setBatchView(active: boolean): void {
  preview.hidden = submit.hidden = active;
  batch.hidden = start.hidden = !active;
  singleTab.setAttribute("aria-pressed", String(!active));
  batchTab.setAttribute("aria-pressed", String(active));
}

filter.addEventListener("change", renderCards);
singleTab.addEventListener("click", () => {
  if (batch.hidden) return;
  setBatchView(false);
  show(singleNotice.message, singleNotice.state);
});
batchTab.addEventListener("click", async () => {
  if (!batch.hidden) return;
  setBatchView(true);
  if (cards.length) return renderCards();
  batch.disabled = singleTab.disabled = true;
  show({ zh: "正在读取当前页岗位…", en: "Reading jobs on this page…" });
  try {
    const result: ListResult = await chrome.tabs.sendMessage(tabId, { type: "EXTRACT_JOB_LIST" });
    if ("error" in result) throw new Error(result.error);
    cards.push(...result.cards);
    renderCards();
  } catch {
    show({ zh: "无法读取列表，请刷新网页后重试。", en: "Could not read the list. Refresh the page and try again." }, "error");
  } finally {
    batch.disabled = singleTab.disabled = false;
  }
});

type Identity = Pick<JDCreate, "source_url" | "title" | "company">;

function jobKeys(job: Identity | JobCardCandidate): string[] {
  const url = "detailUrl" in job ? job.detailUrl : job.source_url;
  const pair = [job.title, job.company].map((text) => text?.trim().replace(/\s+/g, " ").toLowerCase());
  // Boss tracking parameters vary across searches for the same job.
  return [url?.split(/[?#]/, 1)[0], pair.every(Boolean) ? JSON.stringify(pair) : ""].filter(Boolean);
}

function waitForNextJob(): Promise<void> {
  return new Promise((resolve) => {
    function finish() {
      clearTimeout(timer);
      stop.removeEventListener("click", finish);
      resolve();
    }
    const timer = setTimeout(finish, 1200);
    stop.addEventListener("click", finish);
  });
}

async function importJobs(baseUrl: string, selected: JobCardCandidate[]): Promise<void> {
  const createdIds: string[] = [];
  let duplicates = 0;
  let bodyMatches = 0;
  let unreadable = 0;
  const notes: Copy[] = [];
  let stopped = false;
  stop.onclick = () => {
    stopped = stop.disabled = true;
    show({ zh: "正在停止…", en: "Stopping…" });
  };
  show({ zh: "正在检查已有职位…", en: "Checking saved jobs…" });
  let seen: Set<string>;
  try {
    const response = await requestJDs(baseUrl, "?limit=200");
    if (!response.ok) throw new Error("Failed to load existing jobs");
    const existing: Identity[] = await response.json();
    seen = new Set(existing.flatMap(jobKeys));
  } catch {
    show({
      zh: "无法检查已有职位，已停止拉取。请检查本地 API。", en: "Could not check saved jobs. Import stopped. Check the local API.",
    }, "error");
    return;
  }
  try {
    let fetched = false;
    for (const [index, card] of selected.entries()) {
      if (stopped) break;
      const cardKeys = jobKeys(card);
      if (cardKeys.some((key) => seen.has(key))) {
        duplicates++;
        continue;
      }
      if (fetched) {
        await waitForNextJob();
        if (stopped) break;
      }
      const progress = `${index + 1}/${selected.length}`;
      show({ zh: `正在拉取 ${progress}…`, en: `Fetching ${progress}…` });
      fetched = true;
      const detail: DetailResult = await chrome.tabs.sendMessage(tabId, { type: "FETCH_JOB_DETAIL", url: card.detailUrl });
      if (stopped) break;
      if ("error" in detail) {
        if (detail.error === "verification_required") {
          notes.push({
            zh: "检测到登录或安全验证，已暂停批量拉取，请先在网页完成验证后再继续。",
            en: "Sign-in or security verification required. Import paused. Complete verification on the page before continuing.",
          });
          show(notes[0], "warning");
          break;
        }
        unreadable++;
        continue;
      }
      if (filter.checked && detail.outsourcingReason) {
        bodyMatches++;
        continue;
      }
      const keys = jobKeys(detail.jd);
      if (keys.some((key) => seen.has(key))) {
        duplicates++;
        continue;
      }
      const id = await createJD(baseUrl, detail.jd);
      if (typeof id !== "string") {
        notes.push(id);
        break;
      }
      createdIds.push(id);
      for (const key of [...cardKeys, ...keys]) seen.add(key);
    }
  } catch {
    notes.push({
      zh: "详情读取中断，请检查当前标签页。", en: "Could not read job details. Check the active tab.",
    });
  }
  stop.disabled = true;
  if (stopped) notes.push({ zh: "已停止拉取。", en: "Import stopped." });
  if (createdIds.length) {
    if (!notes.length) show({ zh: "正在提交批量分析…", en: "Requesting batch analysis…" });
    const response = await requestJDs(baseUrl, "/batch-parse", { jd_ids: createdIds, use_llm: false }).catch(() => null);
    if (!response?.ok && response?.status !== 404) {
      notes.push({ zh: "批量分析请求失败，已保存的岗位不受影响。", en: "Analysis request failed. Saved jobs are unaffected." });
    }
  }
  if (unreadable) notes.push({ zh: `无法读取详情 ${unreadable} 条`, en: `Unreadable details: ${unreadable}` });
  const warning = notes.length > 0;
  const removed = excluded.childElementCount + bodyMatches;
  notes.push({
    zh: `成功入库 ${createdIds.length} 条 · 跳过重复 ${duplicates} 条 · 剔除外包 ${removed} 条`,
    en: `Saved ${createdIds.length} · Skipped duplicates ${duplicates} · Excluded outsourcing ${removed}`,
  });
  if (bodyMatches) notes.push({
    zh: `正文命中外包已跳过 ${bodyMatches} 条`, en: `Skipped after checking job descriptions: ${bodyMatches}`,
  });
  show({
    zh: notes.map((note) => note.zh).join("\n"),
    en: notes.map((note) => note.en).join("\n"),
  }, warning ? "warning" : "success");
}

start.addEventListener("click", async () => {
  const baseUrl = localApiBase();
  const selected = selectedCards();
  if (!baseUrl || !selected.length || batch.disabled) return;
  batch.disabled = api.disabled = singleTab.disabled = start.hidden = true;
  stop.hidden = stop.disabled = false;
  try {
    await importJobs(baseUrl, selected);
  } finally {
    batch.disabled = api.disabled = singleTab.disabled = start.hidden = false;
    stop.hidden = true;
    stop.onclick = null;
  }
});

void openPopup().catch(() => {
  show({
    zh: "请在普通网页标签页中打开职位详情，等待加载完成后重新打开剪藏工具。",
    en: "Open a job listing in a regular web tab, wait for it to load, then reopen the clipper.",
  }, "error");
});
