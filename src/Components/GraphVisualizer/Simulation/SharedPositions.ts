/**
 * Node positions in a SharedArrayBuffer, written by the simulation thread
 * and read by the UI thread without any messages.
 *
 * Layout: a small Int32 header, then x/y pairs as Float64.
 *   header[0]  sequence number: odd while a write is in progress
 *   header[1]  node count
 *   header[2]  positions version
 *   header[3]  snap version (last discontinuity, e.g. a kick)
 *
 * Writes are guarded by a sequence lock: the writer makes the sequence odd,
 * writes, then makes it even again. A reader that sees the same even
 * sequence before and after copying knows it got a consistent set. Atomics
 * order the plain Float64 writes against the sequence updates. Neither side
 * ever blocks: a reader that loses the race keeps what it had and tries
 * again next frame.
 */
const HEADER_INTS = 4;
const HEADER_BYTES = HEADER_INTS * Int32Array.BYTES_PER_ELEMENT;

export interface PositionsRead {
    version: number;
    snapVersion: number;
}

export class SharedPositions {
    readonly header: Int32Array;
    readonly positions: Float64Array;

    constructor(readonly buffer: SharedArrayBuffer) {
        this.header = new Int32Array(buffer, 0, HEADER_INTS);
        const count = (buffer.byteLength - HEADER_BYTES) / Float64Array.BYTES_PER_ELEMENT;
        this.positions = new Float64Array(buffer, HEADER_BYTES, count);
    }

    static create(nodeCount: number): SharedPositions {
        const buffer = new SharedArrayBuffer(HEADER_BYTES + nodeCount * 2 * Float64Array.BYTES_PER_ELEMENT);
        const shared = new SharedPositions(buffer);
        Atomics.store(shared.header, 1, nodeCount);
        return shared;
    }

    get nodeCount() {
        return Atomics.load(this.header, 1);
    }

    /** Write positions: `fill` copies them into the shared array */
    write(fill: (target: Float64Array) => void, version: number, snapVersion: number): void {
        const h = this.header;
        Atomics.add(h, 0, 1); // odd: writing
        fill(this.positions);
        Atomics.store(h, 2, version);
        Atomics.store(h, 3, snapVersion);
        Atomics.add(h, 0, 1); // even: done
    }

    /**
     * Copy the latest consistent positions into `target`, or return null if
     * a write kept getting in the way.
     */
    read(target: Float64Array, attempts = 3): PositionsRead | null {
        const h = this.header;
        for (let attempt = 0; attempt < attempts; attempt++) {
            const before = Atomics.load(h, 0);
            if (before & 1) continue;
            target.set(this.positions.length === target.length ? this.positions : this.positions.subarray(0, target.length));
            const version = Atomics.load(h, 2);
            const snapVersion = Atomics.load(h, 3);
            if (Atomics.load(h, 0) === before) return { version, snapVersion };
        }
        return null;
    }

    /** The version of the latest completed write, without copying */
    peekVersion(): number {
        return Atomics.load(this.header, 2);
    }
}
