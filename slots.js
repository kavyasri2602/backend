const SESSIONS = [['10:00', '13:00'], ['16:00', '19:00']]; // lunch gap 1-4 pm
const MAX_DAYS_AHEAD = 14;
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const toStr = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
const parse = (d) => new Date(d + 'T00:00:00Z');
const addDays = (d, n) => { const x = parse(d); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && !isNaN(parse(d)) && addDays(d, 0) === d;

// Current date/time in India, regardless of the server's timezone.
const nowIST = () => {
  const s = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Kolkata' });
  return { date: s.slice(0, 10), time: s.slice(11, 16) };
};

function allSlots(len) {
  const out = [];
  for (const [a, b] of SESSIONS)
    for (let t = toMin(a); t + len <= toMin(b); t += len) out.push(toStr(t));
  return out;
}

// Returns a human-readable reason if the whole day cannot be booked, else null.
function dayClosedReason(dentist, date) {
  if (!isDate(date)) return 'Please choose a valid date.';
  const today = nowIST().date;
  if (date < today) return 'This date has already passed.';
  if (date > addDays(today, MAX_DAYS_AHEAD)) return `Bookings open only ${MAX_DAYS_AHEAD} days ahead.`;
  const dow = parse(date).getUTCDay();
  if (!dentist.workingDays.includes(dow)) return `${dentist.name} does not work on ${DAYS[dow]}s.`;
  if (dentist.leaveDates.includes(date)) return `${dentist.name} is on leave on this date.`;
  return null;
}

function slotError(dentist, date, time) {
  const r = dayClosedReason(dentist, date);
  if (r) return r;
  if (!allSlots(dentist.slotMinutes).includes(time)) return 'That is not a valid time slot.';
  const now = nowIST();
  if (date === now.date && time <= now.time) return 'That slot is in the past.';
  return null;
}

module.exports = { allSlots, dayClosedReason, slotError, nowIST, addDays, isDate };
