// Contact: everything is prepared here and handed to the visitor's own mail or calendar
// app. There is no server to send it to.
import gsap from 'gsap';
import { person } from '../content/site';
import type { Demo, Tools } from '../ui/demos';
import { range } from '../ui/range';

const MINUTES = 30;

export function mount(section: HTMLElement, tools: Tools): Demo {
  const $ = <T extends HTMLElement>(s: string) => section.querySelector<T>(s)!;

  /* ---------- Copy the address ---------- */
  const copy = $<HTMLButtonElement>('[data-copy]');
  copy.addEventListener('click', async () => {
    const label = copy.querySelector('span')!;
    try {
      await navigator.clipboard.writeText(copy.dataset.copy!);
      label.textContent = 'Copied';
      tools.play('good');
    } catch {
      // No clipboard access: select the address so it can be copied by hand
      getSelection()?.selectAllChildren($('.address'));
      label.textContent = 'Selected';
    }
    setTimeout(() => (label.textContent = 'Copy'), 1800);
  });

  // Dragging over the address selects it. Letting go must not also open the mail app.
  $('.address').addEventListener('click', (e) => {
    if (e.detail && getSelection()?.toString()) e.preventDefault();
  });

  /* ---------- Tabs ---------- */
  const tabs = [...section.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const open = (t: HTMLButtonElement, focus = false) => {
    for (const x of tabs) {
      const on = x === t;
      x.setAttribute('aria-selected', String(on));
      x.tabIndex = on ? 0 : -1;
      const pane = document.getElementById(x.getAttribute('aria-controls')!)!;
      pane.hidden = !on;
      if (on && !tools.calm) gsap.from(pane.children, { y: 18, opacity: 0, duration: 0.55, ease: 'expo.out', stagger: 0.04, clearProps: 'transform,opacity' });
    }
    tools.play('tick');
    if (focus) t.focus();
  };
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => open(t));
    t.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      e.stopPropagation();
      open(tabs[(i + 1) % tabs.length], true);
    });
  });

  /* ---------- Write ---------- */
  const mailto = (subject: string, body: string) => `mailto:${person.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  const form = $<HTMLFormElement>('[data-write]');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const name = String(f.get('name')).trim();
    location.href = mailto(`${f.get('about')}, from ${name}`, `${String(f.get('message')).trim()}\n\n${name}`);
    $('[data-sent]').textContent = `Your mail app should be open now. If it isn’t, write to ${person.email}.`;
    tools.play('good');
  });

  /* ---------- Suggest a time ---------- */
  const days = section.querySelector<HTMLElement>('[data-days]');
  if (days) {
    // India has one time zone and no clock changes, so its offset is fixed
    const IST = 330;
    const today = new Date(Date.now() + IST * 60000);
    const dates: Date[] = [];
    for (let i = 1; dates.length < 6; i++) {
      const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + i));
      if (d.getUTCDay() !== 0) dates.push(d);
    }
    days.replaceChildren(
      ...dates.map((d, i) => {
        const l = document.createElement('label');
        const input = Object.assign(document.createElement('input'), { type: 'radio', name: 'day', value: String(i), checked: i === 0 });
        const s = document.createElement('span');
        const small = document.createElement('small');
        small.textContent = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
        s.append(d.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' }), small);
        l.append(input, s);
        return l;
      }),
    );
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const show = (d: Date, timeZone: string) => d.toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone });
    const same = (d: Date) => show(d, zone) === show(d, person.timeZone);
    let start = new Date();
    const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, '');
    const title = `Call with ${person.name}`;

    const update = () => {
      const day = dates[Number(section.querySelector<HTMLInputElement>('[name="day"]:checked')!.value)];
      const half = hour.value;
      start = new Date(day.getTime() + half * 30 * 60000 - IST * 60000);
      const end = new Date(start.getTime() + MINUTES * 60000);
      $('[data-their]').textContent = `${String(Math.floor(half / 2)).padStart(2, '0')}:${half % 2 ? '30' : '00'}`;
      $('[data-when]').textContent = same(start) ? `${show(start, zone)}.` : `${show(start, zone)} for you, ${start.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: person.timeZone })} for Abin.`;
      const body = `Hello Abin,\n\nCould we talk for ${MINUTES} minutes on ${show(start, person.timeZone)} India time?${same(start) ? '' : `\nThat is ${show(start, zone)} where I am (${zone}).`}\n\n`;
      $<HTMLAnchorElement>('[data-mail]').href = mailto('Could we talk?', body);
      $<HTMLAnchorElement>('[data-google]').href = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${stamp(start)}/${stamp(end)}&add=${encodeURIComponent(person.email)}`;
    };
    const hour = range($<HTMLInputElement>('[data-hour]'), update);
    days.addEventListener('change', () => (tools.play('tick'), update()));
    update();

    $('[data-ics]').addEventListener('click', () => {
      const ics = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Portfolio//Suggest a time//EN',
        'BEGIN:VEVENT',
        `UID:${stamp(start)}-${Math.random().toString(36).slice(2)}@portfolio`,
        `DTSTAMP:${stamp(new Date())}`,
        `DTSTART:${stamp(start)}`,
        `DTEND:${stamp(new Date(start.getTime() + MINUTES * 60000))}`,
        `SUMMARY:${title}`,
        'STATUS:TENTATIVE',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
      a.download = 'call.ics';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      tools.play('good');
    });
  }

  return { start() {}, stop() {} };
}
