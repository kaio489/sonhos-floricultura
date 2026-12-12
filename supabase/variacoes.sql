begin;
alter table sonhos_shop.orders drop constraint if exists orders_payment_method_check;
alter table sonhos_shop.orders add constraint orders_payment_method_check
  check (payment_method in ('cash','pix','card') and (channel <> 'online' or payment_method <> 'cash'));

create table if not exists sonhos_shop.product_variants (
  id uuid primary key default gen_random_uuid(),
  product_id text not null,
  name text not null check (char_length(name) between 1 and 70),
  photo text,
  available boolean not null default true,
  version integer not null default 1,
  created_at timestamptz not null default now()
);
create unique index if not exists sonhos_variants_name on sonhos_shop.product_variants (product_id,lower(name));
grant select,insert,update,delete on sonhos_shop.product_variants to sonhos_checkout_app;
commit;
