// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { extractJobDescription, inferRoleCategory } from "../extractors";

function extract(html: string, url = "https://jobs.example.org/42") {
  return extractJobDescription(new DOMParser().parseFromString(html, "text/html"), url);
}

describe("site adapters", () => {
  it("extracts a complete JDCreate from a Boss直聘 detail page", () => {
    const url = "https://www.zhipin.com/job_detail/42.html";
    const jd = extract(`
      <h1>搜索结果</h1>
      <div class="job-primary">
        <div class="name"><h1> 高级   测试开发工程师 </h1><span>20-30K</span></div>
      </div>
      <aside class="sider-company">
        <div class="company-info"><a><img alt="Logo"></a><a>星海科技</a></div>
      </aside>
      <section class="job-sec">
        <div class="job-sec-text">使用 Python 和 Playwright<br>维护自动化测试系统。</div>
      </section>
      <aside>更多相似岗位</aside>`, url);

    expect(jd).toStrictEqual({
      title: "高级 测试开发工程师",
      company: "星海科技",
      role_category: "sdet",
      source_type: "browser_extension",
      source_url: url,
      raw_content: "使用 Python 和 Playwright\n维护自动化测试系统。",
      tags: ["sdet", "Playwright", "Python"],
    });
  });

  it("reads the LinkedIn detail pane instead of neighboring job cards", () => {
    const jd = extract(`
      <main>
        <h1>Jobs for you</h1>
        <div class="job-details-jobs-unified-top-card__job-title"><h1>Front-end Engineer</h1></div>
        <div class="job-details-jobs-unified-top-card__company-name"><a>Oak Labs</a></div>
        <div id="job-details">
          <p>Build UI with React and TypeScript.</p>
          <ul><li>Partner with backend teams.</li></ul>
        </div>
        <aside>More jobs</aside>
      </main>`, "https://www.linkedin.com/jobs/view/153");
    expect(jd).toMatchObject({
      title: "Front-end Engineer",
      company: "Oak Labs",
      role_category: "frontend",
      raw_content: "Build UI with React and TypeScript.\nPartner with backend teams.",
      tags: ["frontend", "TypeScript", "React"],
    });
  });

  it("reads a public LinkedIn page", () => {
    const jd = extract(`
      <h2 class="top-card-layout__title">Full Stack Developer</h2>
      <a class="topcard__org-name-link">Orchid</a>
      <div class="show-more-less-html__markup">Build services with Node.js.</div>`,
      "https://linkedin.com/jobs/view/1");
    expect(jd).toMatchObject({ title: "Full Stack Developer", company: "Orchid", role_category: "fullstack" });
  });

  it("separates the Lagou title, company and job requirements", () => {
    const jd = extract(`
      <div class="job-name">
        <div class="company">云杉</div><span class="name">后端开发</span>
      </div>
      <dl id="job_detail"><dd class="job_bt"><p>熟悉 Java、Redis 和 SQL。</p></dd></dl>`,
      "https://www.lagou.com/jobs/123.html");
    expect(jd).toMatchObject({
      title: "后端开发", company: "云杉", role_category: "backend", raw_content: "熟悉 Java、Redis 和 SQL。",
    });
  });

  it("reads the Liepin description without the section heading", () => {
    const liepin = extract(`
      <div class="job-title-box"><span class="name">大模型工程师</span></div>
      <a class="company-name">星河</a>
      <div class="job-describe-box">
        <h2>岗位职责</h2><div class="content">负责 LLM 推理服务开发</div>
      </div>`, "https://www.liepin.com/job/45.shtml");
    expect(liepin).toMatchObject({
      title: "大模型工程师", company: "星河", raw_content: "负责 LLM 推理服务开发", role_category: "ai_engineer",
    });
  });

  it("recognizes a Maimai job card", () => {
    const maimai = extract(`
      <div class="job-title">全栈工程师</div>
      <div class="company-name">青禾</div>
      <div class="job-desc">参与前端和后端系统的开发。</div>`, "https://maimai.cn/jobs/789");
    expect(maimai).toMatchObject({ title: "全栈工程师", company: "青禾", role_category: "fullstack" });
  });
});

describe("generic extraction and JDCreate limits", () => {
  it("normalizes text, preserves list items and excludes non-content without mutating the page", () => {
    const doc = new DOMParser().parseFromString(`
      <meta property="og:site_name" content="  Oak   &amp; Pine ">
      <h1>Backend Engineer</h1>
      <main>
        <script>secret()</script><style>p { color: red; }</style><nav>Log in</nav>
        <p>  Build&nbsp;
           APIs. </p>
        <li>Deploy <b>services</b>.</li><span hidden>Hidden</span>
      </main>`, "text/html");
    const original = doc.documentElement.outerHTML;
    const jd = extractJobDescription(doc, "https://careers.example.com/openings/1");
    expect(jd.company).toBe("Oak & Pine");
    expect(jd.raw_content).toBe("Build APIs.\nDeploy services.");
    expect(doc.documentElement.outerHTML).toBe(original);
  });

  it("falls back per field to document.title, company metadata and article", () => {
    const jd = extract(`
      <title>Platform   Engineer</title>
      <meta name="company" content="Pine">
      <meta property="og:site_name" content="Job site">
      <main>Wait</main>
      <article>Build a reliable backend.</article>`, "https://lagou.com/jobs/43");
    expect(jd).toMatchObject({
      title: "Platform Engineer", company: "Pine", raw_content: "Build a reliable backend.",
      role_category: "backend",
    });
  });

  it("falls back to body text and ignores site lookalikes in the URL", () => {
    const jd = extract(
      '<div class="company-name">Decoy</div><p>Develop internal tools.</p>',
      "https://fakezhipin.com/?ref=www.zhipin.com",
    );
    expect(jd.title).toBe("Untitled job");
    expect(jd.company).toBe("Unknown");
    expect(jd.raw_content).toContain("Develop internal tools.");
    expect(jd.tags).toHaveLength(2);
  });

  it("clamps by Unicode code point and bounds unique inferred tags", () => {
    const name = "🧪".repeat(201);
    const jd = extract(
      '<meta name="company" content="' + name + '"><h1>' + name + "</h1>" +
      "<main>Python PYTHON Java JavaScript TypeScript React Vue Docker Redis</main>",
      "https://example.org/" + "x".repeat(1200),
    );
    expect(jd.title).toBe("🧪".repeat(200));
    expect(jd.company).toBe(jd.title);
    expect(jd.source_url).toHaveLength(1000);
    expect(jd.role_category.length).toBeLessThanOrEqual(64);
    expect(jd.tags).toHaveLength(5);
    expect(new Set(jd.tags).size).toBe(5);
  });

  it("requires ten real characters after cleanup", () => {
    expect(() => extract("<p>  🧪🧪🧪🧪🧪  </p>")).toThrow(/description/);
    expect(extract("<p>1234567890</p>").raw_content).toBe("1234567890");
  });
});

describe("role inference", () => {
  it.each([
    ["QA Automation Engineer", "", "sdet"],
    ["Software Development Engineer in Test", "backend", "sdet"],
    ["测开工程师", "后端系统", "sdet"],
    ["Back-end Engineer", "Collaborate with frontend developers.", "backend"],
    ["Java 开发工程师", "协助前端团队", "backend"],
    ["React Developer", "Build UI for AI apps", "frontend"],
    ["前端研发", "自动化测试", "frontend"],
    ["Full-Stack Developer", "", "fullstack"],
    ["Machine Learning Engineer", "", "ai_engineer"],
    ["平台工程师", "负责大模型训练", "ai_engineer"],
    ["Engineer", "No special requirements.", "sdet"],
  ])("picks the role for %s", (title, body, role) => {
    expect(inferRoleCategory(title, body)).toBe(role);
  });
});
