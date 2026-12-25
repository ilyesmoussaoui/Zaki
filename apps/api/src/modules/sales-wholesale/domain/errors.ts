import { AppError } from '../../../platform/kernel/index.js';

export const invalidField = (path: string, code: string) =>
  new AppError('request.invalid', { fields: [{ path, code }] });
