import { router } from '../../trpc';
import { emailVerificationProcedures } from './email-verification';
import { passwordProcedures } from './passwords';
import { profileProcedures } from './profile';
import { sessionProcedures } from './sessions';
import { signInProcedures } from './sign-in';

export const authRouter = router({
  ...signInProcedures,
  ...profileProcedures,
  ...emailVerificationProcedures,
  ...passwordProcedures,
  ...sessionProcedures,
});
