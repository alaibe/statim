const WORD = /[\p{L}\p{N}]/u;
const WORDISH = /[\p{L}\p{N}\p{M}]/u;
const LOWER = /\p{Ll}/u;
const UPPER = /\p{Lu}/u;
const MARKS = /\p{M}/gu;

const MATCH = 16;
const PREFIX = 10;
const WORD_START = 8;
const CAMEL = 6;
const CONSECUTIVE = 6;
const GAP_START = 3;
const GAP_EXTEND = 1;

export type Span = [start: number, end: number];

export interface Hit<T> {
  item: T;
  /** The matched parts of the label, in order. */
  spans: Span[];
}

interface Slot {
  key: string;
  start: number;
  end: number;
  bonus: number;
}

const fold = (char: string) =>
  char < "\u0080" ? char.toLowerCase() : char.normalize("NFD").replace(MARKS, "").toLowerCase();

const keysOf = (text: string) => [...text].map(fold).filter((key) => WORD.test(key));

function slotsOf(label: string): Slot[] {
  const slots: Slot[] = [];
  let index = 0;
  let previous = "";
  for (const char of label) {
    const key = fold(char);
    if (WORD.test(key)) {
      let bonus = 0;
      if (!slots.length) bonus = PREFIX;
      else if (!WORDISH.test(previous)) bonus = WORD_START;
      else if (LOWER.test(previous) && UPPER.test(char)) bonus = CAMEL;
      slots.push({ key, start: index, end: index + char.length, bonus });
    }
    previous = char;
    index += char.length;
  }
  return slots;
}

function isSubsequence(slots: readonly Slot[], needle: readonly string[]): boolean {
  let i = 0;
  for (const slot of slots) if (i < needle.length && slot.key === needle[i]) i++;
  return i === needle.length;
}

/** The best-scoring way to pick `needle`'s letters from `slots` in order, favouring word starts and runs. */
function matchTerm(slots: readonly Slot[], needle: readonly string[]): { score: number; picks: number[] } | null {
  if (!isSubsequence(slots, needle)) return null;
  const scores: number[][] = [];
  const from: number[][] = [];
  for (let i = 0; i < needle.length; i++) {
    const row = new Array<number>(slots.length).fill(-Infinity);
    const back = new Array<number>(slots.length).fill(-1);
    let carry = -Infinity;
    let carryFrom = -1;
    for (let j = 0; j < slots.length; j++) {
      if (i > 0 && j >= 2) {
        carry -= GAP_EXTEND;
        const opened = scores[i - 1][j - 2] - GAP_START;
        if (opened >= carry) {
          carry = opened;
          carryFrom = j - 2;
        }
      }
      if (slots[j].key !== needle[i]) continue;
      const own = MATCH + slots[j].bonus;
      if (i === 0) {
        row[j] = own;
        continue;
      }
      const adjacent = j > 0 ? scores[i - 1][j - 1] + CONSECUTIVE : -Infinity;
      if (adjacent >= carry) {
        row[j] = own + adjacent;
        back[j] = j - 1;
      } else {
        row[j] = own + carry;
        back[j] = carryFrom;
      }
    }
    scores.push(row);
    from.push(back);
  }
  const last = scores[needle.length - 1];
  const score = Math.max(...last);
  const picks = [last.indexOf(score)];
  for (let i = needle.length - 1; i > 0; i--) picks.unshift(from[i][picks[0]]);
  return { score, picks };
}

function matchAll(slots: readonly Slot[], terms: readonly string[][]): { score: number; spans: Span[] } | null {
  let score = 0;
  const picked = new Set<number>();
  for (const needle of terms) {
    const match = matchTerm(slots, needle);
    if (!match) return null;
    score += match.score;
    for (const pick of match.picks) picked.add(pick);
  }
  const spans: Span[] = [];
  let run = -2;
  for (const pick of [...picked].sort((a, b) => a - b)) {
    if (pick === run + 1) spans[spans.length - 1][1] = slots[pick].end;
    else spans.push([slots[pick].start, slots[pick].end]);
    run = pick;
  }
  return { score, spans };
}

/** The fewest wrong, missing, extra or swapped letters between `want` and any part of `have`. */
function typos(want: readonly string[], have: readonly string[]): number {
  const rows: number[][] = [new Array<number>(have.length + 1).fill(0)];
  for (let i = 1; i <= want.length; i++) {
    const row = [i];
    for (let j = 1; j <= have.length; j++) {
      let best = Math.min(
        rows[i - 1][j] + 1,
        row[j - 1] + 1,
        rows[i - 1][j - 1] + (want[i - 1] === have[j - 1] ? 0 : 1),
      );
      if (i > 1 && j > 1 && want[i - 1] === have[j - 2] && want[i - 2] === have[j - 1]) {
        best = Math.min(best, rows[i - 2][j - 2] + 1);
      }
      row.push(best);
    }
    rows.push(row);
  }
  return Math.min(...rows[want.length]);
}

/** Items whose label has the letters of each `query` word in order, best first. With none, the nearest one, as `near`. */
export function search<T>(
  items: readonly T[],
  labelOf: (item: T) => string,
  query: string,
): { hits: Hit<T>[]; near: boolean } {
  const terms = query
    .split(/\s+/)
    .map(keysOf)
    .filter((needle) => needle.length > 0);
  if (!terms.length) return { hits: [], near: false };
  const labelled = items.map((item) => ({ item, slots: slotsOf(labelOf(item)) }));
  const scored = labelled.flatMap(({ item, slots }) => {
    const match = matchAll(slots, terms);
    return match ? [{ item, ...match }] : [];
  });
  if (scored.length) {
    return { hits: scored.sort((a, b) => b.score - a.score).map(({ item, spans }) => ({ item, spans })), near: false };
  }
  const want = terms.flat();
  let nearest: Hit<T> | null = null;
  let fewest = Math.floor(want.length / 3) + 1; // one typo allowed for every three letters
  for (const { item, slots } of labelled) {
    const count = typos(
      want,
      slots.map((slot) => slot.key),
    );
    if (count < fewest) {
      nearest = { item, spans: [] };
      fewest = count;
    }
  }
  return nearest ? { hits: [nearest], near: true } : { hits: [], near: false };
}
