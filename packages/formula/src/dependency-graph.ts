/**
 * DependencyGraph — tracks precedent/dependent edges between cells (keyed by
 * `"row,col"` strings) and supports the two operations the recalculation engine
 * needs: collecting the transitive set of cells affected by a change, and
 * topologically ordering a subset while flagging cells caught in a cycle.
 */

export class DependencyGraph {
  /** key → set of keys it directly references (its precedents). */
  private readonly precedents = new Map<string, Set<string>>();
  /** key → set of keys that directly reference it (its dependents). */
  private readonly dependents = new Map<string, Set<string>>();

  /** Replace the full precedent set of `key`, updating reverse edges. */
  setPrecedents(key: string, deps: Iterable<string>): void {
    // Remove stale reverse edges.
    const old = this.precedents.get(key);
    if (old !== undefined) {
      for (const dep of old) {
        this.dependents.get(dep)?.delete(key);
      }
    }
    const set = new Set(deps);
    // Self-loops are kept so that a self-referential formula (=A1+1 in A1) is
    // surfaced as a cycle by topoSort rather than silently evaluating.
    if (set.size === 0) {
      this.precedents.delete(key);
    } else {
      this.precedents.set(key, set);
      for (const dep of set) {
        let rev = this.dependents.get(dep);
        if (rev === undefined) {
          rev = new Set();
          this.dependents.set(dep, rev);
        }
        rev.add(key);
      }
    }
    // Prune only after reconnecting: a recalculation often retains the same
    // precedents and can reuse their reverse sets without changing key order.
    if (old !== undefined) {
      for (const dep of old) {
        if (this.dependents.get(dep)?.size === 0) this.dependents.delete(dep);
      }
    }
  }

  /** Remove outgoing references, keeping cells that still depend on `key`. */
  clear(key: string): void {
    if (this.precedents.has(key)) this.setPrecedents(key, []);
  }

  getPrecedents(key: string): ReadonlySet<string> {
    return this.precedents.get(key) ?? EMPTY;
  }

  getDependents(key: string): ReadonlySet<string> {
    return this.dependents.get(key) ?? EMPTY;
  }

  /** Seeds plus every cell transitively depending on them (the seeds included). */
  collectAffected(seeds: Iterable<string>): Set<string> {
    const affected = new Set<string>();
    const stack: string[] = [];
    for (const s of seeds) {
      if (!affected.has(s)) {
        affected.add(s);
        stack.push(s);
      }
    }
    while (stack.length > 0) {
      const key = stack.pop()!;
      for (const dep of this.getDependents(key)) {
        if (!affected.has(dep)) {
          affected.add(dep);
          stack.push(dep);
        }
      }
    }
    return affected;
  }
}

const EMPTY: ReadonlySet<string> = new Set();

export interface TopoResult {
  /** A valid evaluation order for the acyclic part. */
  readonly order: string[];
  /** Cells that participate in (or depend on) a cycle. */
  readonly cyclic: Set<string>;
}

/**
 * Topologically order `nodes` so that a node's precedents (restricted to the
 * `nodes` set) come first. Nodes in a cycle — and nodes that depend on a cycle
 * — are returned in `cyclic` and excluded from `order`.
 *
 * Uses Kahn's algorithm; whatever cannot be drained is cyclic.
 */
export function topoSort(
  nodes: Iterable<string>,
  precedentsOf: (key: string) => Iterable<string>,
): TopoResult {
  const nodeSet = new Set(nodes);
  const indegree = new Map<string, number>();
  const internalPrecedents = new Map<string, string[]>();

  for (const key of nodeSet) {
    const internal: string[] = [];
    for (const dep of precedentsOf(key)) {
      // A self-edge (dep === key) is retained so the node can never reach
      // indegree 0 and is therefore reported as cyclic.
      if (nodeSet.has(dep)) {
        internal.push(dep);
      }
    }
    internalPrecedents.set(key, internal);
    indegree.set(key, internal.length);
  }

  // Build forward adjacency (precedent → dependents within the set).
  const forward = new Map<string, string[]>();
  for (const [key, deps] of internalPrecedents) {
    for (const dep of deps) {
      let list = forward.get(dep);
      if (list === undefined) {
        list = [];
        forward.set(dep, list);
      }
      list.push(key);
    }
  }

  const queue: string[] = [];
  for (const [key, deg] of indegree) {
    if (deg === 0) {
      queue.push(key);
    }
  }

  const order: string[] = [];
  while (queue.length > 0) {
    const key = queue.shift()!;
    order.push(key);
    for (const dependent of forward.get(key) ?? []) {
      const deg = indegree.get(dependent)! - 1;
      indegree.set(dependent, deg);
      if (deg === 0) {
        queue.push(dependent);
      }
    }
  }

  const cyclic = new Set<string>();
  if (order.length !== nodeSet.size) {
    const ordered = new Set(order);
    for (const key of nodeSet) {
      if (!ordered.has(key)) {
        cyclic.add(key);
      }
    }
  }

  return { order, cyclic };
}

interface CycleFrame {
  readonly key: string;
  readonly index: number;
  readonly edges: Iterator<string>;
  readonly self: boolean;
  low: number;
  active: boolean;
}

/**
 * Split Kahn's unresolved set into actual cycles and ordinary dependents.
 * Iterative Tarjan traversal follows edges to precedents, so singleton
 * components without a self-loop finish in dependency-first order. The
 * caller assigns the errors before evaluating those singleton formulas.
 */
export function splitCycleRemainder(
  blocked: ReadonlySet<string>,
  precedentsOf: (key: string) => ReadonlySet<string>,
): TopoResult {
  const visited = new Map<string, CycleFrame>();
  const path: CycleFrame[] = [];
  const active: CycleFrame[] = [];
  const order: string[] = [];
  // Retain the original order of cycle members for spill and change tracking.
  const cyclic = new Set(blocked);

  function visit(key: string): void {
    const refs = precedentsOf(key);
    const index = visited.size;
    const frame = { key, index, low: index, edges: refs.values(), self: refs.has(key), active: true };
    visited.set(key, frame);
    path.push(frame);
    active.push(frame);
  }

  for (const key of blocked) {
    if (visited.has(key)) continue;
    visit(key);
    while (path.length > 0) {
      const node = path[path.length - 1]!;
      const edge = node.edges.next();
      if (!edge.done) {
        if (!blocked.has(edge.value)) continue;
        const target = visited.get(edge.value);
        if (!target) visit(edge.value);
        else if (target.active) node.low = Math.min(node.low, target.index);
        continue;
      }

      path.pop();
      const parent = path[path.length - 1];
      if (parent) parent.low = Math.min(parent.low, node.low);
      if (node.low !== node.index) continue;

      // A component root closes the entire suffix back to itself.
      if (active[active.length - 1] === node && !node.self) {
        cyclic.delete(node.key);
        order.push(node.key);
      }
      let member: CycleFrame;
      do {
        member = active.pop()!;
        member.active = false;
      } while (member !== node);
    }
  }
  return { order, cyclic };
}
