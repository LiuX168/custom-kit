// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://www.zhipin.com/web/geek/job"}
import { afterEach, expect, it, vi } from "vitest";
import type { DetailResult } from "../content";

const url = "https://www.zhipin.com/job_detail/42.html?lid=search";

async function inject() {
  const onMessage = { addListener: vi.fn(), removeListener: vi.fn() };
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal("chrome", { runtime: { onMessage } });
  vi.stubGlobal("fetch", request);
  await import("../content");
  const listener = onMessage.addListener.mock.calls[0][0];
  const detail = (href = url) => new Promise<DetailResult>((resolve) => {
    expect(listener({ type: "FETCH_JOB_DETAIL", url: href }, {}, resolve)).toBe(true);
  });
  return { onMessage, listener, detail, request };
}

afterEach(() => {
  document.body.replaceChildren();
  Reflect.deleteProperty(globalThis, "customKitListener");
  vi.unstubAllGlobals();
  vi.resetModules();
});

it("keeps one listener across messages and replaces it on reinjection", async () => {
  const { listener, onMessage } = await inject();
  const respond = vi.fn();
  listener({ type: "EXTRACT_JD" }, {}, respond);
  listener({ type: "EXTRACT_JOB_LIST" }, {}, respond);
  listener({ type: "OTHER" }, {}, respond);
  expect(respond).toHaveBeenCalledTimes(2);
  expect(onMessage.removeListener).not.toHaveBeenCalled();
  vi.resetModules();
  await import("../content");
  expect(onMessage.removeListener).toHaveBeenCalledWith(listener);
  expect(onMessage.addListener).toHaveBeenCalledTimes(2);
});

it("reads authenticated same-origin details, fills missing card fields and checks the entire JD", async () => {
  document.body.innerHTML = '<div class="job-card-box"><a class="job-name" href="' + url + '">前端工程师</a>' +
    '<span class="company-name">云杉</span><span class="job-area">深圳·南山</span><span class="salary">25-40K</span></div>';
  const { listener, detail, request } = await inject();
  const respond = vi.fn();
  listener({ type: "EXTRACT_JOB_LIST" }, {}, respond);
  expect(respond.mock.calls[0][0].cards).toHaveLength(1);
  request.mockResolvedValueOnce(new Response('<title>招聘详情</title><meta property="og:site_name" content="BOSS直聘">' +
    '<script>const prompt="请先登录";</script><span class="salary">30-45K</span>' +
    '<div class="job-sec-text">负责 React 的开发和维护。<br>该岗位需签三方合同。</div>'));
  expect(await detail()).toMatchObject({
    jd: {
      title: "前端工程师", company: "云杉", location: "深圳", salary_range: "30-45K", role_category: "frontend",
      source_url: "https://www.zhipin.com/job_detail/42.html",
      raw_content: "负责 React 的开发和维护。\n该岗位需签三方合同。",
    },
    outsourcingReason: "签三方",
  });
  expect(request).toHaveBeenCalledWith(url, expect.objectContaining({
    credentials: "include", mode: "same-origin", redirect: "manual",
  }));
});

it("never fetches cross-origin, non-detail or malformed URLs", async () => {
  const { detail, request } = await inject();
  for (const href of ["https://other.example/job_detail/a", "https://m.zhipin.com/job_detail/a", "/web/login", "::::"]) {
    expect(await detail(href)).toEqual({ error: "unreadable" });
  }
  expect(request).not.toHaveBeenCalled();
});

it.each([
  '<title>安全验证 - BOSS直聘</title>',
  '<form action="/login"><input type="password"></form>',
  '<div class="captcha">请拖动滑块</div>',
  '<main>请先登录后查看完整职位信息</main>',
  '<div>安全验证</div>',
])("does not extract or retry challenge HTML %s", async (html) => {
  const { request, detail } = await inject();
  request.mockResolvedValue(new Response(html));
  expect(await detail()).toEqual({ error: "verification_required" });
  expect(request).toHaveBeenCalledTimes(1);
});

it("stops on HTTP access challenges and redirects", async () => {
  const { request, detail } = await inject();
  request.mockResolvedValueOnce(new Response("", { status: 403 }))
    .mockResolvedValueOnce({ type: "opaqueredirect" } as Response);
  expect(await detail()).toEqual({ error: "verification_required" });
  expect(await detail()).toEqual({ error: "verification_required" });
});
