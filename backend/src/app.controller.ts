import { Controller, Get } from '@nestjs/common';

@Controller()
export class AppController {
  @Get()
  getWelcome() {
    return {
      name: 'Integration Gateway API',
      version: '1.0.0',
      status: 'healthy',
      message: 'Welcome to the Integration Gateway API. Please use the Developer Console at http://localhost:5173 to interact with this service.',
      timestamp: new Date().toISOString(),
    };
  }
}


