import { resolveTxt } from "node:dns/promises";
import type { Outcome } from "./http.ts";

type Resolver = (name: string) => Promise<string[][]>;

/** Records at a name, or an empty list when DNS says there are none. Other failures throw. */
async function txt(name: string, resolve: Resolver): Promise<string[]> {
  try {
    return (await resolve(name)).map((parts) => parts.join(""));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOTFOUND" || code === "ENODATA") return [];
    throw error;
  }
}

/** SPF and DMARC. DKIM needs the provider's selector, so it isn't guessed at here. */
export async function checkMailDns(
  domain: string,
  resolve: Resolver = resolveTxt,
): Promise<Outcome> {
  try {
    const [root, dmarc] = await Promise.all([
      txt(domain, resolve),
      txt(`_dmarc.${domain}`, resolve),
    ]);
    const spf = root.filter((r) => /^v=spf1(\s|$)/i.test(r)).length;
    if (spf === 0) return { status: "fail", reason: "spf-missing" };
    // More than one SPF record is an error under RFC 7208, so receivers may ignore both.
    if (spf > 1) return { status: "fail", reason: "spf-duplicate" };
    if (!dmarc.some((r) => /^v=DMARC1\s*(;|$)/.test(r))) {
      return { status: "fail", reason: "dmarc-missing" };
    }
    return { status: "pass", reason: "ok" };
  } catch {
    return { status: "fail", reason: "lookup-failed" };
  }
}
