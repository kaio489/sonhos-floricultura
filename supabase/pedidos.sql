begin;

create schema if not exists sonhos_shop;
revoke all on schema sonhos_shop from public, anon, authenticated;
set local search_path = sonhos_shop, pg_catalog;

create table if not exists delivery_zones (
  zone_key text primary key,
  label text not null,
  fee_cents integer not null check (fee_cents between 0 and 100000),
  active boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists orders (
  id uuid primary key,
  access_hash text not null,
  items jsonb not null,
  customer jsonb not null,
  mode text not null check (mode in ('pickup', 'delivery')),
  due_date date not null,
  period text not null check (period in ('manha', 'tarde')),
  subtotal_cents integer not null check (subtotal_cents > 0),
  delivery_cents integer not null check (delivery_cents >= 0),
  total_cents integer generated always as (subtotal_cents + delivery_cents) stored,
  payment_method text not null check (payment_method in ('pix', 'card')),
  payment_status text not null default 'awaiting',
  fulfillment_status text not null default 'new',
  provider_mode text not null check (provider_mode in ('test','live')),
  payment_id text unique,
  payment_hash text,
  payment_updated_at timestamptz,
  payment_started_at timestamptz,
  pix jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (fulfillment_status in ('new','preparing','ready','out','done','cancelled'))
);
create index if not exists sonhos_orders_created_idx on orders (created_at desc);

create table if not exists events (
  id bigint generated always as identity primary key,
  order_id uuid not null references orders (id),
  label text not null,
  seen boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists sonhos_events_unread_idx on events (id desc) where not seen;

create table if not exists admin_sessions (
  token_hash text primary key,
  username text not null,
  expires_at timestamptz not null
);

create table if not exists admin_login_limits (
  scope text primary key,
  attempts integer not null,
  resets_at timestamptz not null
);

create table if not exists payment_settings (
  provider_mode text primary key check (provider_mode in ('test','live')),
  encrypted text not null,
  activate boolean not null default false,
  updated_at timestamptz not null default now()
);

revoke all on all tables in schema sonhos_shop from public, anon, authenticated;
revoke all on all sequences in schema sonhos_shop from public, anon, authenticated;
commit;
