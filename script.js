// Earlier homepage sections now have their own pages. Keep every old link and bookmark working.
// This runs after visit.js, which remembers how the visit began, and before anything that counts.
(() => {
    const moved = {
        creative: '/film-making/', software: '/software-lab/', collaborators: '/about/', blogs: '/blog/', contact: '/contact/',
        documentation: '/software-lab/help/', support: '/software-lab/help/',
        affiliate: '/software-lab/help/', mediakit: '/software-lab/help/'
    };
    function follow() {
        const id = location.hash.slice(1);
        if (!Object.hasOwn(moved, id)) return;
        const section = moved[id] === '/software-lab/help/' ? '#' + id : '';
        window.passingOn = true; // One visit, one alert: the page they reach reports it.
        location.replace(moved[id] + location.search + section);
    }
    follow();
    window.addEventListener('hashchange', follow);
    window.addEventListener('pageshow', event => { if (event.persisted) window.passingOn = false; });
})();
