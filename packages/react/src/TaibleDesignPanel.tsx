import { useId, useState } from 'react';
import { columnWidthPresets, type ColumnWidthPreset } from './column-sizing.js';
import { allowedColumns, columnRoleRules, type ColumnRole } from './table-presentation.js';
import { designTemplates, templateOptions, useDesignTheme, type GridDesign } from './design.js';
import { uiText, type Locale } from './i18n.js';
import { surfaceCss, surfaceMaterial, surfaceTokens } from './surface.js';

export interface ColumnWidthControls {
  /** Labels are for display only. Use the grid's leaf id or field for column. */
  columns: readonly { readonly column: string; readonly label: string }[];
  value: readonly ColumnRole[];
  /** The changed id is omitted when returning all columns to automatic sizing. */
  onChange: (next: ColumnRole[], column?: string) => void;
  /** Clear manual resize overrides while preserving the chosen presets. */
  onResetManualWidths?: () => void;
}

export interface TaibleDesignPanelProps {
  /** Optional controlled column role editor. Independent of template resets. */
  columnWidths?: ColumnWidthControls;
  /** Controlled design. Apply changes by passing the next design back in. */
  design: GridDesign;
  onChange: (next: GridDesign) => void;
  /** Reset target. Defaults to the current template without overrides. */
  resetDesign?: GridDesign;
  locale?: Locale;
  title?: string;
  /** CSP nonce for the built-in presentation rules. */
  nonce?: string;
}

const css = surfaceCss + `
.tb-design-panel {
  box-sizing:border-box; min-width:0; max-width:100%; padding:1em; border:1px solid var(--tb-edge);
  line-height:1.45; overflow-wrap:anywhere; container:tb-design / inline-size
}
.tb-design-panel header { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:.5em }
.tb-design-panel h3 { margin:0; font:inherit; font-size:1.1em; font-weight:650 }
.tb-design-fields, .tb-design-padding {
  display:grid; gap:.7em 1em; grid-template-columns:repeat(auto-fit,minmax(min(100%,11em),1fr)); margin-top:1em
}
.tb-design-panel label { min-width:0; display:flex; flex-direction:column; gap:.3em; font-weight:500 }
.tb-design-panel :is(button,select,input) {
  margin:0; box-sizing:border-box; padding:.42em .55em; background:var(--tb-paper); color:inherit;
  font:inherit; font-weight:400; border:1px solid var(--tb-edge); border-radius:calc(var(--tb-radius) * .5);
  min-height:2.55em; min-width:0; max-width:100%; accent-color:var(--tb-accent)
}
.tb-design-panel :is(button,select,input[type=checkbox]) { cursor:pointer }
.tb-design-panel button:hover { border-color:var(--tb-accent) }
.tb-design-panel label.tb-design-reduce { flex-direction:row; gap:.5em; align-items:center; align-self:end; min-height:2.55em }
.tb-design-panel input[type=checkbox] { flex:none; width:1.15em; height:1.15em; min-height:0; padding:0 }
.tb-design-panel input[aria-invalid=true] { outline:2px dashed currentColor; outline-offset:-4px }
.tb-design-panel fieldset { margin:1.3em 0 0; padding:0; min-inline-size:0; border:0; border-top:1px solid var(--tb-edge) }
.tb-design-panel legend { font-weight:600; padding:0 .6em 0 0 }
.tb-design-widths { display:flex; flex-wrap:wrap; align-items:end; gap:.7em; margin-top:.45em }
.tb-design-widths label { flex:1 1 10em }
.tb-design-padding { display:flex; flex-wrap:wrap; margin-top:.45em; align-items:flex-end }
.tb-design-padding label { flex:1 1 5.5em }
.tb-design-padding label:last-of-type { flex:2 1 11.5em }
.tb-design-panel input[type=number] { font-variant-numeric:tabular-nums }
@container tb-design (min-width:48em) {
  .tb-design-fields { grid-template-columns:repeat(4,minmax(0,1fr)) }
}
@container tb-design (max-width:48em) {
  .tb-design-fields, .tb-design-widths { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)) }
  .tb-design-padding { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); column-gap:.6em }
  .tb-design-padding :is(label:last-of-type, button) { grid-column:span 2 }
}
@container tb-design (max-width:24em) {
  .tb-design-fields, .tb-design-widths { grid-template-columns:1fr }
  .tb-design-widths label, .tb-design-fields label:not(.tb-design-reduce) { display:grid; grid-template-columns:6.2em minmax(0,1fr); align-items:center }
  .tb-design-fields .tb-design-reduce { justify-self:end }
  .tb-design-padding :is(label:last-of-type, button) { grid-column:span 4 }
}
@container tb-design (max-width:17em) {
  .tb-design-widths label, .tb-design-fields label:not(.tb-design-reduce) { grid-template-columns:1fr }
  .tb-design-padding label { grid-column:span 2 }
}
@media (pointer:coarse) {
  .tb-design-panel :is(button,select,input[type=number]) { min-height:42px }
}
@media print { .tb-design-panel { display:none } }
`;

interface PixelFieldProps {
  label: string;
  value: number;
  min?: number;
  max: number;
  integer?: boolean;
  change: (value: number | undefined) => void;
}

/** Keep incomplete numbers local so an intermediate digit never escapes into a design. */
function PixelField({ label, value, min = 0, max, integer, change }: PixelFieldProps) {
  const [draft, setDraft] = useState<string>();
  return (
    <label>
      {label}
      <input
        type="number" title={min + '–' + max + ' px'} inputMode={integer ? 'numeric' : 'decimal'} min={min} max={max} step={integer ? 1 : 'any'}
        value={draft ?? value} aria-invalid={draft !== undefined && draft !== ''}
        onChange={event => {
          const { value: raw, valueAsNumber: number } = event.currentTarget;
          if (!raw || !Number.isFinite(number) || number < min || number > max || (integer && !Number.isInteger(number))) {
            setDraft(raw);
            return;
          }
          setDraft(undefined);
          change(number);
        }}
        onBlur={() => {
          if (draft === '') change(undefined);
          setDraft(undefined);
        }}
      />
    </label>
  );
}

const fields = {
  mode: ['light', 'dark', 'system'],
  density: ['compact', 'comfortable', 'spacious'],
  font: ['system', 'sans', 'serif', 'mono'],
  material: ['solid', 'glass'],
  verticalAlign: ['top', 'middle', 'bottom'],
} as const;
const sides = ['top', 'right', 'bottom', 'left'] as const;

const presets = Object.keys(columnWidthPresets) as ColumnWidthPreset[];

function WidthFields({ columns, value, onChange, onResetManualWidths, locale }: ColumnWidthControls & { locale?: Locale }) {
  const [selected, select] = useState<string>();
  const fields = allowedColumns(columns.map(field => field.column));
  const rules = columnRoleRules(fields, value);
  if (!columns.length) return null;
  const column = selected && fields.has(selected) ? selected : columns[0]!.column;
  function change(role: ColumnWidthPreset | undefined) {
    const next = value.filter(entry => entry.column !== column);
    if (role) next.push({ column, role });
    onChange(next, column);
  }
  return (
    <fieldset>
      <legend>{uiText(locale, 'widths.title')}</legend>
      <div className="tb-design-widths">
        <label>
          {uiText(locale, 'widths.column')}
          <select value={column} onChange={event => select(event.target.value)}>
            {columns.map(field => <option key={field.column} value={field.column}>{field.label}</option>)}
          </select>
        </label>
        <label>
          {uiText(locale, 'widths.role')}
          <select value={rules[column] ?? ''} onChange={event => change(presets[event.target.selectedIndex - 1])}>
            <option value="">{uiText(locale, 'widths.auto')}</option>
            {presets.map(role => <option key={role} value={role}>{uiText(locale, `widths.${role}`)}</option>)}
          </select>
        </label>
        {onResetManualWidths && <button type="button" onClick={onResetManualWidths}>{uiText(locale, 'widths.release')}</button>}
        <button type="button" onClick={() => onChange([])}>{uiText(locale, 'widths.clear')}</button>
      </div>
    </fieldset>
  );
}

/** Reusable presentation controls. No grid references, persistence or row access are required. */
export function TaibleDesignPanel({ design, onChange, resetDesign, locale, title, nonce, columnWidths }: TaibleDesignPanelProps) {
  const heading = useId();
  const theme = useDesignTheme(design);
  const defaults = templateOptions(design.template);
  function update<K extends keyof GridDesign>(key: K, value: GridDesign[K]) {
    const next = { ...design };
    if (value === undefined) delete next[key];
    else next[key] = value;
    onChange(next);
  }

  function select(field: keyof typeof fields) {
    const label = (option: typeof fields[typeof field][number]) =>
      uiText(locale, `design.${field}.${option}` as Parameters<typeof uiText>[1]);
    return (
      <label>
        {uiText(locale, `design.${field}`)}
        <select value={design[field] ?? ''} onChange={event =>
          update(field, fields[field].find(option => option === event.currentTarget.value))}>
          <option value="">{uiText(locale, 'design.default', { value: label(defaults[field]) })}</option>
          {fields[field].map(option => (
            <option key={option} value={option}>{label(option)}</option>
          ))}
        </select>
      </label>
    );
  }

  return (
    <section className="tb-design-panel tb-controls" aria-labelledby={heading}
      lang={locale?.id} data-material={surfaceMaterial(theme)}
      style={{ ...surfaceTokens(theme), color: theme.textColor, fontFamily: 'system-ui, sans-serif' }}>
      <style nonce={nonce}>{css}</style>
      <header>
        <h3 id={heading}>{title ?? uiText(locale, 'design.title')}</h3>
        <button type="button" onClick={() => onChange(resetDesign ?? { template: design.template })}>
          {uiText(locale, 'design.reset')}
        </button>
      </header>
      <div className="tb-design-fields">
        <label>
          {uiText(locale, 'design.template')}
          <select value={design.template} onChange={event =>
            onChange({ ...design, template: designTemplates[event.currentTarget.selectedIndex]! })}>
            {designTemplates.map(template => (
              <option key={template} value={template}>{uiText(locale, `design.template.${template}`)}</option>
            ))}
          </select>
        </label>
        {select('mode')}
        {select('density')}
        {select('font')}
        <PixelField label={uiText(locale, 'design.fontSize')} value={theme.fontSize}
          min={10} max={32} integer change={size => update('fontSize', size)} />
        <PixelField label={uiText(locale, 'design.borderRadius')} value={theme.borderRadius ?? 0}
          max={32} change={radius => update('borderRadius', radius)} />
        {select('material')}
        <label className="tb-design-reduce">
          <input type="checkbox" checked={design.reduceTransparency ?? false}
            onChange={event => update('reduceTransparency', event.currentTarget.checked)} />
          {uiText(locale, 'design.reduceTransparency')}
        </label>
      </div>
      <fieldset>
        <legend>{uiText(locale, 'design.padding')}</legend>
        <div className="tb-design-padding">
          {sides.map(side => (
            <PixelField key={side} label={uiText(locale, `design.padding.${side}`)} max={256}
              value={theme.cellPadding?.[side] ?? (side === 'left' || side === 'right' ? theme.cellPaddingX : 0)}
              change={value => {
                const padding = { ...design.cellPadding };
                if (value === undefined) delete padding[side];
                else padding[side] = value;
                update('cellPadding', Object.keys(padding).length ? padding : undefined);
              }} />
          ))}
          {select('verticalAlign')}
          <button type="button" onClick={() => update('cellPadding', undefined)}>
            {uiText(locale, 'design.padding.reset')}
          </button>
        </div>
      </fieldset>
      {columnWidths && <WidthFields {...columnWidths} locale={locale} />}
    </section>
  );
}
