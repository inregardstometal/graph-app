import { GraphParseError, type GraphFormat, type ParsedGraph } from './ParsedGraph';
import { parseGexf, parseGraphml, parseJson } from './structuredFormats';
import { parseEdgeList, parseGml, parseMatrixMarket } from './textFormats';

/** File extensions the importer offers (for the file picker) */
export const GRAPH_FILE_EXTENSIONS = ['.csv', '.tsv', '.txt', '.edges', '.el', '.json', '.graphml', '.xml', '.gexf', '.gml', '.mtx'];

/** Work out a file's format from its name, or failing that its first characters */
export function detectFormat(name: string, text: string): GraphFormat {
    const ext = name.toLowerCase().match(/\.[^.]+$/)?.[0] ?? '';
    const head = text.slice(0, 2000).trimStart();
    if (ext === '.mtx' || head.startsWith('%%MatrixMarket')) return 'mtx';
    if (ext === '.gexf' || /^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<gexf\b/.test(head)) return 'gexf';
    if (ext === '.graphml' || /<graphml\b/.test(head)) return 'graphml';
    if (ext === '.xml') return /<gexf\b/.test(head) ? 'gexf' : 'graphml';
    if (ext === '.json' || head.startsWith('{') || head.startsWith('[')) return 'json';
    if (ext === '.gml' || /^(#[^\n]*\n\s*)*(creator\s+"[^"]*"\s*)?graph\s*\[/i.test(head)) return 'gml';
    return ext === '.csv' ? 'csv' : 'edgelist';
}

/** Read a graph file of any supported format */
export function parseGraphFile(name: string, text: string): ParsedGraph {
    if (text.trim() === '') throw new GraphParseError('The file is empty');
    switch (detectFormat(name, text)) {
        case 'mtx':
            return parseMatrixMarket(text);
        case 'gexf':
            return parseGexf(text);
        case 'graphml':
            return parseGraphml(text);
        case 'json':
            return parseJson(text);
        case 'gml':
            return parseGml(text);
        default:
            return parseEdgeList(text);
    }
}
