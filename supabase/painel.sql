begin;

alter table sonhos_shop.admin_sessions
  add column if not exists editor_token text;

alter table sonhos_shop.orders
  add column if not exists channel text not null default 'online' check (channel in ('online','whatsapp','manual')),
  add column if not exists archived_at timestamptz,
  add column if not exists admin_revision integer not null default 0;

alter table sonhos_shop.orders drop constraint if exists orders_subtotal_cents_check;
alter table sonhos_shop.orders add constraint orders_subtotal_cents_check
  check (subtotal_cents >= 0 and (channel <> 'online' or subtotal_cents > 0));
create index if not exists sonhos_orders_dashboard_idx
  on sonhos_shop.orders (provider_mode, archived_at, created_at desc);

create table if not exists sonhos_shop.archived_products (
  product_id text primary key,
  archived_at timestamptz not null default now()
);

create table if not exists sonhos_shop.store_info (
  id boolean primary key default true check (id),
  data jsonb not null default '{}',
  revision integer not null default 0
);
insert into sonhos_shop.store_info (id) values (true) on conflict do nothing;
revoke all on sonhos_shop.archived_products, sonhos_shop.store_info from public, anon, authenticated;

commit;
