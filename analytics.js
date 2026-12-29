// Public pages only. No admin traffic, preview deployments or free-text form data.
(() => {
    // Partnership traffic uses the separate first-party aggregate counter.
    if (document.body?.dataset?.filmSite === 'studio') return;
    if (location.hostname !== 'www.renderlogic.in' || window.rlTrack) return;
    const canonical = document.querySelector('link[rel="canonical"]')?.href;
    if (!canonical || !canonical.startsWith(location.origin + '/') || /^\/(admin|api)(?:\/|$)/.test(location.pathname)) return;
    const params = new URLSearchParams(location.search);
    const privateVisit = params.getAll('counts').includes('off');
    const entryKey = 'rl-entry-v1';
    function disabled() {
        if (privateVisit) return true;
        if (navigator.globalPrivacyControl || ['1','yes'].includes(String(navigator.doNotTrack || window.doNotTrack).toLowerCase())) return true;
        try { return localStorage.getItem('rl-visit-alerts-opt-out') === '1'; } catch { return true; }
    }
    if (disabled()) {
        if (privateVisit) {
            for (const a of document.querySelectorAll?.('a[href]') || []) {
                const target = new URL(a.href);
                if (target.origin !== location.origin || target.pathname === location.pathname && target.hash && !target.search) continue;
                if (!target.pathname.endsWith('/')) continue;
                for (const key of [...target.searchParams.keys()]) {
                    if (key === 'source' || key.startsWith('utm_')) target.searchParams.delete(key);
                }
                target.searchParams.set('counts', 'off');
                a.href = target.href;
            }
        }
        try { sessionStorage.removeItem(entryKey); } catch {}
        return;
    }
    // Tab-local, expiring channel only. Never persist the URL, person or a tracking ID.
    const channels = ['google','bing','linkedin','instagram','referral','event','whatsapp',
        'portfolio','studio','justdial','maps','other'];
    function entrySource() {
        const tag = params.get('utm_source')?.toLowerCase();
        if (channels.includes(tag)) return tag;
        if (['achu-commercials','achu-portfolio'].includes(params.get('source'))) return 'portfolio';
        if (!document.referrer) return '';
        let url;
        try { url = new URL(document.referrer); } catch { return ''; }
        if (!['http:', 'https:'].includes(url.protocol)) return '';
        const matches = domain => url.hostname === domain || url.hostname.endsWith('.' + domain);
        if (matches('renderlogic.in')) return '';
        const domains = { 'google.com':'google', 'google.co.in':'google', 'bing.com':'bing',
            'instagram.com':'instagram', 'linkedin.com':'linkedin', 'achuvijayan.com':'portfolio',
            'whatsapp.com':'whatsapp', 'justdial.com':'justdial' };
        for (const [host, channel] of Object.entries(domains)) if (matches(host)) return channel;
        return 'referral';
    }
    function validEntry(entry) {
        return channels.includes(entry?.source) && Number.isFinite(entry.at) &&
            Date.now() - entry.at >= 0 && Date.now() - entry.at < 1800000;
    }
    const incoming = entrySource();
    let entry = incoming ? { source: incoming, at: Date.now() } : null;
    try {
        if (incoming) sessionStorage.setItem(entryKey, JSON.stringify(entry));
        else if (document.referrer && new URL(document.referrer).origin === location.origin) {
            const prior = JSON.parse(sessionStorage.getItem(entryKey));
            if (validEntry(prior)) entry = prior;
            else sessionStorage.removeItem(entryKey);
        } else sessionStorage.removeItem(entryKey);
    } catch { /* A blocked session store must never prevent a brief. */ }
    window.rlBriefAttribution = () => {
        if (disabled()) return {};
        const routes = new Map([['brand-films','brand_films'], ['editing','editing'],
            ['finishing','finishing'], ['achu-commercials','brand_films'], ['achu-portfolio','achu-portfolio']]);
        const nowParams = new URLSearchParams(location.search);
        const route = nowParams.get('source');
        const campaign = nowParams.get('utm_campaign');
        const allowed = ['brand_films','film_making','editing','finishing','post_production','film_partnerships'];
        return {
            source: validEntry(entry) ? entry.source : 'unknown',
            campaign: allowed.includes(campaign) ? campaign : (routes.get(route) || 'unknown')
        };
    };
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
    for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']) {
        const value = params.get(key);
        if (value && /^[a-z0-9_-]{1,64}$/i.test(value)) url.searchParams.set(key, value);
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
