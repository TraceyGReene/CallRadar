// Business days (Mon-Fri). nextBusinessDays starts tomorrow; upcomingBusinessDays starts today (if today is a business day).
// Works on local calendar dates in a given IANA time zone.

export function localDateParts(date, timeZone) {
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  });
  const [y, m, d] = f.format(date).split('-').map(Number);
  return { y, m, d };
}

function addDays({ y, m, d }, n) {
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

function weekday({ y, m, d }) {
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 Sun .. 6 Sat
}

const key = ({ y, m, d }) =>
  `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

export function nextBusinessDays(now, timeZone, count = 6, excluded = []) {
  const skip = new Set(excluded);
  let cur = localDateParts(now, timeZone);
  const out = [];
  while (out.length < count) {
    cur = addDays(cur, 1);
    const wd = weekday(cur);
    if (wd === 0 || wd === 6 || skip.has(key(cur))) continue;
    out.push(key(cur));
  }
  return out;
}

// N business days starting today (if today is Mon-Fri), otherwise starting on the next business day.
export function upcomingBusinessDays(now, timeZone, count = 7, excluded = []) {
  const skip = new Set(excluded);
  let cur = localDateParts(now, timeZone);
  const out = [];
  while (out.length < count) {
    const wd = weekday(cur);
    if (!(wd === 0 || wd === 6 || skip.has(key(cur)))) out.push(key(cur));
    cur = addDays(cur, 1);
  }
  return out;
}
