// Google Analytics, Vercel and Web Vitals for public pages on the live site. No admin traffic, preview
// deployments or free-text form data. visit.js decides whether a visit may be counted.
(() => {
    const visit = window.rlVisit;
    if (!visit || window.rlBriefAttribution) return;
    const params = () => new URLSearchParams(location.search);
    // What may travel with a film brief, worked out when it is sent. `service` is what the visitor finally
    // asked for. A portfolio link keeps its own name, so the record shows both the channel that began the
    // visit and the page that sent the brief.
    window.rlBriefAttribution = service => {
        if (visit.optedOut()) return {};
        const portfolio = ['achu-commercials','achu-portfolio'];
        const services = new Map([['brand-films','brand_films'], ['editing','editing'], ['finishing','finishing'],
            ['film','film_making']]);
        const route = params().get('source');
        const campaign = params().get('utm_campaign');
        const allowed = ['brand_films','film_making','editing','finishing','post_production','film_partnerships'];
        return {
            source: visit.current(),
            campaign: portfolio.includes(route) ? route
                : services.get(service) || (allowed.includes(campaign) ? campaign : services.get(route) || 'unknown')
        };
    };
    const canonical = document.querySelector('link[rel="canonical"]')?.href;
    if (!visit.counts() || !canonical?.startsWith(location.origin + '/') || /^\/(admin|api)(?:\/|$)/.test(location.pathname)) return;
    // Partnership traffic uses the separate first-party aggregate counter.
    if (document.body?.dataset?.filmSite === 'studio') return;
    const measurement = 'G-XNH281S53R';
    // Google's script reads this switch before everything it sends, including its own automatic events.
    // Asking afresh each time stops it at once, even when the choice was made in another tab.
    Object.defineProperty(window, 'ga-disable-' + measurement, { configurable: true, get: visit.optedOut });
    const load = src => {
        const script = document.createElement('script');
        script.async = true;
        script.referrerPolicy = 'strict-origin';
        script.src = src;
        document.head.append(script);
    };
    // The only campaign words that may reach Google or Vercel. Anything else in a link is dropped, because a
    // reference, a phone number or a name can look like a tag. Add a word here before using it in a new link.
    const words = {
        utm_source: [...visit.channels, 'youtube'],
        utm_medium: ['referral', 'organic_social'],
        utm_campaign: ['brand_films', 'film_making', 'editing', 'finishing', 'post_production', 'film_partnerships',
            'aaram_breakdown', 'resolve_safe_zones', 'vichithram_edit'],
        utm_content: ['profile', 'featured', 'bio'],
    };
    const url = new URL(canonical);
    url.search = '';
    url.hash = '';
    for (const [key, allowed] of Object.entries(words)) {
        const value = params().get(key)?.toLowerCase();
        if (allowed.includes(value)) url.searchParams.set(key, value);
    }
    let referrer;
    try { if (document.referrer) referrer = new URL(document.referrer); } catch {}
    window.dataLayer ||= [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag('js', new Date());
    window.gtag('config', measurement, {
        page_location: url.href,
        page_referrer: referrer ? referrer.origin + (referrer.origin === location.origin ? referrer.pathname : '/') : '',
        allow_google_signals: false,
        allow_ad_personalization_signals: false
    });
    window.rlTrack = (name, data) => {
        if (!visit.optedOut()) window.gtag('event', name, { send_to: measurement, ...data });
    };
    window.vaq ||= [];
    window.vaq.push(['beforeSend', event => visit.optedOut() ? null : { ...event, url: url.href }]);
    load('/_vercel/insights/script.js');
    load('https://www.googletagmanager.com/gtag/js?id=' + measurement);

    document.addEventListener('click', event => {
        const item = event.target.closest('a[href], button[data-cta]');
        if (!item) return;
        const track = window.rlTrack;
        const cta = item.dataset.cta;
        if (cta) track('cta_click', { cta_name: cta });
        if (item.protocol === 'mailto:' || item.protocol === 'tel:' || item.hostname === 'wa.me') {
            track('contact_click', { contact_method: { 'tel:': 'phone', 'mailto:': 'email' }[item.protocol] || 'whatsapp' });
        } else if (item.dataset.watch) {
            track('film_watch', { video: item.dataset.watch });
        } else if (item.pathname?.startsWith('/downloads/') && item.hasAttribute('download')) {
            track('download_click', { file_name: item.pathname.split('/').pop() });
        } else if (item.pathname === '/aaram/' || item.pathname === '/software-lab/rl-shotops/experience/') {
            track('demo_open', { product: 'RL ShotOps', demo: item.pathname === '/aaram/' ? 'archive' : 'walkthrough' });
        } else if (item.hostname && item.origin !== location.origin) {
            track('outbound_click', { link_domain: item.hostname });
        }
    }, true);

    // Only aggregate values. Never send attribution objects, DOM elements or inputs.
    import('/assets/vendor/web-vitals.js').then(({ onLCP, onCLS, onINP }) => {
        const report = ({ name, value, rating }) => window.rlTrack('web_vital', {
            metric_name: name, metric_value: Number(value.toFixed(3)), metric_rating: rating
        });
        onLCP(report);
        onCLS(report);
        onINP(report);
    }).catch(() => {});
})();
