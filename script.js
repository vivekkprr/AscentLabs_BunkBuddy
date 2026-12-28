/* ========== 1. Constants and saved data ========== */
const STORAGE_KEY = 'bunkbuddy';
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const TIMES = ['9:30 - 10:30', '10:30 - 11:30', '11:30 - 12:30', '12:30 - 1:30', '2:30 - 3:30', '3:30 - 4:30'];
const FIRST_AFTERNOON_SLOT = 4;

// Everything the app remembers lives in this one object
let state = {
  startDate: '', endDate: '', hasSaturday: false,
  holidays: [],      // ['2027-01-26', ...]
  subjects: [],      // { id, name, color, essential, attended, total }
  slots: {}          // { '0-2': subjectId }  means Monday, third time slot
};

function loadState() {
  try {
    Object.assign(state, JSON.parse(localStorage.getItem(STORAGE_KEY)));
  } catch (error) {
    console.warn('Could not load saved data', error);
  }
}

// Call this after every change: save, then redraw
function saveAndRender() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (error) {
    console.warn('Could not save', error);
  }
  renderAll();
}

/* ========== 2. Small helpers ========== */
const byId = id => document.getElementById(id);
const findSubject = id => state.subjects.find(subject => subject.id === id);

// Stops a subject name from being treated as HTML
const escapeHtml = text => text.replace(/[&<>"]/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Dates use local time (toISOString would shift the day in India)
const toDate = key => new Date(key + 'T00:00');
const toKey = date => [date.getFullYear(), date.getMonth() + 1, date.getDate()]
  .map(n => String(n).padStart(2, '0')).join('-');
const addDays = (date, n) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + n);
const dayIndex = date => (date.getDay() + 6) % 7;   // Monday = 0, Sunday = 6
const daysPerWeek = () => (state.hasSaturday ? 6 : 5);
const niceDate = key => toDate(key).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });

function isClassDay(date) {
  return dayIndex(date) < daysPerWeek() && !state.holidays.includes(toKey(date));
}

// All class days from start date to end date
function getClassDays() {
  const days = [];
  if (!state.startDate || !state.endDate) return days;
  const end = toDate(state.endDate);
  for (let date = toDate(state.startDate); date <= end; date = addDays(date, 1)) {
    if (isClassDay(date)) days.push(date);
  }
  return days;
}

// Lectures on a given weekday, in time order
function lecturesOn(day) {
  return TIMES.map((time, slot) => ({ time, slot, subject: findSubject(state.slots[day + '-' + slot]) }))
    .filter(lecture => lecture.subject && !lecture.subject.isBreak);
}

/* ========== 3. The 75% logic ========== */
const percentage = (attended, total) => (total ? (attended / total) * 100 : null);

// floor((attended - 0.75 * total) / 0.75), rewritten with whole numbers
const skippable = (attended, total) => Math.max(0, Math.floor((4 * attended - 3 * total) / 3));

// Lectures to attend in a row to climb back to 75%
const classesNeeded = (attended, total) => Math.max(0, 3 * total - 4 * attended);

/* Goes through the dates in order and marks lectures as skippable
   until each subject's skip budget runs out. */
function findSafeSkips(dates) {
  const budget = {};
  state.subjects.forEach(s => budget[s.id] = s.essential ? 0 : skippable(s.attended, s.total));

  return dates.map(date => ({
    key: toKey(date),
    lectures: lecturesOn(dayIndex(date)).map(lecture => {
      const safe = budget[lecture.subject.id] > 0;
      if (safe) budget[lecture.subject.id]--;
      return { ...lecture, safe };
    })
  }));
}

// First day on which EVERY lecture can be skipped
function nextSafeDay(dates) {
  // Each day is checked on its own, against today's full skip budget
  const found = dates.find(date => {
    const [day] = findSafeSkips([date]);
    return day.lectures.length && day.lectures.every(l => l.safe);
  });
  return found ? toKey(found) : null;
}

// Lower risk = better time to bunk
function rankBunkTimes() {
  const options = [];
  DAYS.slice(0, daysPerWeek()).forEach((dayName, day) => {
    ['morning', 'afternoon'].forEach(half => {
      const lectures = lecturesOn(day).filter(l => (l.slot >= FIRST_AFTERNOON_SLOT) === (half === 'afternoon'));
      if (!lectures.length) return;
      const risks = lectures.map(({ subject }) => {
        if (subject.essential) return 3;
        if (!skippable(subject.attended, subject.total)) return 2;
        return percentage(subject.attended, subject.total) < 80 ? 1 : 0;
      });
      const risk = risks.reduce((a, b) => a + b, 0) / risks.length;
      if (risk < 2) options.push({ label: dayName + ' ' + half, risk });
    });
  });
  return options.sort((a, b) => a.risk - b.risk).slice(0, 3);
}

/* ========== 4. Drawing the page ========== */
function renderAll() {
  renderSemester();
  renderTimetable();
  renderSubjects();
  renderDashboardAndPlanner();
}

function renderSemester() {
  byId('startDate').value = state.startDate;
  byId('endDate').value = state.endDate;
  byId('hasSaturday').checked = state.hasSaturday;
  byId('holidayList').innerHTML = state.holidays.map(key =>
    `<button data-holiday="${key}" aria-label="Remove holiday ${niceDate(key)}">${niceDate(key)} ✕</button>`).join('');

  const days = getClassDays();
  const weeks = new Set(days.map(d => toKey(addDays(d, -dayIndex(d)))));
  byId('semesterInfo').textContent =
    !state.startDate || !state.endDate ? 'Pick both dates to start the countdown.'
    : state.endDate < state.startDate ? 'The last day is before the start date. Check the dates.'
    : `${days.length} instructional days across ${weeks.size} weeks`;
}

function renderTimetable() {
  const dayNames = DAYS.slice(0, daysPerWeek());
  const header = '<tr><th>Time</th>' + dayNames.map(d => `<th>${d.slice(0, 3)}</th>`).join('') + '</tr>';
  const rows = TIMES.map((time, slot) => {
    const cells = dayNames.map((dayName, day) => {
      const subject = findSubject(state.slots[day + '-' + slot]);
      return `<td style="background:${subject ? subject.color + '66' : ''}">
        <button data-slot="${day}-${slot}" aria-label="${dayName} ${time}">${subject ? escapeHtml(subject.name) : '+'}</button></td>`;
    }).join('');
    return `<tr><th>${time}</th>${cells}</tr>`;
  }).join('');
  byId('timetable').innerHTML = header + rows;
}

function renderSubjects() {
  byId('subjectList').innerHTML = state.subjects.filter(s => !s.isBreak).map(s => {
    const percent = percentage(s.attended, s.total);
    const isLow = percent !== null && percent < 75;
    const verdict = percent === null ? 'No lectures marked yet.'
      : isLow ? `⚠️ Danger zone! Attend the next ${classesNeeded(s.attended, s.total)}.`
      : `✅ Safe to bunk: ${skippable(s.attended, s.total)}`;
    return `<article class="note" data-id="${s.id}" style="border-top:8px solid ${s.color}">
      <h3>${escapeHtml(s.name)}${s.essential ? ' ⭐' : ''}</h3>
      <div>${percent === null ? '--' : percent.toFixed(1) + '%'}</div>
      <div class="bar ${isLow ? 'low' : ''}"><span style="width:${percent || 0}%"></span></div>
      <p class="${isLow ? 'danger-text' : 'safe-text'}">${verdict}</p>
      <label>Attended <input type="number" min="0" data-field="attended" value="${s.attended}"></label>
      <label>Total held <input type="number" min="0" data-field="total" value="${s.total}"></label>
      <div class="row">
        <button data-action="attended">+ Attended</button>
        <button data-action="missed">+ Missed</button>
        <button data-action="delete">Delete</button>
      </div></article>`;
  }).join('') || '<p>No subjects yet. Add one from the timetable.</p>';
}

function renderDashboardAndPlanner() {
  const attended = state.subjects.reduce((sum, s) => sum + s.attended, 0);
  const total = state.subjects.reduce((sum, s) => sum + s.total, 0);
  const overall = percentage(attended, total);

  const today = toDate(toKey(new Date()));
  const upcoming = getClassDays().filter(d => d >= today);
  const safeDay = nextSafeDay(upcoming);

  const cards = [
    ['Overall attendance', overall === null ? '--' : overall.toFixed(1) + '%',
      overall !== null && overall < 75 ? `⚠️ Attend ${classesNeeded(attended, total)} in a row` : 'Target: 75%'],
    ['Skips left (overall)', skippable(attended, total), 'Check each subject too!'],
    ['Next safe bunk day', safeDay ? niceDate(safeDay) : 'None yet', safeDay ? 'Plan the chai 🍵' : 'Go to class, legend'],
    ['Class days left', upcoming.length, 'Including today']
  ];
  byId('dashboard').innerHTML = cards.map(([title, value, note]) =>
    `<div class="note">${title}<strong>${value}</strong>${note}</div>`).join('');

  // This week (on Sunday, or Saturday without classes, show next week)
  let monday = addDays(today, -dayIndex(today));
  if (dayIndex(today) >= daysPerWeek()) monday = addDays(monday, 7);
  const sunday = addDays(monday, 6);
  const week = findSafeSkips(upcoming.filter(d => d >= monday && d <= sunday));

  byId('weekPlan').innerHTML = week.filter(d => d.lectures.length).map(day =>
    `<p><b>${niceDate(day.key)}:</b> ${day.lectures.map(l =>
      `<span class="${l.safe ? 'skip' : ''}">${l.time} ${escapeHtml(l.subject.name)} (${l.safe ? 'safe to skip' : 'attend'})</span>`
    ).join(', ')}</p>`).join('') || '<p>Nothing to plan. Set dates and fill the timetable.</p>';

  // Rest of this month
  const monthDates = upcoming.filter(d => d.getMonth() === today.getMonth() && d.getFullYear() === today.getFullYear());
  const safeCount = findSafeSkips(monthDates).flatMap(d => d.lectures).filter(l => l.safe).length;
  const best = rankBunkTimes();
  byId('monthPlan').innerHTML =
    `<p class="highlight">About ${safeCount} safe skips for the rest of this month.</p>` +
    (best.length
      ? '<ul>' + best.map((o, i) => `<li>${o.label}${i === 0 ? ' is safest' : ' is a backup'}</li>`).join('') + '</ul>'
      : '<p>No safe time slot right now. Attendance first, nap later.</p>');
}

/* ========== 5. Events ========== */
// Semester settings
['startDate', 'endDate'].forEach(id => byId(id).addEventListener('change', event => {
  state[id] = event.target.value;
  saveAndRender();
}));

byId('hasSaturday').addEventListener('change', event => {
  state.hasSaturday = event.target.checked;
  saveAndRender();
});

byId('addHoliday').addEventListener('click', () => {
  const key = byId('holidayDate').value;
  if (!key || state.holidays.includes(key)) return;
  state.holidays.push(key);
  state.holidays.sort();
  saveAndRender();
});

byId('holidayList').addEventListener('click', event => {
  const key = event.target.dataset.holiday;
  if (!key) return;
  state.holidays = state.holidays.filter(h => h !== key);
  saveAndRender();
});

// Timetable popup
let openSlot = '';

function fillDialog(subject) {
  byId('subjectName').value = subject ? subject.name : '';
  byId('subjectColor').value = subject ? subject.color : '#f28c28';
  byId('subjectEssential').checked = subject ? subject.essential : false;
}

byId('timetable').addEventListener('click', event => {
  if (!event.target.dataset.slot) return;
  openSlot = event.target.dataset.slot;
  const current = findSubject(state.slots[openSlot]);
  byId('subjectSelect').innerHTML = '<option value="">+ New subject</option>' +
    state.subjects.map(s => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('');
  byId('subjectSelect').value = current ? current.id : '';
  fillDialog(current);
  byId('slotDialog').returnValue = '';
  byId('slotDialog').showModal();
});

byId('subjectSelect').addEventListener('change', event => fillDialog(findSubject(event.target.value)));

byId('slotDialog').addEventListener('close', () => {
  const action = byId('slotDialog').returnValue;
  if (action === 'clear') delete state.slots[openSlot];
  if (action === 'save') {
    const name = byId('subjectName').value.trim();
    if (!name) return;
    // Use the picked subject, or one with the same name, or make a new one
    let subject = findSubject(byId('subjectSelect').value) ||
      state.subjects.find(s => s.name.toLowerCase() === name.toLowerCase());
    if (!subject) {
      subject = { id: String(Date.now()), attended: 0, total: 0 };
      state.subjects.push(subject);
    }
    subject.name = name;
    subject.color = byId('subjectColor').value;
    subject.essential = byId('subjectEssential').checked;
    state.slots[openSlot] = subject.id;
  }
  saveAndRender();
});

// Attendance buttons
byId('subjectList').addEventListener('click', event => {
  const action = event.target.dataset.action;
  if (!action) return;
  const subject = findSubject(event.target.closest('.note').dataset.id);

  if (action === 'delete') {
    if (!confirm(`Delete ${subject.name} and its attendance?`)) return;
    state.subjects = state.subjects.filter(s => s !== subject);
    Object.keys(state.slots).forEach(slot => {
      if (state.slots[slot] === subject.id) delete state.slots[slot];
    });
  } else {
    subject.total++;
    if (action === 'attended') subject.attended++;
  }
  saveAndRender();
});

// Typing the numbers directly (handy if you start mid-semester)
byId('subjectList').addEventListener('change', event => {
  const field = event.target.dataset.field;
  if (!field) return;
  const subject = findSubject(event.target.closest('.note').dataset.id);
  subject[field] = Math.max(0, Math.floor(Number(event.target.value)) || 0);
  // Attended can never be more than total
  if (field === 'attended') subject.total = Math.max(subject.total, subject.attended);
  else subject.attended = Math.min(subject.attended, subject.total);
  saveAndRender();
});

/* ========== Sample data (for trying out the app) ========== */
function loadSample() {
  const hasData = state.subjects.length > 0;
  if (hasData && !confirm('This replaces your subjects, attendance and timetable. Continue?')) return;

  // id, name, color, essential, attended, total
  state.subjects = [
    ['maths', 'Maths', '#f28c28', false, 18, 20],
    ['dbms', 'DBMS', '#3b82c4', false, 16, 20],
    ['os', 'OS', '#4caf50', false, 14, 20],
    ['java', 'Java', '#e5747a', false, 22, 24],
    ['lab', 'Web Lab', '#d4b106', true, 9, 10],
    ['ip', 'IP', '#9575cd', false, 10, 12],
    ['break', 'break', '#f28c28', false, 0, 0]
  ].map(([id, name, color, essential, attended, total]) =>
    ({ id, name, color, essential, attended, total, isBreak: id === 'break' }));

  // One row per day (Mon to Sat), one entry per time slot
  const week = [
    ['maths', 'dbms', 'os', 'break', 'lab', 'lab'],
    ['java', 'maths', 'dbms', 'break', 'os', 'os'],
    ['os', 'java', 'maths', 'break', 'lab', 'lab'],
    ['dbms', 'os', 'java', 'break', 'java', 'os'],
    ['maths', 'java', 'dbms', 'break', 'java', 'maths'],
    ['ip', 'ip', 'ip', 'ip', 'ip', 'ip']
  ];
  state.hasSaturday = true;
  state.slots = {};
  week.forEach((day, d) => day.forEach((id, slot) => {
    if (id) state.slots[d + '-' + slot] = id;
  }));
  saveAndRender();
}

byId('loadSample').addEventListener('click', loadSample);

// Empties the timetable and attendance. Semester dates and holidays stay.
byId('unloadSample').addEventListener('click', () => {
  if (!confirm('Remove all subjects, attendance and lectures?')) return;
  state.subjects = [];
  state.slots = {};
  state.hasSaturday = false;
  saveAndRender();
});

/* ========== 6. Start the app ========== */
loadState();
renderAll();