import { SpectralLayout, laplacianOperator, type SpectralProblem } from './SpectralLayout';

/**
 * Hall's spectral layout (1970): coordinates are the eigenvectors of the
 * graph Laplacian `L = D − A` with the two smallest non-zero eigenvalues. The
 * x axis is the Fiedler vector.
 *
 * Optimal for total squared edge length. On graphs with very uneven degrees
 * the heavily connected parts tend to dominate; see
 * {@link DegreeNormalizedLayout}.
 */
export class LaplacianLayout extends SpectralLayout {
    protected buildProblem(adjacency: readonly (readonly number[])[]): SpectralProblem {
        return {
            stiffness: laplacianOperator(adjacency),
            mass: new Float64Array(adjacency.length).fill(1),
        };
    }
}
