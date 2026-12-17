import { parse } from "yaml";
import { z } from "zod";
import { policySchema, type Policy } from "./policy.ts";
import { siteSchema, type Site } from "./site.ts";

function parseWith<T extends z.ZodType>(schema: T, text: string, source: string): z.infer<T> {
  const result = schema.safeParse(parse(text));
  if (!result.success) throw new Error(`${source}: ${z.prettifyError(result.error)}`);
  return result.data;
}

export const parseSite = (text: string, source: string): Site =>
  parseWith(siteSchema, text, source);

export const parsePolicy = (text: string, source: string): Policy =>
  parseWith(policySchema, text, source);
