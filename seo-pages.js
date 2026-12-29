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
});
