import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class AssignTechnicianDto {
  @ApiProperty({ example: 'technician-uuid' })
  @IsString()
  technicianId!: string;

  @ApiPropertyOptional({ example: 'Previous technician unavailable' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
