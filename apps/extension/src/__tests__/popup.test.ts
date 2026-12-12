// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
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
const button = () => document.querySelector("button")!;

async function openPopup(apiBaseUrl?: string) {
  document.documentElement.innerHTML = readFileSync("public/popup.html", "utf8");
  const local = { get: vi.fn().mockResolvedValue({ apiBaseUrl }), set: vi.fn() };
  const executeScript = vi.fn().mockResolvedValue([]);
  const sendMessage = vi.fn().mockResolvedValue(listing);
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal("chrome", {
    storage: { local },
    tabs: { query: vi.fn().mockResolvedValue([{ id: 7 }]), sendMessage },
    scripting: { executeScript },
  });
  vi.stubGlobal("fetch", request);
  await import("../popup");
  await vi.waitFor(() => expect(button().disabled).toBe(false));
  return { local, executeScript, sendMessage, request };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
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

  input("title").value = " Backend Developer ";
  input("company").value = "Pine";
  input("role").value = "backend";
  input("content").value = "Build web services.";
  input("tags").value = "SQL, Python， SQL, ";
  request.mockResolvedValue(Response.json({ id: "jd-18" }, { status: 201 }));
  button().click();
  button().click();
  await vi.waitFor(() => expect(status()).toContain("jd-18"));
  expect(request).toHaveBeenCalledTimes(1);
  const [url, options] = request.mock.calls[0];
  expect(url).toBe("http://127.0.0.1:8000/api/v1/jds");
  expect(options).toMatchObject({
    method: "POST", headers: { "Content-Type": "application/json" }, redirect: "error", credentials: "omit",
  });
  expect(JSON.parse(String(options?.body))).toStrictEqual({
    ...listing, title: "Backend Developer", company: "Pine", role_category: "backend",
    raw_content: "Build web services.", tags: ["SQL", "Python"],
  });
});

it("revalidates stored addresses and only persists local HTTP(S) settings", async () => {
  const { local, request } = await openPopup("https://localhost.example.org");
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
  const { request } = await openPopup("http://localhost:9000");
  input("content").value = "        short    ";
  button().click();
  expect(request).not.toHaveBeenCalled();
  expect(status()).toContain("10 characters");
  input("content").value = listing.raw_content;
  request.mockResolvedValueOnce(Response.json({
    detail: [{ loc: ["body", "title"], msg: "Invalid title" }],
  }, { status: 422 }));
  button().click();
  await vi.waitFor(() => expect(status()).toContain("Invalid title"));
  request.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  button().click();
  await vi.waitFor(() => expect(status()).toContain("server is running"));
  expect(input("content").value).toBe(listing.raw_content);
  expect(button().disabled).toBe(false);
});
