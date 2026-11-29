import { detectFormat, parseGraphFile } from './parseGraphFile';
import { coerce } from './ParsedGraph';
import { splitLine } from './textFormats';

const ids = (g: { nodes: { id: string }[] }) => g.nodes.map((n) => n.id).sort();
const pairs = (g: { edges: { source: string; target: string }[] }) => g.edges.map((e) => `${e.source}-${e.target}`);

describe('edge lists and CSV', () => {
    it('reads whitespace-separated pairs, with comments and a weight column', () => {
        const g = parseGraphFile('graph.txt', '# a comment\n% another\n1 2\n2 3 0.5\n\n3 1\n');
        expect(g.format).toBe('edgelist');
        expect(ids(g)).toEqual(['1', '2', '3']);
        expect(pairs(g)).toEqual(['1-2', '2-3', '3-1']);
        expect(g.edges[1].weight).toBe(0.5);
        expect(g.warnings).toEqual([]);
    });

    it('reads a CSV with a header, finding source and target columns by name', () => {
        const g = parseGraphFile('edges.csv', 'weight,From,To,kind\n2,a,b,friend\n1,b,c,"colleague, former"\n');
        expect(g.format).toBe('csv');
        expect(pairs(g)).toEqual(['a-b', 'b-c']);
        expect(g.edges[0]).toMatchObject({ weight: 2, attributes: { weight: 2, kind: 'friend' } });
        expect(g.edges[1].attributes.kind).toBe('colleague, former');
    });

    it('splits quoted fields, and keeps lone ids as isolated nodes', () => {
        expect(splitLine('"a ""b""",c', ',')).toEqual(['a "b"', 'c']);
        const g = parseGraphFile('g.tsv', 'x\ty\nz\n');
        expect(ids(g)).toEqual(['x', 'y', 'z']);
    });

    it('rejects files with nothing in them', () => {
        expect(() => parseGraphFile('e.txt', '   \n')).toThrow(/empty/);
        expect(() => parseGraphFile('e.txt', '# only comments\n')).toThrow();
    });
});

describe('Matrix Market', () => {
    it('reads coordinate entries as weighted edges between 1-based nodes', () => {
        const text = '%%MatrixMarket matrix coordinate real symmetric\n% comment\n4 4 3\n2 1 1.5\n3 2 2\n4 4 1\n';
        const g = parseGraphFile('m.mtx', text);
        expect(g.format).toBe('mtx');
        expect(g.directed).toBe(false);
        expect(ids(g)).toEqual(['1', '2', '3', '4']);
        expect(pairs(g)).toEqual(['2-1', '3-2', '4-4']);
        expect(g.edges[0].weight).toBe(1.5);
        expect(g.warnings[0]).toMatch(/self-loops/);
    });

    it('refuses dense (array) matrices', () => {
        expect(() => parseGraphFile('m.mtx', '%%MatrixMarket matrix array real general\n2 2\n1\n2\n')).toThrow(/coordinate/);
    });
});

describe('GML', () => {
    it('reads nodes, edges, attributes and positions', () => {
        const text = `Creator "test"
graph [
  directed 1
  node [ id 1 label "Alice" age 30 graphics [ x 0 y 10 ] ]
  node [ id 2 label "Bob" graphics [ x 5 y -2 ] ]
  edge [ source 1 target 2 weight 3 ]
]`;
        const g = parseGraphFile('g.gml', text);
        expect(g.directed).toBe(true);
        expect(g.nodes[0].attributes).toMatchObject({ label: 'Alice', age: 30 });
        expect(g.edges[0]).toMatchObject({ source: '1', target: '2', weight: 3 });
        expect(g.positions?.get('2')).toEqual({ x: 5, y: -2 });
    });
});

describe('JSON', () => {
    it('reads node-link data with links and attributes', () => {
        const g = parseGraphFile('g.json', JSON.stringify({ directed: false, nodes: [{ id: 'a', group: 1 }, { id: 'b' }], links: [{ source: 'a', target: 'b', value: 4 }] }));
        expect(g.nodes[0].attributes).toEqual({ group: 1 });
        expect(g.edges[0]).toMatchObject({ source: 'a', target: 'b', weight: 4 });
    });

    it('takes numeric endpoints as indices into nodes, as d3 does', () => {
        const g = parseGraphFile('g.json', JSON.stringify({ nodes: [{ name: 'x' }, { name: 'y' }], links: [{ source: 0, target: 1 }] }));
        expect(pairs(g)).toEqual(['x-y']);
    });

    it('reads graphology exports', () => {
        const g = parseGraphFile(
            'g.json',
            JSON.stringify({ options: { type: 'directed' }, nodes: [{ key: 'n1', attributes: { label: 'One', x: 1, y: 2 } }, { key: 'n2', attributes: { x: 3, y: 4 } }], edges: [{ key: 'k', source: 'n1', target: 'n2', attributes: { weight: 2 } }] })
        );
        expect(g.directed).toBe(true);
        expect(g.nodes[0].attributes.label).toBe('One');
        expect(g.edges[0]).toMatchObject({ id: 'k', weight: 2 });
        expect(g.positions?.get('n2')).toEqual({ x: 3, y: 4 });
    });

    it('reads Cytoscape elements, with positions', () => {
        const g = parseGraphFile(
            'g.json',
            JSON.stringify({ elements: { nodes: [{ data: { id: 'a', name: 'A' }, position: { x: 1, y: 1 } }, { data: { id: 'b' }, position: { x: 2, y: 2 } }], edges: [{ data: { id: 'ab', source: 'a', target: 'b' } }] } })
        );
        expect(g.nodes[0].attributes.name).toBe('A');
        expect(pairs(g)).toEqual(['a-b']);
        expect(g.positions?.size).toBe(2);
    });

    it('explains what it expected when the shape is unknown', () => {
        expect(() => parseGraphFile('g.json', '{"foo": 1}')).toThrow(/expected/);
        expect(() => parseGraphFile('g.json', '{bad json')).toThrow(/Not valid JSON/);
    });
});

describe('GraphML', () => {
    it('reads typed keys, defaults, and edges', () => {
        const text = `<?xml version="1.0"?>
<graphml xmlns="http://graphml.graphdrawing.org/xmlns">
  <key id="d0" for="node" attr.name="color" attr.type="string"><default>grey</default></key>
  <key id="d1" for="node" attr.name="size" attr.type="double"/>
  <key id="d2" for="edge" attr.name="weight" attr.type="double"/>
  <graph id="G" edgedefault="undirected">
    <node id="n0"><data key="d0">red</data><data key="d1">2.5</data></node>
    <node id="n1"/>
    <edge source="n0" target="n1"><data key="d2">0.7</data></edge>
    <edge source="n1" target="n2"/>
  </graph>
</graphml>`;
        const g = parseGraphFile('g.graphml', text);
        expect(g.format).toBe('graphml');
        expect(g.nodes.find((n) => n.id === 'n0')?.attributes).toEqual({ color: 'red', size: 2.5 });
        expect(g.nodes.find((n) => n.id === 'n1')?.attributes).toEqual({ color: 'grey' });
        expect(g.edges[0].weight).toBe(0.7);
        // n2 was never declared
        expect(g.warnings[0]).toMatch(/not declared/);
    });

    it('reports broken XML', () => {
        expect(() => parseGraphFile('g.graphml', '<graphml><graph>')).toThrow(/XML/);
    });
});

describe('GEXF', () => {
    it('reads labels, declared attributes, weights and positions', () => {
        const text = `<?xml version="1.0" encoding="UTF-8"?>
<gexf xmlns="http://gexf.net/1.3" xmlns:viz="http://gexf.net/1.3/viz" version="1.3">
  <graph defaultedgetype="directed">
    <attributes class="node"><attribute id="0" title="community" type="integer"/></attributes>
    <nodes>
      <node id="a" label="Alpha"><attvalues><attvalue for="0" value="3"/></attvalues><viz:position x="10" y="20"/></node>
      <node id="b" label="Beta"><viz:position x="-5" y="0"/></node>
    </nodes>
    <edges><edge id="0" source="a" target="b" weight="2.5"/></edges>
  </graph>
</gexf>`;
        const g = parseGraphFile('g.gexf', text);
        expect(g.directed).toBe(true);
        expect(g.nodes[0].attributes).toEqual({ label: 'Alpha', community: 3 });
        expect(g.edges[0].weight).toBe(2.5);
        expect(g.positions?.get('a')).toEqual({ x: 10, y: 20 });
    });
});

describe('detection', () => {
    it('goes by extension, then by content', () => {
        expect(detectFormat('x.mtx', '')).toBe('mtx');
        expect(detectFormat('data', '%%MatrixMarket matrix coordinate pattern general')).toBe('mtx');
        expect(detectFormat('data', '<?xml version="1.0"?>\n<gexf version="1.3">')).toBe('gexf');
        expect(detectFormat('graph.xml', '<graphml>')).toBe('graphml');
        expect(detectFormat('data', '  {"nodes": []}')).toBe('json');
        expect(detectFormat('data', 'graph [\n node [ id 1 ] ]')).toBe('gml');
        expect(detectFormat('data', '1 2\n2 3')).toBe('edgelist');
    });

    it('coerces numbers and booleans in attribute values', () => {
        expect(coerce('3.5')).toBe(3.5);
        expect(coerce('true')).toBe(true);
        expect(coerce('abc')).toBe('abc');
        expect(coerce('1e3')).toBe(1000);
    });
});
