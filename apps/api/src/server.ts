import express from 'express';

import { env } from './config/env';

const app = express();

app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

app.listen(env.PORT, () => {
  // eslint-disable-next-line no-console -- replaced by the pino logger in FND-05
  console.log(`api listening on :${env.PORT}`);
});
