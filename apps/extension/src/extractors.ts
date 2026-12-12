import { detectOutsourcing } from "./outsourcing";

export type RoleCategory = "sdet" | "backend" | "frontend" | "fullstack" | "ai_engineer";

export interface JDCreate {
  title: string;
  company: string;
  location?: string;
  salary_range?: string;
  role_category: RoleCategory;
  source_type: "browser_extension";
  source_url: string;
  raw_content: string;
  tags: string[];
}

export interface JobCardCandidate extends Pick<JDCreate, "title" | "company" | "location" | "salary_range"> {
  detailUrl: string;
  summary: string;
  outsourcingReason: string | null;
}

export interface ExtractedJob {
  jd: JDCreate;
  mode: "selection" | "site" | "fallback";
}

interface Selectors {
  title: string[];
  company: string[];
  description: string[];
}

const bossCompanyAndRole = ".job-detail-box .boss-info-attr";

// Try selectors in priority order, independently for each field.
const sites: Record<string, Selectors> = {
  "zhipin.com": {
    title: [
      ".job-detail-box .job-name", ".job-detail-header .job-name", ".job-detail-box .name",
      ".job-primary .name h1", ".job-banner .name h1", ".job-name", ".job-title",
    ],
    company: [
      ".job-detail-box .company-name", bossCompanyAndRole, ".job-detail-info .company-name",
      ".sider-company .company-info .name", ".company-info .name", ".info-company .name",
      ".company-name", ".company-info a",
    ],
    description: [
      ".job-detail-body .desc", ".job-detail-box .desc", ".job-detail-section .desc",
      ".job-detail-box p.desc", ".job-sec-text", ".job-sec .text", ".job-detail .text", ".job-description",
    ],
  },
  "lagou.com": {
    title: [".job-name .name", ".job-name h1", ".job-name", ".position-name"],
    company: [
      ".job-name .company", ".job_company .fl-cn", ".job_company h2",
      ".company-name", ".position-content .company",
    ],
    description: ["#job_detail .job_bt", ".job_bt", ".job-description"],
  },
  "liepin.com": {
    title: [".job-title-box .name", ".job-title .name", ".job-title", ".job-name"],
    company: [".company-name", ".company-info h3", ".company-intro-container .name", ".company-title"],
    description: [".job-describe-box .content", ".job-describe-box", ".job-description"],
  },
  "maimai.cn": {
    title: [".job-title", ".job-name", ".position-name", '[class*="jobTitle"]'],
    company: [".company-name", ".company-title", '[class*="companyName"]'],
    description: [".job-description", ".job-desc", ".job-content", '[class*="jobDesc"]'],
  },
  "linkedin.com": {
    title: [
      ".job-details-jobs-unified-top-card__job-title",
      ".jobs-unified-top-card__job-title",
      ".top-card-layout__title",
      ".topcard__title",
    ],
    company: [
      ".job-details-jobs-unified-top-card__company-name",
      ".jobs-unified-top-card__company-name",
      ".topcard__org-name-link",
      ".topcard__flavor a",
    ],
    description: [
      "#job-details", ".jobs-description__content", ".jobs-description-content__text",
      ".show-more-less-html__markup", ".description__text",
    ],
  },
};

const roles: [RoleCategory, RegExp][] = [
  ["sdet", /\b(sdet|qa|quality assurance|test automation|test(ing)? engineer|engineer in test|software tester)\b|测试|测开/i],
  ["fullstack", /\bfull[ -]?stack\b|全栈/i],
  ["frontend", /\bfront[ -]?end\b|前端/i],
  ["backend", /\bback[ -]?end\b|后端|后台开发|服务端/i],
  ["ai_engineer", /\b(ai|ml|llm|nlp|machine learning|deep learning|artificial intelligence)\b|人工智能|算法|大模型|机器学习|深度学习/i],
  ["frontend", /\b(react|vue|angular)\s*(developer|engineer|开发|工程师)/i],
  ["backend", /\b(java|python|go(lang)?|node\.?js)\s*(developer|engineer|开发|工程师)/i],
];

export function inferRoleCategory(title: string, rawContent: string): RoleCategory {
  for (const text of [title, rawContent]) {
    const match = roles.find(([, pattern]) => pattern.test(text));
    if (match) return match[0];
  }
  return "sdet";
}

const skills = [
  "Playwright", "Selenium", "pytest", "Python", "Java", "TypeScript", "JavaScript",
  "React", "Vue", "Node.js", "Go", "FastAPI", "Rust", "SQL", "Redis", "Docker", "Kubernetes",
  "LLM", "RAG", "PyTorch", "CI/CD",
];

function inferTags(role: RoleCategory, text: string): string[] {
  const tags: string[] = [role];
  for (const skill of skills) {
    if (new RegExp("\\b" + skill.replace(".", "\\.") + "\\b", "i").test(text)) tags.push(skill);
    if (tags.length === 5) break;
  }
  if (tags.length === 1) tags.push("Engineering");
  return tags;
}

function normalize(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function normalizeLines(text: string): string {
  return text.split("\n").map(normalize).filter(Boolean).join("\n");
}

const jobLists = ".similar-job-wrapper, .recommend-job-list, .job-list-box";
const jobCards = ".job-card-wrapper, .job-card-box, li.job-card-left, .search-job-result li, .job-list-box li";
const pageChrome = `header, aside, nav, footer, [role="navigation"], [role="complementary"],
  [role="banner"], [role="contentinfo"], .search-job-result, ${jobLists}`;

// Keep structural line breaks for the JD parser, including in DOMs without innerText.
function readText(element: Element, separate = false): string {
  if (element.matches("script, style, noscript, template, svg, [hidden], [aria-hidden=true]")) {
    return "";
  }
  let text = "";
  for (const node of element.childNodes) {
    if (node.nodeType === 1) {
      const child = node as Element;
      if (!child.matches(pageChrome)) {
        const value = readText(child, separate);
        text += separate ? " " + value + " " : value;
      }
    }
    if (node.nodeType === 3) text += node.textContent?.replace(/\s+/g, " ") ?? "";
  }
  return element.matches("br, p, div, li, section, h1, h2, h3, h4, tr") ? "\n" + text + "\n" : text;
}

function firstText(root: Document | Element, selectors: string[], field: keyof Selectors | "metadata" = "metadata"): string {
  const minLength = field === "description" ? 10 : 1;
  for (const selector of selectors) {
    for (const element of root.querySelectorAll(selector)) {
      // Related or list cards can also match selectors outside the active detail pane.
      if (root.nodeType === 9 && element.closest(jobLists + ", " + jobCards)) continue;
      const raw = element.getAttribute("content") ?? readText(element, field === "metadata");
      const text = normalizeLines(selector.endsWith(".boss-info-attr") ? raw.split("·", 1)[0] : raw);
      if (Array.from(text).length >= minLength) return text;
    }
  }
  return "";
}

// Pydantic counts Unicode code points. Avoid splitting surrogate pairs at a limit.
function clamp(value: string, max: number): string {
  return Array.from(value).slice(0, max).join("").trim();
}

export class MissingDescriptionError extends Error {}
export const UNTITLED_JOB = "Untitled job";
export const UNKNOWN_COMPANY = "Unknown";

const locations = [
  ".job-detail-box .job-area", ".job-detail-header .text-city", ".job-primary .text-city",
  ".job-detail-box .text-city", ".job-area", ".job-area-wrapper", ".text-city", ".job-location", ".job-address .city",
  ".job_request .city", ".job-properties .city", ".topcard__flavor--bullet",
  ".job-details-jobs-unified-top-card__tertiary-description-container .tvm__text",
  '[itemprop="addressLocality"]', ".location-address", ".work-address", ".city", ".location",
];
const salaries = [
  ".job-detail-box .salary", ".job-detail-header .salary", ".job-primary .salary", ".salary",
  ".job-salary", ".position-salary", ".salary-range", ".compensation__salary", '[itemprop="baseSalary"]',
];
const headers = [".job-detail-header", ".job-primary", ".job-banner", ".job_request", ".job-title-box", ".job-header", "h1"];
const salaryPattern = /面议|(?:\d+(?:\.\d+)?\s*[k千万]?\s*[-~～–—至]\s*)?\d+(?:\.\d+)?\s*(?:[k千万]元?|元)(?:\s*\/\s*[年月天日时周])?(?:\s*[·•×x*]\s*\d+\s*薪)?/i;

function jobMetadata(root: Document | Element, header: string): Pick<JDCreate, "location" | "salary_range"> {
  const area = firstText(root, locations)
    || header.match(/(?:工作地点|工作地址|工作城市|城市|地点)\s*[:：]?\s*([^\s,，|]+)/)?.[1]
    || header.match(/(?:^|[\s【\[|])([\u4e00-\u9fa5]{2,7})(?=[·•】\]])/)?.[1]
    || header.match(/(?:^|[\s|])([\u4e00-\u9fa5]{2,3}|[\u4e00-\u9fa5]{2,6}市)[\s|]+(?:\d+(?:[-~]\d+)?年|经验不限|不限|本科|大专|硕士)/)?.[1]
    || header.match(/(?:^|[\s|])(北京|上海|广州|深圳|杭州|成都|重庆|武汉|南京|西安|苏州|天津|长沙|厦门|[\u4e00-\u9fa5]{2,6}市)(?=$|[\s|])/)?.[1]
    || "";
  const city = normalize(area)
    .replace(/^(?:工作地点|工作地址|工作城市|城市|地点|Location)\s*[:：]?\s*/i, "")
    .replace(/^【|^\[|^.*?省/, "")
    .split(/[·•|/，,】\]]|市(?!$)|(?<=[\u4e00-\u9fa5])[-\s]/, 1)[0].replace(/市$/, "");
  const pay = normalize(firstText(root, salaries)).replace(/^(?:薪资范围|薪资|月薪|Salary)\s*[:：]?\s*/i, "");
  const salary = /[$€£]/.test(pay) ? pay : (pay || header).match(salaryPattern)?.[0] ?? pay;
  return {
    ...(city && { location: clamp(city, 100) }),
    ...(salary && { salary_range: clamp(salary, 100) }),
  };
}

export function extractJobDescription(
  doc: Document,
  url: string,
  selectedText = doc.defaultView?.getSelection()?.toString() ?? "",
  card?: JobCardCandidate,
): ExtractedJob {
  const hostname = new URL(url).hostname;
  const site = Object.entries(sites).find(([domain]) =>
    hostname === domain || hostname.endsWith("." + domain),
  )?.[1] ?? { title: [], company: [], description: [] };
  const title = clamp(normalize(firstText(doc, [...site.title, "h1"], "title") || card?.title || doc.title) || UNTITLED_JOB, 200);
  const company = firstText(doc, [
    ...site.company, '[itemprop="hiringOrganization"]', 'meta[name="company"]',
  ], "company") || card?.company || firstText(doc, ['meta[property="og:site_name"]'], "company");
  const selection = normalizeLines(selectedText);
  const hasSelection = Array.from(selection).length >= 10;
  const description = hasSelection ? selection : firstText(doc, site.description, "description");
  const rawContent = description || firstText(doc, ["main", "article", "body"], "description");
  if (!rawContent) {
    throw new MissingDescriptionError("No description found.");
  }
  const role = inferRoleCategory(title, rawContent);
  return {
    mode: hasSelection ? "selection" : description ? "site" : "fallback",
    jd: {
      title,
      company: clamp(normalize(company) || UNKNOWN_COMPANY, 200),
      ...(card && { location: card.location, salary_range: card.salary_range }),
      ...jobMetadata(doc, firstText(doc, headers)),
      role_category: role,
      source_type: "browser_extension",
      source_url: clamp(url, 1000),
      raw_content: rawContent,
      tags: inferTags(role, title + " " + rawContent),
    },
  };
}

// Both the page scanner and the message handler constrain requests to Boss detail pages.
export function bossDetailUrl(href: string, pageUrl: string): URL | null {
  try {
    const page = new URL(pageUrl);
    const url = new URL(href, page);
    if (url.origin !== page.origin || !/^https?:$/.test(url.protocol) || url.username || url.password ||
        !/(^|\.)zhipin\.com$/.test(url.hostname) || !/^\/job_detail\/[^/]+$/.test(url.pathname)) return null;
    return url;
  } catch {
    return null;
  }
}

function visible(element: HTMLElement): boolean {
  if (element.closest("[hidden], [aria-hidden=true]")) return false;
  const view = element.ownerDocument.defaultView;
  if (view && element.checkVisibility) return element.checkVisibility({ checkVisibilityCSS: true });
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const style = view?.getComputedStyle(node) ?? node.style;
    if (style.display === "none" || style.visibility === "hidden") return false;
  }
  return true;
}

export function extractJobListCards(doc: Document, pageUrl: string): JobCardCandidate[] {
  const cards: JobCardCandidate[] = [];
  const seen = new Set<string>();
  const link = 'a[href*="/job_detail/"]';
  for (const card of doc.querySelectorAll<HTMLElement>(jobCards)) {
    const anchor = card.matches(link) ? card : card.querySelector<HTMLElement>(link);
    if (!anchor) continue;
    const url = bossDetailUrl(anchor.getAttribute("href")!, pageUrl);
    if (!url || seen.has(url.pathname) || !visible(card)) continue;
    const title = clamp(normalize(firstText(card, [".job-name", ".job-title", ".job-info .name"], "title")
      || anchor.title || normalizeLines(readText(anchor)).split("\n")[0]), 200);
    const company = clamp(normalize(firstText(card, [
      ".company-name", ".company-info .name", ".info-company .name", ".company-text", ".boss-info-attr",
    ], "company")), 200);
    if (!title || !company) continue;
    seen.add(url.pathname);
    const summary = normalize(readText(card, true));
    cards.push({
      title, company, ...jobMetadata(card, summary), detailUrl: url.href,
      summary: clamp(summary, 500), outsourcingReason: detectOutsourcing(company, title),
    });
  }
  return cards;
}
