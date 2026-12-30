document.addEventListener('DOMContentLoaded', () => {
    try {
        if (localStorage.getItem('rl-theme') !== 'light') document.documentElement.classList.add('dark');
    } catch (error) {}

    const themeToggle = document.getElementById('theme-toggle-btn');
    themeToggle?.addEventListener('click', () => {
        const isDark = document.documentElement.classList.toggle('dark');
        try {
            localStorage.setItem('rl-theme', isDark ? 'dark' : 'light');
        } catch (error) {}
    });

    const menuToggle = document.getElementById('menu-toggle');
    const navigation = document.getElementById('navigation-bar');
    menuToggle?.addEventListener('click', () => {
        const isOpen = navigation?.classList.toggle('active') || false;
        document.body.classList.toggle('mobile-nav-active', isOpen);
        menuToggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    });

    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !navigation?.classList.contains('active')) return;
        menuToggle.click();
        menuToggle.focus();
    });

    document.querySelector('[data-copy-text]')?.addEventListener('click', async ({ currentTarget: button }) => {
        const label = button.textContent;
        try {
            await navigator.clipboard.writeText(button.dataset.copyText);
            button.textContent = 'Copied';
            window.rlTrack?.('media_kit_action', { action: 'copy_brand_colors' });
        } catch { button.textContent = button.dataset.copyText; return; }
        setTimeout(() => { button.textContent = label; }, 1800);
    });
});
