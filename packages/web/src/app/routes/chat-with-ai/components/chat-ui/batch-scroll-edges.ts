export const batchScrollEdges = (metrics: ScrollMetrics): ScrollEdges => ({
  start: metrics.scrollLeft > EDGE_TOLERANCE,
  end:
    metrics.scrollLeft + metrics.clientWidth <
    metrics.scrollWidth - EDGE_TOLERANCE,
});

const EDGE_TOLERANCE = 1;

type ScrollMetrics = {
  scrollLeft: number;
  clientWidth: number;
  scrollWidth: number;
};

type ScrollEdges = { start: boolean; end: boolean };
