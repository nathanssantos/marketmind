import { router } from '../../trpc';
import { simpleProcedures } from './simple';

export const backtestRouter = router(simpleProcedures);
