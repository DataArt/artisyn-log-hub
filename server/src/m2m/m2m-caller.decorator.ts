import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { M2mCaller, M2mRequest } from './m2m-auth.middleware';

/** The verified caller of an M2M route; the controller must use `M2mCallerGuard`. */
export const CurrentM2mCaller = createParamDecorator(
  (_data: unknown, context: ExecutionContext): M2mCaller | undefined =>
    context.switchToHttp().getRequest<M2mRequest>().m2m,
);
