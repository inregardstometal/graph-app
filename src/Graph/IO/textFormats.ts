import { GraphBuilder, GraphParseError, coerce, type Attributes, type ParsedGraph } from './ParsedGraph';

/*
    EDGE LISTS AND CSV
*/
const SOURCE_NAMES = ['source', 'src', 'from', 'node1', 'u', 'start', 'head', 'id1', 'sourceid'];
const TARGET_NAMES = ['target', 'tgt', 'dst', 'to', 'node2', 'v', 'end', 'tail', 'id2', 'targetid'];
const isComment = (line: string) => /^\s*(#|%|\/\/)/.test(line);

/** Split one delimited line, honouring double quotes ("a,b" and "" escapes) */
export function splitLine(line: string, delimiter: string | null): string[] {
    if (delimiter === null) return line.trim().split(/\s+/);
    const out: string[] = [];
    let field = '';
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (quoted) {
            if (c === '"' && line[i + 1] === '"') {
                field += '"';
                i++;
            } else if (c === '"') quoted = false;
            else field += c;
        } else if (c === '"' && field.trim() === '') {
            quoted = true;
            field = '';
        } else if (c === delimiter) {
            out.push(field.trim());
            field = '';
        } else field += c;
    }
    out.push(field.trim());
    return out;
}

/** The delimiter most lines agree on: tab, comma, semicolon, or (null) runs of whitespace */
function detectDelimiter(lines: string[]): string | null {
    const sample = lines.slice(0, 20);
    for (const d of ['\t', ',', ';', '|']) {
        const counts = sample.map((l) => splitLine(l, d).length);
        if (counts.every((c) => c >= 2) && counts.every((c) => c === counts[0])) return d;
    }
    for (const d of ['\t', ',', ';']) {
        if (sample.filter((l) => l.includes(d)).length >= sample.length * 0.8) return d;
    }
    return null;
}

/**
 * An edge per line: `source target [weight]`, separated by tabs, commas,
 * semicolons or spaces. A header row (recognised by names like source /
 * target / from / to, or by having no numbers where data rows do) names the
 * columns; extra columns become edge attributes. Lines starting with #, %
 * or // are comments.
 */
export function parseEdgeList(text: string): ParsedGraph {
    const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '' && !isComment(l));
    if (lines.length === 0) throw new GraphParseError('The file has no edges');
    const delimiter = detectDelimiter(lines);
    const first = splitLine(lines[0], delimiter);
    const lower = first.map((c) => c.toLowerCase().replace(/[\s_-]/g, ''));
    const named = lower.some((c) => SOURCE_NAMES.includes(c)) || lower.some((c) => TARGET_NAMES.includes(c));
    const second = lines[1] ? splitLine(lines[1], delimiter) : [];
    const textOverNumbers =
        second.length === first.length &&
        first.every((c) => typeof coerce(c) === 'string') &&
        second.slice(2).some((c) => typeof coerce(c) === 'number');
    const hasHeader = named || textOverNumbers;

    let sourceCol = 0;
    let targetCol = 1;
    let columns: string[] = [];
    if (hasHeader) {
        columns = first;
        const s = lower.findIndex((c) => SOURCE_NAMES.includes(c));
        const t = lower.findIndex((c) => TARGET_NAMES.includes(c));
        if (s >= 0) sourceCol = s;
        if (t >= 0) targetCol = t;
        if (sourceCol === targetCol) targetCol = sourceCol === 0 ? 1 : 0;
    }

    const builder = new GraphBuilder();
    let short = 0;
    for (const line of hasHeader ? lines.slice(1) : lines) {
        const cells = splitLine(line, delimiter);
        if (cells.length < 2 || !cells[sourceCol] || !cells[targetCol]) {
            // A lone id is a node with no edges
            if (cells.length === 1 && cells[0]) builder.addNode(cells[0]);
            else short++;
            continue;
        }
        const attributes: Attributes = {};
        cells.forEach((cell, i) => {
            if (i === sourceCol || i === targetCol || cell === '') return;
            // Unnamed third column: the weight
            attributes[columns[i] || (i === 2 ? 'weight' : `column${i + 1}`)] = coerce(cell);
        });
        builder.addEdge(cells[sourceCol], cells[targetCol], attributes);
    }
    if (short > 0) builder.warnings.push(`${short} line${short === 1 ? '' : 's'} without two node ids skipped`);
    return builder.build(delimiter === ',' || hasHeader ? 'csv' : 'edgelist', false, { declaresNodes: false });
}

/*
    MATRIX MARKET
*/
/**
 * Matrix Market coordinate format (SuiteSparse, Network Repository): a
 * `%%MatrixMarket matrix coordinate <field> <symmetry>` banner, a size line
 * `rows cols entries`, then `i j [value]` per entry. Nodes are 1…max(rows,
 * cols); each entry is an edge, with its value as weight. Symmetric
 * matrices list each edge once.
 */
export function parseMatrixMarket(text: string): ParsedGraph {
    const lines = text.split(/\r?\n/);
    const banner = lines[0]?.toLowerCase() ?? '';
    if (!banner.startsWith('%%matrixmarket')) throw new GraphParseError('Missing the %%MatrixMarket banner');
    if (!banner.includes('coordinate')) throw new GraphParseError('Only coordinate (sparse) Matrix Market files describe graphs');
    const symmetric = /symmetric|hermitian|skew/.test(banner);
    const body = lines.slice(1).filter((l) => l.trim() !== '' && !l.startsWith('%'));
    const [rows, cols] = (body[0] ?? '').trim().split(/\s+/).map(Number);
    if (!(rows > 0) || !(cols > 0)) throw new GraphParseError('Missing or invalid size line');

    const builder = new GraphBuilder();
    for (let i = 1; i <= Math.max(rows, cols); i++) builder.addNode(String(i));
    let diagonal = 0;
    for (const line of body.slice(1)) {
        const [i, j, value] = line.trim().split(/\s+/);
        if (!i || !j) continue;
        if (i === j) diagonal++;
        const v = value === undefined ? undefined : Math.abs(Number(value));
        builder.addEdge(i, j, value === undefined ? {} : { value: Number(value) }, undefined, v && Number.isFinite(v) && v > 0 ? v : undefined);
    }
    if (diagonal > 0) builder.warnings.push(`${diagonal} diagonal entries kept as self-loops`);
    return builder.build('mtx', !symmetric);
}

/*
    GML
*/
type GmlValue = string | number | GmlList;
type GmlList = [string, GmlValue][];

function tokenizeGml(text: string): string[] {
    const tokens: string[] = [];
    const re = /\s*(?:#[^\n]*\n?|("(?:[^"\\]|\\.)*")|(\[|\])|([^\s[\]"]+))/gy;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
        if (m[1] !== undefined || m[2] !== undefined || m[3] !== undefined) tokens.push(m[1] ?? m[2] ?? m[3]);
        if (re.lastIndex >= text.length) break;
    }
    return tokens;
}

function parseGmlList(tokens: string[], at: { i: number }): GmlList {
    const list: GmlList = [];
    while (at.i < tokens.length) {
        const key = tokens[at.i++];
        if (key === ']') return list;
        const value = tokens[at.i++];
        if (value === undefined) throw new GraphParseError(`GML: no value for "${key}"`);
        if (value === '[') list.push([key, parseGmlList(tokens, at)]);
        else if (value.startsWith('"')) list.push([key, value.slice(1, -1).replace(/\\"/g, '"')]);
        else list.push([key, coerce(value) as string | number]);
    }
    return list;
}

/** GML (NetworkX, igraph, Gephi): `graph [ directed 0 node [ id 1 label "a" ] edge [ source 1 target 2 ] ]` */
export function parseGml(text: string): ParsedGraph {
    const root = parseGmlList(tokenizeGml(text), { i: 0 });
    const graph = root.find(([key]) => key.toLowerCase() === 'graph')?.[1];
    if (!Array.isArray(graph)) throw new GraphParseError('GML: no graph [ … ] block');
    const builder = new GraphBuilder();
    let directed = false;
    const flatten = (list: GmlList, prefix = ''): Attributes => {
        const out: Attributes = {};
        for (const [k, v] of list) {
            if (Array.isArray(v)) Object.assign(out, flatten(v, `${prefix}${k}.`));
            else out[prefix + k] = v;
        }
        return out;
    };
    for (const [key, value] of graph) {
        const k = key.toLowerCase();
        if (k === 'directed') directed = Number(value) === 1;
        if (k === 'node' && Array.isArray(value)) {
            const { id, ...attributes } = flatten(value);
            if (id === undefined) throw new GraphParseError('GML: a node has no id');
            builder.addNode(String(id), attributes);
            const x = Number(attributes['graphics.x']);
            const y = Number(attributes['graphics.y']);
            if (Number.isFinite(x) && Number.isFinite(y)) builder.setPosition(String(id), x, y);
        }
        if (k === 'edge' && Array.isArray(value)) {
            const { source, target, id, ...attributes } = flatten(value);
            if (source === undefined || target === undefined) throw new GraphParseError('GML: an edge lacks source or target');
            builder.addEdge(String(source), String(target), attributes, id === undefined ? undefined : String(id));
        }
    }
    return builder.build('gml', directed);
}
