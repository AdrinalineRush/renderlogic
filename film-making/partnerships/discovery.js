// Coarse counts for this partnership page only. No IDs, raw referrers or form data.
// visit.js decides whether a visit may be counted, runs the privacy box and prepares every link.
(() => {
    const visit = window.rlVisit;
    if (!visit) return;
    visit.countView('views');
    for (const link of document.querySelectorAll('a[data-action]'))
        link.addEventListener('click', () => visit.count(link.dataset.action));
    document.querySelector('#partnership-form')?.addEventListener('input', () => visit.count('starts'));
})();
