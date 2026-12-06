import { VERSION } from '@adspherio/shared';
import { ErrorCode } from '@adspherio/shared/enums';
import express from 'express';

import { env } from './config/env';

const app = express();

app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

// Proves the shared package resolves from the API (replaced by real routes in FND-05).
app.use((_req, res) => {
  res.status(404).json({
    success: false,
    error: { code: ErrorCode.NotFound, message: `Not found (shared v${VERSION})` },
  });
});

app.listen(env.PORT, () => {
  // eslint-disable-next-line no-console -- replaced by the pino logger in FND-05
  console.log(`api listening on :${env.PORT}`);
});
