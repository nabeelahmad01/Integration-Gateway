import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { Partner } from '@prisma/client';

/**
 * Parameter decorator that extracts the authenticated partner from the request.
 * Usage: @AuthenticatedPartner() partner: Partner
 */
export const AuthenticatedPartner = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): Partner => {
    const request = ctx.switchToHttp().getRequest();
    return request.partner;
  },
);
