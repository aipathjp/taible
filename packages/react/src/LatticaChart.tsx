/**
 * LatticaChart — a small canvas chart component (line / bar / pie). It computes
 * the layout with `@ai-path/tb-core`'s `layoutChart` and paints it via
 * {@link paintChart}. Standalone and theme-aware; consumers place it anywhere
 * (e.g. next to a grid driven by the same data).
 */

import { useEffect, useRef, type ReactElement } from 'react';
import { layoutChart, type ChartSpec } from '@ai-path/tb-core';
import { resolveTheme, type GridTheme } from './theme.js';
import { paintWithLegend, positionLegend } from './chart-painter.js';
import { canvasTarget } from './canvas-target.js';

export interface LatticaChartProps {
  spec: Omit<ChartSpec, 'width' | 'height'>;
  width?: number;
  height?: number;
  theme?: Partial<GridTheme>;
  'data-testid'?: string;
}

export function LatticaChart(props: LatticaChartProps): ReactElement {
  const { spec, width = 360, height = 220 } = props;
  const theme = resolveTheme(props.theme);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const target = canvasTarget(canvasRef.current);
    if (!target) return;
    const { canvas, ctx, dpr } = target;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    // Measure once, before the plot geometry is fixed. Wrapped labels need
    // their own space above the data, including for a caller-supplied inset.
    const legend = positionLegend(ctx, spec.series.map(series => series.name), theme, width, spec.padding?.left ?? 44);
    const top = Math.max(spec.padding?.top ?? 12, legend.height);
    const layout = layoutChart({ ...spec, width, height, padding: { ...spec.padding, top } });
    paintWithLegend(ctx, layout, theme, { width, height, dpr }, legend);
  });

  return (
    <canvas
      ref={canvasRef}
      role="img"
      data-testid={props['data-testid'] ?? 'lattica-chart'}
      aria-label={`${spec.kind} chart`}
    />
  );
}
