import type { AIClient } from './client.js';
import type { MetricReport } from './metric-report.js';
import { record } from './table-policy.js';

export type MetricFact = 'total' | 'baseline' | 'difference' | 'growth' | 'movingAverage' | 'cumulative';
export interface MetricEvidence {
  metricId: string;
  period: string;
  facts: { reference: MetricFact; value: string }[];
}

/** Project only explicitly allowed, non-missing aggregate values for a provider. */
export function metricEvidence(report: MetricReport, allowed: readonly MetricFact[]): MetricEvidence {
  const { metric, period } = report.query;
  if (!/^[\p{L}\p{N}_-]{1,64}$/u.test(metric.id)) throw new TypeError('Invalid metric identifier');
  const facts: MetricEvidence['facts'] = [];
  const keys: MetricFact[] = ['total', 'baseline', 'difference', 'growth', 'movingAverage', 'cumulative'];
  for (const reference of keys) {
    if (!allowed.includes(reference)) continue;
    const { value } = reference === 'total' ? report.total : report.periods[reference];
    if (value !== null) facts.push({ reference, value });
  }
  return { metricId: metric.id, period: period.month, facts };
}

export interface MetricExplanation {
  metricId: string;
  period: string;
  reference: MetricFact;
  value: string;
  kind: 'observed' | 'difference' | 'estimate' | 'hypothesis';
}

function factKind(reference: unknown) {
  return reference === 'difference' || reference === 'growth' ? 'difference' : 'observed';
}

/**
 * Never render free-form provider claims. Return only the exact matched number
 * and a presentation category. Hosts supply localized, non-causal templates.
 */
export function verifyMetricExplanation(
  evidence: MetricEvidence, candidate: unknown,
): MetricExplanation {
  const { metricId, period, reference, kind: claim, value } = record(candidate,
    ['metricId', 'period', 'reference', 'kind', 'value']);
  const fact = evidence.facts.find(item => item.reference === reference);
  const kind = claim === 'estimate' || claim === 'hypothesis' ? claim : factKind(reference);
  if (metricId !== evidence.metricId || period !== evidence.period || !fact || value !== fact.value ||
      claim !== kind) throw new Error('Unsupported metric claim');
  return { metricId, period, reference: fact.reference, value: fact.value, kind };
}

/** A provider can select evidence, not invent prose, figures, dimensions, or filters. */
export async function requestMetricExplanation(
  client: AIClient, report: MetricReport, allowed: readonly MetricFact[],
): Promise<MetricExplanation> {
  const evidence = metricEvidence(report, allowed);
  if (!evidence.facts.length) throw new Error('No permitted metric facts');
  const { object } = await client.generateObject({
    system: 'Return one JSON object. Copy metricId, period and one exact reference/value pair as strings. ' +
      'Use kind difference for growth and difference, observed otherwise. No prose, estimates or inference.',
    prompt: JSON.stringify(evidence),
    schema: {
      type: 'object', additionalProperties: false, required: ['metricId', 'period', 'reference', 'value', 'kind'],
      properties: {
        metricId: { enum: [evidence.metricId] }, period: { enum: [evidence.period] },
        reference: { enum: evidence.facts.map(fact => fact.reference) },
        value: { enum: [...new Set(evidence.facts.map(fact => fact.value))] },
        kind: { enum: [...new Set(evidence.facts.map(fact => factKind(fact.reference)))] },
      },
    },
  });
  const claim = verifyMetricExplanation(evidence, object);
  if (claim.kind !== factKind(claim.reference)) throw new Error('Expected a measured fact');
  return claim;
}

export type MetricExecution = 'local' | 'worker' | 'server';

/** Choose before fetching any records. Confidential sources stay on the server. */
export function planMetricExecution(count: number, options: {
  confidential?: boolean; localRows?: number; workerRows?: number;
} = {}): MetricExecution {
  const { localRows = 5000, workerRows = 100_000 } = options;
  if (![count, localRows, workerRows].every(n => Number.isSafeInteger(n) && n >= 0) || localRows > workerRows) {
    throw new RangeError('Invalid metric execution limits');
  }
  if (options.confidential || count > workerRows) return 'server';
  return count > localRows ? 'worker' : 'local';
}
