/**
 * Smart fill (Phase A4).
 *
 * Given a handful of `input -> output` examples, infer the transformation and
 * apply it to a set of remaining inputs. The inference is deliberately
 * deterministic: {@link inferRule} tries a small, ordered family of pure rules
 * (identity, upper/lower-casing, prefixing, suffixing, splitting on a
 * separator) and only returns one when it explains *every* example. When no
 * deterministic rule fits, {@link smartFill} falls back to the injected
 * {@link AIClient}; with neither a rule nor a client it throws. Keeping the
 * happy path model-free makes the common case fast, free and fully testable.
 */

import type { AIClient } from './client.js';

/** A deterministic transformation inferred from examples. */
export type FillRule =
  | { kind: 'identity' }
  | { kind: 'upper' }
  | { kind: 'lower' }
  | { kind: 'prefix'; text: string }
  | { kind: 'suffix'; text: string }
  | { kind: 'splitField'; sep: string; index: number };

/** A single `input -> output` demonstration. */
export interface FillExample {
  input: string;
  output: string;
}

/** Result shape the model is asked to return on the AI fallback path. */
interface SmartFillObject {
  values: string[];
}

const SMART_FILL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['values'],
  properties: {
    values: { type: 'array', items: { type: 'string' } },
  },
} as const;

/** Candidate separators tried, in order, for the `splitField` rule. */
const SPLIT_SEPARATORS = [',', '\t', ' ', '-', '_', '/', '|', ';', ':', '.'] as const;

/** True when `rule` reproduces `output` from `input` for every example. */
function fitsAll(rule: FillRule, examples: readonly FillExample[]): boolean {
  return examples.every((ex) => applyRule(rule, ex.input) === ex.output);
}

/** Infer candidates once. Verify their complete output, including the first example. */
function inferAffix(first: FillExample, examples: readonly FillExample[]): FillRule | null {
  const length = first.output.length - first.input.length;
  if (length <= 0) return null;
  const prefix: FillRule = { kind: 'prefix', text: first.output.slice(0, length) };
  if (fitsAll(prefix, examples)) return prefix;
  const suffix: FillRule = { kind: 'suffix', text: first.output.slice(-length) };
  return fitsAll(suffix, examples) ? suffix : null;
}

/**
 * Try to derive a `splitField` rule: split each input on a separator and take
 * a fixed index. Separators and indices are searched in a stable order and the
 * first combination consistent with every example wins.
 */
function inferSplitField(first: FillExample, examples: readonly FillExample[]): FillRule | null {
  for (const sep of SPLIT_SEPARATORS) {
    // Only consider separators that actually appear in the first input, so we
    // don't manufacture a degenerate single-part split.
    const parts = first.input.split(sep);
    if (parts.length < 2) {
      continue;
    }
    for (let index = 0; index < parts.length; index++) {
      const rule: FillRule = { kind: 'splitField', sep, index };
      if (fitsAll(rule, examples)) {
        return rule;
      }
    }
  }
  return null;
}

/**
 * Infer a {@link FillRule} from examples, trying rule kinds in priority order
 * (identity → upper → lower → prefix → suffix → splitField). Returns the first
 * rule that reproduces every example, or `null` when none fit (including the
 * empty example set, which is unconstrained and so inferable as nothing).
 */
export function inferRule(examples: readonly FillExample[]): FillRule | null {
  // Array.every skips holes. Reject malformed examples before testing a
  // candidate or passing anything to a provider on the fallback path.
  for (const sample of examples) {
    if (typeof sample?.input !== 'string' || typeof sample.output !== 'string') {
      throw new TypeError('Expected an input and output string for every example');
    }
  }
  const first = examples[0];
  if (first === undefined) {
    return null;
  }

  const identity: FillRule = { kind: 'identity' };
  if (fitsAll(identity, examples)) {
    return identity;
  }

  const upper: FillRule = { kind: 'upper' };
  if (fitsAll(upper, examples)) {
    return upper;
  }

  const lower: FillRule = { kind: 'lower' };
  if (fitsAll(lower, examples)) {
    return lower;
  }

  return inferAffix(first, examples) ?? inferSplitField(first, examples);
}

/** Apply a {@link FillRule} to a single input string. */
export function applyRule(rule: FillRule, input: string): string {
  switch (rule.kind) {
    case 'identity':
      return input;
    case 'upper':
      return input.toUpperCase();
    case 'lower':
      return input.toLowerCase();
    case 'prefix':
      return rule.text + input;
    case 'suffix':
      return input + rule.text;
    case 'splitField': {
      const parts = input.split(rule.sep);
      return parts[rule.index] ?? '';
    }
  }
}

/**
 * Fill `inputs` by transforming each one the way the `examples` demonstrate.
 *
 * Prefers a deterministic rule from {@link inferRule}; when none fits it asks
 * the injected {@link AIClient} for a `{ values: string[] }` object. Throws
 * when there is neither a deterministic rule nor a client to fall back on.
 */
export async function smartFill(
  examples: readonly FillExample[],
  inputs: readonly string[],
  client?: AIClient,
): Promise<string[]> {
  const rule = inferRule(examples);
  if (rule !== null) {
    return inputs.map((input) => applyRule(rule, input));
  }

  if (client === undefined) {
    throw new Error('no rule and no client');
  }

  const exampleLines = examples.map((ex) => `${ex.input} -> ${ex.output}`).join('\n');
  const inputLines = inputs.map((input) => `${input}`).join('\n');
  const { object } = await client.generateObject<SmartFillObject>({
    system:
      'You infer a transformation from input->output examples and apply it to new inputs. Return only the transformed values, one per input, in order.',
    prompt: `Examples:\n${exampleLines}\n\nApply the same transformation to these inputs (return ${inputs.length} values in order):\n${inputLines}`,
    schema: SMART_FILL_SCHEMA,
  });
  // Guard the model output: a wrong-length response falls back to the inputs
  // unchanged (mirrors the defensive contract in text-ops).
  if (!Array.isArray(object.values) || object.values.length !== inputs.length) {
    return [...inputs];
  }
  return object.values;
}
