const menu = document.querySelector('.menu');
const nav = document.querySelector('.bar nav');

function setMenu(open) {
    menu.setAttribute('aria-expanded', String(open));
    menu.textContent = open ? 'Close' : 'Menu';
}
menu.hidden = false;
menu.addEventListener('click', () => setMenu(menu.getAttribute('aria-expanded') !== 'true'));
document.addEventListener('click', event => {
    if (event.target !== menu) setMenu(false);
});
document.addEventListener('focusin', event => {
    if (event.target !== menu && !nav.contains(event.target)) setMenu(false);
});
document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
        setMenu(false);
        menu.focus();
    }
});

const mode = document.querySelector('.mode');
mode.hidden = false;
mode.addEventListener('click', () => {
    const dark = document.documentElement.classList.toggle('dark');
    try { localStorage.setItem('rl-theme', dark ? 'dark' : 'light'); } catch {}
});

const dialog = document.querySelector('dialog');
if (dialog) {
    dialog.querySelector('.close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', event => {
        if (event.target !== dialog) return;
        const box = dialog.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right ||
            event.clientY < box.top || event.clientY > box.bottom) dialog.close();
    });
}
