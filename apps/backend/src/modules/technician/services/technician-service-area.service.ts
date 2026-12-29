import { ErrorCodes } from '@fixhub/shared';
import { BadRequestException, Injectable, Optional } from '@nestjs/common';

import { PrismaService } from '../../../common/database/prisma.service';
import {
  AdminNotificationService,
  AdminNotifType,
} from '../../admin/services/admin-notification.service';
import { UpdateServiceAreasDto } from '../dto';
import { TechnicianServiceAreaRepository } from '../repositories/technician-service-area.repository';
import { TechnicianService } from './technician.service';

@Injectable()
export class TechnicianServiceAreaService {
  constructor(
    private readonly technicianService: TechnicianService,
    private readonly serviceAreaRepository: TechnicianServiceAreaRepository,
    private readonly prisma: PrismaService,
    @Optional() private readonly adminNotifService?: AdminNotificationService,
  ) {}

  async listServiceAreas(userId: string) {
    const technicianId = await this.technicianService.resolveTechnicianId(userId);
    return this.serviceAreaRepository.findByTechnicianId(technicianId);
  }

  async updateServiceAreas(userId: string, dto: UpdateServiceAreasDto) {
    const technicianId = await this.technicianService.resolveTechnicianId(userId);

    const finalServiceAreaIds = new Set<string>(dto.serviceAreaIds || []);
    const linkedAreas = await this.serviceAreaRepository.findByTechnicianId(technicianId);
    const linkedIds = new Set(linkedAreas.map((link) => link.serviceAreaId));
    const closedAreas = new Map<string, string>(); // id → "name (pincode)"

    // Find or create custom areas by pincode. Only Admin can open an area for customers:
    // a closed or new area is saved for the technician and stays closed until then.
    if (dto.customAreas && dto.customAreas.length > 0) {
      for (const customArea of dto.customAreas) {
        const name = customArea.name.trim();
        const pincode = customArea.pincode.trim();

        let area = await this.prisma.serviceArea.findFirst({
          where: { pincode, deletedAt: null },
        });

        if (!area) {
          // Create new service area dynamically with Tamil Nadu as default state
          area = await this.prisma.serviceArea.create({
            data: {
              name,
              pincode,
              city: name,
              state: 'Tamil Nadu',
              isActive: false,
            },
          });
        }
        if (!area.isActive) {
          closedAreas.set(area.id, `${area.name} (${pincode})`);
        }
        finalServiceAreaIds.add(area.id);
      }
    }

    const idsArray = Array.from(finalServiceAreaIds);

    // Validate all service areas: open, already chosen before, or requested just now
    const validAreas = await this.prisma.serviceArea.findMany({
      where: {
        id: { in: idsArray },
        deletedAt: null,
        OR: [{ isActive: true }, { id: { in: [...linkedIds, ...closedAreas.keys()] } }],
      },
      select: { id: true },
    });

    const validIds = new Set(validAreas.map((a) => a.id));
    const invalidIds = idsArray.filter((id) => !validIds.has(id));

    if (invalidIds.length > 0) {
      throw new BadRequestException({
        message: `Invalid or inactive service area IDs: ${invalidIds.join(', ')}`,
        errorCode: ErrorCodes.SERVICE_AREA_NOT_FOUND,
      });
    }

    const saved = await this.serviceAreaRepository.sync(technicianId, idsArray);

    const newRequests = [...closedAreas].filter(([id]) => !linkedIds.has(id));
    if (newRequests.length > 0) {
      await this.adminNotifService?.createAndBroadcast(
        AdminNotifType.SERVICE_AREA_REQUEST,
        '📍 Technician Wants To Work In A Closed Area',
        `A technician chose: ${newRequests.map(([, label]) => label).join(', ')}. Open the area in Service Areas to start taking bookings there.`,
        { technicianId, serviceAreaIds: newRequests.map(([id]) => id) },
      );
    }

    return saved;
  }
}
