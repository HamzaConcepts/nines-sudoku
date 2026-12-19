import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fire } from "@/lib/supabase/client";

describe("fire", () => {
  it("runs a lazy query builder", async () => {
    let ran = false;
    // Like a Supabase builder: nothing happens until then() is called.
    const lazy = { then(ok: (v: unknown) => void) { ran = true; ok(null); return Promise.resolve(); } };
    fire(lazy as PromiseLike<unknown>);
    await new Promise((r) => setTimeout(r, 0));
    expect(ran).toBe(true);
  });
});

// `void sb.rpc(...)` never sends the request. This is what let a player who was
// only making notes get marked as gone: the match heartbeat was never sent.
describe("no fire-and-forget Supabase calls", () => {
  const files: string[] = [];
  const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.tsx?$/.test(p)) files.push(p); } };
  walk("src");
  it.each(files)("%s", (f) => {
    const bad = readFileSync(f, "utf8").split("\n")
      .filter((l) => !l.trim().startsWith("*") && !l.trim().startsWith("//"))
      .filter((l) => /void\s+[\w.()]*\.(rpc|from)\(/.test(l) && !/\.then\(/.test(l));
    expect(bad).toEqual([]);
  });
});
