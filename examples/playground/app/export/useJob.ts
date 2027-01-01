import { useEffect, useRef, useState } from 'react';
import { runWorkerTask, WorkerTaskError } from '@ai-path/tb-io';
import { type Job, type JobOutputs, type JobResponse } from './jobs';

export const tooLarge = '読み込み上限を超えました。行またはシート単位で分けて、ファイルを再選択してください。';

export async function runJob<J extends Job>(job: J, signal: AbortSignal, timeoutMs = 10_000): Promise<JobOutputs[J['kind']]> {
  const reply = await runWorkerTask<JobResponse<J['kind']>>(
    () => new Worker(new URL('./processor.worker.ts', import.meta.url), { type: 'module' }),
    job, { signal, timeoutMs },
  );
  if (reply.ok) return reply.value;
  if (reply.code === 'limit') {
    const hint = job.kind === 'inspect' ? tooLarge : '処理の上限を超えました。対象範囲を小さくしてください。';
    throw new JobNotice(hint + '（' + reply.limit + '）');
  }
  if (reply.code === 'pattern') throw new JobNotice('正規表現を確認してください。');
  throw new JobNotice('読み込めませんでした。暗号化されていない XLSX ファイルを選んでください。');
}

export class JobNotice extends Error {}

// Only the most recent request may publish a result. Each panel owns its worker.
export function useJob() {
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => () => pending.current?.abort(), []);

  const cancel = (silent = false) => {
    pending.current?.abort();
    pending.current = null;
    setBusy(false);
    setError(silent ? '' : '中止しました。確定済みの内容は変わりません。');
  };

  const start = async <T,>(work: (signal: AbortSignal) => Promise<T>, done: (value: T) => void) => {
    pending.current?.abort();
    const task = new AbortController();
    pending.current = task;
    setBusy(true);
    setError('');
    try {
      const value = await work(task.signal);
      if (!task.signal.aborted) done(value);
    } catch (cause) {
      if (task.signal.aborted) return;
      setError(cause instanceof JobNotice ? cause.message :
        cause instanceof WorkerTaskError && cause.reason === 'timeout'
          ? '制限時間で中止しました。対象範囲または制限時間を変更してください。'
          : '処理を完了できませんでした。ブラウザの保存設定と空き容量をご確認ください。');
    } finally {
      if (!task.signal.aborted) {
        pending.current = null;
        setBusy(false);
      }
    }
  };
  return { start, cancel, busy, error };
}
