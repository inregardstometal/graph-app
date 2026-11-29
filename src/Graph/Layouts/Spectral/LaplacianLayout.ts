import { SpectralLayout, laplacianOperator, type ComponentGraph, type SpectralProblem } from './SpectralLayout';

/**
 * Hall's spectral layout (1970): coordinates are the eigenvectors of the
 * graph Laplacian `L = D − A` with the two smallest non-zero eigenvalues. The
 * x axis is the Fiedler vector.
 *
 * Optimal for total squared edge length. On graphs with very uneven degrees
 * the heavily connected parts tend to dominate; see
 * {@link DegreeNormalizedLayout}.
 *
 * On a coarsened graph it solves the coarse problem `L_w x = λ M x`: stand-in
 * edges weighted by the edges they replace, and B the node masses, so a group
 * counts as all the nodes it holds.
 */
export class LaplacianLayout extends SpectralLayout {
    protected buildProblem({ adjacency, weights, mass }: ComponentGraph): SpectralProblem {
        return {
            stiffness: laplacianOperator(adjacency, weights),
            mass: Float64Array.from(mass),
        };
    }
}
