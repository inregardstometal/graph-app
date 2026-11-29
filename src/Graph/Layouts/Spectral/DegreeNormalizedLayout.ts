import { SpectralLayout, laplacianOperator, type SpectralProblem } from './SpectralLayout';

/**
 * Koren's degree-normalized spectral layout ("Drawing graphs by
 * eigenvectors", 2005): coordinates solve the generalized eigenproblem
 * `L x = λ D x`, where D holds the degrees.
 *
 * Each node's coordinates are weighted by its degree, so the drawing balances
 * edge length per node rather than in total, and heavily connected nodes
 * don't dominate. Koren found the result usually more pleasing than
 * {@link LaplacianLayout}, especially on graphs with very uneven degrees.
 * Equivalent to the eigenvectors of the random-walk matrix D⁻¹A with the
 * largest eigenvalues.
 */
export class DegreeNormalizedLayout extends SpectralLayout {
    protected buildProblem(adjacency: readonly (readonly number[])[]): SpectralProblem {
        return {
            stiffness: laplacianOperator(adjacency),
            mass: Float64Array.from(adjacency, (neighbors) => neighbors.length),
        };
    }
}
