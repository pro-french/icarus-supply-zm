# Icarus Supply ZM

A mobile-first clothing storefront and seller dashboard built with React, Vite, TypeScript, React Router and Supabase. It deploys as a static single-page app on Cloudflare Pages.

## Local development

1. Install Node.js 20.19+ or 22.12+.
2. Install dependencies with `npm install`.
3. Copy `.env.example` to `.env.local` and set:
   - `VITE_SUPABASE_URL`: the Supabase project URL.
   - `VITE_SUPABASE_ANON_KEY`: the project anon/public key (never put a service-role key in the browser).
   - `VITE_WHATSAPP_NUMBER`: the store number in international format, digits only, without `+` (for example, Zambia numbers start with `260`).
4. In the Supabase SQL Editor, run [`supabase/schema.sql`](./supabase/schema.sql).
5. Start the Vite server with `npm run dev`. Build the static app with `npm run build`.

If Supabase environment variables are not configured, the app still loads and shows a setup notice; product, order, and admin features require Supabase.

## Supabase setup

The schema creates `products` and `orders`, enables row-level security, and creates the public `product-images` storage bucket and policies. Product reads and order creation are public. Product management, order viewing/updating, and image uploads/deletes require an authenticated Supabase user. Do not expose a Supabase service-role key in client-side environment variables.

Create the seller account in the Supabase Dashboard under **Authentication → Users → Add user**. Use that email and password at `/admin`. The dashboard uses Supabase email/password sign-in. Anyone given an authenticated account currently receives the same product and order permissions; only create accounts for trusted sellers.

## Cloudflare Pages deployment

1. Push this project to a Git provider supported by Cloudflare Pages.
2. In Cloudflare, create a Pages project and connect the repository. Set the build command to `npm run build` and the build output directory to `dist`.
3. Add `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `VITE_WHATSAPP_NUMBER` in the Pages project environment variables for production (and preview environments if needed).
4. Deploy. The included `public/_redirects` file is copied into `dist` and routes SPA URLs such as `/product/:id`, `/contact`, and `/admin` to `index.html`.

When environment variables change, trigger a new Pages build so Vite can embed the public values.
