(() => {
    const home = document.getElementById('tab-home');
    const menu = home.querySelector('.cinema-menu');
    const nav = home.querySelector('#cinema-nav');
    const fan = home.querySelector('.film-fan');
    const posters = Array.from(fan.querySelectorAll('[data-film]'));
    const credit = home.querySelector('.film-credit');
    const title = credit.querySelector('.film-title');
    const role = credit.querySelector('.film-role');
    const dialog = home.querySelector('.film-detail');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    function setMenu(open) {
        menu.setAttribute('aria-expanded', String(open));
        menu.textContent = open ? 'Close' : 'Menu';
    }

    menu.addEventListener('click', () => setMenu(menu.getAttribute('aria-expanded') !== 'true'));
    document.addEventListener('click', event => {
        if (event.target !== menu && menu.getAttribute('aria-expanded') === 'true') setMenu(false);
    });
    home.addEventListener('focusout', event => {
        if (!nav.contains(event.relatedTarget) && event.relatedTarget !== menu) setMenu(false);
    });
    home.addEventListener('keydown', event => {
        if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
            setMenu(false);
            menu.focus();
        }
    });

    const count = posters.length;
    let selected = 0;
    let position = 0;
    let spacing = 0;
    let frame;
    let drag = null;
    let dragged = false;

    function wrap(index) {
        return ((index % count) + count) % count;
    }

    // Use the nearest copy of a film so the last and first posters are neighbours.
    function relativeSlot(index, centre) {
        return wrap(index - centre + count / 2) - count / 2;
    }

    function paint() {
        posters.forEach((poster, index) => {
            const slot = relativeSlot(index, position);
            const distance = Math.abs(slot);
            const opacity = Math.min(1, Math.max(0, (2.85 - distance) / .75));
            const drop = 1.1 * distance + .74 * distance * distance;
            const angle = -3 + 10.5 * slot;
            const scale = 1 - .049 * distance;

            poster.style.zIndex = String(Math.round(1000 - distance * 300));
            poster.style.opacity = String(opacity);
            poster.style.pointerEvents = opacity > .45 ? 'auto' : 'none';
            poster.style.setProperty('--brightness', Math.max(.73, 1 - distance * .116));
            poster.style.transform = `translate3d(calc(-50% + ${slot * spacing}px), ${drop}%, 0)
                rotate(${angle}deg) scale(${scale})`;
        });
    }

    function updateCredit() {
        const current = posters[wrap(selected)];
        title.textContent = current.querySelector('img').alt;
        role.textContent = `${current.dataset.year} / ${current.dataset.role}`;
        posters.forEach((poster, index) => {
            const active = poster === current;
            poster.inert = Math.abs(relativeSlot(index, selected)) > 2;
            poster.setAttribute('aria-pressed', String(active));
            const action = active ? 'Open' : 'Show';
            poster.setAttribute('aria-label', action + ' ' + poster.querySelector('img').alt);
        });
    }

    function moveTo(target) {
        cancelAnimationFrame(frame);
        const start = position;
        const distance = target - start;
        if (target !== selected) {
            selected = target;
            updateCredit();
            if (!reducedMotion.matches) {
                credit.getAnimations().forEach(animation => animation.cancel());
                credit.animate([
                    { opacity: .15, transform: 'translateY(7px)' },
                    { opacity: 1, transform: 'translateY(0)' }
                ], { duration: 290, easing: 'ease-out' });
            }
        }

        if (reducedMotion.matches || Math.abs(distance) < .001) {
            position = selected;
            paint();
            return;
        }

        const duration = Math.min(740, 520 * Math.max(.5, Math.sqrt(Math.abs(distance))));
        const begin = performance.now();
        function tick(now) {
            const progress = Math.min(1, Math.max(0, (now - begin) / duration));
            position = start + distance * (1 - Math.pow(1 - progress, 3.5));
            paint();
            if (progress < 1) frame = requestAnimationFrame(tick);
        }
        frame = requestAnimationFrame(tick);
    }

    function showFilm() {
        const current = posters[wrap(selected)];
        const source = document.getElementById('credit-' + current.dataset.film);
        dialog.querySelector('img').src = source.querySelector('img').src;
        dialog.querySelector('h2').textContent = title.textContent;
        dialog.querySelector('.film-role').textContent = role.textContent;
        dialog.querySelector('p').textContent = source.querySelector('.portfolio-desc').textContent;
        dialog.showModal();
        dialog.scrollTop = 0;
    }

    title.addEventListener('click', showFilm);
    dialog.querySelector('a').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', event => {
        if (event.target === dialog) dialog.close();
    });
    window.addEventListener('popstate', () => {
        if (dialog.open) dialog.close();
        setMenu(false);
    });

    posters.forEach((poster, index) => {
        poster.addEventListener('click', event => {
            if (dragged && event.detail) return;
            const distance = relativeSlot(index, selected);
            if (distance === 0) showFilm();
            else moveTo(selected + distance);
        });
    });
    home.querySelectorAll('[data-step]').forEach(button => {
        button.addEventListener('click', () => moveTo(selected + Number(button.dataset.step)));
    });
    document.addEventListener('keydown', event => {
        if (!home.classList.contains('active') || dialog.open || event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        moveTo(selected + (event.key === 'ArrowRight' ? 1 : -1));
        if (fan.contains(event.target)) posters[wrap(selected)].focus({ preventScroll: true });
    });

    fan.addEventListener('pointerdown', event => {
        if (!event.isPrimary || event.button !== 0) return;
        dragged = false;
        drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    });

    fan.addEventListener('pointermove', event => {
        if (!drag || drag.id !== event.pointerId) return;
        const dx = event.clientX - drag.x;
        if (!dragged) {
            if (Math.abs(dx) < 6 || Math.abs(dx) < Math.abs(event.clientY - drag.y)) return;
            fan.setPointerCapture(event.pointerId);
            cancelAnimationFrame(frame);
            drag.start = position;
            dragged = true;
        }
        position = drag.start - Math.max(-2, Math.min(2, dx / (spacing * 1.25)));
        paint();
    });

    function release(event) {
        if (!drag || drag.id !== event.pointerId) return;
        const swipe = drag;
        drag = null;
        if (!dragged) return;
        const dx = swipe.x - event.clientX;
        if (event.type !== 'pointerup' || Math.abs(dx) < Math.min(20, spacing * .3)) {
            moveTo(selected);
            return;
        }
        const steps = Math.max(1, Math.round(Math.abs(position - swipe.start)));
        moveTo(Math.round(swipe.start) + Math.sign(dx) * steps);
    }

    fan.addEventListener('pointerup', release);
    fan.addEventListener('pointercancel', release);
    fan.addEventListener('lostpointercapture', event => {
        // A touch transfers capture from the poster to the fan when a swipe begins.
        if (event.target === fan) release(event);
    });

    const layout = new ResizeObserver(() => {
        if (!fan.offsetHeight) return;
        spacing = Math.min(fan.offsetWidth * .132, fan.offsetHeight * .31);
        paint();
    });
    updateCredit();
    layout.observe(fan);
})();
