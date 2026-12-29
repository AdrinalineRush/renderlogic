'use strict';
const { service } = require('./_lib/service');
const { sendMail } = require('./_lib/mail');
const handle = service(require('./_lib/firestore'), sendMail);
module.exports = async function support(req, res) {
  const url = new URL(req.url, 'https://www.renderlogic.in');
  const params = new URLSearchParams(url.search);
  const endpoint = url.pathname.startsWith('/api/support/')
    ? url.pathname.slice('/api/support/'.length)
    : req.query?.endpoint || params.get('endpoint');
  if (typeof endpoint !== 'string' || !/^[\w/-]+$/.test(endpoint)) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(404).json({ error: 'Support route not found.' });
  }
  params.delete('endpoint');
  let body;
  try {
    body = req.body;
  } catch {
    body = null;
  }
  const result = await handle(req.method, '/' + endpoint + '?' + params, { headers: req.headers, body });
  for (const [key, value] of Object.entries(result.headers)) res.setHeader(key, value);
  return res.status(result.status).json(result.body);
};
