-- =====================================================================
-- More owner alerts that reach the phone/laptop even when the site is closed
-- (Web Push via admin_alerts), not only as pop-ups inside an open admin tab:
--   payments  : 💜 a staff member asks to be paid (withdrawal request)
--   staff_work: 🆕 a staff member added a product
--   orders    : 🏆 an order breaks ₦200,000
-- Also: up to 5 push devices per person (phone, laptop, PC, tablet...).
-- =====================================================================

alter table public.admin_alerts drop constraint if exists admin_alerts_category_check;
alter table public.admin_alerts add constraint admin_alerts_category_check
  check (category in ('orders', 'payments', 'low_stock', 'staff_work'));
alter table public.admin_alerts drop constraint if exists admin_alerts_kind_check;
alter table public.admin_alerts add constraint admin_alerts_kind_check
  check (kind in ('order_new', 'order_shipped', 'order_delivered', 'order_cancelled', 'delivery_failed',
                  'payment_received', 'payment_failed', 'transfer_claim', 'low_stock', 'out_of_stock',
                  'withdrawal_request', 'product_added', 'big_order'));

-- 💜 Staff payment request.
create or replace function public.alert_on_withdrawal() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_who text;
begin
  if new.type <> 'withdrawal' or coalesce(new.status, '') <> 'pending' then return null; end if;
  select coalesce(nullif(full_name, ''), email) into v_who from public.staff_members where user_id = new.staff_id;
  perform public.add_admin_alert('payments', 'withdrawal_request',
    '💜 Payment Request: ' || public.naira_text(new.amount),
    coalesce(v_who, 'A staff member') || ' is asking to be paid ' || public.naira_text(new.amount)
      || coalesce(' to ' || new.bank_name || ' · ' || new.account_number, '') || '. Tap to review.',
    '/admin/staff');
  return null;
end;
$$;
drop trigger if exists alert_withdrawal on public.staff_payments;
create trigger alert_withdrawal after insert on public.staff_payments for each row execute function public.alert_on_withdrawal();

-- 🆕 Product added by a staff member (the owner's own products don't alert the owner).
create or replace function public.alert_on_product() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.added_by is null or exists (select 1 from public.user_roles where user_id = new.added_by and role = 'admin') then
    return null;
  end if;
  perform public.add_admin_alert('staff_work', 'product_added', '🆕 Product Added',
    coalesce(nullif(new.added_by_name, ''), new.added_by_email, 'Someone') || ' added “' || new.name || '”. Tap to check it.',
    '/admin/products/' || new.id);
  return null;
end;
$$;
drop trigger if exists alert_product on public.products;
create trigger alert_product after insert on public.products for each row execute function public.alert_on_product();

-- 🏆 Order of ₦200,000 or more.
create or replace function public.alert_on_big_order() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.currency, 'NGN') = 'NGN' and new.total >= 20000000 then
    perform public.add_admin_alert('orders', 'big_order', '🏆 ₦200k+ Order!',
      new.order_number || ' - ' || public.money_text(new.total, new.currency) || ' - ' || new.customer_name || ' broke ₦200,000! Tap to view.',
      '/admin/orders/' || new.id, new.id, null, new.total, new.currency);
  end if;
  return null;
end;
$$;
drop trigger if exists alert_big_order on public.orders;
create trigger alert_big_order after insert on public.orders for each row execute function public.alert_on_big_order();

-- Up to 5 devices per person.
create or replace function public.push_device_limit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext('push:' || new.user_id::text));
  if (select count(*) from public.push_subscriptions where user_id = new.user_id) >= 5 then
    raise exception 'too_many_devices' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
