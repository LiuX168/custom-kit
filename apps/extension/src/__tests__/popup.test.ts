// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import type { DetailResult, ExtractionResult } from "../content";
import type { JDCreate, JobCardCandidate } from "../extractors";
import { detectOutsourcing } from "../outsourcing";

const listing: JDCreate = {
  title: "QA Engineer",
  company: "Oak",
  role_category: "sdet",
  tags: ["sdet", "Python"],
  source_url: "https://jobs.example.org/42",
  source_type: "browser_extension",
  raw_content: "Build test infrastructure with Python.",
};

const input = (id: string) => document.querySelector<HTMLInputElement>("#" + id)!;
const status = () => document.querySelector("#status")!.textContent;
const button = () => document.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const toggle = () => document.querySelector<HTMLButtonElement>("#locale")!;
const roles = () => Array.from(document.querySelectorAll("#role option"), (option) => option.textContent);

async function openPopup(
  settings: { apiBaseUrl?: string; uiLocale?: string } = {},
  result: ExtractionResult = { jd: listing, mode: "site" },
) {
  document.documentElement.innerHTML = readFileSync("public/popup.html", "utf8");
  const local = { get: vi.fn().mockResolvedValue(settings), set: vi.fn().mockResolvedValue(undefined) };
  const executeScript = vi.fn().mockResolvedValue([]);
  const sendMessage = vi.fn().mockResolvedValue(result);
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal("chrome", {
    storage: { local },
    tabs: { query: vi.fn().mockResolvedValue([{ id: 7 }]), sendMessage },
    scripting: { executeScript },
  });
  vi.stubGlobal("fetch", request);
  await import("../popup");
  await vi.waitFor(() => expect(document.querySelector("#status[data-state]")).not.toBeNull());
  return { local, executeScript, sendMessage, request };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

it("previews and saves editable city and salary without adding them to tags", async () => {
  const jd = { ...listing, location: "上海", salary_range: "20-30K" };
  const { request } = await openPopup({}, { mode: "site", jd });
  expect(input("location").value).toBe("上海");
  expect(input("salary_range").value).toBe("20-30K");
  input("location").value = " 深圳 ";
  input("salary_range").value = "a".repeat(101);
  button().click();
  expect(status()).toContain("100 个字符");
  expect(request).not.toHaveBeenCalled();
  input("salary_range").value = " 25-35K·13薪 ";
  toggle().click();
  request.mockResolvedValue(Response.json({ id: "updated" }));
  button().click();
  await vi.waitFor(() => expect(status()).toBe("Saved JD updated"));
  expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toStrictEqual({
    ...listing, location: "深圳", salary_range: "25-35K·13薪",
  });
});

it("defaults to Chinese and remembers language changes without replacing edits", async () => {
  const { local, request, sendMessage } = await openPopup();
  expect(local.get).toHaveBeenCalledWith(["apiBaseUrl", "uiLocale"]);
  expect(document.documentElement.lang).toBe("zh");
  expect(document.title).toBe("custom-kit 职位剪藏");
  expect(document.querySelector("h1")!.textContent).toBe("职位剪藏");
  expect(toggle().textContent?.trim()).toBe("中文 / EN");
  expect(input("company").placeholder).toBe("未知");
  expect(roles()).toEqual(["测试开发 (SDET)", "后端开发", "前端开发", "全栈开发", "AI 工程师"]);
  expect(button().textContent).toBe("剪藏到 custom-kit");
  expect(status()).toContain("核对职位信息");
  input("title").value = "算法工程师";
  input("role").value = "ai_engineer";
  toggle().click();
  expect(local.set).toHaveBeenCalledWith({ uiLocale: "en" });
  expect(document.documentElement.lang).toBe("en");
  expect(document.title).toBe("custom-kit JD Clipper");
  expect(input("company").placeholder).toBe("Unknown");
  expect(roles()).toEqual(["SDET", "Backend", "Frontend", "Full stack", "AI engineer"]);
  expect(button().textContent).toBe("Clip to custom-kit");
  expect(status()).toContain("Review the listing");
  toggle().click();
  expect(local.set).toHaveBeenLastCalledWith({ uiLocale: "zh" });
  expect(document.documentElement.lang).toBe("zh");
  expect(input("title").value).toBe("算法工程师");
  expect(input("role").value).toBe("ai_engineer");
  expect(sendMessage).toHaveBeenCalledTimes(1);
  expect(request).not.toHaveBeenCalled();
});

it.each([
  ["selection", "info", "已提取你选中的职位描述，核对后点击剪藏。", "Captured your selected text. Review before saving."],
  ["fallback", "warning", "已提取页面正文。请划选 JD 正文", "Using page content. Highlight the JD text"],
] as const)("translates the %s notice and submits only JDCreate", async (mode, state, zh, en) => {
  const { request } = await openPopup({}, { jd: listing, mode });
  expect(status()).toContain(zh);
  expect(document.querySelector("#status")!.getAttribute("data-state")).toBe(state);
  toggle().click();
  expect(status()).toContain(en);
  input("api-base-url").dispatchEvent(new Event("change"));
  expect(status()).toContain(en);
  expect(request).not.toHaveBeenCalled();

  request.mockResolvedValue(Response.json({ id: "jd-42" }, { status: 201 }));
  button().click();
  await vi.waitFor(() => expect(status()).toBe("Saved JD jd-42"));
  const [url, options] = request.mock.calls[0];
  expect(url).toBe("http://127.0.0.1:8000/api/v1/jds");
  expect(options?.method).toBe("POST");
  expect(JSON.parse(String(options?.body))).toStrictEqual(listing);
});

it("injects only in the active tab, previews locally and posts edited fields once", async () => {
  const { local, executeScript, sendMessage, request } = await openPopup();
  expect(executeScript).toHaveBeenCalledWith({ target: { tabId: 7 }, files: ["content.js"] });
  expect(sendMessage).toHaveBeenCalledWith(7, { type: "EXTRACT_JD" });
  expect(input("title").value).toBe(listing.title);
  expect(input("content").value).toBe(listing.raw_content);
  expect(input("api-base-url").value).toBe("http://127.0.0.1:8000");
  expect(local.set).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();

  input("title").value = " 后端开发工程师 ";
  input("company").value = "云杉";
  input("role").value = "backend";
  input("content").value = "负责开发和维护后端服务。";
  input("tags").value = "SQL, Python， SQL, ";
  request.mockResolvedValue(Response.json({ id: "jd-18" }, { status: 201 }));
  button().click();
  button().click();
  expect(button().textContent).toBe("保存中…");
  toggle().click();
  expect(button().textContent).toBe("Saving…");
  await vi.waitFor(() => expect(status()).toBe("Saved JD jd-18"));
  expect(button().textContent).toBe("Clipped");
  toggle().click();
  expect(button().textContent).toBe("已剪藏");
  expect(status()).toBe("已保存职位 jd-18");
  expect(button().disabled).toBe(true);
  expect(request).toHaveBeenCalledTimes(1);
  const [url, options] = request.mock.calls[0];
  expect(url).toBe("http://127.0.0.1:8000/api/v1/jds");
  expect(options).toMatchObject({
    method: "POST", headers: { "Content-Type": "application/json" }, redirect: "error", credentials: "omit",
  });
  expect(JSON.parse(String(options?.body))).toStrictEqual({
    ...listing, title: "后端开发工程师", company: "云杉", role_category: "backend",
    raw_content: "负责开发和维护后端服务。", tags: ["SQL", "Python"],
  });
});

it("localizes placeholders and missing-ID warnings without translating the API payload", async () => {
  const job = { ...listing, title: "Untitled job", company: "Unknown" };
  const { request } = await openPopup({ uiLocale: "unsupported" }, { jd: job, mode: "site" });
  expect(input("title").value).toBe("");
  expect(input("title").placeholder).toBe("未命名职位");
  expect(input("company").value).toBe("");
  request.mockResolvedValue(Response.json({}));
  button().click();
  await vi.waitFor(() => expect(status()).toContain("未收到职位 ID"));
  expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toStrictEqual(job);
  toggle().click();
  expect(input("title").placeholder).toBe("Untitled job");
  expect(status()).toContain("No JD ID returned");
});

it("restores English, revalidates stored addresses and only persists local HTTP(S) settings", async () => {
  const { local, request } = await openPopup({ apiBaseUrl: "https://localhost.example.org", uiLocale: "en" });
  expect(document.documentElement.lang).toBe("en");
  expect(button().textContent).toBe("Clip to custom-kit");
  button().click();
  expect(status()).toMatch(/local HTTP/);
  const api = input("api-base-url");
  for (const invalid of ["http://127.0.0.1@example.org", "ftp://localhost", "http://user@localhost"]) {
    api.value = invalid;
    api.dispatchEvent(new Event("change"));
    button().click();
  }
  expect(local.set).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
  api.value = "https://localhost:8443/";
  api.dispatchEvent(new Event("change"));
  expect(local.set).toHaveBeenCalledWith({ apiBaseUrl: "https://localhost:8443" });
  request.mockResolvedValue(Response.json({ id: "new" }, { status: 201 }));
  button().click();
  await vi.waitFor(() => expect(status()).toContain("Saved JD new"));
  expect(request.mock.calls[0][0]).toBe("https://localhost:8443/api/v1/jds");
});

it("validates trimmed edits and keeps the draft editable on FastAPI and network errors", async () => {
  const { request } = await openPopup({ apiBaseUrl: "http://localhost:9000" });
  input("content").value = "        short    ";
  button().click();
  expect(request).not.toHaveBeenCalled();
  expect(status()).toContain("10 个字符");
  toggle().click();
  expect(status()).toContain("10 characters");
  input("content").value = listing.raw_content;
  request.mockResolvedValueOnce(Response.json({
    detail: [{ loc: ["body", "title"], msg: "Invalid title" }],
  }, { status: 422 }));
  button().click();
  await vi.waitFor(() => expect(status()).toContain("Invalid title"));
  toggle().click();
  expect(status()).toContain("API 错误（422），请检查职位名称");
  request.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  button().click();
  await vi.waitFor(() => expect(status()).toContain("无法连接到 custom-kit"));
  expect(button().textContent).toBe("剪藏到 custom-kit");
  toggle().click();
  expect(status()).toContain("server is running");
  expect(input("content").value).toBe(listing.raw_content);
  expect(button().disabled).toBe(false);
});

it.each([
  ["noDescription", "未找到职位描述", "No description found"],
  ["unreadable", "无法读取该职位", "Could not read this listing"],
] as const)("translates the %s extraction error without enabling submission", async (error, zh, en) => {
  const { request } = await openPopup({}, { error });
  expect(status()).toContain(zh);
  toggle().click();
  expect(status()).toContain(en);
  expect(button().disabled).toBe(true);
  expect(request).not.toHaveBeenCalled();
});

function card(id: string, company = "青禾", title = "测试开发 " + id): JobCardCandidate {
  return {
    title, company, location: "深圳", salary_range: "20-35K", summary: "Python",
    detailUrl: "https://www.zhipin.com/job_detail/" + id + ".html",
    outsourcingReason: detectOutsourcing(company, title),
  };
}

function detail(item: JobCardCandidate, text = listing.raw_content): DetailResult {
  const jd = {
    ...listing, title: item.title, company: item.company, source_url: item.detailUrl, raw_content: text,
    location: item.location, salary_range: item.salary_range,
  };
  return { jd, outsourcingReason: detectOutsourcing(jd.company, jd.title, text) };
}

async function openBatch(cards: JobCardCandidate[], single?: ExtractionResult) {
  const popup = await openPopup({}, single);
  popup.sendMessage.mockResolvedValueOnce({ cards });
  input("batch-tab").click();
  await vi.waitFor(() => expect(input("single-tab").disabled).toBe(false));
  expect(popup.sendMessage).toHaveBeenLastCalledWith(7, { type: "EXTRACT_JOB_LIST" });
  expect(popup.request).not.toHaveBeenCalled();
  return popup;
}

it("preselects eligible jobs, translates the split list and preserves edits and selection across tabs", async () => {
  const { sendMessage } = await openBatch([card("1"), card("2", "软通动力")]);
  const check = document.querySelector<HTMLInputElement>("#eligible input")!;
  expect(check.checked).toBe(true);
  expect(input("exclude-outsourcing").checked).toBe(true);
  expect(input("eligible").textContent).toContain("青禾 · 深圳 · 20-35K");
  expect(input("eligible").textContent).not.toContain("软通动力");
  expect(document.querySelector("#excluded .reason")!.textContent).toBe("软通动力");
  check.click();
  expect(input("batch-start").disabled).toBe(true);
  toggle().click();
  expect(input("batch-start").textContent).toBe("Import selected jobs");
  expect(input("selection-count").textContent).toBe("0 of 1 selected");
  input("single-tab").click();
  expect(status()).toContain("Review the listing");
  input("title").value = "My draft";
  input("batch-tab").click();
  expect(input("batch-start").disabled).toBe(true);
  input("single-tab").click();
  expect(input("title").value).toBe("My draft");
  expect(sendMessage).toHaveBeenCalledTimes(2);
});

it("deduplicates before and after detail fetches, spaces requests, filters twice and parses only new IDs", async () => {
  const [oldUrl, oldName, vendor, first, repeated, body, last] = [
    card("url"), card("name"), card("vendor", "中软国际"), card("first"), card("repeat"), card("body"), card("last"),
  ];
  const { sendMessage, request } = await openBatch([oldUrl, oldName, vendor, first, repeated, body, last]);
  vi.useFakeTimers();
  request.mockResolvedValueOnce(Response.json([
    { source_url: oldUrl.detailUrl + "?lid=old", title: "旧职位", company: "旧公司" },
    { source_url: null, title: " " + oldName.title + " ", company: oldName.company },
  ])).mockResolvedValueOnce(Response.json({ id: "jd1" })).mockResolvedValueOnce(Response.json({ id: "jd2" }))
    .mockResolvedValueOnce(Response.json({}));
  sendMessage.mockResolvedValueOnce(detail(first))
    .mockResolvedValueOnce(detail({ ...repeated, title: first.title }))
    .mockResolvedValueOnce(detail(body, "开发自动化工具，需入驻甲方。"))
    .mockResolvedValueOnce(detail(last, "开发测试工具，集成第三方工具/API。"));
  input("batch-start").click();
  await vi.advanceTimersByTimeAsync(0);
  expect(status()).toBe("正在拉取 3/6…");
  expect(request).toHaveBeenNthCalledWith(1, "http://127.0.0.1:8000/api/v1/jds?limit=200",
    expect.objectContaining({ method: "GET", redirect: "error", credentials: "omit" }));
  expect(sendMessage).toHaveBeenLastCalledWith(7, { type: "FETCH_JOB_DETAIL", url: first.detailUrl });
  await vi.advanceTimersByTimeAsync(1199);
  expect(sendMessage).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(1);
  expect(sendMessage).toHaveBeenCalledTimes(4);
  await vi.advanceTimersByTimeAsync(2400);
  expect(sendMessage.mock.calls.slice(2).map(([, message]) => message.url)).toEqual(
    [first, repeated, body, last].map((item) => item.detailUrl),
  );
  expect(request).toHaveBeenCalledTimes(4);
  const posts = request.mock.calls.slice(1).map(([url, options]) => {
    expect(options).toMatchObject({ method: "POST", redirect: "error", credentials: "omit" });
    return { url, body: JSON.parse(String(options?.body)) };
  });
  expect(posts[0].body).toMatchObject({ source_url: first.detailUrl, location: "深圳", salary_range: "20-35K" });
  expect(posts[0].body).not.toHaveProperty("outsourcingReason");
  expect(posts[1].body.source_url).toBe(last.detailUrl);
  expect(posts[2]).toEqual({
    url: "http://127.0.0.1:8000/api/v1/jds/batch-parse", body: { jd_ids: ["jd1", "jd2"], use_llm: false },
  });
  expect(status()).toBe("成功入库 2 条 · 跳过重复 3 条 · 剔除外包 2 条\n正文命中外包已跳过 1 条");
  toggle().click();
  expect(status()).toContain("Saved 2 · Skipped duplicates 3 · Excluded outsourcing 2");
});

it("allows opting out of both filters and tolerates a missing batch-parse route", async () => {
  const vendor = card("1", "外企德科");
  const { request, sendMessage } = await openBatch([vendor, card("2")], { error: "noDescription" });
  document.querySelector<HTMLInputElement>("#eligible input")!.click();
  input("exclude-outsourcing").click();
  expect(input("excluded-group").hidden).toBe(true);
  expect(input("selection-count").textContent).toBe("已选 1 / 2");
  sendMessage.mockResolvedValueOnce(detail(vendor, "银行驻场开发，维护自动化测试工具。"));
  request.mockResolvedValueOnce(Response.json([])).mockResolvedValueOnce(Response.json({ id: "jd" }))
    .mockResolvedValueOnce(new Response("", { status: 404 }));
  input("batch-start").click();
  await vi.waitFor(() => expect(status()).toBe("成功入库 1 条 · 跳过重复 0 条 · 剔除外包 0 条"));
  expect(sendMessage).toHaveBeenLastCalledWith(7, { type: "FETCH_JOB_DETAIL", url: vendor.detailUrl });
  expect(document.querySelector("#status")!.getAttribute("data-state")).toBe("success");
});

it("halts immediately on login or verification and never retries automatically", async () => {
  const { request, sendMessage } = await openBatch([card("1"), card("2")]);
  vi.useFakeTimers();
  request.mockResolvedValueOnce(Response.json([]));
  sendMessage.mockResolvedValueOnce({ error: "verification_required" });
  input("batch-start").click();
  await vi.advanceTimersByTimeAsync(10000);
  expect(status()).toContain("检测到登录或安全验证，已暂停批量拉取，请先在网页完成验证后再继续。");
  expect(input("stop").hidden).toBe(true);
  toggle().click();
  expect(status()).toContain("Complete verification on the page");
  expect(sendMessage).toHaveBeenCalledTimes(3);
  expect(request).toHaveBeenCalledTimes(1);
});

it("can stop between requests and still analyze the jobs already saved", async () => {
  const first = card("1");
  const { request, sendMessage } = await openBatch([first, card("2")]);
  vi.useFakeTimers();
  request.mockResolvedValueOnce(Response.json([])).mockResolvedValueOnce(Response.json({ id: "saved" }))
    .mockResolvedValueOnce(Response.json({}));
  sendMessage.mockResolvedValueOnce(detail(first));
  input("batch-start").click();
  await vi.advanceTimersByTimeAsync(30);
  input("stop").click();
  await vi.advanceTimersByTimeAsync(0);
  expect(status()).toContain("已停止拉取。");
  expect(status()).toContain("成功入库 1 条");
  expect(JSON.parse(String(request.mock.calls[2][1]?.body))).toEqual({ jd_ids: ["saved"], use_llm: false });
  await vi.advanceTimersByTimeAsync(3000);
  expect(sendMessage).toHaveBeenCalledTimes(3);
});

it("discards an outstanding detail response when stopped and never posts it", async () => {
  const first = card("1");
  const { request, sendMessage } = await openBatch([first, card("2")]);
  request.mockResolvedValueOnce(Response.json([]));
  let respond!: (result: DetailResult) => void;
  sendMessage.mockReturnValueOnce(new Promise<DetailResult>((resolve) => { respond = resolve; }));
  input("batch-start").click();
  await vi.waitFor(() => expect(status()).toBe("正在拉取 1/2…"));
  input("stop").click();
  respond(detail(first));
  await vi.waitFor(() => expect(status()).toContain("已停止拉取。"));
  expect(request).toHaveBeenCalledTimes(1);
  expect(sendMessage).toHaveBeenCalledTimes(3);
});

it("keeps partial import counts on verification and an unavailable analysis service", async () => {
  const first = card("1");
  const { request, sendMessage } = await openBatch([first, card("2"), card("3")]);
  vi.useFakeTimers();
  request.mockResolvedValueOnce(Response.json([])).mockResolvedValueOnce(Response.json({ id: "saved" }))
    .mockRejectedValueOnce(new Error("Unavailable"));
  sendMessage.mockResolvedValueOnce(detail(first)).mockResolvedValueOnce({ error: "verification_required" });
  input("batch-start").click();
  await vi.advanceTimersByTimeAsync(5000);
  expect(sendMessage).toHaveBeenCalledTimes(4);
  expect(request).toHaveBeenCalledTimes(3);
  expect(status()).toContain("已暂停批量拉取");
  expect(status()).toContain("批量分析请求失败");
  expect(status()).toContain("成功入库 1 条");
  expect(input("batch-start").hidden).toBe(false);
});

it("rejects remote API settings and stops before fetching if the duplicate check fails", async () => {
  const { request, sendMessage } = await openBatch([card("1")]);
  input("api-base-url").value = "https://localhost.example.com";
  input("batch-start").click();
  expect(request).not.toHaveBeenCalled();
  input("api-base-url").value = "http://localhost:9000";
  request.mockResolvedValueOnce(new Response("", { status: 500 }));
  input("batch-start").click();
  await vi.waitFor(() => expect(status()).toContain("无法检查已有职位"));
  expect(request).toHaveBeenCalledTimes(1);
  expect(sendMessage).toHaveBeenCalledTimes(2);
});
