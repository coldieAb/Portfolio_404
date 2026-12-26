// The Law Genie miniature: type a question, watch every article being scored, read the winner.
import gsap from 'gsap';
import type { Demo, Tools } from '../../ui/demos';
import { articles, ask, type Answer, type Article } from './search';

export function mount(section: HTMLElement, tools: Tools): Demo {
  const { calm } = tools;
  const $ = <T extends HTMLElement>(s: string) => section.querySelector<T>(s)!;
  const form = $<HTMLFormElement>('[data-ask]');
  const input = $<HTMLInputElement>('#law-q');
  const page = $('[data-page]');
  const num = $('.num');
  const title = $('[data-title]');
  const part = $('[data-part]');
  const text = $('[data-text]');
  const why = $('[data-why]');
  const source = $<HTMLAnchorElement>('[data-source]');
  const spines = [...section.querySelectorAll<HTMLElement>('[data-spine]')];
  const bars = spines.map(() => ({ v: 0.06 }));

  let touched = false;
  let shown = false;
  let typing: gsap.core.Tween | null = null;

  function show(a: Article, hit = -1, matched: string[] = []) {
    page.dataset.state = 'answer';
    num.textContent = a.id;
    title.textContent = a.title;
    part.textContent = a.excerpt ? `${a.part} (excerpt)` : a.part;
    const words = matched.length ? new RegExp(`\\b(${matched.join('|')})\\b`, 'gi') : null;
    text.replaceChildren(
      ...a.text.split('\n').map((line, i) => {
        const p = document.createElement('p');
        if (i === hit) p.className = 'hit';
        let from = 0;
        if (words)
          for (const m of line.matchAll(words)) {
            const mark = document.createElement('mark');
            mark.textContent = m[0];
            p.append(line.slice(from, m.index), mark);
            from = m.index + m[0].length;
          }
        p.append(line.slice(from));
        return p;
      }),
    );
    source.href = a.source;
    source.hidden = false;
    const target = text.querySelector<HTMLElement>('.hit');
    text.scrollTop = target ? Math.max(0, target.offsetTop - text.offsetTop - 28) : 0;
    if (calm) return;
    gsap.from(num, { yPercent: 60, opacity: 0, duration: 0.6, ease: 'expo.out' });
    gsap.from([title, part, ...text.children, why], { y: 14, opacity: 0, duration: 0.6, ease: 'expo.out', stagger: 0.03, clearProps: 'transform,opacity' });
    gsap.fromTo(text.querySelectorAll('mark'), { '--m': '0%' }, { '--m': '100%', duration: 0.5, ease: 'power2.out', stagger: 0.05, delay: 0.35 });
  }

  function refuse(question: string) {
    page.dataset.state = 'refused';
    num.textContent = '?';
    title.textContent = 'I can’t answer that from these articles';
    part.textContent = `“${question}”`;
    const p = document.createElement('p');
    p.textContent = 'Nothing in the 29 articles matches the question well enough, and a guess would be worse than no answer.';
    text.replaceChildren(p);
    why.textContent = 'No match, so no answer.';
    source.hidden = true;
    if (!calm) gsap.from([num, title, part, p], { y: 14, opacity: 0, duration: 0.6, ease: 'expo.out', stagger: 0.04, clearProps: 'transform,opacity' });
  }

  function raise(scores: ArrayLike<number>, top: Article[]) {
    const best = new Set(top.map((a) => a.id));
    spines.forEach((s, i) => {
      s.toggleAttribute('data-top', best.has(articles[i].id));
      gsap.to(bars[i], {
        v: Math.max(0.06, scores[i]),
        duration: calm ? 0 : 0.9,
        delay: calm ? 0 : i * 0.012,
        ease: 'elastic.out(1, 0.7)',
        overwrite: true,
        onUpdate: () => s.style.setProperty('--s', bars[i].v.toFixed(3)),
      });
    });
  }

  function answer(question: string) {
    const q = question.trim();
    if (!q) return input.focus();
    const t0 = performance.now();
    let a: Answer = ask(q);
    // Clocks in browsers are coarse, so time a small batch and divide
    let runs = 1;
    while (performance.now() - t0 < 2 && runs < 200) (a = ask(q)), runs++;
    const ms = (performance.now() - t0) / runs;
    raise(a.scores, a.top);
    if (!a.top.length) {
      tools.play('bad');
      return refuse(q);
    }
    tools.play('good');
    why.textContent = `Matched on ${a.matched.slice(0, 4).join(', ')}. ${articles.length} articles ranked in ${ms < 0.1 ? 'under 0.1' : ms.toFixed(1)} ms.`;
    show(a.top[0], a.passage, a.matched);
  }

  /** Types a question in, as a person would, then asks it. */
  function type(q: string) {
    typing?.kill();
    if (calm) {
      input.value = q;
      return answer(q);
    }
    const s = { n: 0 };
    typing = gsap.to(s, {
      n: q.length,
      duration: Math.min(1.1, q.length * 0.022),
      ease: 'none',
      onUpdate: () => (input.value = q.slice(0, Math.round(s.n))),
      onComplete: () => answer(q),
    });
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    touched = true;
    typing?.kill();
    answer(input.value);
  });
  input.addEventListener('input', () => ((touched = true), typing?.kill()));
  form.addEventListener('click', (e) => {
    const q = (e.target as HTMLElement).closest<HTMLElement>('[data-q]')?.dataset.q;
    if (!q) return;
    touched = true;
    tools.play('tick');
    type(q);
  });
  spines.forEach((s, i) =>
    s.addEventListener('click', () => {
      touched = true;
      tools.play('tick');
      why.textContent = 'Opened from the shelf.';
      const scores = new Float32Array(articles.length);
      scores[i] = 1;
      raise(scores, [articles[i]]);
      show(articles[i]);
    }),
  );

  return {
    start() {
      if (shown) return;
      shown = true;
      setTimeout(() => !touched && type(section.querySelector<HTMLElement>('[data-q]')!.dataset.q!), calm ? 0 : 900);
    },
    stop() {},
  };
}
