// Public pages only. No admin traffic, preview deployments or free-text form data.
(() => {
    // Partnership traffic uses the separate first-party aggregate counter.
    if (document.body?.dataset?.filmSite === 'studio') return;
    if (location.hostname !== 'www.renderlogic.in' || window.rlTrack) return;
    const canonical = document.querySelector('link[rel="canonical"]')?.href;
    if (!canonical || !canonical.startsWith(location.origin + '/') || /^\/(admin|api)(?:\/|$)/.test(location.pathname)) return;
    function disabled() {
        if (navigator.globalPrivacyControl || ['1','yes'].includes(String(navigator.doNotTrack || window.doNotTrack).toLowerCase())) return true;
        try { return localStorage.getItem('rl-visit-alerts-opt-out') === '1'; } catch { return true; }
    }
    if (disabled()) return;
    const measurement = 'G-XNH281S53R';
    const load = src => {
        const script = document.createElement('script');
        script.async = true;
        script.referrerPolicy = 'strict-origin';
        script.src = src;
        document.head.append(script);
    };
    // Preserve campaign attribution without sending arbitrary query strings or fragments.
    const url = new URL(canonical);
    url.search = '';
    url.hash = '';
    const params = new URLSearchParams(location.search);
    for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']) {
        const value = params.get(key);
        if (value && /^[a-z0-9_-]{1,64}$/i.test(value)) url.searchParams.set(key, value);
    }
    const referrer = document.referrer ? new URL(document.referrer) : null;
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
        if (!disabled()) window.gtag('event', name, { send_to: measurement, ...data });
    };
    window.vaq ||= [];
    window.vaq.push(['beforeSend', event => disabled() ? null : { ...event, url: url.href }]);
    load('/_vercel/insights/script.js');
    load('https://www.googletagmanager.com/gtag/js?id=' + measurement);

    document.addEventListener('click', event => {
        const item = event.target.closest('a[href], button[data-cta]');
        if (!item) return;
        const track = window.rlTrack;
        const cta = item.dataset.cta;
        if (cta) track('cta_click', { cta_name: cta });
        if (item.protocol === 'mailto:' || item.protocol === 'tel:') {
            track('contact_click', { contact_method: item.protocol === 'tel:' ? 'phone' : 'email' });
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
