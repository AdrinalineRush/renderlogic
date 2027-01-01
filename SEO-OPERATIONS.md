# RenderLogic search and audience measurement

## Release checks

Run `node --test tests/*.test.mjs support-server/*.test.cjs` in this checkout, then `support-server/journeys.browser.mjs` and `support-server/outcomes.browser.mjs` with a local Playwright module. Both browser checks use an in-memory service and answer every request locally. Never simulate a redirect with a 3xx reply in Playwright, because it follows the redirect outside the interception. Public templates must have a unique title, description, single primary heading, valid structured data, internal links, a self-referencing canonical URL, and one deferred analytics script. Add an accurate date of the last significant edit to each entry in [the sitemap](https://www.renderlogic.in/sitemap.xml). Use the www host. Keep redirects, admin pages and API endpoints out of the sitemap.

After deployment, check the canonical pages for HTTP 200 and the retired Parayu URL for a permanent redirect to HeyLipi. Confirm missing URLs return 404. Check a film enquiry, a product enquiry, a support request and a demo request using the in-memory mail and database fixture before release. Keep live customer data out of test reports.

Public pages use the trading name RenderLogic until the owner confirms the registered company name. The site test enforces this. When it is confirmed, add the name, registered office and company number to the homepage footer and structured data together, and update that test.

## Measurement

The public site uses GA4 stream `G-XNH281S53R`, Vercel Web Analytics and the local copy of web-vitals 6.2.3. Filter reports to www.renderlogic.in. The public archive is a separate, network-restricted demo. Measure the clicks into it and completed demo requests. Its workspace stays free of third-party analytics. Traffic privacy controls, Do Not Track and Global Privacy Control suppress the public analytics scripts. Admin and API traffic is excluded.

| Event | What it measures |
| --- | --- |
| generate_lead | Server-confirmed film or VFX request. Excludes software from 30 December 2026 |
| demo_request, development_inquiry | Server-confirmed demo or development request |
| general_inquiry, product_inquiry | General question, with or without a selected product |
| support_ticket | Confirmed software support request |
| contact_click | Phone, email or WhatsApp link opened. A click is not a conversation |
| brief_start | First input on a film brief, with the chosen service only |
| film_watch | A trailer or commercial opened in the site's player, by public video ID |
| download_click | Download link clicked. Completion and installation are unknown |
| demo_open | Click into the Aaram archive or ShotOps walkthrough |
| film_view, film_select, reel_select | Film details opened, timeline selection committed, reel breakdown selected |
| cta_click, outbound_click | Named action or destination domain |
| web_vital | LCP, INP or CLS with a value and rating |

Use the confirmed event as the outcome, even when an earlier click event is present. In Analytics, verify events in Realtime or DebugView for this stream. Use event-scoped dimensions for inquiry_type, product, cta_name, demo, metric_name and metric_rating. Treat metric_value as a number. Do not register ticket IDs, email, names or free text. The older Telegram digest is manually disabled and has a legacy path list. It is unsuitable as a traffic baseline.

## First 90 days

1. In [Search Console](https://search.google.com/search-console/), check the domain property and sitemap. Use URL Inspection on the new studio, tutorial and product pages. Compare discovery, indexing and the selected canonical URL. Record daily impressions, clicks, click-through rate and position by page, search term, device and country.
2. Use the first 28 complete days of consistent measurement as the baseline. Split brand terms from generic queries, including variants of RenderLogic, Achu Vijayan and the product names. Keep the same filters in future reports. Exclude staff and tests. Each person working on the sites should tick the Traffic privacy box once per browser on both sites. Automated browsers are never counted. Compare the last 28 complete days at day 90 with the baseline, annotating releases, holidays and campaigns.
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

An external channel can follow a visitor through the same tab for up to 30 minutes. The first-party brief keeps only whitelisted source and campaign categories. A route such as editing indicates demand for the service, not how a buyer discovered the studio. Unknown source stays unknown. Opting out, blocked local storage, DNT, GPC and counts=off suppress optional tags. visit.js decides this on every page and is the same file as the portfolio's visit-source.js with different settings, so change both together. It works out consent and channel again at each count, click and submission. A choice made in one tab reaches the others, and links between the two sites carry it. The 30 minutes run from the start of the visit on either site: utm_age passes on the age in whole minutes, and a reload or the Back button never restarts it. No contact or enquiry identifier goes into traffic reports. The generate_lead definition changed on 30 December 2026. For earlier comparisons, filter inquiry_type to film and vfx.

Film and finishing briefs have their own page at /film-making/brief/. Links inside the site ask for a service with ?service=, which is not a tracking tag. Older ?source= links still work. The contact page leads with film work and holds the form for software support and general questions. vercel.json redirects older /contact/?type=film and ?type=vfx links and keeps every tag. After release, open one of each on the live site to confirm the redirect. Optional answers on timing, budget status and approval arrive inside the brief text. The form states no reply time. Add one only when the owner sets it. The receipt describes the email status the service reports: sent, waiting, unclear, failed or switched off. With no mail settings saved, the service reports waiting.

After changing visit.js or the portfolio's visit-source.js, run node --test tests/visit.test.mjs, then support-server/privacy.browser.mjs in all three engines with the two checkouts side by side, or PORTFOLIO_ROOT set. The browser tests answer every request on this machine. A local trap blocks and lists anything that slips past.

Only the campaign words listed in analytics.js reach Google Analytics and Vercel. Everything else in a link is dropped, because a reference or a phone number can look like a tag. Add a new word to that list before using it in a link. An old homepage address such as /#contact is forwarded before anything counts it, so one visit sends one alert and one page view.

Two facts travel with a brief. The source is the channel that began the visit. The campaign is the service requested, or achu-commercials or achu-portfolio when Achu's portfolio sent it. The portfolio never replaces an earlier channel. Partnership page counts, guide counts and portfolio homepage contacts are separate lines in the register. From this release each action counts once per tab in 30 minutes. Do not compare it with 30 December 2026, when every page load was counted.

In the private support inbox, use Outcomes to review newly submitted work, direct enquiries and the last completed Wednesday–Tuesday period in India time. Match anonymous agent IDs privately and reconcile any duplicate flags. Six evidence levels, entered by hand for recorded enquiries only, feed the review score. Keep researched names in the private tracker. The score never changes a commercial stage. Record each actual meeting, proposal, signed commitment and receipt separately. Mark only confirmed events. Missing channels remain unknown. Log phone or WhatsApp outcomes only when authorised and with the required consent.

The production queue checks for new delivery exceptions and stalled mail on each existing run. The first run per India day checks the retained registers for missed next steps, unreviewed enquiries, duplicate aliases and incomplete coverage. An attention result intentionally fails the existing workflow check without disclosing lead information. Inspect Outcomes for the reason. A retry after a provider timeout needs manual review. Check delivery in Outcomes covers the first confirmation and any later reply that has not been followed by an accepted one. Replies that failed before this release are not marked, so look at older ticket histories once. The workflow history alone cannot verify receipt of mail.

A partnership record still expires 90 days after creation or the last stage or source change. Outcomes shows the date and marks records in their last 14 days, including signed and funded ones. Note the stage, date and source without personal details in the owner's private tracker first. The mark never extends a record and is not part of the daily attention check. Due diligence is recorded separately from a proposal, an agreement and a signature. The owner list shows Machan (Dots). The stored value remains dots.

### Queue coverage and recovery
Vercel is primary at :18 and :48 UTC. Its production-only schedule keeps the original support-standby ID and private function path. The authenticated GitHub backup runs at :13 and :43 UTC. Each on-time backup covers the Vercel run due 25 minutes earlier. A delayed backup gives a new primary interval 20 minutes for scheduling jitter, unless the primary attempt failed, its three-minute lease expired or an entire previous interval was missed. The two clocks share a versioned claim. Stored interval keys remain five minutes before Vercel’s scheduled time to preserve existing completions. Either clock can recover the current interval once. Neither replays missed intervals. Only an explicitly dispatched manual run can start a fresh sweep of a completed interval.

Check Last queue check and its source in private Support Outcomes. GitHub calls the same Vercel application and cannot cover a full hosting outage. A successful GitHub check can mean Vercel already finished. A primary warning carries forward until an authenticated check surfaces it once. Review a stale check, stalled mail or delivery issue before intervening. Immediate sends and queued attempts share a separate claim per delivery. Compare uncertain deliveries against the provider activity log before considering a retry. Do not rerun mail to test the clock.
