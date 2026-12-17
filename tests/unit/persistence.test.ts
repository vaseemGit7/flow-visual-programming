import { describe, expect, it } from 'vitest';
import {
  MAX_PROJECT_BYTES,
  memoryStorage,
  parseProject,
  PROJECT_FORMAT,
  ProjectStore,
  serializeProject,
  validateGraph,
  type Graph,
  type Migration,
} from '../../src/core';
import { GraphBuilder, countingLoop, snapshot, unwrap } from './helpers';

const SAVED_AT = '2026-03-04T05:06:07.000Z';

function sample(): Graph {
  const b = new GraphBuilder('Sample "project"');
  b.variable('i', 'number', 0).variable('label', 'string', 'n=').variable('on', 'boolean', true);
  const e = b.entry();
  const br = b.branch(b.compare('lt', b.get('i'), b.num(3)));
  const p = b.print(b.get('label'));
  const s = b.set('i', b.arith('add', b.get('i'), b.num(1.5)));
  b.exec(e, br);
  b.exec(br, p, 'true');
  b.chain(p, s);
  b.exec(s, br);
  return b.graph;
}

/** A minimal valid raw project object (as parsed JSON). */
function rawProject(): any {
  return JSON.parse(serializeProject(sample(), SAVED_AT));
}

function rejects(text: string, ...patterns: RegExp[]): string[] {
  let r: ReturnType<typeof parseProject> | undefined;
  expect(() => (r = parseProject(text))).not.toThrow();
  expect(r!.ok).toBe(false);
  if (r!.ok) return [];
  expect(Array.isArray(r!.error)).toBe(true);
  expect(r!.error.length).toBeGreaterThan(0);
  for (const m of r!.error) {
    expect(typeof m).toBe('string');
    expect(m.length).toBeGreaterThan(0);
  }
  for (const p of patterns) expect(r!.error.join('\n')).toMatch(p);
  return r!.error;
}

const withRaw = (mut: (raw: any) => void) => {
  const raw = rawProject();
  mut(raw);
  return JSON.stringify(raw);
};

describe('serializeProject / parseProject round trip', () => {
  it('round-trips to a deep-equal graph and envelope', () => {
    const g = sample();
    const r = unwrap(parseProject(serializeProject(g, SAVED_AT)));
    expect(r.format).toBe(PROJECT_FORMAT);
    expect(r.schemaVersion).toBe(1);
    expect(r.savedAt).toBe(SAVED_AT);
    expect(r.graph).toEqual(g);
  });

  it('round-trips without savedAt', () => {
    const g = countingLoop(2);
    const text = serializeProject(g);
    const r = unwrap(parseProject(text));
    expect(r.graph).toEqual(g);
    expect(r.savedAt).toBeUndefined();
    expect(JSON.parse(text)).toMatchObject({ format: 'flow-project', schemaVersion: 1 });
  });

  it('round-trips metadata.description and an empty graph', () => {
    const g: Graph = { ...sample(), metadata: { name: 'x', description: 'multi\nline ✓' } };
    expect(unwrap(parseProject(serializeProject(g))).graph).toEqual(g);
    const empty: Graph = { schemaVersion: 1, metadata: { name: '' }, nodes: [], edges: [], variables: [] };
    expect(unwrap(parseProject(serializeProject(empty))).graph).toEqual(empty);
  });

  it('serialize → parse → serialize is a fixed point', () => {
    const t1 = serializeProject(sample(), SAVED_AT);
    const t2 = serializeProject(unwrap(parseProject(t1)).graph, SAVED_AT);
    expect(t2).toBe(t1);
  });

  it('serialization is stable: same graph gives identical text', () => {
    expect(serializeProject(sample(), SAVED_AT)).toBe(serializeProject(sample(), SAVED_AT));
  });

  it('serialization is independent of object key insertion order', () => {
    const g = sample();
    const reordered: Graph = {
      variables: g.variables.map((v) => ({ initial: v.initial, type: v.type, name: v.name })),
      edges: g.edges.map((e) => ({
        to: { port: e.to.port, node: e.to.node },
        from: { port: e.from.port, node: e.from.node },
        kind: e.kind,
        id: e.id,
      })),
      nodes: g.nodes.map((n) => ({
        config: Object.fromEntries(Object.entries(n.config).reverse()),
        position: { y: n.position.y, x: n.position.x },
        type: n.type,
        id: n.id,
      })),
      metadata: { name: g.metadata.name },
      schemaVersion: g.schemaVersion,
    };
    expect(serializeProject(reordered, SAVED_AT)).toBe(serializeProject(g, SAVED_AT));
  });

  it('serialization does not mutate the graph', () => {
    const g = sample();
    const before = snapshot(g);
    serializeProject(g, SAVED_AT);
    expect(g).toEqual(before);
  });
});

describe('parseProject — malformed input is rejected with messages', () => {
  it('invalid JSON', () => {
    rejects('{');
    rejects('');
    rejects('not json at all');
  });

  it.each(['[]', '42', '"str"', 'null', 'true'])('non-object top level %s', (t) => {
    rejects(t);
  });

  it('wrong or missing format', () => {
    rejects(withRaw((r) => (r.format = 'other-format')));
    rejects(withRaw((r) => delete r.format));
    rejects(withRaw((r) => (r.format = 1)));
  });

  it('missing schemaVersion', () => {
    rejects(withRaw((r) => delete r.schemaVersion));
  });

  it.each([['"1"'], [null], [0], [-1], [1.5], [true]])('invalid schemaVersion %j', (v) => {
    rejects(withRaw((r) => (r.schemaVersion = v)));
  });

  it('future schemaVersion is rejected with a message naming the version and asking to upgrade', () => {
    // spec §6.3: message must tell the user to upgrade (e.g. 'upgrade' / 'newer FLOW release')
    rejects(withRaw((r) => (r.schemaVersion = 7)), /7/, /upgrade|newer/i);
  });

  it('missing graph', () => {
    rejects(withRaw((r) => delete r.graph));
    rejects(withRaw((r) => (r.graph = 'graph')));
    rejects(withRaw((r) => (r.graph = [])));
  });

  it.each<[string, (r: any) => void]>([
    ['nodes not an array', (r) => (r.graph.nodes = {})],
    ['edges not an array', (r) => (r.graph.edges = 'x')],
    ['variables not an array', (r) => (r.graph.variables = null)],
    ['metadata missing', (r) => delete r.graph.metadata],
    ['metadata.name not a string', (r) => (r.graph.metadata.name = 5)],
    ['metadata.description not a string', (r) => (r.graph.metadata.description = 5)],
    ['node id not a string', (r) => (r.graph.nodes[0].id = 1)],
    ['node type not a string', (r) => (r.graph.nodes[0].type = null)],
    ['node position missing', (r) => delete r.graph.nodes[0].position],
    ['node position.x a string', (r) => (r.graph.nodes[0].position.x = '1')],
    ['node config not an object', (r) => (r.graph.nodes[0].config = 'cfg')],
    ['node is null', (r) => (r.graph.nodes[0] = null)],
    ['edge id not a string', (r) => (r.graph.edges[0].id = 3)],
    ['edge from missing', (r) => delete r.graph.edges[0].from],
    ['edge to.port not a string', (r) => (r.graph.edges[0].to.port = 0)],
    ['variable name not a string', (r) => (r.graph.variables[0].name = 0)],
    ['variable initial is an object', (r) => (r.graph.variables[0].initial = {})],
    ['graph.schemaVersion not a number', (r) => (r.graph.schemaVersion = 'one')],
  ])('wrong field type: %s', (_name, mut) => {
    rejects(withRaw(mut));
  });

  it('non-finite numbers (1e999 in JSON) are rejected', () => {
    const SENTINEL = 987654321;
    const inf = (mut: (r: any) => void) => {
      const text = withRaw(mut);
      expect(text).toContain(String(SENTINEL));
      return text.replace(String(SENTINEL), '1e999');
    };
    rejects(inf((r) => (r.graph.nodes[0].position.x = SENTINEL)));
    rejects(inf((r) => (r.graph.nodes.find((n: any) => n.type === 'value.number').config.value = SENTINEL)));
    rejects(inf((r) => (r.graph.variables[0].initial = SENTINEL)));
    rejects(inf((r) => (r.graph.nodes[0].position.y = -SENTINEL)));
  });

  it('duplicate node ids', () => {
    rejects(withRaw((r) => (r.graph.nodes[1].id = r.graph.nodes[0].id)));
  });

  it('duplicate edge ids', () => {
    rejects(withRaw((r) => (r.graph.edges[1].id = r.graph.edges[0].id)));
  });

  it('edges referencing missing nodes', () => {
    rejects(withRaw((r) => (r.graph.edges[0].to.node = 'ghost')));
    rejects(withRaw((r) => (r.graph.edges[0].from.node = 'ghost')));
  });

  it.each<[string, unknown]>([
    ['object', { a: 1 }],
    ['array', [1, 2]],
    ['null', null],
  ])('non-primitive config value (%s)', (_n, v) => {
    rejects(withRaw((r) => (r.graph.nodes[0].config = { ...r.graph.nodes[0].config, extra: v })));
  });

  it('oversized input', () => {
    const big = withRaw((r) => (r.graph.metadata.description = 'x'.repeat(MAX_PROJECT_BYTES + 10)));
    expect(big.length).toBeGreaterThan(MAX_PROJECT_BYTES);
    rejects(big);
    expect(MAX_PROJECT_BYTES).toBe(5 * 1024 * 1024);
  });

  it('non-string input does not throw', () => {
    expect(() => parseProject(undefined as unknown as string)).not.toThrow();
    expect(parseProject(undefined as unknown as string).ok).toBe(false);
  });
});

describe('parseProject — semantic problems load but fail validation', () => {
  it('unknown node type', () => {
    const text = withRaw((r) => (r.graph.nodes[0].type = 'alien.node'));
    const g = unwrap(parseProject(text)).graph;
    const v = validateGraph(g);
    expect(v.valid).toBe(false);
    expect(v.diagnostics.map((d) => d.code)).toContain('UNKNOWN_NODE_TYPE');
  });

  it('unknown port and type mismatch', () => {
    const t1 = withRaw((r) => (r.graph.edges[0].to.port = 'bogus'));
    expect(validateGraph(unwrap(parseProject(t1)).graph).diagnostics.map((d) => d.code)).toContain('UNKNOWN_PORT');
    const t2 = withRaw((r) => (r.graph.variables[0] = { name: 'i', type: 'string', initial: '' }));
    const v2 = validateGraph(unwrap(parseProject(t2)).graph);
    expect(v2.valid).toBe(false);
    expect(v2.diagnostics.map((d) => d.code)).toContain('TYPE_MISMATCH');
  });

  it('missing entry and unknown variable reference', () => {
    const t = withRaw((r) => {
      const entry = r.graph.nodes.find((n: any) => n.type === 'flow.entry');
      entry.type = 'io.print';
    });
    expect(validateGraph(unwrap(parseProject(t)).graph).diagnostics.map((d) => d.code)).toContain('NO_ENTRY');
  });
});

describe('migrations', () => {
  const v1ToV2: Migration = (g: any) => ({
    ...g,
    schemaVersion: 2,
    metadata: { ...g.metadata, name: `${g.metadata.name} (v2)` },
  });

  it('applies v1 → v2 when the current version is 2', () => {
    const text = serializeProject(sample(), SAVED_AT);
    const r = unwrap(parseProject(text, { 1: v1ToV2 }, 2));
    expect(r.graph.schemaVersion).toBe(2);
    expect(r.graph.metadata.name).toBe('Sample "project" (v2)');
    expect(r.graph.nodes).toEqual(sample().nodes);
    expect(r.graph.edges).toEqual(sample().edges);
  });

  it('applies migrations one version at a time in order', () => {
    const calls: number[] = [];
    const step =
      (from: number): Migration =>
      (g: any) => {
        calls.push(from);
        return { ...g, schemaVersion: from + 1, metadata: { ...g.metadata, name: `${g.metadata.name}>${from + 1}` } };
      };
    const r = unwrap(parseProject(serializeProject(createNamed('m')), { 2: step(2), 1: step(1), 3: step(3) }, 4));
    expect(calls).toEqual([1, 2, 3]);
    expect(r.graph.metadata.name).toBe('m>2>3>4');
    expect(r.graph.schemaVersion).toBe(4);
  });

  it('a file already at the current version is not migrated', () => {
    let called = false;
    const text = withRaw((r) => {
      r.schemaVersion = 2;
      r.graph.schemaVersion = 2;
    });
    const r = unwrap(parseProject(text, { 1: (g) => ((called = true), g) }, 2));
    expect(called).toBe(false);
    expect(r.graph.schemaVersion).toBe(2);
  });

  it('a missing migration step is an error', () => {
    const text = serializeProject(sample());
    let r: ReturnType<typeof parseProject> | undefined;
    expect(() => (r = parseProject(text, { 1: v1ToV2 }, 3))).not.toThrow();
    expect(r!.ok).toBe(false);
    expect(() => (r = parseProject(text, {}, 2))).not.toThrow();
    expect(r!.ok).toBe(false);
  });

  it('a throwing migration fails cleanly with a message', () => {
    const text = serializeProject(sample());
    let r: ReturnType<typeof parseProject> | undefined;
    expect(
      () =>
        (r = parseProject(
          text,
          {
            1: () => {
              throw new Error('kaboom');
            },
          },
          2,
        )),
    ).not.toThrow();
    expect(r!.ok).toBe(false);
    if (!r!.ok) {
      expect(r!.error.length).toBeGreaterThan(0);
      for (const m of r!.error) expect(typeof m).toBe('string');
    }
  });

  it('a migration producing a malformed graph is rejected by the shape check', () => {
    const text = serializeProject(sample());
    const r = parseProject(text, { 1: () => ({ nonsense: true }) }, 2);
    expect(r.ok).toBe(false);
  });

  it('with the default table, a version-1 file loads as-is', () => {
    const g = sample();
    expect(unwrap(parseProject(serializeProject(g))).graph).toEqual(g);
  });
});

function createNamed(name: string): Graph {
  return { schemaVersion: 1, metadata: { name }, nodes: [], edges: [], variables: [] };
}

describe('ProjectStore', () => {
  const NOW = new Date('2026-05-06T07:08:09.000Z');
  const make = () => {
    const storage = memoryStorage();
    return { storage, store: new ProjectStore(storage, () => NOW) };
  };

  it('starts empty', () => {
    expect(make().store.list()).toEqual([]);
  });

  it('save / list / load / remove', () => {
    const { store } = make();
    const g = sample();
    expect(store.save('alpha', g).ok).toBe(true);
    expect(store.save('beta', countingLoop(2)).ok).toBe(true);
    const listed = store.list();
    expect(listed).toHaveLength(2);
    expect(listed).toEqual(
      expect.arrayContaining([
        { name: 'alpha', savedAt: NOW.toISOString() },
        { name: 'beta', savedAt: NOW.toISOString() },
      ]),
    );
    expect(unwrap(store.load('alpha'))).toEqual(g);
    expect(unwrap(store.load('beta'))).toEqual(countingLoop(2));
    store.remove('alpha');
    expect(store.list().map((p) => p.name)).toEqual(['beta']);
    expect(store.load('alpha').ok).toBe(false);
  });

  it('list is deterministic', () => {
    const { store } = make();
    store.save('b', sample());
    store.save('a', sample());
    expect(store.list()).toEqual(store.list());
  });

  it('saving under an existing name overwrites', () => {
    const { store } = make();
    store.save('p', sample());
    store.save('p', countingLoop(1));
    expect(store.list()).toHaveLength(1);
    expect(unwrap(store.load('p'))).toEqual(countingLoop(1));
  });

  it('names are preserved exactly (spaces, unicode)', () => {
    const { store } = make();
    store.save('My Project ✓', sample());
    expect(store.list().map((p) => p.name)).toEqual(['My Project ✓']);
    expect(store.load('My Project ✓').ok).toBe(true);
  });

  it('empty name is rejected', () => {
    const { store } = make();
    expect(store.save('', sample()).ok).toBe(false);
    expect(store.list()).toEqual([]);
  });

  it('loading a name that was never saved is an error result', () => {
    const { store } = make();
    const r = store.load('nothing');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.length).toBeGreaterThan(0);
  });

  it('a corrupted stored entry yields a load error, not an exception', () => {
    const { storage, store } = make();
    store.save('victim', sample());
    const keys: string[] = [];
    for (let i = 0; ; i++) {
      const k = storage.key(i);
      if (k === null) break;
      keys.push(k);
    }
    const victimKeys = keys.filter((k) => (storage.getItem(k) ?? '').includes('flow-project'));
    expect(victimKeys.length).toBeGreaterThan(0);
    for (const k of victimKeys) storage.setItem(k, '{ this is not json');
    let r: ReturnType<ProjectStore['load']> | undefined;
    expect(() => (r = store.load('victim'))).not.toThrow();
    expect(r!.ok).toBe(false);
    if (!r!.ok) expect(r!.error.length).toBeGreaterThan(0);
    expect(() => store.list()).not.toThrow();
  });

  it('a stored entry with a structurally invalid graph yields a load error', () => {
    const { storage, store } = make();
    store.save('victim', sample());
    for (let i = 0; ; i++) {
      const k = storage.key(i);
      if (k === null) break;
      const v = storage.getItem(k) ?? '';
      if (v.includes('flow-project')) {
        const raw = JSON.parse(v);
        raw.graph.nodes = 'broken';
        storage.setItem(k, JSON.stringify(raw));
      }
    }
    expect(store.load('victim').ok).toBe(false);
  });

  it('memoryStorage behaves like a key-value store', () => {
    const s = memoryStorage();
    expect(s.getItem('a')).toBeNull();
    s.setItem('a', '1');
    expect(s.getItem('a')).toBe('1');
    expect(s.key(0)).toBe('a');
    expect(s.key(1)).toBeNull();
    s.removeItem('a');
    expect(s.getItem('a')).toBeNull();
    expect(s.key(0)).toBeNull();
  });
});
