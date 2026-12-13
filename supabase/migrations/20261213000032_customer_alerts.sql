-- =====================================================================
-- Customer alerts for the owner (push + pink pop-ups), a new "customers"
-- alert type each device can switch on/off:
--   ✉️ a customer sent a message (contact form)
--   ⚠️ a customer reported a problem (negative feedback / review)
--   ⭐ new feedback or product review (positive / neutral)
--   👋 a new customer signed up
-- Spam-flagged feedback never alerts.
-- =====================================================================

alter table public.admin_alerts drop constraint if exists admin_alerts_category_check;
alter table public.admin_alerts add constraint admin_alerts_category_check
  check (category in ('orders', 'payments', 'low_stock', 'staff_work', 'customers'));
alter table public.admin_alerts drop constraint if exists admin_alerts_kind_check;
alter table public.admin_alerts add constraint admin_alerts_kind_check
  check (kind in ('order_new', 'order_shipped', 'order_delivered', 'order_cancelled', 'delivery_failed',
                  'payment_received', 'payment_failed', 'transfer_claim', 'low_stock', 'out_of_stock',
                  'withdrawal_request', 'product_added', 'big_order', 'sales_milestone',
                  'customer_message', 'customer_issue', 'feedback_new', 'new_customer'));

-- Devices: add "customers" to the choices, switched on for every existing device.
alter table public.push_subscriptions drop constraint if exists push_subscriptions_alert_types_check;
alter table public.push_subscriptions add constraint push_subscriptions_alert_types_check
  check (alert_types <@ array['staff_work', 'orders', 'payments', 'low_stock', 'customers']);
alter table public.push_subscriptions alter column alert_types set default array['staff_work', 'orders', 'payments', 'low_stock', 'customers'];
update public.push_subscriptions set alert_types = alert_types || array['customers'] where not ('customers' = any (alert_types));

create or replace function public.set_push_alert_types(p_device_id uuid, p_types text[])
returns text[]
language plpgsql security definer set search_path = public as $$
declare
  v_types text[];
begin
  if auth.uid() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not (coalesce(p_types, '{}') <@ array['staff_work', 'orders', 'payments', 'low_stock', 'customers']) then
    raise exception 'invalid_alert_types' using errcode = 'P0001';
  end if;
  update public.push_subscriptions
     set alert_types = (select coalesce(array_agg(distinct t order by t), '{}') from unnest(coalesce(p_types, '{}')) t)
   where id = p_device_id and user_id = auth.uid()
  returning alert_types into v_types;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  return v_types;
end;
$$;

-- ✉️ Contact form message.
create or replace function public.alert_on_contact() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.add_admin_alert('customers', 'customer_message', '✉️ New Customer Message',
    new.name || coalesce(' (order ' || new.order_number || ')', '') || ': ' || new.subject || ' - ' || left(new.message, 300),
    '/admin/messages');
  return null;
end;
$$;
drop trigger if exists alert_contact on public.contact_messages;
create trigger alert_contact after insert on public.contact_messages for each row execute function public.alert_on_contact();

-- ⚠️ / ⭐ Feedback and reviews.
create or replace function public.alert_on_feedback() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_product text;
  v_what text;
  v_text text := coalesce(nullif(trim(new.comment), ''), nullif(trim(new.reason), ''), nullif(trim(new.suggestion), ''));
begin
  if new.flag is not null then return null; end if; -- spam / abuse
  if new.product_id is not null then select name into v_product from public.products where id = new.product_id; end if;
  v_what := case when new.kind = 'product' then 'review of “' || coalesce(v_product, 'a product') || '”' else 'site feedback' end;
  if new.sentiment = 'negative' then
    perform public.add_admin_alert('customers', 'customer_issue', '⚠️ Customer Issue',
      'Unhappy ' || v_what || coalesce(' (' || new.rating || '★)', '') || coalesce(': ' || left(v_text, 300), '') || '. Tap to respond.',
      '/admin/feedback');
  else
    perform public.add_admin_alert('customers', 'feedback_new', '⭐ New Feedback',
      'New ' || v_what || coalesce(' (' || new.rating || '★)', '') || coalesce(': ' || left(v_text, 300), ''),
      '/admin/feedback');
  end if;
  return null;
end;
$$;
drop trigger if exists alert_feedback on public.feedback;
create trigger alert_feedback after insert on public.feedback for each row execute function public.alert_on_feedback();

-- 👋 New customer account.
create or replace function public.alert_on_new_customer() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.add_admin_alert('customers', 'new_customer', '👋 New Customer',
    coalesce(nullif(trim(new.full_name), ''), 'Someone') || coalesce(' (' || new.email || ')', '') || ' just joined Attitude Collections.',
    '/admin/customers');
  return null;
end;
$$;
drop trigger if exists alert_new_customer on public.profiles;
create trigger alert_new_customer after insert on public.profiles for each row execute function public.alert_on_new_customer();
