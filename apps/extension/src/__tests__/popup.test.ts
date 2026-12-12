// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import type { ExtractionResult } from "../content";
import type { JDCreate } from "../extractors";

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
  vi.unstubAllGlobals();
  vi.resetModules();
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
