'use strict';

const sender = { name: 'RenderLogic Support', address: 'contact@renderlogic.in' };
const studio = { ...sender, name: 'RenderLogic' };
const tokenPrefix = 'Zoho-enczapikey';

function mailError(message, retryable = false, uncertain = false) {
  // The provider's error body and fetch errors can contain credentials or personal data.
  return Object.assign(new Error(message), { retryable, uncertain });
}

function normalizeConfig(config) {
  const raw = config?.token;
  const region = typeof config?.region === 'string' ? config.region.trim().toLowerCase() : '';
  if (
    !['in', 'com', 'eu'].includes(region) ||
    typeof raw !== 'string' ||
    raw.length > 2048 ||
    /[\r\n]/.test(raw)
  ) {
    throw mailError('Check the Zoho region and Send Mail Token.');
  }

  // Zoho shows some tokens with the legacy ZeptoMail authorization prefix included.
  const token = raw.trim().replace(/^(?:authorization:\s*)?Zoho-enczapikey(?:\s+|$)/i, '');
  if (!/^[\x21-\x7e]+$/.test(token) || /^authorization:/i.test(token)) {
    throw mailError('Check the Zoho Send Mail Token.');
  }
  return { token, region };
}

function buildMessage(message) {
  const { kind, to, id, body, category } = message || {};
  const brief = ['film', 'vfx'].includes(category) && ['confirmation', 'reply'].includes(kind);
  let subject, textbody;
  if (kind === 'test') {
    subject = 'RenderLogic Support email test';
    textbody =
      'This test email was requested from the RenderLogic support inbox to verify outgoing mail.';
  } else if (kind === 'partnership') {
    if (typeof id !== 'string' || !/^FP-[A-F0-9]{16}$/.test(id))
      throw mailError('Invalid partnership reference.');
    const test = message.synthetic === true;
    subject = (test ? '[INTERNAL TEST] ' : '') + '[' + id + '] Film partnership';
    textbody =
      (test ? 'Synthetic system check only. No follow-up required. Reference ' :
        'A film partnership enquiry was recorded with reference ') + id +
      '.\n\nSign in to review it at https://www.renderlogic.in/admin/support/#partnerships';
  } else {
    if (
      !['confirmation', 'reply'].includes(kind) ||
      typeof id !== 'string' ||
      !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(id) ||
      typeof to !== 'string' ||
      to.length > 254 ||
      /[\x00-\x1f\x7f<>,;:"\\]/.test(to) ||
      !/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(to)
    ) {
      throw mailError('Invalid support email details.');
    }
    if (kind === 'confirmation') {
      subject = '[' + id + (brief ? '] We received your brief' : '] We received your support request');
      textbody = brief
        ? 'Thank you for sending your brief to RenderLogic. Your reference is ' + id +
          ".\n\nWe'll review it and reply by email. If your shoot or delivery date is close, call +91 94471 27173 and quote this reference." +
          '\n\nPlease keep the reference in the subject if you write again.\n\nRenderLogic'
        : 'Thanks for contacting RenderLogic. Your ticket ID is ' + id +
          '.\n\nOur team will review your request and reply by email. Please keep the ticket ID in the subject if you follow up.\n\nRenderLogic Support';
    } else {
      if (typeof body !== 'string' || !body.trim() || body.length > 4000) {
        throw mailError('Invalid support reply.');
      }
      subject = '[' + id + (brief ? '] RenderLogic: about your brief' : '] A reply from RenderLogic Support');
      textbody = body;
    }
  }

  return {
    from: brief ? studio : sender,
    reply_to: [brief ? studio : sender],
    to: [{ email_address: { address: ['test', 'partnership'].includes(kind) ? sender.address : to } }],
    subject,
    textbody,
    track_clicks: false,
    track_opens: false,
  };
}

async function sendMail(config, message) {
  const { token, region } = normalizeConfig(config);
  const payload = buildMessage(message);
  const uncertain = () => mailError('Email acceptance could not be confirmed.', false, true);
  let response;
  try {
    response = await fetch('https://cpaas.zoho.' + region + '/v1.1/email', {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: tokenPrefix + ' ' + token,
      },
      body: JSON.stringify(payload),
    });
  } catch {
    // A timeout may occur after acceptance. Never automatically resend in that case.
    throw uncertain();
  }

  if (!response.ok) {
    response.body?.cancel().catch(() => {});
    // A server or gateway timeout can follow a successful handoff. Only a
    // definite rate-limit rejection is safe to repeat without an idempotency key.
    if (response.status === 408 || response.status >= 500) throw uncertain();
    throw mailError('Zoho did not accept the email.', response.status === 429);
  }

  let result;
  try {
    result = await response.json();
  } catch {
    throw uncertain();
  }
  if (
    response.status !== 201 ||
    result?.error ||
    !Array.isArray(result?.data) ||
    result.data.length !== 1 ||
    result.data[0]?.code !== 'EM_104'
  ) {
    throw uncertain();
  }
  return true;
}

module.exports = { normalizeConfig, sendMail };
