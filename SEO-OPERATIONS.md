# RenderLogic search and audience measurement

## Release checks

Run `node --test` in this checkout. Public templates must have a unique title, description, single primary heading, valid structured data, internal links, a self-referencing canonical URL, and one deferred analytics script. Add an accurate date of the last significant edit to each entry in [the sitemap](https://www.renderlogic.in/sitemap.xml). Use the www host. Keep redirects, admin pages and API endpoints out of the sitemap.

After deployment, check the canonical pages for HTTP 200 and the retired Parayu URL for a permanent redirect to HeyLipi. Confirm missing URLs return 404. Check a film enquiry, a product enquiry, a support request and a demo request using the in-memory mail and database fixture before release. Keep live customer data out of test reports.

## Measurement

The public site uses GA4 stream `G-XNH281S53R`, Vercel Web Analytics and the local copy of web-vitals 6.2.3. Filter reports to www.renderlogic.in. The public archive is a separate, network-restricted demo. Measure the clicks into it and completed demo requests. Its workspace stays free of third-party analytics. Traffic privacy controls, Do Not Track and Global Privacy Control suppress the public analytics scripts. Admin and API traffic is excluded.

| Event | What it measures |
| --- | --- |
| generate_lead | Server-confirmed film or VFX request. Excludes software from 30 December 2026 |
| demo_request, development_inquiry | Server-confirmed demo or development request |
| general_inquiry, product_inquiry | General question, with or without a selected product |
| support_ticket | Confirmed software support request |
| contact_click | Phone or email link opened |
| download_click | Download link clicked. Completion and installation are unknown |
| demo_open | Click into the Aaram archive or ShotOps walkthrough |
| film_view, film_select, reel_select | Film details opened, timeline selection committed, reel breakdown selected |
| cta_click, outbound_click | Named action or destination domain |
| web_vital | LCP, INP or CLS with a value and rating |

Use the confirmed event as the outcome, even when an earlier click event is present. In Analytics, verify events in Realtime or DebugView for this stream. Use event-scoped dimensions for inquiry_type, product, cta_name, demo, metric_name and metric_rating. Treat metric_value as a number. Do not register ticket IDs, email, names or free text. The older Telegram digest is manually disabled and has a legacy path list. It is unsuitable as a traffic baseline.

## First 90 days

1. In [Search Console](https://search.google.com/search-console/), check the domain property and sitemap. Use URL Inspection on the new studio, tutorial and product pages. Compare discovery, indexing and the selected canonical URL. Record daily impressions, clicks, click-through rate and position by page, search term, device and country.
2. Use the first 28 complete days of consistent measurement as the baseline. Split brand terms from generic queries, including variants of RenderLogic, Achu Vijayan and the product names. Keep the same filters in future reports. Exclude staff and tests. Compare the last 28 complete days at day 90 with the baseline, annotating releases, holidays and campaigns.
3. Review film and demo enquiries separately. Count sessions with a relevant confirmed request divided by eligible sessions on the corresponding landing pages. Report raw counts as well as rates. Review commercial relevance privately in the inbox. A support ticket or an unqualified click does not indicate a sale.
4. Review mobile performance at the 75th percentile by page type. Investigate slow hero media, layout shifts or slow interactions. Use Search Console field reports where available. A local Lighthouse run is a diagnostic.
5. Treat 25% more non-brand clicks and 20% relative improvement in qualified enquiry rates as evaluation targets. When volumes are small, extend the observation window before drawing conclusions.

## Distribution queue

Use approved public footage and credits only. Keep each campaign focused on one task. Pick the source for the actual publisher and use lower-case slugs for campaign parameters.

| Audience | Suggested piece | Landing page |
| --- | --- | --- |
| Producers and VFX supervisors | Follow three phone inserts through 170 frames of Aaram | [Production story](https://www.renderlogic.in/film-making/aaram/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=aaram_breakdown) |
| Resolve editors | Check a vertical caption against the Reels and Shorts controls | [Calculator](https://www.renderlogic.in/blog/davinci-resolve-safe-zones/?utm_source=youtube&utm_medium=organic_social&utm_campaign=resolve_safe_zones) |
| Directors and editors | How the timing of a reaction changes suspense | [Vichithram](https://www.renderlogic.in/film-making/vichithram/?utm_source=instagram&utm_medium=organic_social&utm_campaign=vichithram_edit) |

Use the same canonical story links in approved credits, interviews and collaborator profiles where relevant. Check referral sessions and qualified enquiries before expanding distribution. Never apply campaign tags to internal navigation.

[Google sitemap guidance](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap) · [Search performance metrics](https://support.google.com/webmasters/answer/7576553?hl=en) · [Core Web Vitals](https://developers.google.com/search/docs/appearance/core-web-vitals)

## Film service attribution and follow-up

An external channel can follow a visitor through the same tab for up to 30 minutes. The first-party brief keeps only whitelisted source and campaign categories. A route such as editing indicates demand for the service, not how a buyer discovered the studio. Unknown source stays unknown. Opting out, blocked local storage, DNT, GPC and counts=off suppress optional tags. No contact or enquiry identifier goes into traffic reports. The generate_lead definition changed on 30 December 2026. For earlier comparisons, filter inquiry_type to film and vfx.

In the private support inbox, use Outcomes to review newly submitted work, direct enquiries and the last completed Wednesday–Tuesday period in India time. Match anonymous agent IDs privately and reconcile any duplicate flags. Six evidence levels feed the review score. The score never changes a commercial stage. Record each actual meeting, proposal, signed commitment and receipt separately. Mark only confirmed events. Missing channels remain unknown. Log phone or WhatsApp outcomes only when authorised and with the required consent.

The production queue checks for new delivery exceptions and stalled mail on each existing run. The first run per India day checks the retained registers for missed next steps, unreviewed enquiries, duplicate aliases and incomplete coverage. An attention result intentionally fails the existing workflow check without disclosing lead information. Inspect Outcomes for the reason. A retry after a provider timeout needs manual review. The workflow history alone cannot verify receipt of mail.

### Queue coverage and recovery
The authenticated GitHub schedule stays at :13 and :43 UTC. The production-only Vercel schedule support-standby targets a private function at :18 and :48 UTC, subject to hosting jitter. Both compete for one versioned claim per half-hour. No missed interval is replayed. An abandoned claim expires after three minutes. Each message has an independent delivery claim. Only an explicitly dispatched manual run can sweep an already completed interval.

Check Last queue check and its source in private Support Outcomes. A gap in GitHub history alone does not establish a delivery outage. Review a stale check, stalled mail, or a delivery issue before any intervention. If the standby sees a problem the next authenticated primary check reports it once. Compare uncertain deliveries against the provider activity log before considering a retry. Do not rerun mail to test the clock.
