import { Injectable, CanActivate, ExecutionContext } from '@nestjs/common';
import { AuthService } from './auth.service';

/**
 * Guard that extracts the API key from the X-API-Key header,
 * validates it, and attaches the authenticated partner to the request.
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(private readonly authService: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const apiKey = request.headers['x-api-key'] as string;

    // validateApiKey throws UnauthorizedException if invalid
    const partner = await this.authService.validateApiKey(apiKey);

    // Attach partner to request for downstream use
    request.partner = partner;
    return true;
  }
}
