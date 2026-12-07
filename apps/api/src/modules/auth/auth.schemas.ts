import {
  changePasswordRequestSchema,
  forgotPasswordRequestSchema,
  loginRequestSchema,
  resendVerificationRequestSchema,
  resetPasswordRequestSchema,
  signupRequestSchema,
  verifyEmailRequestSchema,
} from '@adspherio/shared';

export const signupSchemas = { body: signupRequestSchema };
export const verifyEmailSchemas = { body: verifyEmailRequestSchema };
export const resendVerificationSchemas = { body: resendVerificationRequestSchema };
export const loginSchemas = { body: loginRequestSchema };
export const forgotPasswordSchemas = { body: forgotPasswordRequestSchema };
export const resetPasswordSchemas = { body: resetPasswordRequestSchema };
export const changePasswordSchemas = { body: changePasswordRequestSchema };
export const confirmEmailChangeSchemas = { body: verifyEmailRequestSchema };
