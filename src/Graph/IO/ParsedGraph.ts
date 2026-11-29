/**
 * A graph read from a file: nodes and edges with whatever attributes the
 * file carried, plus positions if it had them. Every parser produces this,
 * whatever the format.
 */
export type AttributeValue = string | number | boolean;
export type Attributes = Record<string, AttributeValue>;

export type GraphFormat = 'edgelist' | 'csv' | 'json' | 'graphml' | 'gexf' | 'gml' | 'mtx';

export const formatNames: Record<GraphFormat, string> = {
    edgelist: 'Edge list',
    csv: 'CSV edge table',
    json: 'JSON',
    graphml: 'GraphML',
    gexf: 'GEXF',
    gml: 'GML',
    mtx: 'Matrix Market',
};

export interface ParsedNode {
    id: string;
    attributes: Attributes;
}

export interface ParsedEdge {
    id: string;
    source: string;
    target: string;
    /** From a weight column or attribute, when the file had one */
    weight?: number;
    attributes: Attributes;
}

export interface ParsedGraph {
    format: GraphFormat;
    /** As the file declared it; layouts treat every graph as undirected */
    directed: boolean;
    nodes: ParsedNode[];
    edges: ParsedEdge[];
    /** Node positions from the file (only when every node had one) */
    positions?: Map<string, { x: number; y: number }>;
    /** Things the reader fixed up or skipped, for the user to know about */
    warnings: string[];
}

export class GraphParseError extends Error {}

/** "3" → 3, "true" → true, anything else stays a string */
export function coerce(value: string): AttributeValue {
    const trimmed = value.trim();
    if (trimmed === '') return trimmed;
    if (trimmed === 'true' || trimmed === 'false') return trimmed === 'true';
    const n = Number(trimmed);
    return Number.isFinite(n) && /^[-+]?(\d|\.\d)/.test(trimmed) ? n : trimmed;
}

/** Attribute names taken to mean an edge's weight */
const WEIGHT_KEYS = ['weight', 'value', 'w', 'strength'];

export function weightOf(attributes: Attributes): number | undefined {
    for (const key of Object.keys(attributes)) {
        if (!WEIGHT_KEYS.includes(key.toLowerCase())) continue;
        const v = Number(attributes[key]);
        if (Number.isFinite(v) && v > 0) return v;
    }
    return undefined;
}

/**
 * Collects nodes and edges while parsing: creates nodes that edges refer to
 * but the file never declared, keeps edge ids unique, and notes what it fixed
 */
export class GraphBuilder {
    private readonly nodes = new Map<string, ParsedNode>();
    private readonly edges: ParsedEdge[] = [];
    private readonly edgeIds = new Set<string>();
    private readonly positions = new Map<string, { x: number; y: number }>();
    private implicit = 0;
    private renamedEdges = 0;
    readonly warnings: string[] = [];

    /** Declare a node; declaring it again merges the attributes */
    addNode(id: string, attributes: Attributes = {}): void {
        const existing = this.nodes.get(id);
        if (existing) Object.assign(existing.attributes, attributes);
        else this.nodes.set(id, { id, attributes: { ...attributes } });
    }

    setPosition(id: string, x: number, y: number): void {
        if (Number.isFinite(x) && Number.isFinite(y)) this.positions.set(id, { x, y });
    }

    addEdge(source: string, target: string, attributes: Attributes = {}, id?: string, weight?: number): void {
        for (const end of [source, target]) {
            if (!this.nodes.has(end)) {
                this.nodes.set(end, { id: end, attributes: {} });
                this.implicit++;
            }
        }
        let edgeId = id && id.length > 0 ? id : `e${this.edges.length}`;
        if (this.edgeIds.has(edgeId)) {
            if (id) this.renamedEdges++;
            let n = this.edges.length;
            while (this.edgeIds.has(`e${n}`)) n++;
            edgeId = `e${n}`;
        }
        this.edgeIds.add(edgeId);
        this.edges.push({ id: edgeId, source, target, weight: weight ?? weightOf(attributes), attributes: { ...attributes } });
    }

    get nodeCount(): number {
        return this.nodes.size;
    }

    build(format: GraphFormat, directed: boolean, { declaresNodes = true } = {}): ParsedGraph {
        if (this.nodes.size === 0) throw new GraphParseError('No nodes or edges found');
        const warnings = [...this.warnings];
        if (this.implicit > 0 && declaresNodes) {
            warnings.push(`${this.implicit} node${this.implicit === 1 ? '' : 's'} referenced by edges but not declared; added`);
        }
        if (this.renamedEdges > 0) warnings.push(`${this.renamedEdges} duplicate edge ids renamed`);
        const nodes = Array.from(this.nodes.values());
        const positions = this.positions.size === nodes.length && nodes.length > 0 ? this.positions : undefined;
        if (this.positions.size > 0 && !positions) {
            warnings.push(`Positions given for only ${this.positions.size} of ${nodes.length} nodes; ignored`);
        }
        return { format, directed, nodes, edges: this.edges, positions, warnings };
    }
}
