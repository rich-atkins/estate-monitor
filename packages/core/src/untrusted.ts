/** Removes what should never be stored or published from text we didn't write. */
export function scrub(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[email]")
    .replace(/(https?:\/\/[^\s?#]+)[?#]\S*/g, "$1")
    .replace(/\b(bearer|basic)\s+\S+/gi, "$1 [secret]")
    .replace(/\b(\w*(?:key|token|secret|password|pwd))(["']?\s*[=:]\s*)\S+/gi, "$1$2[secret]")
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, "[long-value]");
}

const MAX_QUOTED = 500;

/**
 * Renders untrusted text for an issue or MR description.
 * GitLab runs lines that start with `/` as commands by the author, which here is the bot.
 * So every line is quoted, and anything Markdown or GitLab gives meaning to is escaped.
 */
export function quoteUntrusted(text: string): string {
  const clean = scrub(text)
    // Line separators become newlines. Other control, zero-width and direction marks are dropped.
    .replace(/\r\n?|[\v\f\u0085\u2028\u2029]/g, "\n")
    .replace(/(?!\n)[\p{Cc}\p{Cf}]/gu, "");
  const cut = clean.length > MAX_QUOTED ? `${clean.slice(0, MAX_QUOTED)} [cut]` : clean;
  return cut
    .split("\n")
    .map((line) => `> ${line.trim().replace(/[\\`*_{}[\]<>()#!|~$%&@/:]/g, "\\$&")}`)
    .join("\n")
    .replace(/\\@/g, "\\@\u200b");
}
