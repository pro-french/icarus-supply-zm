create extension if not exists "pgcrypto";

create table if not exists public.sellers (
  id uuid primary key references auth.users(id) on delete cascade,
  business_name text not null,
  email text not null unique,
  role text not null check (role in ('admin', 'seller')),
  contact_platform text not null check (contact_platform in ('whatsapp', 'instagram')),
  contact_link text not null check (length(trim(contact_link)) > 0),
  accepted_terms_at timestamptz,
  created_at timestamptz not null default now()
);

create or replace function public.current_user_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select s.role
  from public.sellers as s
  where s.id = (select auth.uid())
$$;

revoke all on function public.current_user_role() from public;
grant execute on function public.current_user_role() to authenticated;

create or replace function public.accept_seller_terms()
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  accepted_at timestamptz;
begin
  update public.sellers as s
  set accepted_terms_at = coalesce(s.accepted_terms_at, pg_catalog.now())
  where s.id = (select auth.uid())
    and s.role = 'seller'
  returning s.accepted_terms_at into accepted_at;

  if accepted_at is null then
    raise exception 'A seller profile is required to accept seller terms';
  end if;

  return accepted_at;
end;
$$;

revoke all on function public.accept_seller_terms() from public;
grant execute on function public.accept_seller_terms() to authenticated;

create or replace function public.seller_terms_accepted()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.sellers as s
    where s.id = (select auth.uid())
      and s.role = 'seller'
      and s.accepted_terms_at is not null
  )
$$;

revoke all on function public.seller_terms_accepted() from public;
grant execute on function public.seller_terms_accepted() to authenticated;

create table if not exists public.listings (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.sellers(id) on delete cascade,
  title text not null,
  price numeric(12, 2) not null check (price >= 0),
  description text not null default '',
  image_url text check (image_url is null or image_url ~* '^https://'),
  video_url text check (video_url is null or video_url ~* '^https://'),
  created_at timestamptz not null default now()
);

create index if not exists listings_seller_created_at_idx
  on public.listings (seller_id, created_at desc);

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text not null default '',
  category text not null check (category in ('Tops', 'Bottoms', 'Outerwear', 'Shoes', 'Accessories')),
  price_zmw numeric(12, 2) not null check (price_zmw >= 0),
  original_price_zmw numeric(12, 2) null check (original_price_zmw is null or original_price_zmw >= 0),
  sizes text[] not null default '{}',
  color text not null,
  colors jsonb not null default '[]'::jsonb,
  image_urls text[] not null default '{}',
  video_url text,
  is_new boolean not null default false,
  in_stock boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  customer_name text not null,
  phone text not null,
  delivery_area text not null,
  payment_method text not null check (payment_method in ('MTN MoMo', 'Airtel Money', 'Cash on Delivery')),
  items jsonb not null,
  total_zmw numeric(12, 2) not null check (total_zmw >= 0),
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'delivered', 'cancelled')),
  created_at timestamptz not null default now()
);

alter table public.products enable row level security;
alter table public.orders enable row level security;
alter table public.sellers enable row level security;
alter table public.listings enable row level security;

drop policy if exists "Products are publicly readable" on public.products;
create policy "Products are publicly readable" on public.products
  for select to anon, authenticated using (true);

drop policy if exists "Authenticated users manage products" on public.products;
create policy "Authenticated users manage products" on public.products
  for all to authenticated using (public.current_user_role() = 'admin')
  with check (public.current_user_role() = 'admin');

drop policy if exists "Public can place orders" on public.orders;
create policy "Public can place orders" on public.orders
  for insert to anon, authenticated
  with check (
    status = 'pending'
    and length(trim(customer_name)) between 1 and 120
    and length(trim(phone)) between 7 and 30
    and length(trim(delivery_area)) between 1 and 160
    and jsonb_typeof(items) = 'array'
    and jsonb_array_length(items) between 1 and 50
  );

drop policy if exists "Authenticated users can view orders" on public.orders;
create policy "Authenticated users can view orders" on public.orders
  for select to authenticated using (public.current_user_role() = 'admin');

drop policy if exists "Authenticated users can update orders" on public.orders;
create policy "Authenticated users can update orders" on public.orders
  for update to authenticated using (public.current_user_role() = 'admin')
  with check (public.current_user_role() = 'admin');

drop policy if exists "Seller profiles are publicly readable" on public.sellers;
create policy "Seller profiles are publicly readable" on public.sellers
  for select to anon, authenticated using (true);

drop policy if exists "Sellers can update their own profile" on public.sellers;
create policy "Sellers can update their own profile" on public.sellers
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

drop policy if exists "Listings are publicly readable" on public.listings;
create policy "Listings are publicly readable" on public.listings
  for select to anon, authenticated using (true);

drop policy if exists "Sellers can create their own listings" on public.listings;
create policy "Sellers can create their own listings" on public.listings
  for insert to authenticated
  with check (
    (seller_id = (select auth.uid())
      and public.current_user_role() = 'seller'
      and public.seller_terms_accepted())
    or public.current_user_role() = 'admin'
  );

drop policy if exists "Sellers can update their own listings" on public.listings;
create policy "Sellers can update their own listings" on public.listings
  for update to authenticated
  using (
    (seller_id = (select auth.uid())
      and public.current_user_role() = 'seller'
      and public.seller_terms_accepted())
    or public.current_user_role() = 'admin'
  )
  with check (
    (seller_id = (select auth.uid())
      and public.current_user_role() = 'seller'
      and public.seller_terms_accepted())
    or public.current_user_role() = 'admin'
  );

drop policy if exists "Sellers can delete their own listings" on public.listings;
create policy "Sellers can delete their own listings" on public.listings
  for delete to authenticated
  using (
    (seller_id = (select auth.uid())
      and public.current_user_role() = 'seller'
      and public.seller_terms_accepted())
    or public.current_user_role() = 'admin'
  );

revoke all on public.sellers from anon, authenticated;
grant select (id, business_name, contact_platform, contact_link, created_at)
  on public.sellers to anon;
grant select (id, business_name, role, contact_platform, contact_link, accepted_terms_at, created_at)
  on public.sellers to authenticated;
grant update (business_name, contact_platform, contact_link)
  on public.sellers to authenticated;

grant select on public.listings to anon, authenticated;
grant insert, update, delete on public.listings to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'product-images',
  'product-images',
  true,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'listing-media',
  'listing-media',
  true,
  52428800,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'video/mp4', 'video/webm', 'video/quicktime']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Listing media is publicly readable" on storage.objects;
create policy "Listing media is publicly readable" on storage.objects
  for select to anon, authenticated using (bucket_id = 'listing-media');

drop policy if exists "Sellers upload media to their own folder" on storage.objects;
create policy "Sellers upload media to their own folder" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'listing-media'
    and (
      ((storage.foldername(name))[1] = (select auth.uid())::text
        and public.current_user_role() = 'seller'
        and public.seller_terms_accepted())
      or public.current_user_role() = 'admin'
    )
  );

drop policy if exists "Sellers update media in their own folder" on storage.objects;
create policy "Sellers update media in their own folder" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'listing-media'
    and (
      ((storage.foldername(name))[1] = (select auth.uid())::text
        and public.current_user_role() = 'seller'
        and public.seller_terms_accepted())
      or public.current_user_role() = 'admin'
    )
  )
  with check (
    bucket_id = 'listing-media'
    and (
      ((storage.foldername(name))[1] = (select auth.uid())::text
        and public.current_user_role() = 'seller'
        and public.seller_terms_accepted())
      or public.current_user_role() = 'admin'
    )
  );

drop policy if exists "Sellers delete media in their own folder" on storage.objects;
create policy "Sellers delete media in their own folder" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'listing-media'
    and (
      ((storage.foldername(name))[1] = (select auth.uid())::text
        and public.current_user_role() = 'seller'
        and public.seller_terms_accepted())
      or public.current_user_role() = 'admin'
    )
  );

drop policy if exists "Product images are publicly readable" on storage.objects;
create policy "Product images are publicly readable" on storage.objects
  for select to anon, authenticated using (bucket_id = 'product-images');

drop policy if exists "Authenticated users upload product images" on storage.objects;
create policy "Authenticated users upload product images" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'product-images' and public.current_user_role() = 'admin');

drop policy if exists "Authenticated users delete product images" on storage.objects;
create policy "Authenticated users delete product images" on storage.objects
  for delete to authenticated
  using (bucket_id = 'product-images' and public.current_user_role() = 'admin');
