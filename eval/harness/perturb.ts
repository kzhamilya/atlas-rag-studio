/**
 * "Noisy on-call query" operational condition.
 *
 * Engineers typing into a copilot mid-incident write lower-case, unpunctuated, abbreviated
 * text with typos, while identifiers (error codes, alert names, flags) are usually pasted
 * from the alert and therefore intact. This perturbation reproduces that deterministically
 * (seeded) so the same noisy benchmark can be re-generated on any machine.
 */

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ABBREVIATIONS: Record<string, string> = {
  kubernetes: 'k8s',
  production: 'prod',
  database: 'db',
  databases: 'dbs',
  configuration: 'config',
  messages: 'msgs',
  connections: 'conns',
  connection: 'conn',
  service: 'svc',
  services: 'svcs',
  certificate: 'cert',
  certificates: 'certs',
  environment: 'env',
  minutes: 'mins',
  seconds: 'secs',
  authentication: 'auth',
  application: 'app',
  postgres: 'pg',
  postgresql: 'pg',
  incident: 'inc',
  requests: 'reqs',
  because: 'bc',
  without: 'w/o',
  replicas: 'repl',
  replica: 'repl',
  deployment: 'deploy',
  maximum: 'max',
  threshold: 'thresh',
  partitions: 'parts',
  elasticsearch: 'es',
  terraform: 'tf',
};

/** Tokens that look like identifiers are kept verbatim (they are usually copy-pasted). */
function isIdentifierLike(token: string): boolean {
  return /\d/.test(token) || /[-_./:=#@`]/.test(token) || /^[A-Z]{2,}[a-z]?$/.test(token) || /[a-z][A-Z]/.test(token);
}

function typo(word: string, rnd: () => number): string {
  if (word.length < 4) return word;
  const i = 1 + Math.floor(rnd() * (word.length - 2));
  if (rnd() < 0.5) {
    // swap adjacent characters
    return word.slice(0, i) + word[i + 1] + word[i] + word.slice(i + 2);
  }
  // drop one character
  return word.slice(0, i) + word.slice(i + 1);
}

export function perturbQuery(query: string, seed: number, rate = 0.25): string {
  const rnd = mulberry32(seed);
  const tokens = query.split(/\s+/).filter(Boolean);
  const out = tokens.map((raw) => {
    if (isIdentifierLike(raw)) return raw;
    const m = /^([^A-Za-z]*)([A-Za-z']+)([^A-Za-z]*)$/.exec(raw);
    if (!m) return raw.toLowerCase();
    const [, pre, word, post] = m;
    let w = word.toLowerCase();
    const abbr = ABBREVIATIONS[w];
    if (abbr && rnd() < 0.7) {
      w = abbr;
    } else if (rnd() < rate) {
      w = typo(w, rnd);
    }
    // casual typing drops most punctuation
    const cleanPost = post.replace(/[?.!,;:]+/g, '');
    return `${pre.replace(/['"(]/g, '')}${w}${cleanPost}`;
  });
  return out.join(' ').replace(/\s+/g, ' ').trim();
}

/** Stable per-case seed derived from the case id and a run-level seed. */
export function caseSeed(caseId: string, runSeed: number): number {
  let h = 2166136261 ^ runSeed;
  for (let i = 0; i < caseId.length; i++) {
    h ^= caseId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
