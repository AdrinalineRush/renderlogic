/* ==========================================================================
   RenderLogic Interactive Actions (SPA Edition)
   ========================================================================== */

document.addEventListener('DOMContentLoaded', () => {
    const trackEvent = (name, details) => window.rlTrack?.(name, details);
    const legacy = { creative: '/film-making/', software: '/software-lab/', collaborators: '/about/', blogs: '/blog/', contact: '/contact/' };
    function redirectLegacyTab() {
        const hash = location.hash.slice(1);
        if (Object.hasOwn(legacy, hash)) location.replace(legacy[hash] + location.search);
    }
    redirectLegacyTab();
    window.addEventListener('hashchange', redirectLegacyTab);

    const pageMetadata = {
        'tab-home': { title: document.title, section: 'home' },
        'tab-documentation': { title: 'Product Documentation | RenderLogic', section: 'documentation' },
        'tab-support': { title: 'Software Support | RenderLogic', section: 'support' },
        'tab-affiliate': { title: 'Affiliate Program | RenderLogic', section: 'affiliate' },
        'tab-mediakit': { title: 'Media Kit | RenderLogic', section: 'media-kit' },
    };

    // ==========================================
    // 1. Tab Navigation Routing System
    // ==========================================
    const tabTriggers = document.querySelectorAll('[data-tab-target]');
    const tabContents = document.querySelectorAll('.tab-content');


    function switchTab(targetTabId) {
        // Find the target section
        const targetTab = document.getElementById(targetTabId);
        if (!targetTab) return;

        // Reset scroll position
        window.scrollTo({ top: 0, behavior: 'smooth' });

        // Update active nav links (both in header and footer)
        tabTriggers.forEach(trigger => {
            const isTarget = trigger.getAttribute('data-tab-target') === targetTabId;
            if (isTarget) {
                trigger.classList.add('active');
                if (trigger.classList.contains('nav-link')) trigger.setAttribute('aria-current', 'page');
            } else {
                trigger.classList.remove('active');
                trigger.removeAttribute('aria-current');
            }
        });

        // Toggle parent Resources trigger highlighting
        const resourceSubTabs = ['tab-documentation', 'tab-support', 'tab-affiliate', 'tab-mediakit'];
        const isResourceSubTab = resourceSubTabs.includes(targetTabId);
        const resourcesTrigger = document.getElementById('nav-resources-trigger');
        const resourcesDropdown = document.getElementById('resources-dropdown');

        if (resourcesTrigger) {
            if (isResourceSubTab) {
                resourcesTrigger.classList.add('active');
            } else {
                resourcesTrigger.classList.remove('active');
            }
        }

        // Close mobile dropdown drawer on select
        if (resourcesDropdown) {
            resourcesDropdown.classList.remove('mobile-open');
            resourcesTrigger?.setAttribute('aria-expanded', 'false');
        }

        // Toggle active tab content panels
        tabContents.forEach(content => {
            if (content.id === targetTabId) {
                content.classList.add('active');
            } else {
                content.classList.remove('active');
            }
        });

        const metadata = pageMetadata[targetTabId];
        if (metadata) {
            document.title = metadata.title;
            trackEvent('view_section', {
                section_name: metadata.section,
                page_location: `${window.location.origin}/#${metadata.section}`,
                page_title: metadata.title
            });
        }

        // Close mobile nav drawer if active
        const nav = document.getElementById('navigation-bar');
        const menuToggle = document.getElementById('menu-toggle');
        if (nav && nav.classList.contains('active')) {
            nav.classList.remove('active');
            document.body.classList.remove('mobile-nav-active');
            if (menuToggle) menuToggle.setAttribute('aria-expanded', 'false');
        }
    }

    tabTriggers.forEach(trigger => {
        trigger.addEventListener('click', (e) => {
            e.preventDefault();
            const targetTabId = trigger.getAttribute('data-tab-target');
            switchTab(targetTabId);

            // Push hash state silently (optional)
            const cleanHash = targetTabId.replace('tab-', '');
            history.pushState({ tab: targetTabId }, '', `#${cleanHash}`);
        });
    });

    // Mobile resources dropdown click toggle handler
    const resourcesTrigger = document.getElementById('nav-resources-trigger');
    const resourcesDropdown = document.getElementById('resources-dropdown');

    if (resourcesTrigger && resourcesDropdown) {
        resourcesTrigger.addEventListener('click', (e) => {
            if (window.innerWidth <= 768) {
                e.preventDefault();
                e.stopPropagation();
                resourcesDropdown.classList.toggle('mobile-open');
                resourcesTrigger.setAttribute('aria-expanded', resourcesDropdown.classList.contains('mobile-open') ? 'true' : 'false');
            }
        });
        resourcesTrigger.addEventListener('focus', () => resourcesTrigger.setAttribute('aria-expanded', 'true'));
        resourcesDropdown.addEventListener('focusout', (event) => {
            if (!resourcesDropdown.contains(event.relatedTarget)) {
                resourcesTrigger.setAttribute('aria-expanded', 'false');
            }
        });
    }

    // Handle initial direct page load with hash tags
    if (window.location.hash) {
        const hash = window.location.hash.replace('#', '');
        const potentialTabId = `tab-${hash}`;
        const targetTab = document.getElementById(potentialTabId);
        if (targetTab) {
            switchTab(potentialTabId);
        }
    }

    window.addEventListener('popstate', () => {
        const hash = window.location.hash.replace('#', '') || 'home';
        const targetTabId = `tab-${hash}`;
        switchTab(document.getElementById(targetTabId) ? targetTabId : 'tab-home');
    });


    // ==========================================
    // 2. Mobile Navigation Drawer Toggle
    // ==========================================
    const menuToggle = document.getElementById('menu-toggle');
    const nav = document.getElementById('navigation-bar');
    if (menuToggle && nav) {
        menuToggle.addEventListener('click', () => {
            nav.classList.toggle('active');
            document.body.classList.toggle('mobile-nav-active');
            const expanded = menuToggle.getAttribute('aria-expanded') === 'true' || false;
            menuToggle.setAttribute('aria-expanded', !expanded);
        });
    }


    // ==========================================
    // 2.5 Light / Dark Theme Toggle
    // ==========================================
    const themeToggleBtn = document.getElementById('theme-toggle-btn');
    if (themeToggleBtn) {
        themeToggleBtn.addEventListener('click', () => {
            const isDark = document.documentElement.classList.toggle('dark');
            try {
                localStorage.setItem('rl-theme', isDark ? 'dark' : 'light');
            } catch (e) {}
        });
    }




    // ==========================================
    // Resource links
    const colorCopyButton = document.getElementById('btn-copy-brand-colors');
    colorCopyButton?.addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText(colorCopyButton.dataset.copyText || '');
            const originalLabel = colorCopyButton.textContent;
            colorCopyButton.textContent = 'Copied';
            trackEvent('media_kit_action', { action: 'copy_brand_colors' });
            window.setTimeout(() => { colorCopyButton.textContent = originalLabel; }, 1800);
        } catch (error) {
            console.error('Unable to copy brand colors.', error);
        }
    });
});
