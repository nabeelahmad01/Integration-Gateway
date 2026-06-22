import { IsString, IsNotEmpty, IsOptional, IsUrl } from 'class-validator';

/**
 * DTO for the JSON metadata part of a job submission.
 * Parsed from the 'metadata' field in the multipart form.
 */
export class CreateJobMetadataDto {
  @IsString()
  @IsNotEmpty()
  title!: string;

  @IsString()
  @IsOptional()
  description?: string;

  @IsUrl({ require_tld: false })
  @IsOptional()
  callbackUrl?: string; // override partner's default callback URL for this job
}
