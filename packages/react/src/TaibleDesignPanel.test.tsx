import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import {
  GridController, TaibleDesignPanel, TaibleGroup, deserializeDesign, designTemplates,
  enUS, jaJP, serializeDesign, type GridDesign,
} from './index.js';

afterEach(cleanup);

function input(label: string) {
  return screen.getByRole<HTMLInputElement>('spinbutton', { name: label });
}
function pixels(label: string, value: string) {
  fireEvent.change(input(label), { target: { value } });
}
function choose(label: string, value: string) {
  fireEvent.change(screen.getByRole('combobox', { name: label }), { target: { value } });
}

describe('TaibleDesignPanel', () => {
  it('updates a shared design with valid serializable patches and retains edits in a live group', () => {
    const controller = new GridController({ rowCount: 2, colCount: 1 });
    controller.setCellText(0, 0, 'Saved');
    const edits = vi.fn();
    const initial: GridDesign = { template: 'sales', accent: '#005a86' };
    function Example() {
      const [design, setDesign] = useState(initial);
      return <>
        <TaibleDesignPanel design={design} resetDesign={initial} locale={jaJP} nonce="test"
          onChange={next => {
            const value = deserializeDesign(serializeDesign(next));
            edits(value);
            setDesign(value);
          }} />
        <TaibleGroup title="Table" design={design} tables={[{ id: 'a', title: 'A', controller }]} />
      </>;
    }
    const { container } = render(<Example />);
    const panel = screen.getByRole('region', { name: '表示設定' });
    expect(panel.lang).toBe('ja-JP');
    expect(panel.querySelector('style')!.getAttribute('nonce')).toBe('test');
    expect(input('角丸 (px)').value).toBe('0');
    const viewport = screen.getByRole('grid');
    expect(within(screen.getByRole('combobox', { name: 'テンプレート' })).getAllByRole('option')).toHaveLength(18);
    for (const template of designTemplates) {
      choose('テンプレート', template);
      expect(edits).toHaveBeenLastCalledWith({ ...initial, template });
      expect(screen.getByRole('grid')).toBe(viewport);
    }
    choose('テンプレート', 'glassNight');
    expect(panel.dataset.material).toBe('glass');
    expect(input('角丸 (px)').value).toBe('22');
    choose('明暗', 'light');
    choose('表示密度', 'compact');
    choose('書体', 'mono');
    choose('質感', 'solid');
    expect(panel.dataset.material).toBe('solid');
    choose('質感', '');
    expect(panel.dataset.material).toBe('glass');
    fireEvent.click(screen.getByLabelText('透明度を抑える'));
    expect(panel.dataset.material).toBe('solid');
    pixels('文字サイズ (px)', '20');
    pixels('角丸 (px)', '0');
    pixels('左', '7.5');
    pixels('上', '11');
    pixels('下', '12');
    pixels('右', '0');
    choose('縦方向の揃え', 'bottom');
    expect(edits).toHaveBeenLastCalledWith({
      template: 'glassNight', accent: '#005a86', mode: 'light', density: 'compact', font: 'mono',
      borderRadius: 0, reduceTransparency: true, fontSize: 20, verticalAlign: 'bottom',
      cellPadding: { top: 11, right: 0, bottom: 12, left: 7.5 },
    });
    expect(controller.getRowHeight(0)).toBe(51);
    expect(container.querySelector<HTMLElement>('.tb-group-panel')!.style.borderRadius).toBe('0px');
    fireEvent.click(screen.getByRole('button', { name: '余白を戻す' }));
    expect(edits.mock.calls.at(-1)![0]).not.toHaveProperty('cellPadding');
    fireEvent.click(screen.getByRole('button', { name: '初期化' }));
    expect(edits).toHaveBeenLastCalledWith(initial);
    expect(controller.getDisplay(0, 0)).toBe('Saved');
    expect(controller.undo.canUndo()).toBe(true);
  });

  it('isolates draft numbers, resets omitted sides and respects an externally controlled value', () => {
    const change = vi.fn();
    const design: GridDesign = { template: 'inventory', fontSize: 18, cellPadding: { left: 16 } };
    const { rerender } = render(<TaibleDesignPanel design={design} onChange={change} title="Workspace" />);
    expect(screen.getByRole('region', { name: 'Workspace' })).toBeTruthy();
    const font = 'Font size (px)';
    for (const invalid of ['1', '42', '17.5']) {
      pixels(font, invalid);
      expect(input(font).getAttribute('aria-invalid')).toBe('true');
      fireEvent.blur(input(font));
      expect(input(font).value).toBe('18');
    }
    expect(change).not.toHaveBeenCalled();
    pixels(font, '26');
    expect(change).toHaveBeenCalledWith({ ...design, fontSize: 26 });
    expect(input(font).value).toBe('18');
    pixels(font, '');
    fireEvent.blur(input(font));
    expect(change).toHaveBeenLastCalledWith({ template: 'inventory', cellPadding: { left: 16 } });
    pixels('Left', '');
    fireEvent.blur(input('Left'));
    expect(change).toHaveBeenLastCalledWith({ template: 'inventory', fontSize: 18 });
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(change).toHaveBeenLastCalledWith({ template: 'inventory' });
    rerender(<TaibleDesignPanel design={{ ...design, cellPadding: { left: 2, right: 4 } }}
      onChange={change} locale={{ ...enUS, messages: { 'design.title': 'Appearance tools' } }} />);
    expect(screen.getByRole('region', { name: 'Appearance tools' })).toBeTruthy();
    pixels('Left', '');
    fireEvent.blur(input('Left'));
    expect(change).toHaveBeenLastCalledWith({ ...design, cellPadding: { right: 4 } });
  });
});
