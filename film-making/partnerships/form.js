(() => {
    const form = document.querySelector('#partnership-form');
    const send = form.querySelector('button[type=submit]');
    const fields = form.elements;
    const group = form.querySelector('fieldset');
    const message = form.querySelector('.problem');
    const receipt = document.querySelector('#receipt');
    const label = document.querySelector('#contact-label');
    const contact = fields.namedItem('contact');
    const method = fields.namedItem('method');
    let pending = null;

    function setContact() {
        const email = method.value === 'email';
        if (contact.type !== (email ? 'email' : 'tel')) contact.value = '';
        contact.type = email ? 'email' : 'tel';
        contact.autocomplete = contact.type;
        contact.maxLength = email ? 254 : 32;
        contact.placeholder = email ? 'name@example.com' : '+91 …';
        label.textContent = email ? 'Email address' : 'Phone with country code';
        contact.setCustomValidity('');
    }
    setContact();
    method.addEventListener('change', setContact);
    form.addEventListener('input', e => {
        e.target.setCustomValidity('');
        message.textContent = '';
    });
    function problem(text) {
        message.textContent = text;
        message.focus();
    }
    if (!window.crypto?.randomUUID || !window.fetch) {
        message.textContent = 'This form needs a secure, up-to-date browser. Please call or WhatsApp Achu instead.';
        return;
    }
    send.disabled = false;
    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (send.disabled || form.hidden) return;
        message.textContent = '';
        for (const field of [fields.namedItem('name'), fields.namedItem('location'), fields.namedItem('interest')]) {
            if (field.value.trim().length < 2) field.setCustomValidity('Enter at least two characters.');
        }
        if (contact.type === 'tel' && !/^\+[1-9]\d{6,14}$/.test(contact.value.trim().replace(/[ ()-]/g, ''))) {
            contact.setCustomValidity('Enter +, the country code and your phone number.');
        }
        if (!form.reportValidity()) return;
        const data = Object.fromEntries(new FormData(form));
        data.consent = fields.namedItem('consent').checked;
        data.privateBudget = fields.namedItem('privateBudget').checked;
        // Preserve the request ID after a timeout, including when the server already saved it.
        const payload = JSON.stringify(data);
        if (pending?.payload !== payload) pending = { payload, id:crypto.randomUUID() };
        data.requestId = pending.id;
        // Asked at the moment of sending, so a change of mind or an old visit never travels with it.
        data.source = window.rlVisit?.current() || 'unknown';
        group.disabled = send.disabled = true;
        receipt.textContent = 'Sending your enquiry…';
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 18000);
        try {
            const response = await fetch(form.action, {
                method:'POST', headers:{'Content-Type':'application/json'}, credentials:'omit',
                body:JSON.stringify(data), signal:controller.signal, redirect:'error'
            });
            receipt.textContent = '';
            if (response.status === 429) return problem('Too many enquiries. Please wait an hour or call Achu directly.');
            if (response.status === 400) return problem('Please check the details and contact information, then try again.');
            if (response.status === 409) return problem('This reference is already in use. Please call to check your enquiry.');
            if (!response.ok) throw Error();
            const result = await response.json();
            if (!/^FP-[A-F0-9]{16}$/.test(result?.id)) throw Error();
            pending = null;
            const reply = { call:'by phone', whatsapp:'on WhatsApp', email:'by email' }[data.method];
            form.reset();
            form.hidden = true;
            document.querySelector('#guidance').hidden = true;
            receipt.textContent = 'Thank you. Your enquiry was received. Reference ' + result.id +
                '. We’ll reply ' + reply + ', the way you chose. No automatic email is sent, so please keep this reference. If it’s urgent, call Achu on +91 94471 27173.';
            receipt.focus();
        } catch {
            receipt.textContent = '';
            problem('We couldn’t confirm receipt. Retry without changing your details or call Achu directly.');
        } finally {
            clearTimeout(timeout);
            group.disabled = send.disabled = false;
        }
    });
})();
