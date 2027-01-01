import { useState } from 'react';
import { useLinkedChoices, type LinkedChoicesOptions } from '@ai-path/tb-react';
import type { CellValue } from '@ai-path/tb-core';

const load: LinkedChoicesOptions['load'] = async (key, item, signal) => {
  const { teamsFor } = await import('./rules');
  if (signal.aborted) return [];
  return teamsFor(key, item);
};

interface Props {
  ticket: string;
  item: CellValue;
  assigned: string[];
  commit: (teams: string[]) => void;
  close: () => void;
}

export function Teams({ ticket, item, assigned, commit, close }: Props) {
  const [draft, setDraft] = useState(assigned);
  const { status, choices, unavailable, reload } = useLinkedChoices({ rowKey: ticket, parent: item, load, selected: draft });
  return (
    <div className="entry-teams" role="dialog" aria-label="担当の選択">
      <div className="entry-tools">
        <strong>担当を選択</strong>
        <button type="button" autoFocus onClick={close}>閉じる</button>
      </div>
      {status === 'pending' && <p role="status">候補を確認中…</p>}
      {status === 'empty' && <p>この品目の候補はありません。</p>}
      {status === 'failed' && <p role="alert">取得できません。<button onClick={reload}>再取得</button></p>}
      {unavailable.map(team => (
        <p key={team}>候補外の {team} を保持中
          <button onClick={() => setDraft(draft.filter(value => value !== team))}>解除</button>
        </p>
      ))}
      {choices.map(({ value, label }) => (
        <div key={value} className="entry-team">
          <label>
            <input type="checkbox" checked={draft.includes(value)}
              onChange={e => setDraft(e.target.checked ? [...draft, value] : draft.filter(team => team !== value))} />
            {label}
          </label>
          <label>
            <input type="radio" name="lead" aria-label={label + 'を主担当にする'} checked={draft[0] === value}
              disabled={!draft.includes(value)} onChange={() => setDraft([value, ...draft.filter(team => team !== value)])} />
            主担当
          </label>
        </div>
      ))}
      <button type="button" className="entry-action" disabled={status === 'pending' || status === 'failed'}
        onClick={() => { commit(draft); close(); }}>担当を反映</button>
    </div>
  );
}
