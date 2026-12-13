-- =====================================================================
-- 🚀 Sales milestones: the owner gets a push when the store's VERIFIED sales
-- (NGN orders whose payment is confirmed: Paystack webhook or a bank transfer
-- the owner confirmed) cross ₦200,000, ₦500,000, ₦1,000,000, ₦2,000,000 or
-- any amount the owner adds. Each milestone alerts once, until reset.
-- Amounts are in kobo (like orders.total).
-- =====================================================================

alter table public.admin_alerts drop constraint if exists admin_alerts_kind_check;
alter table public.admin_alerts add constraint admin_alerts_kind_check
  check (kind in ('order_new', 'order_shipped', 'order_delivered', 'order_cancelled', 'delivery_failed',
                  'payment_received', 'payment_failed', 'transfer_claim', 'low_stock', 'out_of_stock',
                  'withdrawal_request', 'product_added', 'big_order', 'sales_milestone'));

create table if not exists public.sales_milestones (
  amount bigint primary key check (amount > 0 and amount <= 100000000000),
  reached_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.sales_milestones enable row level security;
drop policy if exists "sales_milestones: owner read" on public.sales_milestones;
create policy "sales_milestones: owner read" on public.sales_milestones for select using (public.is_admin());
-- Writes only through the functions below.

-- Verified sales so far (kobo): paid NGN orders, minus nothing refunded.
create or replace function public.verified_sales_total() returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce(sum(total), 0)::bigint from public.orders where currency = 'NGN' and payment_status = 'paid'
$$;
revoke execute on function public.verified_sales_total() from public, anon, authenticated;

-- The owner's view of it (revenue stays owner-only).
create or replace function public.owner_sales_total() returns bigint
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return public.verified_sales_total();
end;
$$;
revoke execute on function public.owner_sales_total() from public, anon;
grant execute on function public.owner_sales_total() to authenticated;

-- Marks every milestone the total has now crossed (once each) and alerts the owner.
create or replace function public.check_sales_milestones() returns void
language plpgsql security definer set search_path = public as $$
declare
  v_total bigint := public.verified_sales_total();
  m record;
begin
  for m in
    update public.sales_milestones set reached_at = now()
     where reached_at is null and amount <= v_total
    returning amount
  loop
    perform public.add_admin_alert('payments', 'sales_milestone',
      '🚀 Sales crossed ' || public.naira_text(m.amount / 100.0) || '!',
      'Your verified sales are now ' || public.naira_text(v_total / 100.0)
        || '. Attitude Collections is growing! 🔥',
      '/admin/analytics', null, null, least(m.amount, 2147483647)::int, 'NGN');
  end loop;
end;
$$;
revoke execute on function public.check_sales_milestones() from public, anon, authenticated;

create or replace function public.milestones_on_paid() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.payment_status = 'paid' and old.payment_status is distinct from 'paid' then
    perform public.check_sales_milestones();
  end if;
  return null;
end;
$$;
drop trigger if exists sales_milestones_paid on public.orders;
create trigger sales_milestones_paid after update of payment_status on public.orders
  for each row execute function public.milestones_on_paid();

-- Owner: add a milestone (naira). One already passed counts as reached (no alert for the past).
create or replace function public.add_sales_milestone(p_naira numeric) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_amount bigint := round(p_naira * 100);
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if v_amount <= 0 or v_amount > 100000000000 then raise exception 'invalid_amount' using errcode = 'P0001'; end if;
  insert into public.sales_milestones (amount, reached_at)
  values (v_amount, case when public.verified_sales_total() >= v_amount then now() end)
  on conflict (amount) do nothing;
end;
$$;

create or replace function public.remove_sales_milestone(p_amount bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from public.sales_milestones where amount = p_amount;
end;
$$;

-- Owner: reset a milestone so it can alert again (once sales cross it again — e.g. after
-- refunds — or right away on the next verified payment if the total is already past it).
create or replace function public.reset_sales_milestone(p_amount bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.sales_milestones set reached_at = null where amount = p_amount;
end;
$$;
revoke execute on function public.add_sales_milestone(numeric), public.remove_sales_milestone(bigint), public.reset_sales_milestone(bigint) from public, anon;
grant execute on function public.add_sales_milestone(numeric), public.remove_sales_milestone(bigint), public.reset_sales_milestone(bigint) to authenticated;

-- Defaults. Milestones the store has already passed are marked reached quietly.
insert into public.sales_milestones (amount, reached_at)
select a, case when public.verified_sales_total() >= a then now() end
from unnest(array[20000000, 50000000, 100000000, 200000000]::bigint[]) a
on conflict (amount) do nothing;
