// The existing schedule ID and file name stay fixed to avoid a second trigger.
// This is the primary worker. It must have only a schedule/v1beta trigger.
import { handleSchedule } from '@vercel/schedules';
import db from './_lib/firestore.js';
import transport from './_lib/mail.js';
import delivery from './_lib/queue.js';
import partnerships from './_lib/partnerships.js';
import runner from './_lib/queue-run.js';

const mail = delivery.queue(db, transport.sendMail);
const leads = partnerships.partnerships(db, mail);
export const POST = handleSchedule(async (event) => {
  if (process.env.VERCEL_ENV !== 'production' || event.source !== 'static' ||
    event.namespace !== 'default' || event.name !== 'support-standby' ||
    event.expression !== '18,48 * * * *') throw Error('Unexpected primary trigger');
  const result = await runner.runQueue(db, mail, leads, 'vercel', event.scheduledAt.getTime());
  if (result.attention) console.warn('Queue review required in Support Outcomes');
});
