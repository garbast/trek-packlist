import { useEffect, useRef, useState } from 'preact/hooks';
import { ApiError, call } from '../api';
import type { TrekContext } from '../context';
import { t, type MessageKey } from '../i18n';
import { parseLighterPack, type ImportError, type ImportRow } from '../../shared/lighterpack';

export type ImportTarget = { kind: 'closet' } | { kind: 'list'; listId: string };

interface Props {
  ctx: TrekContext;
  target: ImportTarget;
  /** Called once all batches succeeded. */
  onDone?(): void;
}

interface BatchResult {
  created: number;
  matched: number;
  duplicate?: boolean;
}

const BATCH_SIZE = 25;
const BASE_CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF'];

const readText = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });

function failureReason(err: unknown): string {
  const code = err instanceof ApiError ? err.code : 'internal';
  return code === 'bad_request' ? t('import.rejected') : t(`error.${code}` as MessageKey);
}

export function ImportDialog({ ctx, target, onDone }: Props) {
  const [parsed, setParsed] = useState<{ rows: ImportRow[]; errors: ImportError[] } | null>(null);
  const [closetNotEmpty, setClosetNotEmpty] = useState(false);
  const [currency, setCurrency] = useState(ctx.currency ?? 'EUR');
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState('');
  const [result, setResult] = useState('');
  const [error, setError] = useState('');
  const [finished, setFinished] = useState(false);
  const [started, setStarted] = useState(false);
  // One importId per chosen file; a repeated click resumes at the first unsent batch.
  const session = useRef({ importId: '', next: 0, created: 0, matched: 0, currency: '' });

  const isCloset = target.kind === 'closet';
  useEffect(() => {
    if (!isCloset) return;
    call<boolean>('closetIsEmpty', {}).then(
      (empty) => setClosetNotEmpty(!empty),
      () => {},
    );
  }, [isCloset]);

  const currencies = [...new Set([...BASE_CURRENCIES, currency])];

  const pickFile = async (file: File | undefined) => {
    setResult('');
    setError('');
    setProgress('');
    setFinished(false);
    setStarted(false);
    session.current = { importId: '', next: 0, created: 0, matched: 0, currency: '' };
    if (!file) return setParsed(null);
    try {
      setParsed(parseLighterPack(await readText(file)));
    } catch {
      setParsed(null);
      setError(t('import.readFailed'));
    }
  };

  const sendBatch = (op: string, body: Record<string, unknown>) => call<BatchResult>(op, body);

  const start = async () => {
    if (!parsed) return;
    const state = session.current;
    if (!state.importId) {
      state.importId = crypto.randomUUID();
      state.currency = currency;
    }
    const { importId } = state;
    const op = isCloset ? 'importIntoCloset' : 'importIntoList';
    const batches: ImportRow[][] = [];
    for (let i = 0; i < parsed.rows.length; i += BATCH_SIZE) batches.push(parsed.rows.slice(i, i + BATCH_SIZE));

    setRunning(true);
    setError('');
    setResult('');
    setStarted(true);
    for (let batchNo = state.next; batchNo < batches.length; batchNo++) {
      const rows = batches[batchNo]!;
      setProgress(t('import.progress', { n: batchNo + 1, total: batches.length }));
      const body = { importId, batchNo, currency: state.currency, rows, ...(target.kind === 'list' ? { listId: target.listId } : {}) };
      let outcome: BatchResult;
      try {
        outcome = await sendBatch(op, body);
      } catch {
        try {
          outcome = await sendBatch(op, body);
        } catch (err) {
          setError(
            t('import.failed', { n: batchNo + 1, total: batches.length, reason: failureReason(err), created: state.created, matched: state.matched }),
          );
          setProgress('');
          setRunning(false);
          return;
        }
      }
      if (!outcome.duplicate) {
        state.created += outcome.created;
        state.matched += outcome.matched;
      }
      state.next = batchNo + 1;
    }
    setFinished(true);
    setProgress('');
    setResult(t('import.done', { created: state.created, matched: state.matched }));
    setRunning(false);
    onDone?.();
  };

  const categories = parsed ? new Set(parsed.rows.map((r) => r.category).filter(Boolean)).size : 0;

  return (
    <section class="trek-glass trek-stack" style="padding:12px">
      <h2 class="trek-subtitle">{t('import.title')}</h2>
      <label class="trek-stack">
        {t('import.file')}
        <input
          type="file"
          class="trek-input"
          accept=".csv,text/csv"
          disabled={running}
          onChange={(e) => void pickFile(e.currentTarget.files?.[0])}
        />
      </label>

      {parsed && (
        <div class="trek-stack">
          {parsed.rows.length > 0 ? (
            <p>
              {t('import.ready', { count: parsed.rows.length })} · {t('import.categories', { count: categories })}
            </p>
          ) : (
            <p class="trek-muted">{t('import.noRows')}</p>
          )}
          {parsed.errors.length > 0 && (
            <div>
              <p class="trek-muted">{t('import.errors')}</p>
              <ul>
                {parsed.errors.map((e, i) => (
                  <li key={i}>{e.line > 0 ? t('import.errorLine', { line: e.line, message: e.message }) : e.message}</li>
                ))}
              </ul>
            </div>
          )}
          {isCloset && closetNotEmpty && parsed.rows.length > 0 && (
            <p class="trek-muted" role="status">
              {t('import.closetNotEmpty')}
            </p>
          )}
          <div class="trek-cluster">
            <label class="trek-cluster">
              {t('item.currency')}
              <select
                class="trek-select"
                value={currency}
                disabled={running || started}
                onChange={(e) => setCurrency(e.currentTarget.value)}
              >
                {currencies.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              class="trek-btn trek-btn--primary"
              disabled={running || finished || parsed.rows.length === 0}
              onClick={() => void start()}
            >
              {t('import.start')}
            </button>
          </div>
        </div>
      )}

      {progress && <p class="trek-muted" role="status">{progress}</p>}
      {result && <p role="status">{result}</p>}
      {error && (
        <p class="trek-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
