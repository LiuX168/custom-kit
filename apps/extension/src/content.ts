import { extractJobDescription, type JDCreate } from "./extractors";

export type ExtractionResult = JDCreate | { error: string };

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
    respond({ error: error instanceof Error ? error.message : "Could not read this listing." });
  }
}

chrome.runtime.onMessage.addListener(onMessage);
