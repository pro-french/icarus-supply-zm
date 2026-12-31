import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

const allowedOrigin = Deno.env.get("ALLOWED_ORIGIN") ?? "https://icarussupplyzm.com";
const corsHeaders = {
  "Access-Control-Allow-Origin": allowedOrigin,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function respond(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getAdminApiKey(): string | null {
  const secretKeysJson = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (secretKeysJson) {
    try {
      const secretKeys: unknown = JSON.parse(secretKeysJson);
      if (isRecord(secretKeys)) {
        if (typeof secretKeys.default === "string") return secretKeys.default;
        const firstKey = Object.values(secretKeys).find((key): key is string => typeof key === "string");
        if (firstKey) return firstKey;
      }
    } catch {
      console.error("SUPABASE_SECRET_KEYS is not valid JSON.");
    }
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? null;
}

function isValidContactLink(platform: unknown, contactLink: unknown): contactLink is string {
  if (typeof contactLink !== "string" || !contactLink.trim()) return false;
  const value = contactLink.trim();

  if (platform === "whatsapp") {
    if (/^\+?[\d\s().-]+$/.test(value)) return value.replace(/\D/g, "").length >= 7;
    try {
      const url = new URL(value);
      if (url.protocol !== "https:") return false;
      const host = url.hostname.toLowerCase();
      if (host === "wa.me") return /^\/[a-zA-Z0-9]{6,32}\/?$/.test(url.pathname);
      if (host === "api.whatsapp.com" || host === "web.whatsapp.com") {
        return url.pathname.endsWith("/send") && (url.searchParams.get("phone")?.replace(/\D/g, "").length ?? 0) >= 7;
      }
      return false;
    } catch {
      return false;
    }
  }

  if (platform === "instagram") {
    if (/^@?[a-zA-Z0-9._]{1,30}$/.test(value)) return true;
    try {
      const url = new URL(value);
      return url.protocol === "https:"
        && ["instagram.com", "www.instagram.com"].includes(url.hostname.toLowerCase())
        && /^\/[a-zA-Z0-9._]{1,30}\/?$/.test(url.pathname);
    } catch {
      return false;
    }
  }

  return false;
}

async function removeSellerMedia(admin: SupabaseClient, sellerId: string): Promise<{ removed: number; warning?: string }> {
  const bucket = admin.storage.from("listing-media");
  let removed = 0;
  while (true) {
    const { data, error } = await bucket.list(sellerId, { limit: 100, offset: 0 });
    if (error) return { removed, warning: error.message };
    const paths = (data ?? [])
      .filter((file) => file.id !== null)
      .map((file) => `${sellerId}/${file.name}`);
    if (!paths.length) return { removed };

    const { error: removeError } = await bucket.remove(paths);
    if (removeError) return { removed, warning: removeError.message };
    removed += paths.length;
  }
}

async function handleRequest(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return respond({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const adminApiKey = getAdminApiKey();
  if (!supabaseUrl || !adminApiKey) {
    return respond({ error: "The Edge Function is missing its Supabase URL or server-side API key." }, 500);
  }

  const authorization = request.headers.get("Authorization") ?? "";
  const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return respond({ error: "Sign in as an admin to manage seller accounts." }, 401);

  const admin = createClient(supabaseUrl, adminApiKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: authData, error: authError } = await admin.auth.getUser(token);
  if (authError || !authData.user) return respond({ error: "Your session is invalid or expired." }, 401);

  const { data: caller, error: callerError } = await admin
    .from("sellers")
    .select("role")
    .eq("id", authData.user.id)
    .maybeSingle();
  if (callerError) return respond({ error: `Could not verify admin access: ${callerError.message}` }, 500);
  if (caller?.role !== "admin") return respond({ error: "Only an admin can manage seller accounts." }, 403);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return respond({ error: "Request body must be valid JSON." }, 400);
  }
  if (!isRecord(body) || typeof body.action !== "string") {
    return respond({ error: "A seller management action is required." }, 400);
  }

  if (body.action === "create_seller") {
    const businessName = typeof body.business_name === "string" ? body.business_name.trim() : "";
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const temporaryPassword = typeof body.temporary_password === "string" ? body.temporary_password : "";
    const platform = body.contact_platform;
    const contactLink = typeof body.contact_link === "string" ? body.contact_link.trim() : "";
    if (!businessName || businessName.length > 120) {
      return respond({ error: "Business name is required and must be 120 characters or fewer." }, 400);
    }
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return respond({ error: "Enter a valid seller email address." }, 400);
    }
    if (temporaryPassword.length < 12 || temporaryPassword.length > 128) {
      return respond({ error: "Temporary passwords must be between 12 and 128 characters." }, 400);
    }
    if (!isValidContactLink(platform, contactLink)) {
      return respond({ error: "Enter a valid WhatsApp or Instagram contact link." }, 400);
    }

    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email,
      password: temporaryPassword,
      email_confirm: true,
    });
    if (createError) return respond({ error: `Could not create Auth user: ${createError.message}` }, 400);
    if (!created.user) return respond({ error: "Supabase did not return the created Auth user." }, 500);

    const { error: profileError } = await admin.from("sellers").insert({
      id: created.user.id,
      business_name: businessName,
      email,
      role: "seller",
      contact_platform: platform,
      contact_link: contactLink,
      accepted_terms_at: null,
    });
    if (profileError) {
      const { error: cleanupError } = await admin.auth.admin.deleteUser(created.user.id);
      const cleanupMessage = cleanupError ? ` Auth cleanup also failed: ${cleanupError.message}` : "";
      return respond({
        error: `The Auth account was created but its seller profile could not be saved: ${profileError.message}.${cleanupMessage}`,
      }, 500);
    }

    return respond({ seller_id: created.user.id, email });
  }

  if (body.action === "delete_seller") {
    const sellerId = typeof body.seller_id === "string" ? body.seller_id : "";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sellerId)) {
      return respond({ error: "A valid seller ID is required." }, 400);
    }
    const { data: seller, error: sellerError } = await admin
      .from("sellers")
      .select("id,role")
      .eq("id", sellerId)
      .maybeSingle();
    if (sellerError) return respond({ error: `Could not load seller account: ${sellerError.message}` }, 500);
    if (!seller || seller.role !== "seller") return respond({ error: "That seller account does not exist." }, 404);

    const { error: deleteError } = await admin.auth.admin.deleteUser(sellerId);
    if (deleteError) return respond({ error: `Could not delete the seller Auth account: ${deleteError.message}` }, 500);

    const mediaCleanup = await removeSellerMedia(admin, sellerId);
    return respond({
      seller_id: sellerId,
      deleted: true,
      removed_media_count: mediaCleanup.removed,
      ...(mediaCleanup.warning ? { warning: `Seller and listings were deleted, but media cleanup failed: ${mediaCleanup.warning}` } : {}),
    });
  }

  return respond({ error: "Unsupported seller management action." }, 400);
}

Deno.serve(async (request) => {
  try {
    return await handleRequest(request);
  } catch (error) {
    console.error("admin-sellers failed unexpectedly", error);
    return respond({ error: "Unexpected server error while managing the seller account." }, 500);
  }
});
