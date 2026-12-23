-- Keep timed product discounts active through the end of the selected date in Iran.
-- Supabase stores timestamps in UTC; use the Tehran calendar date for the expiry check.
create or replace function private.submit_customer_order_impl(
  p_access_token text,
  p_name text,
  p_phone text,
  p_city text,
  p_address text,
  p_note text,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_hash text;
  v_customer_id uuid;
  v_order_id uuid;
  v_order_number bigint;
  v_total bigint := 0;
  v_item jsonb;
  v_product_id uuid;
  v_qty numeric;
  v_price bigint;
  v_name text;
  v_stock numeric;
  v_discount numeric;
  v_until date;
begin
  if length(coalesce(p_access_token,'')) < 32 then
    raise exception 'invalid customer session';
  end if;
  if coalesce(trim(p_name),'')='' or length(trim(p_name))>120
     or coalesce(p_phone,'') !~ '^09[0-9]{9}$' then
    raise exception 'invalid customer information';
  end if;
  if length(coalesce(p_note,''))>2000
     or length(coalesce(p_city,''))>100
     or length(coalesce(p_address,''))>500 then
    raise exception 'customer details too long';
  end if;
  if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 or jsonb_array_length(p_items)>50 then
    raise exception 'invalid order items';
  end if;
  if (select count(*) from public.customer_orders
      where customer_phone=p_phone and created_at>now()-interval '1 hour') >= 8 then
    raise exception 'order rate limit';
  end if;

  v_hash := private.hash_customer_token(p_access_token);
  select id into v_customer_id
  from public.customers
  where access_token_hash=v_hash and is_active=true
  for update;

  if v_customer_id is null then
    insert into public.customers(name,phone,city,address,access_token_hash)
    values(trim(p_name),p_phone,p_city,p_address,v_hash)
    returning id into v_customer_id;
  else
    update public.customers
    set name=trim(p_name), phone=p_phone, city=p_city, address=p_address, updated_at=now()
    where id=v_customer_id;
  end if;

  insert into public.customer_orders(
    customer_id,customer_name,customer_phone,customer_city,customer_address,customer_note,total_amount
  )
  values(
    v_customer_id,trim(p_name),p_phone,p_city,coalesce(p_address,''),p_note,0
  )
  returning id,order_number into v_order_id,v_order_number;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_product_id := nullif(v_item->>'product_id','')::uuid;
    v_qty := (v_item->>'quantity')::numeric;
    if v_qty is null or v_qty<=0 or v_qty>1000 then
      raise exception 'invalid quantity';
    end if;

    select sale_price,name,stock,discount_percent,discount_until
    into v_price,v_name,v_stock,v_discount,v_until
    from public.products
    where id=v_product_id and is_active=true and show_in_catalog=true and stock>0
    for update;

    if not found then
      raise exception 'product unavailable';
    end if;
    if v_qty>v_stock then
      raise exception 'insufficient stock';
    end if;

    -- The selected discount date is inclusive through 23:59:59 in Asia/Tehran.
    if coalesce(v_discount,0)>0
       and (v_until is null or v_until >= (now() at time zone 'Asia/Tehran')::date) then
      v_price := round(v_price*(100-v_discount)/100);
    end if;

    insert into public.customer_order_items(
      order_id,product_id,product_name_snapshot,quantity,unit_price,is_custom_item,item_note
    )
    values(
      v_order_id,v_product_id,v_name,v_qty,v_price,false,nullif(v_item->>'item_note','')
    );
    v_total := v_total + round(v_price*v_qty);
  end loop;

  update public.customer_orders set total_amount=v_total where id=v_order_id;
  update public.customers set last_order_at=now(),updated_at=now() where id=v_customer_id;

  return jsonb_build_object(
    'order_id',v_order_id,
    'order_number',v_order_number,
    'customer_id',v_customer_id,
    'total_amount',v_total
  );
end;
$function$;
