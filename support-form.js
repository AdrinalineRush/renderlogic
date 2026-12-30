// One delivery path, two desks. The film desk takes production, editing and finishing briefs.
// The software desk takes support tickets, demos and general questions.
(() => {
    const panel = document.querySelector('[data-ticket-form]');
    if (!panel) return;
    const film = panel.dataset.desk === 'film';
    const query = new URLSearchParams(location.search);

    // Older links still send film and VFX briefs to the contact page. vercel.json redirects them
    // before this page loads. This covers any host without that rule and keeps every tag.
    if (!film && ['film', 'vfx'].includes(query.get('type'))) {
        window.passingOn = true;
        location.replace('/film-making/brief/' + location.search + '#project');
        return;
    }

    const services = {
        'brand-films': ['film', 'Commercial or brand film', 'What are you launching, for whom and when? Include the shoot location, markets, versions and usage if known.'],
        editing: ['film', 'Editing', 'Share the footage format, expected running time, edit stage and target launch or festival date.'],
        finishing: ['vfx', 'Colour grading or VFX', 'Share the runtime or shot count, what needs finishing, the delivery format and your deadline.'],
        film: ['film', 'Short film, series or feature', 'Tell us the story in a few lines, the language and audience, and what is already written, shot or funded.'],
    };
    const budgets = {
        approved: 'Approved', range: 'Range set, not yet approved',
        open: 'Still being set', call: 'Prefer to discuss on a call',
    };
    const approvers = {
        me: 'I approve the work', recommend: 'I recommend, someone else approves',
        client: 'My client approves', team: 'A team or board approves',
    };
    const products = [
        'RL ShotOps', 'HeyLipi', 'RL Guides', 'RL Studio AI', 'RL Records',
        'RL Color Grade', 'RL Unmix', 'RL Upscale',
        'Other'
    ];
    const categories = {
        support: ['Software support', 'Submit ticket', 'Include the app version, your operating system and what happened.'],
        demo: ['Product demo', 'Request a demo', 'Tell us about your workflow and what you’d like to see.'],
        development: ['Custom software development', 'Send inquiry', 'Describe the task, target platform and any requirements.'],
        general: ['General inquiry', 'Send inquiry', 'Tell us what you need help with.']
    };

    // The only HTML inserted is this fixed template. The fallback remains if JavaScript is blocked.
    const honeypot = '<label hidden>Website<input name="website" type="text" tabindex="-1" autocomplete="off"></label>';
    const person = `
            <div class="ticket-row">
                <label>Name<input name="name" type="text" required minlength="2" maxlength="100" autocomplete="name"></label>
                <label>Email<input name="email" type="email" required maxlength="254" autocomplete="email"></label>
            </div>`;
    const status = `
        <p role="alert" class="ticket-error" tabindex="-1"></p>
        <p role="status" class="ticket-sending"></p>`;
    const form = document.createElement('form');
    form.id = panel.dataset.ticketForm;
    form.action = '/api/support/tickets';
    form.method = 'post';
    form.innerHTML = film ? `
        <fieldset disabled>
            <legend>Your brief</legend>
            <label>What do you need?<select name="service" required><option value="">Choose a service</option></select></label>${person}
            <label>Project or brand<input name="subject" type="text" required minlength="3" maxlength="150" autocomplete="off"></label>
            <label>The brief<textarea name="message" rows="6" required minlength="10" maxlength="4000" aria-describedby="ticket-hint ticket-privacy"></textarea></label>
            <p id="ticket-hint"></p>
            <div class="brief-extra" role="group" aria-labelledby="brief-extra-title">
                <p class="brief-extra-title" id="brief-extra-title">Helps us give you a useful first reply <span>Optional</span></p>
                <div class="ticket-row">
                    <label>Needed by<input name="timing" type="text" maxlength="120" placeholder="A date, launch or festival" autocomplete="off"></label>
                    <label>Company and city<input name="company" type="text" maxlength="150" autocomplete="organization"></label>
                </div>
                <div class="ticket-row">
                    <label>Production budget<select name="budget"><option value="">Choose one</option></select></label>
                    <label>Who approves the work?<select name="approver"><option value="">Choose one</option></select></label>
                </div>
                <label>Budget range and currency, if you can share it<input name="range" type="text" maxlength="120" autocomplete="off"></label>
            </div>
            ${honeypot}
            <p id="ticket-privacy">Please leave out scripts, contracts and anything confidential for now. If this tab remembers how you arrived, such as Google, we save that word with your brief. Turn off traffic reporting at the foot of this page to leave it out.</p>
            <button type="submit">Send brief</button>
        </fieldset>${status}` : `
        <fieldset disabled>
            <legend>Software support and general questions</legend>
            <div class="ticket-row">
                <label>Request type<select name="category" required></select></label>
                <label>Product<select name="product"><option value="">Select a product</option></select></label>
            </div>${person}
            <label>Subject<input name="subject" type="text" required minlength="3" maxlength="150"></label>
            <label>Details<textarea name="message" rows="5" required minlength="10" maxlength="5000" aria-describedby="ticket-hint ticket-privacy"></textarea></label>
            <p id="ticket-hint"></p>
            ${honeypot}
            <p id="ticket-privacy">Keep passwords, licence keys and confidential material out of your request.</p>
            <button type="submit"></button>
        </fieldset>${status}`;

    const fields = form.elements;
    const group = form.querySelector('fieldset');
    const submit = form.querySelector('button[type=submit]');
    const hint = form.querySelector('#ticket-hint');
    const error = form.querySelector('.ticket-error');
    const sending = form.querySelector('.ticket-sending');
    const lead = film ? fields.service : fields.category;
    const fill = (select, choices, label = value => value) => {
        for (const [value, text] of Object.entries(choices)) select.add(new Option(label(text), value));
    };

    let refresh;
    if (film) {
        fill(fields.service, services, ([, text]) => text);
        fill(fields.budget, budgets);
        fill(fields.approver, approvers);
        // `service` is what a link asked for. Older links used the `source` tag for the same thing.
        const route = query.get('service') || { 'achu-commercials': 'brand-films' }[query.get('source')] || query.get('source');
        if (Object.hasOwn(services, route)) fields.service.value = route;
        else if (query.get('type') === 'vfx') fields.service.value = 'finishing';
        refresh = () => {
            hint.textContent = services[fields.service.value]?.[2] ||
                'Tell us who it is for, where it will run and when you need it.';
        };
        // Starting a brief is worth knowing about. What is typed never is.
        form.addEventListener('input', () => window.rlTrack?.('brief_start', { inquiry_type: fields.service.value || 'unknown' }), { once: true });
    } else {
        fill(fields.category, categories, ([text]) => text);
        for (const product of products) fields.product.add(new Option(product, product));
        const category = query.get('type');
        fields.category.value = Object.hasOwn(categories, category) ? category : 'general';
        const slug = (query.get('product') || '').toLowerCase();
        const product = products.find(name => name.toLowerCase().replace(/[^a-z0-9]+/g, '-') === slug);
        if (product) fields.product.value = product;
        refresh = () => {
            const value = fields.category.value;
            const needsProduct = value === 'support' || value === 'demo';
            const showProduct = needsProduct || value === 'general';
            fields.product.parentElement.hidden = !showProduct;
            fields.product.disabled = !showProduct;
            fields.product.options[0].text = needsProduct ? 'Select a product' : 'Optional';
            fields.product.required = needsProduct;
            submit.textContent = categories[value][1];
            hint.textContent = categories[value][2];
        };
    }
    lead.addEventListener('change', refresh);
    refresh();

    const receipt = document.createElement('div');
    receipt.className = 'ticket-receipt';
    receipt.hidden = true;
    receipt.innerHTML = `
        <svg aria-hidden="true" width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
            <circle cx="12" cy="12" r="10"/><path d="m7 12 3 3 7-7"/>
        </svg>
        <h2 tabindex="-1">${film ? 'Brief received' : 'Request received'}</h2>
        <p>${film ? 'Your brief is saved. This is your reference.' : 'Your request is saved. This is your ticket ID.'}</p>
        <div class="ticket-reference"><strong></strong><button type="button">${film ? 'Copy' : 'Copy ID'}</button></div>
        <p class="ticket-notice"></p>${film ? `
        <p>We’ll review your brief and get back to you. If your shoot or delivery date is close, call <a href="tel:+919447127173">+91 94471 27173</a> and quote the reference.</p>` : ''}
        <button type="button" class="ticket-again">${film ? 'Send another brief' : 'Submit another request'}</button>`;

    const ticketId = receipt.querySelector('strong');
    const copy = receipt.querySelector('.ticket-reference button');
    const copyLabel = copy.textContent;
    copy.hidden = !navigator.clipboard;
    copy.addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText(ticketId.textContent);
            copy.textContent = 'Copied';
        } catch {
            copy.textContent = film ? 'Select it' : 'Select ID';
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
        refresh();
        focus(lead);
    });

    function showReceipt(result, email) {
        // One sentence for each thing the service can report. Only `sent` says an email went out.
        const keep = film ? 'Please keep this reference' : 'Please keep this ticket ID';
        const emailMessages = {
            sent: 'We sent a confirmation email to ' + email + '.',
            queued: 'Your confirmation email to ' + email + ' is waiting to be sent. ' + keep + ' in case it doesn’t arrive.',
            uncertain: 'We couldn’t tell whether your confirmation email to ' + email + ' was sent. ' + keep + '.',
            failed: 'We couldn’t send a confirmation email to ' + email + '. ' + keep + ', and check that the address is right.',
            disabled: 'Confirmation emails are switched off at the moment. ' + keep + '.'
        };
        ticketId.textContent = result.id;
        copy.textContent = copyLabel;
        receipt.querySelector('.ticket-notice').textContent =
            Object.hasOwn(emailMessages, result.emailStatus) ? emailMessages[result.emailStatus] : keep + '.';
        form.reset();
        form.hidden = true;
        receipt.hidden = false;
        focus(receipt.querySelector('h2'));
    }

    // The optional answers travel inside the brief itself. The private inbox needs no new fields,
    // and an answer left blank is simply absent.
    function payload(values) {
        if (!film) return { ...values, product: values.product || '' };
        const { name, email, subject, message, website, service, timing, company, budget, range, approver } = values;
        const extra = [
            ['Service', services[service][1]], ['Company', company], ['Needed by', timing],
            ['Budget', [budgets[budget], range].filter(Boolean).join(' · ')], ['Approval', approvers[approver]],
        ].filter(([, value]) => value).map(([key, value]) => key + ': ' + value);
        return {
            category: services[service][0], product: '', name, email, subject, website,
            message: message + '\n\nFrom the form\n' + extra.join('\n'),
        };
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
        const data = payload(values);
        const body = JSON.stringify(data);
        if (body !== lastPayload) {
            requestId = crypto.randomUUID();
            lastPayload = body;
        }
        group.disabled = true;
        sending.textContent = film ? 'Sending your brief…' : 'Submitting your request…';
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 30000);
        let result;
        // Resolve on submission so privacy changes apply immediately, including retries.
        let attribution = {};
        try { if (film) attribution = window.rlBriefAttribution?.(values.service) || {}; } catch {}
        try {
            const response = await fetch(form.action, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
                body: JSON.stringify({ ...data, requestId, ...attribution }),
                credentials: 'omit',
                redirect: 'error',
                signal: controller.signal
            });
            const answer = await response.json();
            if (response.ok && typeof answer?.id === 'string' && /^RL-[A-Za-z0-9-]+$/.test(answer.id)) {
                result = answer;
            } else if (!response.ok && typeof answer?.error === 'string' && answer.error.trim()) {
                error.textContent = answer.error;
            }
        } catch {
            // The request may already have reached the server. Keep its key and the form contents.
        } finally {
            clearTimeout(timer);
            sending.textContent = '';
        }
        if (!result) {
            group.disabled = false;
            error.textContent ||= film
                ? 'We couldn’t confirm that your brief arrived. Nothing is lost. Check your connection and send it again.'
                : 'We couldn’t confirm your submission. Please check your connection and try again.';
            focus(error);
            return;
        }
        lastPayload = requestId = null;
        showReceipt(result, values.email);
        // Only server-confirmed commercial requests count as leads.
        const events = {
            support: 'support_ticket', general: data.product ? 'product_inquiry' : 'general_inquiry',
            demo: 'demo_request', development: 'development_inquiry'
        };
        window.rlTrack?.(events[data.category] || 'generate_lead', {
            inquiry_type: data.category, contact_method: film ? 'brief' : 'ticket', product: data.product || 'none',
            ...(film && attribution.source ? { brief_source: attribution.source, brief_campaign: attribution.campaign } : {})
        });
    });
    panel.replaceChildren(form, receipt);
    group.disabled = false;
})();
