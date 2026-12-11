begin;

create table if not exists sonhos_shop.stock_items (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text not null default '',
  unit text not null,
  quantity numeric(12,3) not null default 0 check (quantity >= 0),
  minimum numeric(12,3) not null default 0 check (minimum >= 0),
  active boolean not null default true,
  updated_at timestamptz not null default now()
);
create index if not exists sonhos_stock_name on sonhos_shop.stock_items (lower(name)) where active;
create table if not exists sonhos_shop.stock_moves (
  id bigint generated always as identity primary key,
  item_id uuid not null references sonhos_shop.stock_items(id),
  movement numeric(12,3) not null check (movement <> 0),
  note text not null default '',
  operator text not null,
  created_at timestamptz not null default now()
);
create index if not exists sonhos_stock_moves_recent on sonhos_shop.stock_moves(item_id, id desc);

create table if not exists sonhos_shop.expenses (
  id uuid primary key default gen_random_uuid(),
  description text not null,
  category text not null,
  expense_date date not null,
  amount_cents integer not null check (amount_cents > 0),
  voided_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists sonhos_expenses_recent on sonhos_shop.expenses(expense_date desc) where voided_at is null;

create table if not exists sonhos_shop.staff_accounts (
  id uuid primary key default gen_random_uuid(),
  username text not null unique,
  display_name text not null,
  password_hash text not null,
  role text not null check (role in ('sales','production','delivery','viewer')),
  enabled boolean not null default true
);
alter table sonhos_shop.admin_sessions
  add column if not exists staff_id uuid references sonhos_shop.staff_accounts(id);

grant select, insert, update on sonhos_shop.stock_items, sonhos_shop.expenses, sonhos_shop.staff_accounts to sonhos_checkout_app;
grant select, insert on sonhos_shop.stock_moves to sonhos_checkout_app;
grant usage on sequence sonhos_shop.stock_moves_id_seq to sonhos_checkout_app;

commit;
