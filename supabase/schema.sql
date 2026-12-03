create extension if not exists "pgcrypto";

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text not null default '',
  category text not null check (category in ('Tops', 'Bottoms', 'Outerwear', 'Shoes', 'Accessories')),
  price_zmw numeric(12, 2) not null check (price_zmw >= 0),
  original_price_zmw numeric(12, 2) null check (original_price_zmw is null or original_price_zmw >= 0),
  sizes text[] not null default '{}',
  color text not null,
  image_urls text[] not null default '{}',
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

drop policy if exists "Products are publicly readable" on public.products;
create policy "Products are publicly readable" on public.products
  for select to anon, authenticated using (true);

drop policy if exists "Authenticated users manage products" on public.products;
create policy "Authenticated users manage products" on public.products
  for all to authenticated using (true) with check (true);

drop policy if exists "Public can place orders" on public.orders;
create policy "Public can place orders" on public.orders
  for insert to anon, authenticated with check (true);

drop policy if exists "Authenticated users can view orders" on public.orders;
create policy "Authenticated users can view orders" on public.orders
  for select to authenticated using (true);

drop policy if exists "Authenticated users can update orders" on public.orders;
create policy "Authenticated users can update orders" on public.orders
  for update to authenticated using (true) with check (true);

insert into storage.buckets (id, name, public)
values ('product-images', 'product-images', true)
on conflict (id) do update set public = excluded.public;

drop policy if exists "Product images are publicly readable" on storage.objects;
create policy "Product images are publicly readable" on storage.objects
  for select to anon, authenticated using (bucket_id = 'product-images');

drop policy if exists "Authenticated users upload product images" on storage.objects;
create policy "Authenticated users upload product images" on storage.objects
  for insert to authenticated with check (bucket_id = 'product-images');

drop policy if exists "Authenticated users delete product images" on storage.objects;
create policy "Authenticated users delete product images" on storage.objects
  for delete to authenticated using (bucket_id = 'product-images');
