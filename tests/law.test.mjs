// Law Genie's search: does it find the right article, and does it refuse when it should?
// node --experimental-strip-types --test tests/law.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
const { ask, articles } = await import('../src/demos/law/search.ts');

const FINDS = {
  'Can I be arrested without being told why?': ['22'],
  'Is school free for children?': ['21A'],
  'Can the state treat me differently because of my religion?': ['15'],
  'Can the government take my property?': ['300A'],
  'Who can I ask to protect my rights?': ['32', '226'],
  'How long can the police hold me before I see a magistrate?': ['22'],
  'Do I have a right to a lawyer?': ['22', '39A'],
  'I cannot afford a lawyer': ['39A'],
  'Am I allowed to protest?': ['19'],
  'Is there freedom of speech?': ['19'],
  'Can a child work in a factory?': ['24'],
  'Is slavery banned?': ['23'],
  'Who can vote in elections?': ['326'],
  'How old do I have to be to vote?': ['326'],
  'Is untouchability illegal?': ['17'],
  'Can I practise my religion?': ['25'],
  'Can minorities run their own schools?': ['30'],
  'What are my duties as a citizen?': ['51A'],
  'Does the state have to protect forests?': ['48A', '51A'],
  'Can I be punished twice for the same offence?': ['20'],
  'Is everyone equal before the law?': ['14'],
  'Can I be denied a government job because of my caste?': ['16'],
  'Is there one civil code for everyone?': ['44'],
  'Which court can issue writs?': ['226', '32'],
  'Can the state give me a title?': ['18'],
};
const REFUSES = ['What is the best pizza in Kollam?', 'Who won the cricket world cup?', 'How do I train a neural network?', 'What is the weather tomorrow?', 'hello', '', 'asdf qwer', 'How much does a flight to Delhi cost?', 'What is GST on laptops?'];

test('finds the right article', () => {
  const wrong = [];
  for (const [q, want] of Object.entries(FINDS)) {
    const got = ask(q).top[0]?.id;
    if (!want.includes(got)) wrong.push(`${q} -> ${got ?? 'refused'}, wanted ${want}`);
  }
  assert.deepEqual(wrong, []);
});
test('refuses when the corpus has no answer', () => {
  const answered = REFUSES.filter((q) => ask(q).top.length).map((q) => `${q} -> ${ask(q).top[0].id}`);
  assert.deepEqual(answered, []);
});
test('points at a real paragraph', () => {
  for (const q of Object.keys(FINDS)) {
    const a = ask(q);
    assert.ok(a.passage >= 0 && a.passage < a.top[0].text.split('\n').length);
    assert.equal(a.scores.length, articles.length);
  }
});
