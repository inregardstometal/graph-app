import { GraphBuilder, GraphParseError, coerce, type AttributeValue, type Attributes, type ParsedGraph } from './ParsedGraph';

/** Keep plain values; flatten one level of objects ("data.x"); stringify the rest */
function toAttributes(record: Record<string, unknown>, skip: readonly string[]): Attributes {
    const out: Attributes = {};
    for (const [key, value] of Object.entries(record)) {
        if (skip.includes(key) || value === null || value === undefined) continue;
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') out[key] = value;
        else if (typeof value === 'object' && !Array.isArray(value)) {
            for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
                if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') out[`${key}.${k}`] = v;
            }
        } else out[key] = JSON.stringify(value);
    }
    return out;
}

const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

/*
    JSON
*/
/**
 * JSON graphs in the common shapes:
 * - node-link (d3, NetworkX `node_link_data`): `{ nodes: [{ id, … }], links | edges: [{ source, target, … }] }`;
 *   numeric endpoints that match no id are taken as indices into `nodes`, as d3 does
 * - graphology: `{ nodes: [{ key, attributes }], edges: [{ source, target, attributes }] }`
 * - Cytoscape: `{ elements: { nodes, edges } }`, `{ elements: [...] }` or a bare array, each `{ data: { … } }`
 * Positions come from x / y (or Cytoscape's `position`) when every node has them.
 */
export function parseJson(text: string): ParsedGraph {
    let doc: unknown;
    try {
        doc = JSON.parse(text);
    } catch (error) {
        throw new GraphParseError(`Not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
    const builder = new GraphBuilder();
    const root = asRecord(doc);

    // Cytoscape
    const elements = Array.isArray(doc) ? doc : root.elements;
    if (elements) {
        const list = Array.isArray(elements)
            ? elements
            : [...((asRecord(elements).nodes as unknown[]) ?? []), ...((asRecord(elements).edges as unknown[]) ?? [])];
        for (const el of list) {
            const data = asRecord(asRecord(el).data);
            if (data.source !== undefined && data.target !== undefined) continue;
            if (data.id === undefined) continue;
            builder.addNode(String(data.id), toAttributes(data, ['id']));
            const position = asRecord(asRecord(el).position);
            if (typeof position.x === 'number' && typeof position.y === 'number') builder.setPosition(String(data.id), position.x, position.y);
        }
        for (const el of list) {
            const data = asRecord(asRecord(el).data);
            if (data.source === undefined || data.target === undefined) continue;
            builder.addEdge(String(data.source), String(data.target), toAttributes(data, ['id', 'source', 'target']), data.id === undefined ? undefined : String(data.id));
        }
        return builder.build('json', false);
    }

    const nodes = root.nodes;
    const edges = root.links ?? root.edges;
    if (!Array.isArray(nodes) && !Array.isArray(edges)) {
        throw new GraphParseError('JSON: expected { nodes, links | edges }, graphology, or Cytoscape elements');
    }
    const ids: string[] = [];
    (Array.isArray(nodes) ? nodes : []).forEach((raw, i) => {
        const node = asRecord(raw);
        // graphology keeps attributes apart; node-link puts them on the node
        const attributes = node.attributes ? toAttributes(asRecord(node.attributes), []) : toAttributes(node, ['id', 'key']);
        const id = String(node.key ?? node.id ?? node.name ?? i);
        ids.push(id);
        builder.addNode(id, attributes);
        const x = Number(attributes.x);
        const y = Number(attributes.y);
        if (Number.isFinite(x) && Number.isFinite(y)) builder.setPosition(id, x, y);
    });
    const known = new Set(ids);
    // d3 replaces endpoints with node objects once it has run; accept those too
    const endpoint = (v: unknown): string => {
        if (v && typeof v === 'object') return String(asRecord(v).id ?? asRecord(v).key ?? '');
        const s = String(v);
        if (!known.has(s) && typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < ids.length) return ids[v];
        return s;
    };
    for (const raw of Array.isArray(edges) ? edges : []) {
        const edge = asRecord(raw);
        if (edge.source === undefined || edge.target === undefined) continue;
        const attributes = edge.attributes ? toAttributes(asRecord(edge.attributes), []) : toAttributes(edge, ['id', 'key', 'source', 'target']);
        const id = edge.key ?? edge.id;
        builder.addEdge(endpoint(edge.source), endpoint(edge.target), attributes, id === undefined ? undefined : String(id));
    }
    const options = asRecord(root.options);
    const directed = root.directed === true || options.type === 'directed';
    return builder.build('json', directed);
}

/*
    XML: GraphML and GEXF
*/
function parseXml(text: string): Document {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    const error = doc.getElementsByTagName('parsererror')[0];
    if (error) {
        // Browsers wrap the message in boilerplate; keep the part that says what's wrong
        const detail = error.textContent ?? '';
        const line = /(error on line[\s\S]*?)(?:Below is|$)/i.exec(detail)?.[1] ?? detail.trim().split('\n')[0];
        throw new GraphParseError(`Not valid XML: ${line.trim()}`);
    }
    return doc;
}

/** Children (any depth) by local name, ignoring namespace prefixes */
const byName = (root: Element | Document, name: string) =>
    Array.from(root.getElementsByTagName('*')).filter((el) => el.localName === name);
const childrenByName = (root: Element, name: string) => Array.from(root.children).filter((el) => el.localName === name);

function typed(value: string, type: string | null): AttributeValue {
    switch ((type ?? '').toLowerCase()) {
        case 'int':
        case 'integer':
        case 'long':
        case 'float':
        case 'double': {
            const n = Number(value);
            return Number.isFinite(n) ? n : value;
        }
        case 'boolean':
            return value.trim().toLowerCase() === 'true';
        case 'string':
            return value;
        default:
            return coerce(value);
    }
}

/**
 * GraphML (yEd, NetworkX, Gephi, igraph): `<key>` declarations name and type
 * the `<data>` values on nodes and edges (defaults included). Only the first
 * graph is read; nested graphs' nodes are flattened into it.
 */
export function parseGraphml(text: string): ParsedGraph {
    const doc = parseXml(text);
    const graph = byName(doc, 'graph')[0];
    if (!graph) throw new GraphParseError('GraphML: no <graph> element');
    const keys = new Map<string, { name: string; type: string | null; for: string; fallback?: string }>();
    for (const key of byName(doc, 'key')) {
        const id = key.getAttribute('id');
        if (!id) continue;
        const fallback = childrenByName(key, 'default')[0]?.textContent ?? undefined;
        keys.set(id, {
            name: key.getAttribute('attr.name') ?? id,
            type: key.getAttribute('attr.type'),
            for: key.getAttribute('for') ?? 'all',
            fallback,
        });
    }
    const dataOf = (el: Element, kind: 'node' | 'edge'): Attributes => {
        const out: Attributes = {};
        for (const [id, key] of keys) {
            if (key.fallback !== undefined && (key.for === kind || key.for === 'all')) out[key.name] = typed(key.fallback, key.type);
            void id;
        }
        for (const data of childrenByName(el, 'data')) {
            const key = keys.get(data.getAttribute('key') ?? '');
            const value = (data.textContent ?? '').trim();
            if (value === '') continue;
            out[key?.name ?? data.getAttribute('key') ?? 'data'] = typed(value, key?.type ?? null);
        }
        return out;
    };

    const builder = new GraphBuilder();
    for (const node of byName(graph, 'node')) {
        const id = node.getAttribute('id');
        if (!id) continue;
        const attributes = dataOf(node, 'node');
        builder.addNode(id, attributes);
        const x = Number(attributes.x);
        const y = Number(attributes.y);
        if (Number.isFinite(x) && Number.isFinite(y)) builder.setPosition(id, x, y);
    }
    for (const edge of byName(graph, 'edge')) {
        const source = edge.getAttribute('source');
        const target = edge.getAttribute('target');
        if (!source || !target) continue;
        builder.addEdge(source, target, dataOf(edge, 'edge'), edge.getAttribute('id') ?? undefined);
    }
    const directed = graph.getAttribute('edgedefault') === 'directed';
    return builder.build('graphml', directed);
}

/**
 * GEXF (Gephi): attribute declarations per class, `<attvalues>` on nodes and
 * edges, labels, edge weights, and `<viz:position>` for coordinates
 */
export function parseGexf(text: string): ParsedGraph {
    const doc = parseXml(text);
    const graph = byName(doc, 'graph')[0];
    if (!graph) throw new GraphParseError('GEXF: no <graph> element');
    const declared = { node: new Map<string, { title: string; type: string | null }>(), edge: new Map<string, { title: string; type: string | null }>() };
    for (const block of byName(graph, 'attributes')) {
        const kind = block.getAttribute('class') === 'edge' ? 'edge' : 'node';
        for (const attribute of childrenByName(block, 'attribute')) {
            const id = attribute.getAttribute('id');
            if (id) declared[kind].set(id, { title: attribute.getAttribute('title') ?? id, type: attribute.getAttribute('type') });
        }
    }
    const valuesOf = (el: Element, kind: 'node' | 'edge'): Attributes => {
        const out: Attributes = {};
        const label = el.getAttribute('label');
        if (label) out.label = label;
        for (const value of byName(el, 'attvalue')) {
            const key = value.getAttribute('for') ?? value.getAttribute('id') ?? '';
            const decl = declared[kind].get(key);
            out[decl?.title ?? key] = typed(value.getAttribute('value') ?? '', decl?.type ?? null);
        }
        return out;
    };

    const builder = new GraphBuilder();
    for (const node of byName(graph, 'node')) {
        const id = node.getAttribute('id');
        if (!id) continue;
        builder.addNode(id, valuesOf(node, 'node'));
        const position = byName(node, 'position')[0];
        if (position) builder.setPosition(id, Number(position.getAttribute('x')), Number(position.getAttribute('y')));
    }
    for (const edge of byName(graph, 'edge')) {
        const source = edge.getAttribute('source');
        const target = edge.getAttribute('target');
        if (!source || !target) continue;
        const attributes = valuesOf(edge, 'edge');
        const weight = Number(edge.getAttribute('weight'));
        if (Number.isFinite(weight)) attributes.weight = weight;
        builder.addEdge(source, target, attributes, edge.getAttribute('id') ?? undefined);
    }
    const directed = (graph.getAttribute('defaultedgetype') ?? 'undirected') === 'directed';
    return builder.build('gexf', directed);
}

export type { Attributes };
