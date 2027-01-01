import { validatePassword } from '@marketmind/utils';
import { z } from 'zod';

export const passwordPolicySchema = z.string().superRefine((value, ctx) => {
  const result = validatePassword(value);
  if (result.valid) return;
  ctx.addIssue({
    code: 'custom',
    message: `Password does not meet policy: ${result.issues.join(', ')}`,
    params: { issues: result.issues },
  });
});
