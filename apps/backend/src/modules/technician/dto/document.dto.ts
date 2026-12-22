import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DocumentType } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, IsUrl, Max, MaxLength, Min } from 'class-validator';

export const MAX_KYC_DOCUMENT_SIZE_BYTES = 5 * 1024 * 1024; // 5MB

export class CreateDocumentDto {
  @ApiProperty({ enum: DocumentType, example: DocumentType.AADHAAR })
  @IsEnum(DocumentType)
  documentType!: DocumentType;

  @ApiProperty({ example: 'aadhaar-front.jpg' })
  @IsString()
  @MaxLength(255)
  fileName!: string;

  @ApiProperty({ example: 'image/jpeg' })
  @IsString()
  contentType!: string;

  @ApiPropertyOptional({
    example: 1048576,
    description: 'File size in bytes (max 5MB)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_KYC_DOCUMENT_SIZE_BYTES, { message: 'Document size must not exceed 5MB' })
  fileSize?: number;

  @ApiPropertyOptional({
    example: 'https://cdn.fixhub.in/documents/aadhaar.jpg',
    description: 'If provided, document is persisted immediately without presigned upload',
  })
  @IsOptional()
  @IsUrl()
  url?: string;
}
