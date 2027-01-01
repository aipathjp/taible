/**
 * AIClient — a thin governance layer over an {@link AIProvider}.
 *
 * It enforces a per-instance call budget and per-request output ceiling,
 * injects the ceiling into requests that omit it, and accumulates token usage
 * across every call so callers can meter cost. The provider itself stays
 * provider-agnostic and is injected by the caller.
 */

import type {
  AIProvider,
  AIUsage,
  GenerateObjectRequest,
  GenerateObjectResult,
  GenerateTextRequest,
  GenerateTextResult,
} from './provider.js';

/** Guard rails applied by {@link AIClient}. */
export interface AILimits {
  /** Positive integer. Used as both the default and maximum request size. */
  maxOutputTokens?: number;
  /** Non-negative integer. Zero disables calls, including retries. */
  maxCalls?: number;
}

function validateLimit(key: keyof AILimits, value: number | undefined): void {
  if (value !== undefined && (!Number.isSafeInteger(value) || value < (key === 'maxCalls' ? 0 : 1))) {
    throw new RangeError(`AIClient: invalid ${key}`);
  }
}

export class AIClient {
  private readonly provider: AIProvider;
  private readonly limits: AILimits;
  private callCount = 0;
  private usage: AIUsage = { inputTokens: 0, outputTokens: 0 };

  constructor(provider: AIProvider, limits: AILimits = {}) {
    this.provider = provider;
    const { maxCalls, maxOutputTokens } = limits;
    validateLimit('maxCalls', maxCalls);
    validateLimit('maxOutputTokens', maxOutputTokens);
    this.limits = { maxCalls, maxOutputTokens };
  }

  /** Reserve a call slot, throwing if the budget is exhausted. */
  private reserveCall(): void {
    if (this.limits.maxCalls !== undefined && this.callCount >= this.limits.maxCalls) {
      throw new Error(`AIClient: maxCalls (${this.limits.maxCalls}) exceeded`);
    }
    this.callCount += 1;
  }

  /** Check the very same request snapshot passed to the provider before reserving a call. */
  private prepare<T extends { maxOutputTokens?: number }>(req: T): T {
    const request = { ...req };
    validateLimit('maxOutputTokens', request.maxOutputTokens);
    const limit = this.limits.maxOutputTokens;
    if (limit !== undefined) {
      if (request.maxOutputTokens === undefined) request.maxOutputTokens = limit;
      else if (request.maxOutputTokens > limit) throw new RangeError(`AIClient: maxOutputTokens (${limit}) exceeded`);
    }
    this.reserveCall();
    return request;
  }

  private accumulate(usage: AIUsage): void {
    this.usage = {
      inputTokens: this.usage.inputTokens + usage.inputTokens,
      outputTokens: this.usage.outputTokens + usage.outputTokens,
    };
  }

  async generateText(req: GenerateTextRequest): Promise<GenerateTextResult> {
    const request = this.prepare(req);
    const result = await this.provider.generateText(request);
    this.accumulate(result.usage);
    return result;
  }

  async generateObject<T>(req: GenerateObjectRequest): Promise<GenerateObjectResult<T>> {
    const request = this.prepare(req);
    const result = await this.provider.generateObject<T>(request);
    this.accumulate(result.usage);
    return result;
  }

  /** Accumulated token usage across all calls. */
  getUsage(): AIUsage {
    return { ...this.usage };
  }

  /** Number of provider calls made so far. */
  getCallCount(): number {
    return this.callCount;
  }

  /** Reset accumulated usage (call count is unaffected). */
  resetUsage(): void {
    this.usage = { inputTokens: 0, outputTokens: 0 };
  }
}
