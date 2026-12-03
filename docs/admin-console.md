# UU Admin Console — foundation

Route `/admin`. Uses the existing verified UU session; independent private database grants, no public navigation or analytics. Roles: administrator (platform totals and audit), auditor (audit), report_moderator (existing content report whitelist). Report decisions always require the independent report moderator grant, including administrators. No administrator granted by migrations. No self-service role writes. Operators must separately authorize and register an account; this is not a Stripe or Supabase service key. Use dedicated accounts and add MFA/session policy before production privileged enforcement.

Reports supports status and target filters, stable cursor paging, original textual snapshot, and linked current public images. Images are references, not permanent evidence: if removed the UI reports unavailability. Audit Log currently shows report decisions only. Permissions is read-only. Reviews/Listings/Shops/Users/Adjustments and evidence retention are later modules, not implemented here. No moderation action changes shop/listing/order/review status in this release.

Requires both 20261202012236_shop_report_authority.sql and 20261202014410_content_report_authority.sql. Test isolated full baseline and exact three-migration dry-run before remote deployment. No grants or deployment without authorization.
