import {
  bossDetailUrl, extractJobDescription, extractJobListCards, MissingDescriptionError,
  type ExtractedJob, type JobCardCandidate, type JDCreate,
} from "./extractors";
import { detectOutsourcing } from "./outsourcing";

type ExtractionError = { error: "noDescription" | "unreadable" };
export type ExtractionResult = ExtractedJob | ExtractionError;
export type ListResult = { cards: JobCardCandidate[] } | ExtractionError;
export type DetailResult = { jd: JDCreate; outsourcingReason: string | null }
  | ExtractionError | { error: "verification_required" };
let cards: JobCardCandidate[] = [];

function needsVerification(doc: Document): boolean {
  if (/安全验证|身份验证|人机验证|登录|验证码|captcha|verification|sign in|log ?in/i.test(doc.title)) return true;
  if (doc.querySelector('form[action*="login"], .login-page, #captcha, .captcha, .geetest_panel, iframe[src*="captcha"], input[type="password"]')) {
    return true;
  }
  // A detached page can include inline scripts with unused login prompts.
  doc.querySelectorAll("script, style, template, noscript").forEach((node) => node.remove());
  return /请先?登录|登录后(?:查看|可见)|安全验证|人机验证|请完成.{0,8}验证|请输入验证码|访问过于频繁|拖动滑块|verify you are human|captcha|login required/i
    .test(doc.body.textContent ?? "");
}

async function fetchJobDetail(href: string): Promise<DetailResult> {
  const url = bossDetailUrl(href, window.location.href);
  if (!url) return { error: "unreadable" };
  // Do not follow a redirect to a login or challenge page, even on another origin.
  const response = await fetch(url.href, {
    credentials: "include", mode: "same-origin", redirect: "manual", signal: AbortSignal.timeout(15000),
  });
  if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)
      || [401, 403, 429].includes(response.status)
      || /\/(?:login|passport|verify|captcha|security-check)\b/i.test(response.url)) {
    return { error: "verification_required" };
  }
  const doc = new DOMParser().parseFromString(await response.text(), "text/html");
  if (needsVerification(doc)) return { error: "verification_required" };
  if (!response.ok) return { error: "unreadable" };

  const card = cards.find((item) => item.detailUrl === url.href);
  const { jd } = extractJobDescription(doc, url.origin + url.pathname, "", card);
  return { jd, outsourcingReason: detectOutsourcing(jd.company, jd.title, jd.raw_content) };
}

function failure(error: unknown): ExtractionError {
  return { error: error instanceof MissingDescriptionError ? "noDescription" : "unreadable" };
}

function onMessage(
  message: { type?: string; url?: string },
  _sender: chrome.runtime.MessageSender,
  respond: (result: ExtractionResult | ListResult | DetailResult) => void,
): boolean | void {
  try {
    if (message?.type === "EXTRACT_JD") {
      respond(extractJobDescription(document, window.location.href));
    } else if (message?.type === "EXTRACT_JOB_LIST") {
      cards = extractJobListCards(document, window.location.href);
      respond({ cards });
    } else if (message?.type === "FETCH_JOB_DETAIL" && typeof message.url === "string") {
      void fetchJobDetail(message.url).catch(failure).then(respond);
      return true; // Keep this message channel open for the asynchronous response.
    }
  } catch (error) {
    respond(failure(error));
  }
}

// A popup can send many messages. Replace its listener on reinjection in this isolated world.
const scope = globalThis as typeof globalThis & { customKitListener?: typeof onMessage };
if (scope.customKitListener) chrome.runtime.onMessage.removeListener(scope.customKitListener);
scope.customKitListener = onMessage;
chrome.runtime.onMessage.addListener(onMessage);
