// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { canvasTarget } from './canvas-target.js';
import { LatticaChart } from './LatticaChart.js';

describe('Canvas on a server', () => {
  it('handles a detached ref without a window and renders a labelled chart placeholder', () => {
    expect(canvasTarget(null)).toBeNull();
    const html = renderToStaticMarkup(<LatticaChart spec={{ kind: 'pie', series: [] }} />);
    expect(html).toContain('aria-label="pie chart"');
    expect(html).toContain('<canvas');
  });
});
