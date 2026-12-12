// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { extractJobDescription, extractJobListCards, inferRoleCategory } from "../extractors";
import { detectOutsourcing } from "../outsourcing";

function extract(html: string, url = "https://jobs.example.org/42", selectedText?: string) {
  return extractJobDescription(new DOMParser().parseFromString(html, "text/html"), url, selectedText);
}

describe("site adapters", () => {
  it("reads only the active Boss直聘 job in a split-pane search", () => {
    const { jd, mode } = extract(`
      <main class="search-job-result">
        <div class="job-list-box">
          <span class="job-name">前端开发</span><span class="company-name">其他公司</span>
          <span class="job-area">北京</span><span class="salary">10-15K</span>
          <p>使用 React 开发招聘网站。</p>
        </div>
        <aside class="job-detail-box job-detail">
          <header class="job-detail-header"><span class="job-name">后端工程师</span>25-40K·14薪
            <span class="text-city">深圳·南山区·科技园</span>
          </header>
          <div class="boss-info-attr">星海科技 · 研发总监</div>
          <div class="job-detail-body">
            <p class="desc">开发 Java 服务。<br>维护 Redis 集群。</p>
          </div>
          <div class="similar-job-wrapper">
            <span class="job-name">算法工程师</span><span class="company-name">推荐公司</span>
            <p>使用 Python 训练大模型。</p>
          </div>
        </aside>
      </main>`, "https://www.zhipin.com/web/geek/job");

    expect(mode).toBe("site");
    expect(jd).toMatchObject({
      title: "后端工程师",
      company: "星海科技",
      location: "深圳",
      salary_range: "25-40K·14薪",
      raw_content: "开发 Java 服务。\n维护 Redis 集群。",
      role_category: "backend",
      tags: ["backend", "Java", "Redis"],
    });
  });

  it("preserves middle dots in company names and removes recommendations inside the description", () => {
    const { jd, mode } = extract(`
      <div class="job-detail-box">
        <span class="company-name">云杉·科技</span>
        <div class="boss-info-attr">招聘方 · HR</div>
        <div class="desc">维护自动化测试基础设施。<div class="similar-job-wrapper">其他职位</div></div>
      </div>`, "https://www.zhipin.com/web/geek/job-recommend");
    expect(mode).toBe("site");
    expect(jd).toMatchObject({ company: "云杉·科技", raw_content: "维护自动化测试基础设施。" });
  });

  it("extracts a complete JDCreate from a Boss直聘 detail page", () => {
    const url = "https://www.zhipin.com/job_detail/42.html";
    const { jd, mode } = extract(`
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

    expect(mode).toBe("site");
    expect(jd).toStrictEqual({
      title: "高级 测试开发工程师",
      company: "星海科技",
      salary_range: "20-30K",
      role_category: "sdet",
      source_type: "browser_extension",
      source_url: url,
      raw_content: "使用 Python 和 Playwright\n维护自动化测试系统。",
      tags: ["sdet", "Playwright", "Python"],
    });
  });

  it("keeps header metadata separate from selected text and skills", () => {
    const { jd } = extract('<div class="job-detail-header">测试开发 工作地点：杭州市 3-5年 18-25K</div>',
      "https://www.zhipin.com/job_detail/a.html", "开发自动化用例，熟悉 Selenium。");
    expect(jd).toMatchObject({ location: "杭州", salary_range: "18-25K", tags: ["sdet", "Selenium"] });
  });

  it("cleans address and pay labels and ignores experience ranges", () => {
    const { jd } = extract('<div class="location-address">广东省广州市天河区</div>' +
      '<span class="salary">月薪：15-25K·13薪</span><main>负责 Python 测试工具研发。</main>');
    expect(jd.location).toBe("广州");
    expect(jd.salary_range).toBe("15-25K·13薪");
    const plain = extract("<h1>后端工程师 3-5年</h1><main>负责开发和维护内部平台。</main>").jd;
    expect(plain.salary_range).toBeUndefined();
    expect(plain.location).toBeUndefined();
  });

  it("limits optional fields to 100 Unicode characters", () => {
    const value = "🌳".repeat(105);
    const { jd } = extract('<span class="job-location">' + value + '</span><span class="salary">' + value +
      "</span><main>Build internal tools.</main>");
    expect(jd.location).toBe("🌳".repeat(100));
    expect(jd.salary_range).toBe(jd.location);
  });

  it("reads the LinkedIn detail pane instead of neighboring job cards", () => {
    const { jd } = extract(`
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
    const { jd } = extract(`
      <h2 class="top-card-layout__title">Full Stack Developer</h2>
      <a class="topcard__org-name-link">Orchid</a>
      <div class="show-more-less-html__markup">Build services with Node.js.</div>`,
      "https://linkedin.com/jobs/view/1");
    expect(jd).toMatchObject({ title: "Full Stack Developer", company: "Orchid", role_category: "fullstack" });
  });

  it("separates the Lagou title, company and job requirements", () => {
    const { jd } = extract(`
      <div class="job-name">
        <div class="company">云杉</div><span class="name">后端开发</span>
      </div>
      <div class="job_request"><span class="salary">20k-35k</span><span class="city">上海</span></div>
      <dl id="job_detail"><dd class="job_bt"><p>熟悉 Java、Redis 和 SQL。</p></dd></dl>`,
      "https://www.lagou.com/jobs/123.html");
    expect(jd).toMatchObject({
      title: "后端开发", company: "云杉", role_category: "backend", raw_content: "熟悉 Java、Redis 和 SQL。",
      location: "上海", salary_range: "20k-35k",
    });
  });

  it("reads the Liepin description without the section heading", () => {
    const { jd } = extract(`
      <div class="job-title-box"><span class="name">大模型工程师</span></div>
      <a class="company-name">星河</a>
      <div class="job-describe-box">
        <h2>岗位职责</h2><div class="content">负责 LLM 推理服务开发</div>
      </div>`, "https://www.liepin.com/job/45.shtml");
    expect(jd).toMatchObject({
      title: "大模型工程师", company: "星河", raw_content: "负责 LLM 推理服务开发", role_category: "ai_engineer",
    });
  });

  it("recognizes a Maimai job card", () => {
    const { jd } = extract(`
      <div class="job-title">全栈工程师</div>
      <div class="company-name">青禾</div>
      <div class="job-desc">参与前端和后端系统的开发。</div>`, "https://maimai.cn/jobs/789");
    expect(jd).toMatchObject({ title: "全栈工程师", company: "青禾", role_category: "fullstack" });
  });

  it.each(["lagou.com", "liepin.com", "maimai.cn"])("prefers the description inside a %s wrapper", (host) => {
    const { jd, mode } = extract(`
      <div class="job-detail">薪资、福利与推荐职位
        <div class="job-description">负责开发和维护内部平台。</div>
      </div>`, "https://" + host + "/jobs/1");
    expect(mode).toBe("site");
    expect(jd.raw_content).toBe("负责开发和维护内部平台。");
  });
});

describe("outsourcing signals", () => {
  it("recognizes vendors and staffing keywords within longer names", () => {
    for (const name of ["中软国际", "软通动力", "法本", "pAcTeRa", "京北方", "wicresoft", "FESCO", "Adecco", "位来小猎",
      "人力", "外包", "劳务", "派遣", "人才服务", "猎头", "人事代理", "外服"]) {
      expect(detectOutsourcing("上海" + name + "有限公司", "开发"), name).toBeTruthy();
    }
  });

  it("checks titles and the full job description for dispatch and contracts", () => {
    for (const signal of ["华为OD", "OD", "驻场", "第三方派驻", "外派", "签三方", "第三方合同", "三方合同",
      "入驻甲方", "银行驻场", "第三方外包", "劳务派遣", "外协", "驻点"]) {
      expect(detectOutsourcing("青禾", signal + "开发"), signal).toBeTruthy();
      expect(detectOutsourcing("青禾", "工程师", "在客户公司工作，" + signal), signal).toBeTruthy();
    }
  });

  it("allows integrations, third-party libraries and embedded OD letters", () => {
    expect(detectOutsourcing("青禾", "Node.js Developer", "集成第三方工具/API，使用第三方API和第三方库。")).toBeNull();
  });
});

describe("current Boss job list", () => {
  it("reads mixed visible cards once and rejects unrelated, missing or foreign detail links", () => {
    const doc = new DOMParser().parseFromString('' +
      '<ul class="search-job-result">' +
      '<li class="job-card-wrapper"><div class="job-card-box">' +
        '<a class="job-card-left" href="/job_detail/aa.html?lid=1">' +
          '<span class="job-name">测试开发</span><span class="job-area">上海·浦东新区</span>' +
          '<span class="salary">20-35K·15薪</span><ul class="tag-list"><li>Python</li><li>本科</li></ul>' +
        '</a><h3 class="company-name"><a>星海科技</a></h3></div></li>' +
      '<li class="job-card-left"><a href="/job_detail/bb.html">前端开发</a><span class="company-name">中软国际</span></li>' +
      '<li><a href="/job_detail/cc.html" class="job-title">华为OD</a><span class="company-name">青禾</span></li>' +
      '<li><a href="/job_detail/aa.html?lid=2">重复</a><span class="company-name">其他公司</span></li>' +
      '<li hidden><a href="/job_detail/dd.html">隐藏</a><span class="company-name">其他公司</span></li>' +
      '<li style="display:none"><a href="/job_detail/ee.html">隐藏</a><span class="company-name">其他公司</span></li>' +
      '<li><a href="https://other.test/job_detail/ff.html">站外</a><span class="company-name">其他公司</span></li>' +
      '<li><a href="/company/gg.html">无详情</a><span class="company-name">其他公司</span></li></ul>', "text/html");
    const cards = extractJobListCards(doc, "https://www.zhipin.com/web/geek/job");
    expect(cards).toHaveLength(3);
    expect(cards[0]).toMatchObject({
      title: "测试开发", company: "星海科技", location: "上海", salary_range: "20-35K·15薪",
      detailUrl: "https://www.zhipin.com/job_detail/aa.html?lid=1", outsourcingReason: null,
    });
    expect(cards[0].summary).toContain("Python");
    expect(cards[1].outsourcingReason).toBe("中软国际");
    expect(cards[2].outsourcingReason).toBe("华为OD");
    expect(extractJobListCards(doc, "https://fakezhipin.com/")).toEqual([]);
  });
});

describe("selected text", () => {
  const url = "https://www.zhipin.com/web/geek/jobs";
  const html = '<div class="job-sec-text">Build Python services.</div>';

  it("uses a normalized selection before a matching site description", () => {
    const { jd, mode } = extract(html, url, "  Build   APIs\r\n\n  with Go.  ");
    expect(mode).toBe("selection");
    expect(jd.raw_content).toBe("Build APIs\nwith Go.");
    expect(jd.tags).toEqual(["sdet", "Go"]);
  });

  it("requires ten Unicode characters after normalization", () => {
    expect(extract(html, url, "   " + "🧪".repeat(9) + "   ").mode).toBe("site");
    expect(extract(html, url, "1234567890").mode).toBe("selection");
  });

  it("reads the current selection on other sites when no text is passed", () => {
    document.body.innerHTML = "<main>Other content <p>Develop internal tools.</p></main>";
    const selection = window.getSelection()!;
    selection.selectAllChildren(document.querySelector("p")!);
    try {
      const { jd, mode } = extractJobDescription(document, "https://jobs.example.org/42");
      expect(mode).toBe("selection");
      expect(jd.raw_content).toBe("Develop internal tools.");
    } finally {
      selection.removeAllRanges();
      document.body.replaceChildren();
    }
  });
});

describe("generic extraction and JDCreate limits", () => {
  it.each(["main", "body"])("marks a <%s> fallback and filters page chrome and job lists", (container) => {
    const { jd, mode } = extract(`
      <${container}>
        <header>Page banner</header><aside>Side links</aside><nav>Navigation</nav><footer>Legal</footer>
        <div role="navigation">Menu</div><div role="complementary">Related</div>
        <div role="banner">Account</div><div role="contentinfo">Copyright</div>
        <div class="similar-job-wrapper">Similar</div><div class="recommend-job-list">Suggested</div>
        <div class="job-list-box">Other jobs</div><div class="search-job-result">Search</div>
        <div class="job-detail">Develop internal tools.</div>
      </${container}>`, "https://www.zhipin.com/web/geek/job");
    expect(mode).toBe("fallback");
    expect(jd.raw_content).toBe("Develop internal tools.");
  });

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
    const { jd, mode } = extractJobDescription(doc, "https://careers.example.com/openings/1");
    expect(mode).toBe("fallback");
    expect(jd.company).toBe("Oak & Pine");
    expect(jd.raw_content).toBe("Build APIs.\nDeploy services.");
    expect(doc.documentElement.outerHTML).toBe(original);
  });

  it("falls back per field to document.title, company metadata and article", () => {
    const { jd, mode } = extract(`
      <title>Platform   Engineer</title>
      <meta name="company" content="Pine">
      <meta property="og:site_name" content="Job site">
      <main>Wait</main>
      <article>Build a reliable backend.</article>`, "https://lagou.com/jobs/43");
    expect(mode).toBe("fallback");
    expect(jd).toMatchObject({
      title: "Platform Engineer", company: "Pine", raw_content: "Build a reliable backend.",
      role_category: "backend",
    });
  });

  it("falls back to body text and ignores site lookalikes in the URL", () => {
    const { jd } = extract(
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
    const { jd } = extract(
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
    expect(extract("<p>1234567890</p>").jd.raw_content).toBe("1234567890");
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
