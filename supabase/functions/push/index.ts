// Sends Web Push notifications for Nines. Called by the database (private.push)
// with a shared secret. Keeps its own VAPID key pair in private.app_config:
// on first run it makes one, so nothing secret is ever copied by hand.
//   POST { user_id, title, body, url, tag }   with header x-push-secret
//   GET  ?init                                 makes the key pair if missing, returns the public key
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

type Config = { push_secret: string; vapid_public?: string; vapid_private?: string };

async function config(): Promise<Config> {
  const { data, error } = await db.rpc("push_config");
  if (error) throw error;
  let cfg = data as Config;
  if (!cfg.vapid_public || !cfg.vapid_private) {
    const k = webpush.generateVAPIDKeys();
    const { data: saved, error: e2 } = await db.rpc("push_set_vapid", { pub: k.publicKey, priv: k.privateKey });
    if (e2) throw e2;
    cfg = saved as Config;
  }
  return cfg;
}

function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

Deno.serve(async (req) => {
  try {
    const cfg = await config();
    if (req.method === "GET") return Response.json({ publicKey: cfg.vapid_public });
    if (req.method !== "POST" || !same(req.headers.get("x-push-secret") ?? "", cfg.push_secret)) {
      return new Response("forbidden", { status: 403 });
    }
    const msg = await req.json() as { user_id: string; title: string; body: string; url: string; tag: string };
    webpush.setVapidDetails(Deno.env.get("SUPABASE_URL")!, cfg.vapid_public!, cfg.vapid_private!);
    const { data: targets, error } = await db.rpc("push_targets", { uid: msg.user_id });
    if (error) throw error;
    const payload = JSON.stringify({ title: msg.title, body: msg.body, url: msg.url, tag: msg.tag });
    const gone: string[] = [];
    let sent = 0;
    await Promise.all((targets ?? []).map(async (t: { endpoint: string; p256dh: string; auth: string }) => {
      try {
        await webpush.sendNotification({ endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } }, payload, { TTL: 600, urgency: "high" });
        sent++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) gone.push(t.endpoint);
        else console.error("push failed", code, (e as Error).message);
      }
    }));
    if (gone.length) await db.rpc("push_forget", { endpoints: gone });
    return Response.json({ sent, removed: gone.length });
  } catch (e) {
    console.error(e);
    return new Response("error", { status: 500 });
  }
});
