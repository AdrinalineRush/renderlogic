// A product is optional for a general question, required for support or a demo.
(() => {
    const panel = document.querySelector('[data-ticket-form]');
    if (!panel) return;

    const products = [
        'RL ShotOps', 'HeyLipi', 'RL Guides', 'RL Studio AI', 'RL Records',
        'RL Color Grade', 'RL Unmix', 'RL Upscale',
        'Other'
    ];
    const categories = {
        support: ['Software support', 'Submit ticket', 'Include the app version, your operating system and what happened.'],
        demo: ['Product demo', 'Request a demo', 'Tell us about your workflow and what you’d like to see.'],
        film: ['Film direction, commercials and editing', 'Send brief', 'Tell us who will watch, where the film will run and when it needs to launch. Include the runtime, language and what’s already filmed, if known.'],
        vfx: ['Colour grading and VFX', 'Send brief', 'Share the runtime or shot count, what needs finishing, the delivery format and your deadline.'],
        development: ['Custom software development', 'Send inquiry', 'Describe the task, target platform and any requirements.'],
        general: ['General inquiry', 'Send inquiry', 'Tell us what you need help with.']
    };

    // The only HTML inserted is this fixed template. The fallback remains if JavaScript is blocked.
    const form = document.createElement('form');
    form.id = panel.dataset.ticketForm;
    form.action = '/api/support/tickets';
    form.method = 'post';
    form.innerHTML = `
        <fieldset disabled>
            <legend>Submit a request</legend>
            <div class="ticket-row">
                <label>Request type<select name="category" required></select></label>
                <label>Product<select name="product"><option value="">Select a product</option></select></label>
            </div>
            <div class="ticket-row">
                <label>Name<input name="name" type="text" required minlength="2" maxlength="100" autocomplete="name"></label>
                <label>Email<input name="email" type="email" required maxlength="254" autocomplete="email"></label>
            </div>
            <label>Subject<input name="subject" type="text" required minlength="3" maxlength="150"></label>
            <label>Details<textarea name="message" rows="5" required minlength="10" maxlength="5000" aria-describedby="ticket-hint ticket-privacy"></textarea></label>
            <p id="ticket-hint"></p>
            <label hidden>Website<input name="website" type="text" tabindex="-1" autocomplete="off"></label>
            <p id="ticket-privacy">Keep passwords, licence keys and confidential material out of your request.</p>
            <button type="submit"></button>
        </fieldset>
        <p role="alert" class="ticket-error" tabindex="-1"></p>
        <p role="status" class="ticket-sending"></p>`;

    const fields = form.elements;
    const group = form.querySelector('fieldset');
    const submit = form.querySelector('button');
    const hint = form.querySelector('#ticket-hint');
    const error = form.querySelector('.ticket-error');
    const sending = form.querySelector('.ticket-sending');
    for (const [value, [label]] of Object.entries(categories)) fields.category.add(new Option(label, value));
    for (const product of products) fields.product.add(new Option(product, product));

    const query = new URLSearchParams(location.search);
    const category = query.get('type');
    let chosenRoute = query.get('source');
    if (Object.hasOwn(categories, category)) fields.category.value = category;
    const slug = (query.get('product') || '').toLowerCase();
    const product = products.find(name => name.toLowerCase().replace(/[^a-z0-9]+/g, '-') === slug);
    if (product) fields.product.value = product;

    function updateCategory() {
        const value = fields.category.value;
        const needsProduct = value === 'support' || value === 'demo';
        const showProduct = needsProduct || value === 'general';
        fields.product.parentElement.hidden = !showProduct;
        fields.product.disabled = !showProduct;
        fields.product.options[0].text = needsProduct ? 'Select a product' : 'Optional';
        fields.product.required = needsProduct;
        submit.textContent = categories[value][1];
        hint.textContent = categories[value][2];
        const film = value === 'film' || value === 'vfx';
        form.querySelector('legend').textContent = film ? 'Tell us about your project' : 'Submit a request';
        if (film) {
            const route = chosenRoute;
            if (value === 'film' && ['brand-films','achu-commercials'].includes(route)) {
                hint.textContent = 'What are you launching, for whom and when? Include shoot location, markets, versions and usage if known.';
            } else if (value === 'film' && route === 'editing') {
                hint.textContent = 'Share the footage format, expected running time, edit stage and target launch or festival date.';
            }
            hint.textContent += ' A budget range and who approves the work are helpful if you can share them.';
        }
    }
    fields.category.addEventListener('change', updateCategory);
    // A visitor who changes services should never lose a partially written brief.
    for (const link of document.querySelectorAll('.contact-routes a')) {
        const target = new URL(link.href);
        if (target.pathname !== location.pathname || target.hash !== '#project') continue;
        link.addEventListener('click', event => {
            if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
            const type = target.searchParams.get('type');
            if (!['film','vfx'].includes(type) || !receipt.hidden) return;
            event.preventDefault();
            if (group.disabled) return;
            const url = new URL(location.href);
            chosenRoute = target.searchParams.get('source');
            url.searchParams.set('type', type);
            url.searchParams.delete('product');
            url.searchParams.delete('utm_campaign');
            if (chosenRoute && !query.getAll('counts').includes('off')) url.searchParams.set('source', chosenRoute);
            else url.searchParams.delete('source');
            url.hash = 'project';
            history.replaceState(null, '', url);
            fields.category.value = type;
            updateCategory();
            panel.scrollIntoView({ block: 'start' });
            fields.category.focus({ preventScroll: true });
        });
    }
    updateCategory();

    const receipt = document.createElement('div');
    receipt.className = 'ticket-receipt';
    receipt.hidden = true;
    receipt.innerHTML = `
        <svg aria-hidden="true" width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
            <circle cx="12" cy="12" r="10"/><path d="m7 12 3 3 7-7"/>
        </svg>
        <h2 tabindex="-1">Request received</h2>
        <p>Keep this ticket ID for follow-up.</p>
        <div class="ticket-reference"><strong></strong><button type="button">Copy ID</button></div>
        <p class="ticket-notice"></p>
        <button type="button" class="ticket-again">Submit another request</button>`;

    const ticketId = receipt.querySelector('strong');
    const copy = receipt.querySelector('.ticket-reference button');
    copy.hidden = !navigator.clipboard;
    copy.addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText(ticketId.textContent);
            copy.textContent = 'Copied';
        } catch {
            copy.textContent = 'Select ID';
            const range = document.createRange();
            range.selectNodeContents(ticketId);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
        }
    });

    function focus(element) {
        element.focus({ preventScroll: true });
        element.scrollIntoView({ block: 'center' });
    }
    receipt.querySelector('.ticket-again').addEventListener('click', () => {
        receipt.hidden = true;
        form.hidden = false;
        group.disabled = false;
        updateCategory();
        focus(fields.category);
    });

    function showReceipt(result, email) {
        const emailMessages = {
            sent: 'We sent a confirmation email to ' + email + '.',
            queued: 'Your confirmation email to ' + email + ' is queued.',
            uncertain: 'Your ticket is saved. We couldn’t verify the confirmation email. Keep this ID for follow-up.',
            failed: 'Your ticket is saved. We couldn’t send a confirmation email.',
            disabled: 'Your ticket is saved. Email confirmations are currently unavailable.'
        };
        ticketId.textContent = result.id;
        copy.textContent = 'Copy ID';
        receipt.querySelector('.ticket-notice').textContent =
            Object.hasOwn(emailMessages, result.emailStatus) ? emailMessages[result.emailStatus] : 'Your ticket is saved.';
        form.reset();
        form.hidden = true;
        receipt.hidden = false;
        focus(receipt.querySelector('h2'));
    }

    // Retain a key in memory for an unchanged retry, including after a lost response.
    let lastPayload;
    let requestId;
    form.addEventListener('input', event => event.target.setCustomValidity(''));
    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (group.disabled) return;
        error.textContent = '';
        for (const field of [fields.name, fields.subject, fields.message]) {
            if (field.value.trim().length < field.minLength) {
                field.setCustomValidity('Please enter at least ' + field.minLength + ' characters.');
                field.reportValidity();
                return;
            }
        }
        if (!form.reportValidity()) return;
        const values = Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, value.trim()]));
        values.product ||= '';
        const payload = JSON.stringify(values);
        if (payload !== lastPayload) {
            requestId = crypto.randomUUID();
            lastPayload = payload;
        }
        group.disabled = true;
        sending.textContent = 'Submitting your request…';
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 30000);
        let result;
        // Resolve on submission so privacy changes apply immediately, including retries.
        const brief = ['film', 'vfx'].includes(values.category);
        let attribution = {};
        try { if (brief) attribution = window.rlBriefAttribution?.() || {}; } catch {}
        try {
            const response = await fetch(form.action, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
                body: JSON.stringify({ ...values, requestId, ...attribution }),
                credentials: 'omit',
                redirect: 'error',
                signal: controller.signal
            });
            const data = await response.json();
            if (response.ok && typeof data?.id === 'string' && /^RL-[A-Za-z0-9-]+$/.test(data.id)) {
                result = data;
            } else if (!response.ok && typeof data?.error === 'string' && data.error.trim()) {
                error.textContent = data.error;
            }
        } catch {
            // The request may already have reached the server. Keep its key and the form contents.
        } finally {
            clearTimeout(timer);
            sending.textContent = '';
        }
        if (!result) {
            group.disabled = false;
            error.textContent ||= 'We couldn’t confirm your submission. Please check your connection and try again.';
            focus(error);
            return;
        }
        lastPayload = requestId = null;
        showReceipt(result, values.email);
        // Only server-confirmed commercial requests count as leads.
        const events = {
            support: 'support_ticket', general: values.product ? 'product_inquiry' : 'general_inquiry',
            demo: 'demo_request', development: 'development_inquiry'
        };
        window.rlTrack?.(events[values.category] || 'generate_lead', {
            inquiry_type: values.category, contact_method: 'ticket', product: values.product || 'none',
            ...(brief && attribution.source ? { brief_source: attribution.source, brief_campaign: attribution.campaign } : {})
        });
    });
    panel.replaceChildren(form, receipt);
    group.disabled = false;
})();
