import { useState, type ChangeEvent } from 'react';

import {
  UploadError,
  confirm,
  presign,
  putWithProgress,
  type ConfirmResponse,
} from './uploadClient';

type State =
  | { step: 'idle' }
  | { step: 'uploading'; progress: number }
  | { step: 'confirming' }
  | { step: 'done'; result: ConfirmResponse }
  | { step: 'error'; message: string };

const PURPOSES = ['dev_test', 'creative_image', 'kyc_document'] as const;

/** Dev-only page at /dev/upload: presign → PUT with progress → confirm → show the file. */
export function UploadTest() {
  const [purpose, setPurpose] = useState<(typeof PURPOSES)[number]>('dev_test');
  const [state, setState] = useState<State>({ step: 'idle' });

  async function upload(file: File) {
    try {
      setState({ step: 'uploading', progress: 0 });
      const presigned = await presign(file, purpose);
      await putWithProgress(presigned, file, (progress) =>
        setState({ step: 'uploading', progress }),
      );
      setState({ step: 'confirming' });
      setState({ step: 'done', result: await confirm(presigned.key) });
    } catch (error) {
      setState({
        step: 'error',
        message: error instanceof UploadError ? error.message : 'Something went wrong',
      });
    }
  }

  function onChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ''; // allow picking the same file again
    if (file) void upload(file);
  }

  const busy = state.step === 'uploading' || state.step === 'confirming';

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: 32, maxWidth: 640 }}>
      <h1>Dev: upload test</h1>
      <p>Only available in development. Uploads go straight to local S3 storage.</p>

      <label style={{ display: 'block', marginBottom: 12 }}>
        Purpose{' '}
        <select
          value={purpose}
          disabled={busy}
          onChange={(e) => setPurpose(e.target.value as (typeof PURPOSES)[number])}
        >
          {PURPOSES.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </label>

      <input type="file" aria-label="File" disabled={busy} onChange={onChange} />

      {state.step === 'uploading' && (
        <p>
          <progress value={state.progress} max={100} aria-label="Upload progress" />{' '}
          {state.progress}%
        </p>
      )}
      {state.step === 'confirming' && <p>Checking the file…</p>}
      {state.step === 'error' && (
        <p role="alert" style={{ color: '#B91C1C' }}>
          {state.message}
        </p>
      )}
      {state.step === 'done' && (
        <section>
          <p>
            Saved as <code>{state.result.key}</code>
          </p>
          {state.result.url ? (
            <img
              src={state.result.url}
              alt="Uploaded file"
              style={{ maxWidth: '100%', border: '1px solid #E2E8F0' }}
            />
          ) : (
            <p>Private file: no public URL (it is only readable with a signed link).</p>
          )}
        </section>
      )}
    </main>
  );
}
