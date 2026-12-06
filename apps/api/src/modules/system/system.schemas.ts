import { emailSchema, personNameSchema } from '@adspherio/shared';
import { z } from 'zod';

export const echoSchemas = {
  body: z.strictObject({ name: personNameSchema, email: emailSchema }),
};
