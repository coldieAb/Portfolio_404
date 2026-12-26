// Retrieval, the first half of RAG: rank passages by how well they match a question
// (BM25 with the title weighted higher), and refuse when nothing matches well enough.
import corpus from '../../data/constitution.json' with { type: 'json' };

export interface Article {
  id: string;
  title: string;
  part: string;
  text: string;
  source: string;
  excerpt?: boolean;
}
export interface Answer {
  /** Best first. Empty when the question is refused. */
  top: Article[];
  /** One score per article, 0..1 against the best. */
  scores: Float32Array;
  /** Words in the passage that made it match. */
  matched: string[];
  /** Index of the paragraph that answers best. */
  passage: number;
}

export const articles = corpus as Article[];

const STOP = new Set(
  'a about above after again all also am an and any are as at be because been before being below best between both but by can cannot could did do does doing done down during each for from get give gets go had has have having he her here hers him his how i if im in into is it its ive just know law laws legal let lets like make many may me mean might more most much must my need new no nor not now of off ok on once one only or other our out over own please rule rules said same say says shall she should so some such tell than that the their them then there these they thing things this those through to too under until up us use very want was way government live take keep allowed banned illegal everyone everybody anyone someone anywhere old long hold see start happens good tell person people we were what whats when where which while who whom why will with without would yes you your india indian constitution article'.split(' '),
);

/** Everyday words and the words the text uses for the same idea. */
const SAME: Record<string, string> = {
  police: 'arrest custody detain magistrate',
  jail: 'custody detain arrest',
  prison: 'custody detain convict',
  arrested: 'custody informed ground',
  told: 'informed',
  lawyer: 'legal practitioner aid',
  afford: 'economic free aid',
  school: 'education educational',
  college: 'educational institution education',
  teach: 'education instruction',
  kid: 'child children',
  child: 'children',
  children: 'child',
  baby: 'child childhood',
  job: 'employment office appointment',
  work: 'employment labour occupation',
  hire: 'employment appointment',
  slave: 'forced labour traffic begar',
  slavery: 'forced labour traffic begar',
  trafficking: 'traffic',
  gender: 'sex',
  woman: 'women sex',
  women: 'sex',
  female: 'women sex',
  temple: 'religious worship religion',
  church: 'religious worship religion',
  mosque: 'religious worship religion',
  god: 'religion worship',
  pray: 'worship religion',
  faith: 'religion conscience',
  convert: 'propagate religion conscience',
  protest: 'assemble peaceably',
  protesting: 'assemble peaceably',
  speak: 'speech expression',
  opinion: 'speech expression',
  press: 'speech expression',
  internet: 'speech expression',
  union: 'association',
  move: 'freely throughout territory reside',
  live: 'reside settle territory',
  take: 'deprived',
  trial: 'procedure deprived liberty custody',
  newspaper: 'speech expression',
  practise: 'practice',
  violated: 'enforcement proceedings supreme court',
  privacy: 'personal liberty',
  vote: 'elections suffrage voter',
  voting: 'elections suffrage voter',
  election: 'elections suffrage',
  house: 'property',
  land: 'property',
  home: 'property',
  tax: 'taxation',
  court: 'supreme high courts writs proceedings',
  complain: 'proceedings supreme court enforcement',
  protect: 'enforcement protection',
  treat: 'discriminate',
  treated: 'discriminate',
  differently: 'discriminate',
  unfair: 'discriminate equality',
  equal: 'equality',
  same: 'equality',
  pollution: 'environment',
  forest: 'forests environment',
  tree: 'forests environment',
  animal: 'wild life',
  hospital: 'public health',
  health: 'nutrition',
  medicine: 'public health',
  alcohol: 'intoxicating drinks',
  drugs: 'intoxicating drugs',
  food: 'nutrition',
  village: 'panchayats',
  marriage: 'civil code',
  judge: 'judiciary',
  twice: 'once',
  factory: 'factories hazardous',
  knighthood: 'title',
  award: 'title distinction',
  flag: 'national',
  anthem: 'national',
  language: 'script culture',
  minority: 'minorities',
  caste: 'untouchability',
  writ: 'writs habeas corpus',
  duties: 'fundamental citizen',
  lawyers: 'legal practitioner aid',
};

export function stem(w: string) {
  if (w.length < 4) return w;
  let s = w
    .replace(/(ization|isation)$/, 'ize')
    .replace(/ies$/, 'y')
    .replace(/(ss|sh|ch|x)es$/, '$1')
    .replace(/([^su])s$/, '$1')
    .replace(/(ment|ness)$/, '');
  if (s.length > 5) s = s.replace(/(ing|edly|ed|ation|ally|al|ion|or|er|ory|ive|ity|ly)$/, '');
  return s.replace(/(.)\1$/, '$1').replace(/e$/, '');
}

const words = (s: string) => s.toLowerCase().replace(/[’']s\b/g, '').match(/[a-z]+/g) ?? [];
const terms = (s: string) => words(s).filter((w) => !STOP.has(w) && w.length > 2).map(stem);

const K1 = 1.4;
const B = 0.6;
const TITLE = 2.6;

const docs = articles.map((a) => {
  const tf = new Map<string, number>();
  const body = terms(a.text);
  for (const t of body) tf.set(t, (tf.get(t) ?? 0) + 1);
  for (const t of terms(a.title)) tf.set(t, (tf.get(t) ?? 0) + TITLE);
  return { tf, len: body.length };
});
const avg = docs.reduce((s, d) => s + d.len, 0) / docs.length;
const df = new Map<string, number>();
for (const d of docs) for (const t of d.tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
const idf = (t: string) => Math.log(1 + (docs.length - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5));

function expand(question: string) {
  const q = new Map<string, number>();
  const groups: string[][] = [];
  for (const w of words(question)) {
    if (STOP.has(w) && !SAME[w]) continue;
    if (w.length < 3) continue;
    const own = STOP.has(w) ? [] : [stem(w)];
    const like = [...new Set([...(SAME[w]?.split(' ') ?? []), ...(SAME[w.replace(/s$/, '')]?.split(' ') ?? [])].map(stem))];
    // "Right" is in half of the titles, so it says little about which one
    for (const t of own) q.set(t, Math.max(q.get(t) ?? 0, w === 'right' ? 0.35 : 1));
    for (const t of like) q.set(t, Math.max(q.get(t) ?? 0, 0.62));
    if (w !== 'right') groups.push([...own, ...like]);
  }
  return { q, groups };
}

function bm25(tf: Map<string, number>, len: number, q: Map<string, number>) {
  let s = 0;
  for (const [t, w] of q) {
    const f = tf.get(t);
    if (f) s += (w * idf(t) * f * (K1 + 1)) / (f + K1 * (1 - B + (B * len) / avg));
  }
  return s;
}

/** Set by the tests to see why a question was refused. */
export let last = { best: 0, share: 0 };

export function ask(question: string): Answer {
  const { q, groups } = expand(question);
  const raw = docs.map((d) => bm25(d.tf, d.len, q));
  const order = raw.map((s, i) => [s, i] as const).sort((a, b) => b[0] - a[0]);
  const [best, first] = order[0];
  const scores = new Float32Array(raw.map((s) => (best > 0 ? s / best : 0)));
  // How much of the question does the best article speak to at all?
  const covered = groups.filter((g) => g.some((t) => docs[first].tf.has(t))).length;
  const share = groups.length ? covered / groups.length : 0;
  // Half-covered questions need a strong match, or "speed limit" would find a limit on something else
  last = { best, share };
  const enough = share > 0.5 ? best > 2.1 : share >= 0.4 && best > 5.8;
  if (!enough) return { top: [], scores: new Float32Array(articles.length), matched: [], passage: -1 };

  const paras = articles[first].text.split('\n');
  let passage = 0;
  let top = -1;
  paras.forEach((p, i) => {
    const tf = new Map<string, number>();
    const list = terms(p);
    for (const t of list) tf.set(t, (tf.get(t) ?? 0) + 1);
    const s = bm25(tf, Math.max(12, list.length), q);
    if (s > top) [top, passage] = [s, i];
  });
  const matched = [...new Set(words(articles[first].title + ' ' + articles[first].text).filter((w) => !STOP.has(w) && q.has(stem(w))))];
  return { top: order.slice(0, 3).filter(([s]) => s > best * 0.25).map(([, i]) => articles[i]), scores, matched, passage };
}
