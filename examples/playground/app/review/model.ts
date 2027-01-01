import type { AdvisorLimits, AdvisorProfile, TableDecision, TableReview, advisorLimits } from '@ai-path/tb-ai';
import type { DesignTemplate } from '@ai-path/tb-react';

export const titles = {
  minimal: 'ミニマル', inventory: '在庫管理', inspection: '検査台帳',
  accessible: '高コントラスト', print: '印刷向け',
} satisfies Partial<Record<DesignTemplate, string>>;
export type Style = keyof typeof titles;
export type Target = 'personal' | 'shared';
export type Item = { name: string; quantity: number; minimum: number };
export const samples: Item[] = [
  { name: '青い封筒', quantity: 18, minimum: 20 },
  { name: '梱包テープ', quantity: 32, minimum: 24 },
  { name: '厚紙', quantity: 52, minimum: 30 },
  { name: 'ラベル', quantity: 26, minimum: 20 },
];

export interface ReviewState {
  scope: string;
  expiresAt: number;
  rows: Item[];
  stockRevision: number;
  versions: Record<Target, number>;
  settings: Record<Target, Style>;
  canRestore: Record<Target, boolean>;
  canShare: boolean;
  review?: Pick<TableReview, 'target' | 'version' | 'ticket' | 'expiresAt' | 'operation'> & { before: Style; after: Style };
  history: Pick<TableDecision, 'operation' | 'result' | 'version' | 'target' | 'at'>[];
  profile: AdvisorProfile;
  budget: ReturnType<typeof advisorLimits>;
  organization: AdvisorLimits;
  usage: { calls: number; credits: number };
  tools: { output?: unknown; available: string[]; calls: number; maxCalls: number };
  peer: { status: 'online' | 'paused' | 'removed'; visibleUntil: number; pending: number; canResume: boolean; conflict?: { revision: number; quantity: number } };
  result: string;
}
