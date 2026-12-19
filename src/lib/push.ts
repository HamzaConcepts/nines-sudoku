"use client";
import { supabaseBrowser, supabaseConfigured } from "./supabase/client";

/** Web Push needs a service worker and the Push API. iPhone needs the app added to the Home Screen. */
export const pushSupported = () =>
  typeof window !== "undefined" && supabaseConfigured && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

const b64ToBytes = (b64: string) => {
  const s = atob((b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};

async function registration() {
  return (await navigator.serviceWorker.getRegistration()) ?? navigator.serviceWorker.register("/sw.js");
}

export async function pushSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  return (await (await registration()).pushManager.getSubscription()) ?? null;
}

async function save(sub: PushSubscription) {
  const j = sub.toJSON();
  const { error } = await supabaseBrowser().rpc("save_push_subscription", { endpoint: sub.endpoint, p256dh: j.keys?.p256dh, auth: j.keys?.auth });
  if (error) throw error;
}

/** Ask for permission, subscribe this device and store it. Returns false if the user said no. */
export async function enablePush(): Promise<boolean> {
  if (!pushSupported()) return false;
  const perm = await Notification.requestPermission();
  if (perm !== "granted") return false;
  const sb = supabaseBrowser();
  const { data: key, error } = await sb.rpc("push_public_key");
  if (error || !key) throw new Error("Notifications aren't set up on the server yet.");
  const reg = await registration();
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (sub && sub.options.applicationServerKey) {
    // A subscription made with an older key must be replaced.
    const old = new Uint8Array(sub.options.applicationServerKey);
    const now = b64ToBytes(key as string);
    if (old.length !== now.length || old.some((v, i) => v !== now[i])) { await sub.unsubscribe(); sub = null; }
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key as string) });
  await save(sub);
  return true;
}

export async function disablePush() {
  const sub = await pushSubscription();
  if (!sub) return;
  await supabaseBrowser().rpc("delete_push_subscription", { endpoint: sub.endpoint });
  await sub.unsubscribe();
}

/** After sign-in, make sure this device's subscription points at the signed-in player. */
export async function refreshPush() {
  try {
    if (!pushSupported() || Notification.permission !== "granted") return;
    const sub = await pushSubscription();
    if (sub) await save(sub);
  } catch {}
}
