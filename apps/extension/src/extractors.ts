export type RoleCategory = "sdet" | "backend" | "frontend" | "fullstack" | "ai_engineer";

export interface JDCreate {
  title: string;
  company: string;
  role_category: RoleCategory;
  source_type: "browser_extension";
  source_url: string;
  raw_content: string;
  tags: string[];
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
const pageChrome = `header, aside, nav, footer, [role="navigation"], [role="complementary"],
  [role="banner"], [role="contentinfo"], .search-job-result, ${jobLists}`;

// Keep structural line breaks for the JD parser, including in DOMs without innerText.
function readText(element: Element): string {
  if (element.matches("script, style, noscript, template, svg, [hidden], [aria-hidden=true]")) {
    return "";
  }
  let text = "";
  for (const node of element.childNodes) {
    if (node.nodeType === 1) {
      const child = node as Element;
      if (!child.matches(pageChrome)) text += readText(child);
    }
    if (node.nodeType === 3) text += node.textContent?.replace(/\s+/g, " ") ?? "";
  }
  return element.matches("br, p, div, li, section, h1, h2, h3, h4, tr") ? "\n" + text + "\n" : text;
}

function firstText(doc: Document, selectors: string[], field: keyof Selectors): string {
  const minLength = field === "description" ? 10 : 1;
  for (const selector of selectors) {
    for (const element of doc.querySelectorAll(selector)) {
      // Related or list cards can also match selectors outside the active detail pane.
      if (element.closest(jobLists)) continue;
      const raw = element.getAttribute("content") ?? readText(element);
      const text = normalizeLines(selector === bossCompanyAndRole ? raw.split("·", 1)[0] : raw);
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

export function extractJobDescription(
  doc: Document,
  url: string,
  selectedText = doc.defaultView?.getSelection()?.toString() ?? "",
): ExtractedJob {
  const hostname = new URL(url).hostname;
  const site = Object.entries(sites).find(([domain]) =>
    hostname === domain || hostname.endsWith("." + domain),
  )?.[1] ?? { title: [], company: [], description: [] };
  const title = clamp(normalize(firstText(doc, [...site.title, "h1"], "title") || doc.title) || UNTITLED_JOB, 200);
  const company = firstText(doc, [
    ...site.company, '[itemprop="hiringOrganization"]', 'meta[name="company"]', 'meta[property="og:site_name"]',
  ], "company");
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
      role_category: role,
      source_type: "browser_extension",
      source_url: clamp(url, 1000),
      raw_content: rawContent,
      tags: inferTags(role, title + " " + rawContent),
    },
  };
}
