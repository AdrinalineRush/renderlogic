(() => {
    const section = document.querySelector('#selected-work');
    const reel = section.querySelector('.reel');
    const posters = [...reel.querySelectorAll('.poster')];
    const arrows = section.querySelector('.reel-controls');
    const [back, next] = arrows.querySelectorAll('button');
    const toggle = section.querySelector('.index-toggle');
    const credits = section.querySelector('#filmography');

    function refresh() {
        back.disabled = reel.scrollLeft < 2;
        next.disabled = reel.scrollLeft + reel.clientWidth >= reel.scrollWidth - 2;
    }
    function advance(direction) {
        const step = posters[1].offsetLeft - posters[0].offsetLeft;
        const visible = Math.max(1, Math.floor((reel.clientWidth - 2 * posters[0].offsetLeft) / step));
        reel.scrollBy({ left: direction * step * visible });
    }
    back.addEventListener('click', () => advance(-1));
    next.addEventListener('click', () => advance(1));
    reel.addEventListener('scroll', refresh, { passive: true });
    new ResizeObserver(refresh).observe(reel);
    section.classList.add('enhanced');
    toggle.parentElement.hidden = false;
    credits.hidden = true;
    toggle.addEventListener('click', () => {
        credits.hidden = !credits.hidden;
        reel.hidden = arrows.hidden = !credits.hidden;
        toggle.setAttribute('aria-expanded', String(!credits.hidden));
        toggle.querySelector('span').textContent = credits.hidden ? 'All credits' : 'Posters';
    });

    const viewer = document.querySelector('dialog');
    const [previousFilm, nextFilm] = viewer.querySelectorAll('.actions button');
    let selected = 0;
    function showFilm(index) {
        selected = (index + posters.length) % posters.length;
        const film = posters[selected];
        const image = film.querySelector('img').cloneNode();
        image.loading = 'eager';
        viewer.querySelector('.art').replaceChildren(image);
        viewer.querySelector('.kicker').textContent = film.querySelector('.credit').textContent;
        viewer.querySelector('#film-name').textContent = film.querySelector('.film-title').textContent;
        viewer.querySelector('.copy').textContent = film.dataset.synopsis;
        const story = viewer.querySelector('.story');
        const slug = film.getAttribute('href').split('/').pop().split('.')[0];
        const link = section.querySelector('.stories a[href="/film-making/' + slug + '/"]');
        story.replaceChildren();
        const watch = document.createElement('div');
        watch.className = 'film-watch';
        watch.append(...(window.rlWatchLinks?.(film.dataset, viewer.querySelector('#film-name').textContent) || []));
        story.append(watch);
        if (link) story.append(link.cloneNode(true));
        if (slug === 'aattam') {
            const article = document.createElement('a');
            article.href = '/blog/pacing-and-rhythm-ensemble-film-editing/';
            article.className = 'text-link';
            article.textContent = 'Read the editing notes ↗';
            story.append(article);
        }
        viewer.scrollTop = 0;
    }
    posters.forEach((poster, i) => {
        poster.setAttribute('aria-haspopup', 'dialog');
        poster.addEventListener('click', event => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            showFilm(i);
            viewer.showModal();
        });
    });
    previousFilm.addEventListener('click', () => showFilm(selected - 1));
    nextFilm.addEventListener('click', () => showFilm(selected + 1));
    viewer.addEventListener('keydown', event => {
        if (event.key === 'ArrowLeft') showFilm(selected - 1);
        if (event.key === 'ArrowRight') showFilm(selected + 1);
    });

    const videos = document.querySelectorAll('.screen video');
    const tracks = document.querySelectorAll('.tracks a');
    function select(index) {
        videos.forEach((video, i) => {
            video.hidden = i !== index;
            if (video.hidden) video.pause();
            if (i === index) tracks[i].setAttribute('aria-current', 'true');
            else tracks[i].removeAttribute('aria-current');
        });
    }
    select(0);
    tracks.forEach((track, i) => track.addEventListener('click', event => {
        const video = videos[i];
        if (video.error || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        select(i);
        if (video.paused) video.play().catch(() => video.focus());
        else video.pause();
    }));
})();
