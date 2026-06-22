import { Controller, Post, Get, Body, UseGuards } from '@nestjs/common';
import { PartnersService } from './partners.service';
import { RegisterPartnerDto } from './dto/register-partner.dto';
import { ApiKeyGuard } from '../auth/api-key.guard';
import { AuthenticatedPartner } from '../auth/partner.decorator';
import { Partner } from '@prisma/client';

@Controller('partners')
export class PartnersController {
  constructor(private readonly partnersService: PartnersService) {}

  /**
   * POST /v1/partners — Register a new partner.
   * Returns the API key (shown only once) and webhook secret.
   * This endpoint is intentionally not guarded — it's the registration flow.
   */
  @Post()
  async register(@Body() dto: RegisterPartnerDto) {
    return this.partnersService.register(dto.name, dto.callbackUrl);
  }

  /**
   * GET /v1/partners/me — Get the authenticated partner's info.
   */
  @Get('me')
  @UseGuards(ApiKeyGuard)
  async getMe(@AuthenticatedPartner() partner: Partner) {
    return this.partnersService.getPartnerInfo(partner.id);
  }
}
