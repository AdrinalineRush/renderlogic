'use strict';
const { filmEvents } = require('./_lib/film-metrics');
module.exports = filmEvents(require('./_lib/firestore'));
