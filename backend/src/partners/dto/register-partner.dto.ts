import { IsString, IsUrl, IsNotEmpty } from 'class-validator';

export class RegisterPartnerDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsUrl({ require_tld: false })
  @IsNotEmpty()
  callbackUrl!: string;
}
