// The command line. Everything on the page can also be reached by typing.
import { person, regions, skills } from '../content/site';
import { base } from './base';
import type { Tools } from './demos';

export interface Actions {
  go: Tools['go'];
  play: Tools['play'];
  theme(t: 'light' | 'dark'): void;
  sound(on: boolean): void;
  view(v: 'plain' | 'slide'): void;
}

export function commandLine(act: Actions) {
  const box = document.querySelector<HTMLDialogElement>('#console')!;
  const log = box.querySelector<HTMLElement>('.log')!;
  const input = box.querySelector<HTMLInputElement>('input')!;
  const history: string[] = [];
  let back = 0;
  let greeted = false;

  const print = (text: string, kind = '') => {
    const p = document.createElement('p');
    p.className = kind;
    p.textContent = text;
    log.append(p);
    log.scrollTop = log.scrollHeight;
  };
  const link = (text: string, href: string) => {
    const p = document.createElement('p');
    const a = document.createElement('a');
    a.href = href;
    a.textContent = text;
    p.append(a);
    log.append(p);
  };
  const leave = () => box.close();
  const ids = regions.map((r) => r.id);

  const COMMANDS: Record<string, { help: string; run(arg: string): void | Promise<void>; options?: string[] }> = {
    help: { help: 'list the commands', run: () => Object.entries(COMMANDS).forEach(([k, c]) => c.help && print(`${(k + (c.options ? ' …' : '')).padEnd(12)}${c.help}`)) },
    ls: { help: 'what is on this page', run: () => regions.forEach((r) => print(`${r.id.padEnd(14)}${r.name}`)) },
    open: {
      help: 'fly to a section',
      options: ids,
      run: (a) => {
        const said = a.toLowerCase();
        const hit = regions.find((r) => said && (r.id.startsWith(said) || r.name.toLowerCase().startsWith(said)))?.id;
        if (!hit) return print(`No section called “${a}”. Try: ${ids.join(', ')}.`, 'bad');
        leave();
        act.go(hit);
      },
    },
    whoami: { help: 'who made this', run: () => (print(`${person.name}, ${person.role} in ${person.city}.`), print('You, on the other hand, are a welcome visitor.')) },
    skills: {
      help: 'the toolkit, in text',
      run: () => {
        for (const g of new Set(skills.map((s) => s.group))) print(`${g}: ${skills.filter((s) => s.group === g).map((s) => s.name).join(', ')}`);
      },
    },
    ask: {
      help: 'ask the Constitution a question',
      options: ['can I be arrested without being told why?'],
      run: async (a) => {
        if (!a) return print('Ask it something: ask is school free for children?', 'bad');
        const { ask } = await import('../demos/law/search');
        const r = ask(a);
        if (!r.top.length) return print('Nothing in the 29 articles answers that.', 'bad');
        print(`Article ${r.top[0].id}, ${r.top[0].title}`);
        print(r.top[0].text.split('\n')[r.passage]);
      },
    },
    cv: { help: 'download the CV', run: () => link('Abin-Mohammed-Nizam-CV.pdf', `${base}${person.cv}`) },
    email: { help: 'write to me', run: () => link(person.email, `mailto:${person.email}`) },
    github: { help: '', run: () => link(person.github, person.github) },
    linkedin: { help: '', run: () => link(person.linkedin, person.linkedin) },
    theme: { help: 'light or dark', options: ['light', 'dark'], run: (a) => (act.theme(a.startsWith('d') ? 'dark' : 'light'), print(a.startsWith('d') ? 'Lights off.' : 'Lights on.')) },
    sound: { help: 'turn sound on or off', options: ['on', 'off'], run: (a) => (act.sound(a !== 'off'), print(a === 'off' ? 'Quiet again.' : 'Sound on.')) },
    view: { help: 'plain or moving page', options: ['plain', 'moving'], run: (a) => act.view(a === 'plain' ? 'plain' : 'slide') },
    sudo: { help: '', run: () => print('Nice try. Role-based access is one of the things I build.', 'bad') },
    clear: { help: 'empty this window', run: () => log.replaceChildren() },
    exit: { help: 'close', run: leave },
  };

  async function run(line: string) {
    const text = line.trim();
    if (!text) return;
    history.unshift(text);
    back = 0;
    print(`> ${text}`, 'you');
    const [name, ...rest] = text.split(/\s+/);
    const c = COMMANDS[name.toLowerCase()];
    act.play(c ? 'tick' : 'bad');
    if (c) await c.run(rest.join(' '));
    else {
      const region = ids.find((i) => i === name.toLowerCase());
      if (region) return void COMMANDS.open.run(region);
      print(`I don’t know “${name}”. Type help to see what I do know.`, 'bad');
    }
  }

  box.querySelector('form')!.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = input.value;
    input.value = '';
    void run(v);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      back = Math.min(history.length, Math.max(0, back + (e.key === 'ArrowUp' ? 1 : -1)));
      input.value = back ? history[back - 1] : '';
    } else if (e.key === 'Tab' && input.value && !e.shiftKey) {
      const [name, ...rest] = input.value.split(' ');
      const pool = rest.length ? (COMMANDS[name]?.options ?? []).map((o) => `${name} ${o}`) : Object.keys(COMMANDS);
      const hit = pool.find((p) => p.startsWith(input.value) && p !== input.value);
      if (!hit) return;
      e.preventDefault();
      input.value = hit;
    }
  });
  box.querySelector('.try')!.addEventListener('click', (e) => {
    const c = (e.target as HTMLElement).closest<HTMLElement>('[data-run]')?.dataset.run;
    if (c) void run(c);
  });
  box.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t === box || t.closest('[data-close]')) leave();
  });

  const open = () => {
    if (box.open) return leave();
    box.showModal();
    input.focus();
    act.play('soft');
    if (greeted) return;
    greeted = true;
    print('Type a command, or press Tab to complete one.');
  };
  document.querySelector('#console-open')!.addEventListener('click', open);
  addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      open();
    }
  });
}
