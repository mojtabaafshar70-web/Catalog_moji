const SUPABASE_URL = "https://wvraepsxjuizpajkkeay.supabase.co";
export const SUPABASE_KEY = "sb_publishable_uRpFRMsg5aIwLqMWIFDlbg_i0WsQhww";
const SESSION_KEY = "hesabdar-supabase-session";

type Session = { access_token: string; refresh_token: string; expires_at?: number; user?: { id: string; email?: string | null; is_anonymous?: boolean } };

async function request(path: string, init: RequestInit = {}, token?: string) {
  const headers = new Headers(init.headers);
  headers.set("apikey", SUPABASE_KEY);
  headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 15000);
  let res: Response;
  try {
    res = await fetch(`${SUPABASE_URL}${path}`, { ...init, headers, signal: controller.signal });
  } catch (error: any) {
    if (error?.name === "AbortError") throw new Error("ارتباط با سرور بیش از ۱۵ ثانیه طول کشید. اتصال اینترنت را بررسی و دوباره تلاش کن.");
    throw error;
  } finally {
    window.clearTimeout(timeoutId);
  }
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) throw new Error(data?.msg || data?.message || data?.error_description || data?.error || `خطای ارتباط با سرور (${res.status})`);
  return data;
}

export function loadSession(): Session | null {
  try { const raw = localStorage.getItem(SESSION_KEY); return raw ? JSON.parse(raw) : null; } catch { return null; }
}
export function saveSession(session: Session | null) {
  try { if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session)); else localStorage.removeItem(SESSION_KEY); } catch {}
}

export async function signIn(email: string, password: string) {
  const data = await request("/auth/v1/token?grant_type=password", { method: "POST", body: JSON.stringify({ email, password }) });
  saveSession(data); return data as Session;
}
export async function requestPasswordReset(email: string, redirectTo: string) {
  return request(`/auth/v1/recover?redirect_to=${encodeURIComponent(redirectTo)}`, { method: "POST", body: JSON.stringify({ email }) });
}
export async function updatePassword(password: string, accessToken: string) {
  return request("/auth/v1/user", { method: "PUT", body: JSON.stringify({ password }) }, accessToken);
}
export async function signUp(email: string, password: string, code: string) {
  const redirectTo = typeof window !== "undefined" ? window.location.origin : "https://hesabdar-abzar-app.higgsfield.app";
  const data = await request(`/auth/v1/signup?redirect_to=${encodeURIComponent(redirectTo)}`, { method: "POST", body: JSON.stringify({ email, password, data: { setup_code: code, invite_code: code } }) });
  if (data?.access_token) saveSession(data);
  return data as Session;
}
export async function refreshSession(session: Session) {
  const data = await request("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: JSON.stringify({ refresh_token: session.refresh_token }) });
  saveSession(data); return data as Session;
}
export async function getUser(token: string) { return request("/auth/v1/user", {}, token); }
export async function signOut(token?: string) { try { if (token) await request("/auth/v1/logout", { method: "POST" }, token); } finally { saveSession(null); } }
export async function rest(path: string, options: RequestInit = {}, token?: string) { return request(path, options, token); }
export async function rpc(name: string, args: Record<string, unknown>, token?: string) { return request(`/rest/v1/rpc/${name}`, { method: "POST", body: JSON.stringify(args) }, token); }
export async function anonymousSignIn() {
  const data = await request("/auth/v1/signup", { method: "POST", body: JSON.stringify({}) });
  return data as Session;
}
export { SUPABASE_URL };

export async function uploadProductImage(blob: Blob, accessToken: string): Promise<string> {
  if (blob.size > 400 * 1024) throw new Error("حجم عکس باید کمتر از ۴۰۰ کیلوبایت باشد.");
  const ext = blob.type === "image/png" ? "png" : blob.type === "image/webp" ? "webp" : "jpg";
  const path = `${crypto.randomUUID()}.${ext}`;
  const response = await fetch(`${SUPABASE_URL}/storage/v1/object/product-images/${path}`, {
    method: "POST",
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${accessToken}`, "Content-Type": blob.type || "image/jpeg", "x-upsert": "false" },
    body: blob,
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(detail || `بارگذاری عکس انجام نشد (${response.status}).`);
  }
  return `${SUPABASE_URL}/storage/v1/object/public/product-images/${path}`;
}
