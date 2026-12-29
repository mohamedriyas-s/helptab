import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DocumentType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const MAX_KYC_DOCUMENT_SIZE_BYTES = 5 * 1024 * 1024; // 5MB
export const KYC_DOCUMENT_CONTENT_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/pdf',
];
export const KYC_DOCUMENT_FILE_NAME = /\.(jpe?g|png|webp|pdf)$/i;
export const KYC_DOCUMENT_TYPE_MESSAGE = 'Only JPG, PNG, WEBP or PDF files are allowed';

export class CreateDocumentDto {
  @ApiProperty({ enum: DocumentType, example: DocumentType.AADHAAR })
  @IsEnum(DocumentType)
  documentType!: DocumentType;

  @ApiProperty({ example: 'aadhaar-front.jpg' })
  @IsString()
  @MaxLength(255)
  @Matches(KYC_DOCUMENT_FILE_NAME, { message: KYC_DOCUMENT_TYPE_MESSAGE })
  fileName!: string;

  @ApiProperty({ example: 'image/jpeg', enum: KYC_DOCUMENT_CONTENT_TYPES })
  @IsIn(KYC_DOCUMENT_CONTENT_TYPES, { message: KYC_DOCUMENT_TYPE_MESSAGE })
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
