// On wide screens the expanded explanation and its screenshot share one row.
const panels = [...document.querySelectorAll('.steps details')];
const stacked = matchMedia('(max-width: 925px)');
function updatePanels() {
  panels.forEach((panel) => {
    panel.querySelector('summary').setAttribute('aria-disabled', String(!stacked.matches && panel.open));
  });
}
panels.forEach((panel) => {
  panel.querySelector('summary').addEventListener('click', (event) => {
    if (panel.open) {
      if (!stacked.matches) event.preventDefault();
      return;
    }
    event.preventDefault();
    panels.forEach((other) => (other.open = other === panel));
    if (stacked.matches) panel.scrollIntoView({ block: 'start' });
  });
  panel.addEventListener('toggle', updatePanels);
});
stacked.addEventListener('change', () => {
  if (!stacked.matches && !panels.some((item) => item.open)) panels[1].open = true;
  updatePanels();
});
updatePanels();
function showLinkedPanel() {
  const aliases = { 'cloud-heading': 'studio', 'preview-heading': 'shot-list', 'shot-detail-heading': 'review' };
  const id = location.hash.slice(1);
  const panel = panels.find((item) => item.id === (aliases[id] || id));
  if (!panel) return;
  panels.forEach((other) => (other.open = other === panel));
  panel.scrollIntoView({ block: 'center' });
}
showLinkedPanel();
window.addEventListener('hashchange', showLinkedPanel);

const lightbox = document.querySelector('#lightbox');
const full = new Image();
const zoom = document.querySelector('#zoom');
const viewport = lightbox.querySelector('.lightbox-image');

function fitScreenshot() {
  lightbox.classList.remove('zoomed');
  zoom.setAttribute('aria-pressed', 'false');
  zoom.hidden = full.naturalWidth <= innerWidth * 0.94 && full.naturalHeight <= innerHeight * 0.8;
}
zoom.addEventListener('click', () => {
  const actual = lightbox.classList.toggle('zoomed');
  zoom.setAttribute('aria-pressed', String(actual));
  viewport.scrollTo(0, 0);
});
full.addEventListener('load', fitScreenshot);
window.addEventListener('resize', () => {
  if (lightbox.open) fitScreenshot();
});
document.querySelectorAll('.capture, .product-preview').forEach((link) => {
  link.addEventListener('click', (event) => {
    if (!lightbox.showModal || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (!full.isConnected) viewport.append(full);
    full.src = link.href;
    full.alt = link.querySelector('img').alt;
    lightbox.setAttribute('aria-label', full.alt);
    lightbox.showModal();
    fitScreenshot();
  });
});
lightbox.addEventListener('click', (event) => {
  if (event.target === lightbox) lightbox.close();
});

const menu = document.querySelector('#menu-toggle');
const nav = document.querySelector('#navigation-bar');
function closeMenu() {
  if (menu.getAttribute('aria-expanded') === 'true') menu.click();
}
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && nav.classList.contains('active')) {
    closeMenu();
    menu.focus();
  }
});
function dismissOutside(event) {
  if (!menu.contains(event.target) && !nav.contains(event.target)) closeMenu();
}
document.addEventListener('click', dismissOutside);
document.addEventListener('focusin', dismissOutside);
matchMedia('(min-width: 769px)').addEventListener('change', closeMenu);

const theme = document.querySelector('#theme-toggle-btn');
function updateThemeState() {
  theme.setAttribute('aria-pressed', String(document.documentElement.classList.contains('dark')));
}
document.addEventListener('DOMContentLoaded', () => {
  updateThemeState();
  theme.addEventListener('click', updateThemeState);
});
