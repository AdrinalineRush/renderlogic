const preview = document.querySelector('.product-preview');
const previewImage = preview.querySelector('img');
const gridSources = previewImage.srcset;
const enlarge = document.querySelector('.enlarge');
const views = document.querySelectorAll('.switcher a');
const viewName = document.querySelector('#view-name');

// These are ordinary links to full captures until the enhanced viewer is ready.
views.forEach((view) => {
  view.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (view.hasAttribute('aria-current')) return;
    views.forEach((other) => other.removeAttribute('aria-current'));
    view.setAttribute('aria-current', 'true');
    // Switch responsive previews together while the lightbox always opens the original.
    previewImage.srcset = view.dataset.srcset || gridSources;
    preview.href = enlarge.href = previewImage.src = view.href;
    previewImage.alt = view.dataset.alt;
    const title = view.textContent.trim();
    preview.setAttribute('aria-label', 'Enlarge the ShotOps ' + title + ' view');
    viewName.textContent = 'Showing ' + title;
    if (preview.getBoundingClientRect().top < 72 && preview.offsetHeight + 175 < innerHeight) {
      preview.scrollIntoView({ block: 'start' });
    }
  });
});

const wipe = document.querySelector('#wipe');
const frameLinks = document.querySelectorAll('[data-split]');
function showComparison() {
  wipe.parentElement.classList.toggle('complete', wipe.value === wipe.min || wipe.value === wipe.max);
  frameLinks.forEach((link) => {
    if (link.dataset.split === wipe.value) link.setAttribute('aria-current', 'true');
    else link.removeAttribute('aria-current');
  });
  wipe.parentElement.style.setProperty('--split', wipe.value + '%');
  wipe.setAttribute('aria-valuetext', wipe.value + '% reference, ' + (100 - wipe.value) + '% version two');
}
frameLinks.forEach((link) => {
  link.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    wipe.value = link.dataset.split;
    showComparison();
  });
});
wipe.addEventListener('input', showComparison);
showComparison();
wipe.parentElement.classList.add('interactive');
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
document.querySelectorAll('.capture').forEach((link) => {
  link.addEventListener('click', (event) => {
    if (!lightbox.showModal || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (!full.isConnected) viewport.append(full);
    full.src = link.href;
    full.alt = link.dataset.alt || link.querySelector('img')?.alt || previewImage.alt;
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
