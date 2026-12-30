// Play an official YouTube upload over the page. The player loads only when someone asks. The ad page also
// shows pictures from YouTube's image server, and visit-alerts.js says so in its privacy note.
// Without this script, with a modified click or in an old browser, each link still opens YouTube.
(() => {
    const el = (tag, className, text) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text) node.textContent = text;
        return node;
    };
    const arrow = () => {
        const span = el('span', '', '↗');
        span.setAttribute('aria-hidden', 'true');
        return span;
    };

    // The trailer and viewing page for one film, from the data attributes on its poster.
    window.rlWatchLinks = ({ trailer, trailerLabel = 'Trailer', viewName, viewUrl }, title) => {
        const links = [];
        if (trailer) {
            const link = el('a', 'text-link', trailerLabel + ' ');
            link.href = 'https://www.youtube.com/watch?v=' + trailer;
            link.dataset.watch = trailer;
            link.dataset.title = title + ', official ' + trailerLabel.toLowerCase();
            const icon = el('span', '', '▷');
            icon.setAttribute('aria-hidden', 'true');
            link.append(icon);
            links.push(link);
        }
        if (viewUrl) {
            const link = el('a', 'text-link', 'Watch on ' + viewName + ' ');
            link.href = viewUrl;
            link.target = '_blank';
            link.rel = 'noopener';
            link.append(arrow());
            links.push(link);
        }
        return links;
    };

    let dialog, stage, name, outside, opener;
    function build() {
        dialog = el('dialog', 'watch');
        const bar = el('div', 'watch-bar');
        name = el('p');
        outside = el('a', '', 'Open on YouTube ');
        outside.target = '_blank';
        outside.rel = 'noopener';
        outside.append(arrow());
        const close = el('button', '', '×');
        close.type = 'button';
        close.setAttribute('aria-label', 'Close film');
        close.addEventListener('click', () => dialog.close());
        bar.append(name, outside, close);
        stage = el('div', 'watch-stage');
        dialog.append(bar, stage);
        dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
        dialog.addEventListener('close', () => {
            stage.replaceChildren();
            opener?.focus({ preventScroll: true });
        });
        document.body.append(dialog);
    }

    document.addEventListener('click', event => {
        const link = event.target.closest?.('a[data-watch]');
        if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        if (!window.HTMLDialogElement || !/^[\w-]{11}$/.test(link.dataset.watch)) return;
        event.preventDefault();
        if (!dialog) build();
        opener = link;
        const title = link.dataset.title || link.textContent.trim();
        dialog.setAttribute('aria-label', title);
        name.textContent = title;
        outside.href = link.href;
        const frame = el('iframe');
        frame.title = title;
        frame.allow = 'autoplay; fullscreen; encrypted-media; picture-in-picture';
        frame.allowFullscreen = true;
        frame.referrerPolicy = 'strict-origin-when-cross-origin';
        frame.src = 'https://www.youtube-nocookie.com/embed/' + link.dataset.watch + '?autoplay=1&rel=0&playsinline=1';
        stage.append(frame);
        dialog.showModal();
    });
})();
