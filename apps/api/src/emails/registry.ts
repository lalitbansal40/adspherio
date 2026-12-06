import type { ReactElement } from 'react';
import type { z } from 'zod';

import type { Brand } from './brand';
import * as testEmail from './templates/TestEmail';

/** What every template module exports. */
export interface TemplateDefinition<S extends z.ZodType> {
  propsSchema: S;
  subject: (props: z.infer<S>) => string;
  Component: (props: z.infer<S> & { brand: Brand }) => ReactElement;
}

const define = <S extends z.ZodType>(definition: TemplateDefinition<S>) => definition;

/** Template name → definition. Later tasks add verify-email, password-reset, invoices... */
export const templates = {
  test: define({
    propsSchema: testEmail.propsSchema,
    subject: testEmail.subject,
    Component: testEmail.TestEmail,
  }),
} as const;

export type TemplateName = keyof typeof templates;
export type TemplateProps<N extends TemplateName> = z.infer<(typeof templates)[N]['propsSchema']>;

export const TEMPLATE_NAMES = Object.keys(templates) as TemplateName[];

export function isTemplateName(name: string): name is TemplateName {
  return Object.hasOwn(templates, name);
}
