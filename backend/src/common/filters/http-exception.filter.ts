import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Request, Response } from 'express';

/**
 * Global exception filter that returns structured, machine-readable error bodies.
 * Partners' code can branch on the `error` and `code` fields programmatically.
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let errorResponse: Record<string, unknown> = {
      error: 'INTERNAL_ERROR',
      code: 'UNEXPECTED_ERROR',
      message: 'An unexpected error occurred',
    };

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const exceptionResponse = exception.getResponse();

      if (typeof exceptionResponse === 'string') {
        errorResponse = {
          error: this.getErrorType(status),
          code: this.getErrorCode(status),
          message: exceptionResponse,
        };
      } else if (typeof exceptionResponse === 'object') {
        const resp = exceptionResponse as Record<string, unknown>;

        // Handle class-validator errors
        if (Array.isArray(resp.message)) {
          errorResponse = {
            error: 'VALIDATION_ERROR',
            code: 'INVALID_INPUT',
            message: 'Request validation failed',
            details: (resp.message as string[]).map((msg) => ({
              field: this.extractField(msg),
              message: msg,
            })),
          };
        } else {
          errorResponse = {
            error: resp.error || this.getErrorType(status),
            code: resp.code || this.getErrorCode(status),
            message: resp.message || 'An error occurred',
            ...(resp.details ? { details: resp.details } : {}),
          };
        }
      }
    }

    response.status(status).json({
      ...errorResponse,
      timestamp: new Date().toISOString(),
      path: request.url,
    });
  }

  private getErrorType(status: number): string {
    switch (status) {
      case 400: return 'VALIDATION_ERROR';
      case 401: return 'AUTHENTICATION_ERROR';
      case 403: return 'AUTHORIZATION_ERROR';
      case 404: return 'NOT_FOUND';
      case 409: return 'CONFLICT';
      case 413: return 'PAYLOAD_TOO_LARGE';
      case 429: return 'RATE_LIMITED';
      default: return 'INTERNAL_ERROR';
    }
  }

  private getErrorCode(status: number): string {
    switch (status) {
      case 400: return 'BAD_REQUEST';
      case 401: return 'UNAUTHORIZED';
      case 403: return 'FORBIDDEN';
      case 404: return 'RESOURCE_NOT_FOUND';
      case 409: return 'DUPLICATE_RESOURCE';
      case 413: return 'FILE_TOO_LARGE';
      case 429: return 'TOO_MANY_REQUESTS';
      default: return 'UNEXPECTED_ERROR';
    }
  }

  private extractField(message: string): string {
    // Try to extract field name from class-validator messages like "title must be a string"
    const match = message.match(/^(\w+)\s/);
    return match ? match[1] : 'unknown';
  }
}
