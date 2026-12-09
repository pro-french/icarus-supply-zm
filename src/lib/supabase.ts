import { createClient } from "@supabase/supabase-js";
import type { ContactPlatform } from "../types";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const supabase = supabaseUrl && supabaseAnonKey
  ? createClient(supabaseUrl, supabaseAnonKey)
  : null;

export const whatsappNumber = (import.meta.env.VITE_WHATSAPP_NUMBER as string | undefined)?.replace(/\D/g, "") ?? "";

export function formatZmw(amount: number): string {
  return `K${new Intl.NumberFormat("en-ZM", { maximumFractionDigits: 2 }).format(amount)}`;
}

export function sellerOrderUrl(platform: ContactPlatform, contactLink: string, title: string, price: number): string | null {
  const value = contactLink.trim();
  if (!value) return null;

  if (platform === "whatsapp") {
    const digits = value.replace(/\D/g, "");
    if (/^https:\/\//i.test(value)) {
      try {
        const url = new URL(value);
        const host = url.hostname.toLowerCase();
        if (host === "wa.me" && !/^\/[a-zA-Z0-9]{6,32}\/?$/.test(url.pathname)) return null;
        if (["api.whatsapp.com", "web.whatsapp.com"].includes(host)) {
          const phone = url.searchParams.get("phone")?.replace(/\D/g, "") ?? "";
          if (!url.pathname.endsWith("/send") || phone.length < 7) return null;
        }
        if (!["wa.me", "api.whatsapp.com", "web.whatsapp.com"].includes(host)) return null;
        url.searchParams.set("text", `Hello! I'm interested in ${title} (${formatZmw(price)}).`);
        return url.toString();
      } catch {
        return null;
      }
    }
    if (!/^\+?[\d\s().-]+$/.test(value)) return null;
    if (digits.length < 7) return null;
    return `https://wa.me/${digits}?text=${encodeURIComponent(`Hello! I'm interested in ${title} (${formatZmw(price)}).`)}`;
  }

  const profile = value.replace(/^@/, "");
  if (/^https:\/\//i.test(profile)) {
    try {
      const url = new URL(profile);
      const username = url.pathname.match(/^\/([a-zA-Z0-9._]{1,30})\/?$/)?.[1];
      return ["instagram.com", "www.instagram.com"].includes(url.hostname.toLowerCase()) && username ? url.toString() : null;
    } catch {
      return null;
    }
  }
  if (!/^[a-zA-Z0-9._]{1,30}$/.test(profile)) return null;
  return `https://www.instagram.com/${encodeURIComponent(profile)}/`;
}
