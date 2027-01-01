import { useEffect, useRef, useState, type FormEvent } from 'react';
import { amount, categories, locked, stages, type Category, type Project } from './projects';

export type DialogRequest = { action: 'add' } | { action: 'view' | 'edit' | 'remove'; project: Project };

export function ProjectDialog({ request, close, submit }: {
  request: DialogRequest;
  close: () => void;
  submit: (project: Project | null) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const project = request.action === 'add' ? undefined : request.project;
  const view = request.action === 'view';
  const fixed = view || (!!project && locked.has(project.id));
  const remove = request.action === 'remove';
  const [category, setCategory] = useState<Category>(project?.category ?? '制作');
  const [error, setError] = useState('');

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  function dismiss() {
    // Release native modal focus before asking the opener to restore it.
    dialog.current!.close();
    close();
  }

  function confirm(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (fixed) return dismiss();
    if (remove) {
      dialog.current!.close();
      return submit(null);
    }
    const form = new FormData(e.currentTarget);
    const name = String(form.get('name')).trim();
    const estimate = amount(String(form.get('estimate')));
    const actual = amount(String(form.get('actual')));
    const stage = String(form.get('stage'));
    const reference = String(form.get('reference'));
    const due = String(form.get('due'));
    const rating = Number(form.get('rating')) || null;
    if (!name) return setError('案件名を入力してください。');
    if (estimate === null || actual === null) return setError('金額は 0 から 999,999,999 までの整数で入力してください。');
    dialog.current!.close();
    submit({ id: project?.id ?? '', name, category, stage, reference, due, rating, estimate: Number(estimate), actual: Number(actual) });
  }

  return (
    <dialog className="ops-dialog" aria-labelledby="ops-dialog-title" ref={dialog} onCancel={e => { e.preventDefault(); dismiss(); }}>
      <form onSubmit={confirm}>
        <h2 id="ops-dialog-title">{remove ? '案件の削除' : view ? '案件の確認' : project ? '案件の詳細' : '案件の追加'}</h2>
        {project && <p>{project.id}　{project.name || '名称未設定'}</p>}
        {remove ? (
          <p>この案件を一覧から削除しますか。「元に戻す」で復元できます。</p>
        ) : (
          <fieldset disabled={fixed}>
            <label>案件名<input name="name" required maxLength={60} defaultValue={project?.name} /></label>
            <div>
              <label>区分
                <select value={category} disabled={!!project} onChange={e => setCategory(e.target.value as Category)}>
                  {categories.map(value => <option key={value}>{value}</option>)}
                </select>
              </label>
              <label>進捗
                <select key={category} name="stage" defaultValue={project?.stage}>
                  {stages[category].map(value => <option key={value}>{value}</option>)}
                </select>
              </label>
            </div>
            <div>
              <label>見積（円）<input name="estimate" required inputMode="numeric" defaultValue={project?.estimate ?? 0} /></label>
              <label>実績（円）<input name="actual" required inputMode="numeric" defaultValue={project?.actual ?? 0} /></label>
            </div>
            <div>
              <label>期限日<input type="date" name="due" min="1000-01-01" max="9999-12-31" defaultValue={project?.due} /></label>
              <label>評価（5段階）
                <select name="rating" defaultValue={project?.rating ?? ''}>
                  <option value="">未評価</option>
                  {[1, 2, 3, 4, 5].map(n => <option key={n}>{n}</option>)}
                </select>
              </label>
            </div>
            <label>参照コード<input name="reference" maxLength={40} defaultValue={project?.reference} /></label>
          </fieldset>
        )}
        {fixed && <p>{view && !locked.has(request.project.id) ? '閲覧専用です。編集するには一覧の「詳細」を開いてください。' : '確定済みのため変更できません。'}</p>}
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" onClick={dismiss}>{fixed ? '閉じる' : 'キャンセル'}</button>
          {!fixed && <button type="submit" className={remove ? 'ops-danger' : 'ops-primary'}>
            {remove ? '削除する' : project ? '変更を反映' : '追加する'}
          </button>}
        </footer>
      </form>
    </dialog>
  );
}
