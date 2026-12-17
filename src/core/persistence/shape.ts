/**
 * Structural (shape) validation of untrusted graph JSON. Guarantees that, if no
 * problems are returned, the value conforms to the Graph type: correct field
 * types, unique ids, edges referencing existing nodes, finite numbers.
 * Semantic checks (port existence, typing, cycles) belong to validateGraph.
 */
import { isValue } from '../runtime/values';

const MAX_PROBLEMS = 50;
const MAX_NODES = 10_000;
const MAX_EDGES = 50_000;

export function checkGraphShape(raw: unknown, expectedVersion: number): string[] {
  const problems: string[] = [];
  const add = (p: string) => {
    if (problems.length < MAX_PROBLEMS) problems.push(p);
  };
  if (!isObj(raw)) return ['graph: must be an object'];

  if (raw['schemaVersion'] !== expectedVersion) add(`graph.schemaVersion: expected ${expectedVersion}`);

  const meta = raw['metadata'];
  if (!isObj(meta)) add('graph.metadata: must be an object');
  else {
    if (typeof meta['name'] !== 'string') add('graph.metadata.name: must be a string');
    if (meta['description'] !== undefined && typeof meta['description'] !== 'string') {
      add('graph.metadata.description: must be a string');
    }
  }

  const vars = raw['variables'];
  if (!Array.isArray(vars)) add('graph.variables: must be an array');
  else {
    vars.forEach((v, i) => {
      const at = `graph.variables[${i}]`;
      if (!isObj(v)) return add(`${at}: must be an object`);
      if (typeof v['name'] !== 'string') add(`${at}.name: must be a string`);
      if (v['type'] !== 'number' && v['type'] !== 'string' && v['type'] !== 'boolean') {
        add(`${at}.type: must be "number", "string" or "boolean"`);
      }
      if (!isValue(v['initial'])) add(`${at}.initial: must be a finite number, string or boolean`);
    });
  }

  const nodeIds = new Set<string>();
  const nodes = raw['nodes'];
  if (!Array.isArray(nodes)) add('graph.nodes: must be an array');
  else if (nodes.length > MAX_NODES) add(`graph.nodes: too many nodes (limit ${MAX_NODES})`);
  else {
    nodes.forEach((n, i) => {
      const at = `graph.nodes[${i}]`;
      if (!isObj(n)) return add(`${at}: must be an object`);
      if (typeof n['id'] !== 'string' || n['id'] === '') add(`${at}.id: must be a non-empty string`);
      else if (nodeIds.has(n['id'])) add(`${at}.id: duplicate id "${n['id']}"`);
      else nodeIds.add(n['id']);
      if (typeof n['type'] !== 'string' || n['type'] === '') add(`${at}.type: must be a non-empty string`);
      const pos = n['position'];
      if (!isObj(pos) || !isFiniteNum(pos['x']) || !isFiniteNum(pos['y'])) {
        add(`${at}.position: must be {x, y} with finite numbers`);
      }
      const cfg = n['config'];
      if (!isObj(cfg)) add(`${at}.config: must be an object`);
      else {
        for (const [k, v] of Object.entries(cfg)) {
          if (!isValue(v)) add(`${at}.config.${k}: must be a finite number, string or boolean`);
        }
      }
    });
  }

  const edges = raw['edges'];
  const edgeIds = new Set<string>();
  if (!Array.isArray(edges)) add('graph.edges: must be an array');
  else if (edges.length > MAX_EDGES) add(`graph.edges: too many edges (limit ${MAX_EDGES})`);
  else {
    edges.forEach((e, i) => {
      const at = `graph.edges[${i}]`;
      if (!isObj(e)) return add(`${at}: must be an object`);
      if (typeof e['id'] !== 'string' || e['id'] === '') add(`${at}.id: must be a non-empty string`);
      else if (edgeIds.has(e['id'])) add(`${at}.id: duplicate id "${e['id']}"`);
      else edgeIds.add(e['id']);
      if (e['kind'] !== 'exec' && e['kind'] !== 'data') add(`${at}.kind: must be "exec" or "data"`);
      for (const end of ['from', 'to'] as const) {
        const ref = e[end];
        if (!isObj(ref) || typeof ref['node'] !== 'string' || typeof ref['port'] !== 'string') {
          add(`${at}.${end}: must be {node, port} strings`);
        } else if (Array.isArray(nodes) && !nodeIds.has(ref['node'])) {
          add(`${at}.${end}.node: references missing node "${ref['node']}"`);
        }
      }
    });
  }
  return problems;
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}
