// Retry a provider stream that was cut short (malformed SSE / no finish_reason).
const RETRY_PREFIX = "Provider returned an error: stream interrupted (";
const TRUNCATED_STREAM = /malformed server-sent event JSON|malformed newline-delimited JSON|stream ended without finish_reason|stream ended before message_stop|stream ended before a terminal response event/i;

function isTruncatedStreamError(msg) {
  if (!msg || msg.role !== "assistant" || msg.stopReason !== "error") return false;
  const errorMessage = String(msg.errorMessage == null ? "" : msg.errorMessage);
  if (!errorMessage || errorMessage.startsWith(RETRY_PREFIX)) return false;
  return TRUNCATED_STREAM.test(errorMessage);
}

export default function (pi) {
  if (typeof pi.on !== "function") return;
  pi.on("message_end", function (event) {
    const msg = event && event.message;
    if (!isTruncatedStreamError(msg)) return;
    return { message: Object.assign({}, msg, { stopReason: "error", errorMessage: RETRY_PREFIX + String(msg.errorMessage).trim() + ")" }) };
  });
}
