// A tiny property-based testing kit: seeded generators, a runner that
// reports the failing seed, and greedy shrinking of arrays and records.
// Kept dependency-free so the checks run with plain Node.

export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A generator is (random) => value. `shrink` (optional) lists simpler values.
const make = (generate, shrink = () => []) =>
  Object.assign(generate, { shrink });

export const gen = {
  constant: (value) => make(() => value),
  int: (min, max) =>
    make(
      (r) => min + Math.floor(r() * (max - min + 1)),
      (v) => (v === min ? [] : [min, Math.trunc((v + min) / 2)]),
    ),
  float: (min, max) => make((r) => min + r() * (max - min)),
  bool: () => make((r) => r() < 0.5),
  pick: (values) =>
    make(
      (r) => values[Math.floor(r() * values.length)],
      (v) => (v === values[0] ? [] : [values[0]]),
    ),
  oneOf: (...gens) => make((r) => gens[Math.floor(r() * gens.length)](r)),
  frequency: (...pairs) => {
    const total = pairs.reduce((sum, [weight]) => sum + weight, 0);
    return make((r) => {
      let roll = r() * total;
      for (const [weight, g] of pairs) if ((roll -= weight) < 0) return g(r);
      return pairs.at(-1)[1](r);
    });
  },
  string: (alphabet, min = 0, max = 12) =>
    make(
      (r) => {
        const length = min + Math.floor(r() * (max - min + 1));
        let out = "";
        for (let i = 0; i < length; i++)
          out += alphabet[Math.floor(r() * alphabet.length)];
        return out;
      },
      (v) =>
        v.length <= min
          ? []
          : [
              v.slice(0, min),
              v.slice(0, Math.max(min, v.length >> 1)),
              v.slice(1),
            ],
    ),
  array: (g, min = 0, max = 20) =>
    make(
      (r) => {
        const length = min + Math.floor(r() * (max - min + 1));
        return Array.from({ length }, () => g(r));
      },
      (v) => {
        const out = [];
        if (v.length > min) {
          out.push(v.slice(0, Math.max(min, v.length >> 1)));
          if (v.length - (v.length >> 1) >= min)
            out.push(v.slice(v.length >> 1));
          if (v.length - 2 >= min)
            for (let i = 0; i + 1 < v.length; i++)
              out.push([...v.slice(0, i), ...v.slice(i + 2)]);
          for (let i = 0; i < v.length; i++)
            out.push([...v.slice(0, i), ...v.slice(i + 1)]);
        }
        if (g.shrink)
          v.forEach((item, i) => {
            for (const smaller of g.shrink(item))
              out.push([...v.slice(0, i), smaller, ...v.slice(i + 1)]);
          });
        return out;
      },
    ),
  record: (shape) =>
    make(
      (r) =>
        Object.fromEntries(Object.entries(shape).map(([k, g]) => [k, g(r)])),
      (v) =>
        Object.entries(shape).flatMap(([k, g]) =>
          (g.shrink?.(v[k]) || []).map((smaller) => ({ ...v, [k]: smaller })),
        ),
    ),
  map: (g, fn) => make((r) => fn(g(r))),
};

const BASE_SEED = Number(process.env.SEED ?? Date.now() % 1e9);
export const results = [];

async function fails(fn, value) {
  try {
    await fn(structuredClone(value));
    return null;
  } catch (err) {
    return err;
  }
}

/** Runs fn against `runs` generated values; shrinks and reports a failure. */
export async function property(name, g, fn, { runs = 200 } = {}) {
  for (let i = 0; i < runs; i++) {
    const seed = BASE_SEED + i;
    const value = g(rng(seed));
    let err = await fails(fn, value);
    if (!err) continue;
    let smallest = value;
    for (let budget = 500, progress = true; progress && budget > 0; ) {
      progress = false;
      for (const candidate of g.shrink?.(smallest) || []) {
        if (--budget <= 0) break;
        const candidateErr = await fails(fn, candidate);
        if (candidateErr) {
          smallest = candidate;
          err = candidateErr;
          progress = true;
          break;
        }
      }
    }
    results.push({ name, ok: false });
    const error = new Error(
      `Property failed: ${name}\n  seed: SEED=${BASE_SEED} (run ${i})\n` +
        `  counterexample: ${JSON.stringify(smallest)}\n  ${err.message}`,
    );
    error.cause = err;
    throw error;
  }
  results.push({ name, ok: true, runs });
}

export { BASE_SEED };
