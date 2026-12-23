import { ChatError, mapMessage } from "../../chat/client";
import type { ChatMessage } from "../../chat/types";
import type { PanelOptions } from "../protocol";

export type Upload = { file: File; version: number; analysis: boolean };
const types: Record<string, RegExp> = {
  "text/plain": /\.txt$/i, "application/pdf": /\.pdf$/i,
  "image/jpeg": /\.jpe?g$/i, "image/png": /\.png$/i,
};

/** The recipient can narrow after selection, never broaden without a new selection. */
export function selectUpload(file: File, version: number, analysis: boolean): Upload {
  if (file.size > 10 * 1024 * 1024) throw new ChatError("file_too_large", 413);
  if (!file.size || !Object.hasOwn(types, file.type) || !types[file.type].test(file.name)) {
    throw new ChatError("invalid_file", 422);
  }
  return { file, version, analysis: analysis && !file.type.startsWith("image/") };
}

async function request(options: PanelOptions, token: string, query: string, body?: FormData, signal?: AbortSignal) {
  const endpoint = options.apiOrigin + "/api/live-chat/v1/" + encodeURIComponent(options.projectKey) + "/attachments";
  const response = await fetch(endpoint + query, {
    method: body ? "POST" : "GET",
    headers: { Authorization: "Bearer " + token },
    body, credentials: "omit", redirect: "error", cache: "no-store",
    // The hosted /c/ POST needs a real Origin without disclosing the path or token.
    referrerPolicy: body ? "strict-origin" : "no-referrer",
    signal: signal ?? AbortSignal.timeout(45_000),
  });
  if (response.ok) return response;
  const data = await response.json().catch(() => ({}));
  throw new ChatError(data?.error ?? "unavailable", response.status, {
    ...data, retry_after: response.headers.get("Retry-After") ?? data?.retry_after,
  });
}

// The visitor endpoint exposes attachment keys only on the visitor's own messages.
export function visitorUpload(message: ChatMessage) {
  return !!message.authorEmail && message.authorEmail !== "shop" && message.authorEmail !== "system" &&
    !message.system && !message.agent && !message.deleted && /^lc_[0-9a-f]{32}$/.test(message.attachmentKey ?? "");
}

export async function uploadFile(
  options: PanelOptions, token: string, upload: Upload, clientId: string, text: string, pageUrl: string | undefined, signal: AbortSignal,
) {
  const data = new FormData();
  data.set("file", upload.file);
  data.set("client_id", clientId);
  data.set("body", text);
  if (pageUrl) data.set("page_url", pageUrl);
  data.set("version", String(upload.version));
  data.set("analysis", String(upload.analysis));
  const result = await request(options, token, "", data, signal);
  const message = mapMessage((await result.json()).message);
  if (message.id !== clientId || !visitorUpload(message)) throw new ChatError("unavailable", 503);
  return message;
}

export async function downloadFile(
  options: PanelOptions, token: string, threadId: string, key: string, name: string, current: () => boolean,
) {
  const query = new URLSearchParams({ thread_id: threadId, key });
  const result = await request(options, token, "?" + query);
  const content = await result.blob();
  if (!current()) return;
  const link = document.createElement("a");
  link.download = name;
  link.href = URL.createObjectURL(content);
  try { link.click(); }
  finally { window.setTimeout(() => URL.revokeObjectURL(link.href), 30_000); }
}
