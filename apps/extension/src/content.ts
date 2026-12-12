import { extractJobDescription, MissingDescriptionError, type ExtractedJob } from "./extractors";

export type ExtractionResult = ExtractedJob | { error: "noDescription" | "unreadable" };

function onMessage(
  message: { type?: string },
  _sender: chrome.runtime.MessageSender,
  respond: (result: ExtractionResult) => void,
): void {
  if (message?.type !== "EXTRACT_JD") return;
  // The next popup injects a fresh script, even on the same tab.
  chrome.runtime.onMessage.removeListener(onMessage);
  try {
    respond(extractJobDescription(document, window.location.href));
  } catch (error) {
    respond({ error: error instanceof MissingDescriptionError ? "noDescription" : "unreadable" });
  }
}

chrome.runtime.onMessage.addListener(onMessage);
