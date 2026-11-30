"""Extend the user-supplied Contact Shop loopback regression with Offer/Order cases.

The source harness remains untouched in Downloads.  This wrapper edits only a
temporary copy, preserving its registered-migration replay, validator overlay,
function fingerprints, and existing Contact Shop assertions.
"""

import pathlib
import hashlib
import re
import subprocess
import sys
import tempfile


SOURCE = pathlib.Path.home() / "Downloads" / "uu_contact_isolated_regression_v2.py"
MARKER = "\\n\"\nlog=[]"
CASES = r"""
-- A Shop-only subject has no Listing. The normal Offer RPC must reject before
-- it can write an Offer, Order, or transaction event.
select public.b07_actor('22222222-2222-4222-8222-222222222222');
set role authenticated;
do $$
declare
  shop_conversation uuid := (select conversation from public.contact_test_ids);
  offers_before integer;
  orders_before integer;
  events_before integer;
  rejected_state text;
begin
  select count(*) into offers_before from public.order_requests where conversation_id=shop_conversation;
  select count(*) into orders_before from public.orders where conversation_id=shop_conversation;
  select count(*) into events_before from public.transaction_events where conversation_id=shop_conversation;
  begin
    perform public.marketplace_submit_offer(shop_conversation,public.b07_terms(),gen_random_uuid());
    raise exception 'Shop-only conversation unexpectedly accepted a Listing Offer';
  exception when others then
    rejected_state := sqlstate;
    if rejected_state <> '42501' then raise; end if;
    raise notice 'B14 Shop-only Offer rejected: SQLSTATE %, %', rejected_state, sqlerrm;
  end;
  perform public.b14_assert((select count(*) from public.order_requests where conversation_id=shop_conversation)=offers_before,'Shop-only Offer rejection writes no Order Request');
  perform public.b14_assert((select count(*) from public.orders where conversation_id=shop_conversation)=orders_before,'Shop-only Offer rejection writes no Order');
  perform public.b14_assert((select count(*) from public.transaction_events where conversation_id=shop_conversation)=events_before,'Shop-only Offer rejection writes no transaction event');
  perform public.b14_assert(not exists(select 1 from public.order_requests where conversation_id=shop_conversation),'Shop-only conversation has no Order Request to accept');
end;
$$;

-- Listing subjects retain the normal Offer -> media -> Order path.
reset role;
do $$
declare
  listing_conversation uuid;
  request_row public.order_requests;
  media_batch uuid;
  created_order public.orders;
begin
  listing_conversation := public.b07_fixture('contact-offer-order-regression');
  select * into request_row from public.marketplace_submit_offer(listing_conversation,public.b07_terms(8000,'external','in_person'),gen_random_uuid());
  perform public.b07_actor('11111111-1111-4111-8111-111111111111');
  media_batch := public.b07_prepare(request_row.id,auth.uid(),gen_random_uuid());
  select * into created_order from public.marketplace_accept_offer(request_row.id,gen_random_uuid(),media_batch);
  perform public.b14_assert(created_order.lifecycle_status='open' and created_order.holds_listing,'Listing Offer acceptance creates the normal open reserved Order');
  perform public.b14_assert((select status='pending' and reserved_order_id=created_order.id from public.listings where id=request_row.listing_id),'Listing Offer acceptance preserves pending Listing reservation');
  perform public.b14_assert(exists(select 1 from public.transaction_events where order_id=created_order.id and event_type='listing_pending'),'Listing Offer acceptance preserves transaction event flow');
end;
$$;
"""


def main() -> int:
    source = SOURCE.read_text(encoding="utf-8")
    target = pathlib.Path(r"D:\Desktop\UU-V1\supabase\migrations\20261126044852_shop_conversation_subjects.sql")
    target_hash = hashlib.sha256(target.read_text(encoding="utf-8-sig").encode()).hexdigest()
    source, replaced = re.subn(
        r"('supabase/migrations/20261126044852_shop_conversation_subjects\.sql': )'[0-9a-f]{64}'",
        r"\1" + f"'{target_hash}'",
        source,
        count=1,
    )
    if replaced != 1:
        raise RuntimeError("Unexpected Contact regression target fingerprint")
    if source.count(MARKER) != 1:
        raise RuntimeError("Unexpected Contact regression insertion boundary")
    with tempfile.TemporaryDirectory(prefix="uu-contact-offer-order-") as folder:
        target = pathlib.Path(folder) / "contact_offer_order_regression.py"
        injected = "\\n" + CASES.replace("\n", "\\n") + "\\n\"\nlog=[]"
        target.write_text(source.replace(MARKER, injected), encoding="utf-8")
        return subprocess.run([sys.executable, str(target)], check=False).returncode


if __name__ == "__main__":
    sys.exit(main())
