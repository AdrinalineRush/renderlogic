(() => {
    const views = document.querySelectorAll('.app-view');
    const options = document.querySelector('.screen-options');
    const buttons = options.querySelectorAll('button');

    function selectView(index) {
        views.forEach((view, i) => {
            view.hidden = i !== index;
            buttons[i].setAttribute('aria-pressed', String(i === index));
        });
    }
    buttons.forEach((button, i) => button.addEventListener('click', () => selectView(i)));
    selectView(0);
    options.hidden = false;

    const preview = document.querySelector('dialog');
    const stage = preview.querySelector('.enlargement');
    const original = preview.querySelector('a');
    const label = preview.querySelector('figcaption span');
    const pan = preview.querySelector('.pan');
    const magnify = preview.querySelector('.magnify');

    function setScale(zoom, point) {
        const image = stage.querySelector('img');
        if (!image?.naturalWidth) return;
        const bounds = image.getBoundingClientRect();
        const x = point ? (point.clientX - bounds.left) / bounds.width : .5;
        const y = point ? (point.clientY - bounds.top) / bounds.height : .5;
        stage.classList.toggle('large', zoom);
        magnify.textContent = zoom ? 'Zoom out' : 'Zoom in';
        image.style.width = zoom ? bounds.width * (innerWidth < 680 ? 3 : 2) + 'px' : '';
        if (zoom) {
            // Centre the selected detail and let the browser handle touch and keyboard panning.
            pan.tabIndex = 0;
            pan.scrollLeft = image.offsetWidth * x - pan.clientWidth / 2;
            pan.scrollTop = image.offsetHeight * y - pan.clientHeight / 2;
            pan.focus({ preventScroll: true });
        } else {
            pan.removeAttribute('tabindex');
        }
    }
    magnify.addEventListener('click', () => setScale(!stage.classList.contains('large')));
    stage.addEventListener('click', event => setScale(!stage.classList.contains('large'), event));

    document.querySelectorAll('.zoom').forEach(link => {
        link.setAttribute('aria-haspopup', 'dialog');
        link.addEventListener('click', event => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            const full = new Image();
            full.alt = link.querySelector('img')?.alt || link.dataset.caption;
            full.addEventListener('error', () => {
                if (stage.contains(full)) stage.textContent = 'Preview unavailable. Open the full resolution link to try again.';
            });
            magnify.disabled = true;
            full.addEventListener('load', () => {
                if (stage.contains(full)) magnify.disabled = false;
            });
            full.src = link.href;
            stage.classList.toggle('crop', link.classList.contains('crop'));
            stage.replaceChildren(full);
            label.textContent = link.dataset.caption;
            original.href = link.href;
            preview.showModal();
        });
    });
    preview.addEventListener('close', () => {
        setScale(false);
        stage.replaceChildren();
    });
})();
