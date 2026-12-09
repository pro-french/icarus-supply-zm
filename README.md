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

The project already uses Supabase for its backend: Supabase Auth, Postgres, and Storage are accessed by the React app through `@supabase/supabase-js`. The schema creates the legacy `products` and `orders` tables plus:

- `sellers`: one profile per Supabase Auth user, with `business_name`, `email`, `role` (`admin` or `seller`), contact platform/link, terms acceptance timestamp, and creation timestamp.
- `listings`: each seller's title, price, description, image/video URLs, and creation timestamp, linked by `seller_id`.

Run [`supabase/schema.sql`](./supabase/schema.sql) in the Supabase SQL Editor to create the tables, listing-media Storage bucket, and row-level security. Public visitors and authenticated users can read listings and the seller contact fields needed to order; seller email is not exposed through client queries. A seller with no `accepted_terms_at` is shown the Seller Terms & Conditions and must check the agreement before entering the dashboard. Acceptance is timestamped by the `accept_seller_terms()` database function; listing and media write policies also require accepted terms. Sellers can manage only their own listings and media, while admins can manage all listings and the legacy store products/orders. Do not expose a Supabase service-role key in client-side environment variables.

### Provision roles

Create each user's email/password account in **Authentication → Users → Add user**. Then add the matching seller profile in the SQL Editor. Replace the example values with the user's Auth UUID/email and a WhatsApp number/link or Instagram username/link:

```sql
-- Create your admin profile after creating your Auth user.
insert into public.sellers (id, business_name, email, role, contact_platform, contact_link)
select id, 'Icarus Supply ZM', email, 'admin', 'whatsapp', '260XXXXXXXXX'
from auth.users
where email = 'you@example.com';

-- Create a seller profile after creating their Auth user.
insert into public.sellers (id, business_name, email, role, contact_platform, contact_link)
select id, 'Example Business', email, 'seller', 'instagram', 'examplebusiness'
from auth.users
where email = 'seller@example.com';
```

Each user signs in at `/admin`; the role-specific dashboard lets them manage listings and customer-facing business/contact details. Sellers can upload JPEG, PNG, WebP, GIF, AVIF, MP4, WebM, and MOV files (up to 50 MB), or paste image/video URLs. Uploaded media is stored in the public `listing-media` bucket under a seller-specific folder. Seller `contact_link` accepts a WhatsApp number or secure WhatsApp URL, or an Instagram username/profile URL. The marketplace Order button opens that seller's configured channel, with the listing title and price included in WhatsApp messages.

### Admin seller management

The admin dashboard includes total listing analytics, listing counts and contact platforms per seller, seller account creation, and moderation controls for all marketplace listings. Account creation/deletion calls the `admin-sellers` Edge Function, which validates the caller's admin role before using Supabase Auth's admin API. Deleting a seller removes their Auth account (and cascades their seller profile and listings) and attempts to remove their uploaded listing media.

Deploy and configure the function:

1. Apply the current `supabase/schema.sql` in the Supabase SQL Editor.
2. Install/use the Supabase CLI, run `supabase login`, then link the local project with `supabase link --project-ref <PROJECT_REF>`.
3. Hosted Supabase Edge Functions receive `SUPABASE_URL` and server-side API keys automatically. This function reads the default key from `SUPABASE_SECRET_KEYS` and supports the legacy `SUPABASE_SERVICE_ROLE_KEY` variable. No service key needs to be added as a custom `SUPABASE_*` secret (that prefix is reserved). For local development only, put the service-role key in `supabase/functions/.env` and keep that file untracked.
4. From the repository root, deploy with `supabase functions deploy admin-sellers`. Keep the function's JWT verification enabled (the default); the function also verifies the caller's current `sellers.role` is `admin`.
5. Deploy the Vite app with only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as client credentials. Never put the service-role key in `.env`, Cloudflare Pages variables, or browser code.

The Edge Function creates sellers with confirmed email accounts and the supplied temporary password so they can sign in; share that password with the seller through a secure channel. Seller terms remain unaccepted until the seller checks and accepts them in the dashboard.

## Cloudflare Pages deployment

1. Push this project to a Git provider supported by Cloudflare Pages.
2. In Cloudflare, create a Pages project and connect the repository. Set the build command to `npm run build` and the build output directory to `dist`.
3. Add `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `VITE_WHATSAPP_NUMBER` in the Pages project environment variables for production (and preview environments if needed).
4. Deploy. The included `public/_redirects` file is copied into `dist` and routes SPA URLs such as `/product/:id`, `/contact`, and `/admin` to `index.html`.

When environment variables change, trigger a new Pages build so Vite can embed the public values.
