'use client';

import * as React from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';

import { useCreateService, useUpdateService, useService } from '@/lib/api/queries/use-services';
import { useCategories } from '@/lib/api/queries/use-categories';
import { useServiceAreas } from '@/lib/api/queries/use-service-areas';
import { Badge, Button, Dialog, Input, Select } from '@/components/ui';

const serviceSchema = z.object({
  name: z.string().min(2, 'Name must be at least 2 characters'),
  categoryId: z.string().uuid('Select a category'),
  description: z.string().optional(),
  basePrice: z.coerce.number().min(0),
  estimatedDurationMins: z.coerce.number().min(1),
  isActive: z.boolean(),
});

type ServiceForm = z.infer<typeof serviceSchema>;

export function ServiceDialog({
  open,
  onClose,
  editServiceId,
  defaultCategoryId,
}: {
  open: boolean;
  onClose: () => void;
  editServiceId?: string | null;
  defaultCategoryId?: string | null;
}) {
  const { data: categories } = useCategories();
  const { data: serviceData } = useService(editServiceId ?? undefined);
  const editService = editServiceId ? serviceData : undefined;

  const createMutation = useCreateService();
  const updateMutation = useUpdateService();
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<ServiceForm>({
    resolver: zodResolver(serviceSchema),
    defaultValues: {
      name: '',
      categoryId: defaultCategoryId ?? '',
      description: '',
      basePrice: 0,
      estimatedDurationMins: 60,
      isActive: true,
    },
  });

  const { data: areasData } = useServiceAreas({ limit: 100 });
  const areas = areasData?.items ?? [];

  const [serviceAreaIds, setServiceAreaIds] = React.useState<string[]>([]);

  React.useEffect(() => {
    if (open) {
      reset(
        editService
          ? {
              name: editService.name,
              categoryId: editService.categoryId,
              description: editService.description ?? '',
              basePrice: Number(editService.basePrice),
              estimatedDurationMins: editService.estimatedDurationMins,
              isActive: editService.isActive,
            }
          : {
              name: '',
              categoryId: defaultCategoryId ?? '',
              description: '',
              basePrice: 0,
              estimatedDurationMins: 60,
              isActive: true,
            },
      );
      setServiceAreaIds(editService?.activeAreas?.map((a: any) => a.serviceAreaId) ?? []);
    }
  }, [open, editService, defaultCategoryId, reset]);

  const toggleArea = (id: string) => {
    setServiceAreaIds((prev) =>
      prev.includes(id) ? prev.filter((a) => a !== id) : [...prev, id],
    );
  };

  const onSubmit = (values: ServiceForm) => {
    const payload = { ...values, serviceAreaIds };
    if (editServiceId) {
      updateMutation.mutate(
        { id: editServiceId, ...payload },
        {
          onSuccess: () => {
            toast.success('Subcategory updated');
            onClose();
          },
          onError: () => toast.error('Failed to update subcategory'),
        },
      );
    } else {
      createMutation.mutate(payload, {
        onSuccess: () => {
          toast.success('Subcategory created');
          onClose();
        },
        onError: () => toast.error('Failed to create subcategory'),
      });
    }
  };

  const categoryOptions = (categories ?? []).map((c) => ({ label: c.name, value: c.id }));

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={editService ? 'Edit Subcategory / Service' : 'New Subcategory / Service'}
    >
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        <Input
          label="Service Name"
          placeholder="e.g. Fan Repair"
          error={errors.name?.message}
          {...register('name')}
        />
        <Select
          label="Category"
          options={categoryOptions}
          placeholder="Select category"
          error={errors.categoryId?.message}
          {...register('categoryId')}
        />
        <Input label="Description" placeholder="Brief description..." {...register('description')} />
        <div className="grid grid-cols-2 gap-3">
          <Input
            label="Base Price (₹)"
            type="number"
            error={errors.basePrice?.message}
            {...register('basePrice')}
          />
          <Input
            label="Duration (mins)"
            type="number"
            error={errors.estimatedDurationMins?.message}
            {...register('estimatedDurationMins')}
          />
        </div>

        <div>
          <label className="text-sm font-medium text-[#374151] mb-2 block">
            Available In (Service Areas)
          </label>
          <div className="max-h-40 overflow-y-auto border border-[#E5E7EB] rounded-lg p-2 space-y-2 bg-[#F8F8F7]">
            {areas.length === 0 ? (
              <p className="text-xs text-[#6B7280] p-2">
                No service areas found. (Will be available everywhere by default)
              </p>
            ) : (
              areas.map((area) => {
                const checked = serviceAreaIds.includes(area.id);
                const activeArea = editService?.activeAreas?.find(
                  (a: any) => a.serviceAreaId === area.id,
                );
                const isSystemActive = activeArea?.systemActive ?? false;

                return (
                  <label
                    key={area.id}
                    className="flex items-center gap-2 text-sm text-[#374151] cursor-pointer hover:bg-white p-1 rounded"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleArea(area.id)}
                      className="rounded text-[#111827] focus:ring-[#111827]"
                    />
                    <span className="flex-1">
                      {area.name}{' '}
                      <span className="text-xs text-[#6B7280]">({area.pincode})</span>
                    </span>
                    {checked &&
                      (isSystemActive ? (
                        <Badge variant="success">Active</Badge>
                      ) : (
                        <Badge variant="warning">Awaiting Techs</Badge>
                      ))}
                  </label>
                );
              })
            )}
          </div>
          <p className="text-[10px] text-[#6B7280] mt-1">
            If none selected, service will be available in all active areas.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <input type="checkbox" id="svcActive" {...register('isActive')} className="rounded" />
          <label htmlFor="svcActive" className="text-sm font-medium text-[#374151]">
            Active
          </label>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={createMutation.isPending || updateMutation.isPending}>
            {editService ? 'Save Changes' : 'Create Service'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
