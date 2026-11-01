-- =====================================================================
-- Smart stylist search for the chat (Haru = female collection, Jin = male).
--
-- Searches with FILTERS only — never the shopper's whole sentence:
--   p_category_ids : the stylist's collection (categories + their sub-categories)
--   p_colors       : colour words (with aliases); a product matches when one of its
--                    sizes/colours, its name or its tags contains the colour
--   p_max_price    : budget in kobo (sale price counts)
--   p_item         : one product-type word (dress, agbada, sneakers…), matched against
--                    the name, tags and category — optional
-- Best matches first: most requested colours matched, then in stock, then best-selling,
-- then newest. Published products only (same rules as the shop).
-- =====================================================================

create or replace function public.stylist_search(
  p_category_ids uuid[],
  p_colors text[] default null,
  p_max_price int default null,
  p_item text default null,
  p_limit int default 3
) returns table (
  id uuid,
  slug text,
  name text,
  price int,
  sale_price int,
  image_url text,
  in_stock boolean,
  color_hits int
)
language sql stable security invoker set search_path = public as $$
  with cats as (
    select c.id from public.categories c
    where c.id = any (p_category_ids) or c.parent_id = any (p_category_ids)
  ),
  wanted as (
    select distinct lower(trim(x)) as c from unnest(coalesce(p_colors, '{}')) x where trim(x) <> ''
  ),
  item as (
    select nullif(lower(regexp_replace(coalesce(p_item, ''), '[^a-zA-Z -]', '', 'g')), '') as w
  ),
  sales as (select * from public.product_sales_counts()),
  base as (
    select p.*,
      coalesce(s.units, 0) as units,
      (p.allow_backorder or exists (
        select 1 from public.product_variants v join public.inventory i on i.variant_id = v.id
        where v.product_id = p.id and v.is_active and i.on_hand > 0)) as available,
      (select count(*)::int from wanted w where
          exists (select 1 from public.product_variants v where v.product_id = p.id and v.is_active and lower(coalesce(v.color, '')) like '%' || w.c || '%')
          or lower(p.name) like '%' || w.c || '%'
          or exists (select 1 from unnest(coalesce(p.tags, '{}')) t where lower(t) like '%' || w.c || '%')
      ) as hits
    from public.products p
    left join sales s on s.product_id = p.id
    cross join item
    where p.status = 'published'
      and p.category_id in (select id from cats)
      and (p_max_price is null or coalesce(p.sale_price, p.price) <= p_max_price)
      and (item.w is null
           or lower(p.name) like '%' || rtrim(item.w, 's') || '%'
           or exists (select 1 from unnest(coalesce(p.tags, '{}')) t where lower(t) like '%' || rtrim(item.w, 's') || '%')
           or exists (select 1 from public.categories c where c.id = p.category_id and lower(c.name) like '%' || rtrim(item.w, 's') || '%'))
  )
  select b.id, b.slug, b.name, b.price, b.sale_price,
         (select pi.url from public.product_images pi where pi.product_id = b.id order by pi.sort_order limit 1),
         b.available, b.hits
  from base b
  where (select count(*) from wanted) = 0 or b.hits > 0
  order by b.hits desc, b.available desc, b.units desc, b.published_at desc nulls last
  limit least(greatest(coalesce(p_limit, 3), 1), 12);
$$;
grant execute on function public.stylist_search(uuid[], text[], int, text, int) to anon, authenticated;
