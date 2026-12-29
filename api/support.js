// Deployment readiness only. The contact page stays on its existing handler until storage is online.
module.exports = function support(req, res) {
  const token = globalThis[Symbol.for('@vercel/request-context')]?.get?.()?.headers?.['x-vercel-oidc-token'] ?? process.env.VERCEL_OIDC_TOKEN;
  const team = 'adrinalinerushs-projects';
  let identity = 'unavailable';
  if (token) {
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url'));
    identity = claims.sub !== 'owner:' + team + ':project:renderlogic:environment:production' ? 'other' :
      claims.iss === 'https://oidc.vercel.com/' + team ? 'team' : 'global';
  }
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.status(503).json({status:'setup', identity});
};
