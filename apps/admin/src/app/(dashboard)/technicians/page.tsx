'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { Shield, ShieldCheck, ShieldX } from 'lucide-react';
import { useRouter } from 'next/navigation';
import * as React from 'react';
import { toast } from 'sonner';

import { DataTable, SortableHeader } from '@/components/data-table/data-table';
import { Avatar, Badge, Button, Dialog, Select } from '@/components/ui';
import { useServiceAreas } from '@/lib/api/queries/use-service-areas';
import {
  MAX_KYC_DOCUMENT_SIZE_BYTES,
  useCreateTechnician,
  useTechnicians,
  useUpdateTechnicianStatus,
  useUploadTechnicianDocument,
} from '@/lib/api/queries/use-technicians';
import type { Technician, VerificationStatus } from '@/lib/types';
import { formatDate, verificationStatusVariant } from '@/lib/utils';

const VERIFICATION_OPTIONS = [
  { label: 'All Verification', value: '' },
  { label: 'Pending', value: 'PENDING' },
  { label: 'Under Review', value: 'UNDER_REVIEW' },
  { label: 'Verified', value: 'VERIFIED' },
  { label: 'Rejected', value: 'REJECTED' },
];

const AVAILABILITY_OPTIONS = [
  { label: 'All Availability', value: '' },
  { label: 'Available', value: 'true' },
  { label: 'Offline', value: 'false' },
];

function CreateTechnicianDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [name, setName] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [docType, setDocType] = React.useState<
    'AADHAAR' | 'PAN' | 'DRIVING_LICENSE' | 'CERTIFICATE'
  >('AADHAAR');
  const [kycFile, setKycFile] = React.useState<File | null>(null);
  const createMutation = useCreateTechnician();
  const uploadDocMutation = useUploadTechnicianDocument();

  React.useEffect(() => {
    if (open) {
      setName('');
      setPhone('');
      setEmail('');
      setDocType('AADHAAR');
      setKycFile(null);
    }
  }, [open]);

  const trimmedPhone = phone.trim();
  const isPhoneInvalid = trimmedPhone.length > 0 && !/^\d{10}$/.test(trimmedPhone);
  const isFileTooLarge = Boolean(kycFile && kycFile.size > MAX_KYC_DOCUMENT_SIZE_BYTES);

  const handleCreate = () => {
    if (!name.trim() || (!email.trim() && !trimmedPhone)) {
      return toast.error('Name and email (or phone) are required');
    }
    if (isPhoneInvalid) {
      return toast.error('Enter a valid 10-digit mobile number');
    }
    if (isFileTooLarge) {
      return toast.error('KYC document size must not exceed 5MB');
    }
    createMutation.mutate(
      {
        name: name.trim(),
        email: email.trim() || undefined,
        phone: trimmedPhone || undefined,
      },
      {
        onSuccess: async (res: { data?: { id?: string } }) => {
          const createdId = res?.data?.id;
          if (kycFile && createdId) {
            try {
              await uploadDocMutation.mutateAsync({
                technicianId: createdId,
                documentType: docType,
                file: kycFile,
              });
              toast.success('Technician created and KYC document uploaded');
            } catch {
              toast.error('Technician created, but KYC document upload failed');
            }
          } else {
            toast.success('Technician created successfully');
          }
          onClose();
        },
        onError: () => toast.error('Failed to create technician'),
      },
    );
  };

  return (
    <Dialog open={open} onClose={onClose} title="Add New Technician">
      <div className="space-y-4">
        <div>
          <label htmlFor="tech-full-name" className="text-sm font-medium text-[#374151] mb-1 block">
            Full Name
          </label>
          <input
            id="tech-full-name"
            type="text"
            className="w-full rounded-lg border border-[#E5E7EB] bg-[#F8F8F7] px-3 py-2 text-sm text-[#374151] focus:outline-none focus:ring-2 focus:ring-[#6F7F5F33]"
            placeholder="John Doe"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="tech-email" className="text-sm font-medium text-[#374151] mb-1 block">
            Email Address
          </label>
          <input
            id="tech-email"
            type="email"
            className="w-full rounded-lg border border-[#E5E7EB] bg-[#F8F8F7] px-3 py-2 text-sm text-[#374151] focus:outline-none focus:ring-2 focus:ring-[#6F7F5F33]"
            placeholder="john@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="tech-phone" className="text-sm font-medium text-[#374151] mb-1 block">
            Phone Number (Optional)
          </label>
          <input
            id="tech-phone"
            type="tel"
            inputMode="numeric"
            className="w-full rounded-lg border border-[#E5E7EB] bg-[#F8F8F7] px-3 py-2 text-sm text-[#374151] focus:outline-none focus:ring-2 focus:ring-[#6F7F5F33]"
            placeholder="9876543210"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
          {isPhoneInvalid && (
            <p className="mt-1 text-xs text-[#EF4444]">Enter a valid 10-digit mobile number</p>
          )}
        </div>
        <div className="rounded-lg border border-[#E5E7EB] bg-[#F8F8F7] p-3 space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor="tech-kyc-file" className="text-sm font-medium text-[#374151]">
              KYC Document (Optional)
            </label>
            <span className="text-[11px] text-[#6B7280]">Max size: 5MB</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <select
              aria-label="KYC Document Type"
              className="rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-xs text-[#374151]"
              value={docType}
              onChange={(e) => setDocType(e.target.value as typeof docType)}
            >
              <option value="AADHAAR">Aadhaar Card</option>
              <option value="PAN">PAN Card</option>
              <option value="DRIVING_LICENSE">Driving License</option>
              <option value="CERTIFICATE">Certificate</option>
            </select>
            <input
              id="tech-kyc-file"
              type="file"
              accept="image/*,.pdf"
              className="text-xs text-[#374151] file:mr-2 file:rounded file:border-0 file:bg-[#1F2937] file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-white"
              onChange={(e) => setKycFile(e.target.files?.[0] ?? null)}
            />
          </div>
          {isFileTooLarge && (
            <p className="text-xs text-[#EF4444]">Document size must not exceed 5MB</p>
          )}
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={handleCreate}
            loading={createMutation.isPending || uploadDocMutation.isPending}
            disabled={
              !name.trim() || (!email.trim() && !trimmedPhone) || isPhoneInvalid || isFileTooLarge
            }
          >
            Create Technician
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function VerificationBadge({ status }: { status: VerificationStatus }) {
  const icons: Record<VerificationStatus, React.ReactNode> = {
    PENDING: <Shield className="h-3 w-3" />,
    UNDER_REVIEW: <Shield className="h-3 w-3" />,
    VERIFIED: <ShieldCheck className="h-3 w-3" />,
    REJECTED: <ShieldX className="h-3 w-3" />,
  };
  const labels: Record<VerificationStatus, string> = {
    PENDING: 'Pending',
    UNDER_REVIEW: 'Under Review',
    VERIFIED: 'Verified',
    REJECTED: 'Rejected',
  };
  return (
    <Badge variant={verificationStatusVariant(status)}>
      {icons[status]} {labels[status]}
    </Badge>
  );
}

function StarRating({ rating }: { rating: number | string }) {
  const r = Number(rating);
  return (
    <div className="flex items-center gap-1">
      <span className="text-[#F59E0B]">★</span>
      <span className="text-xs font-medium text-[#374151]">{r.toFixed(1)}</span>
    </div>
  );
}

export default function TechniciansPage() {
  const router = useRouter();
  const [page, setPage] = React.useState(1);
  const [limit] = React.useState(20);
  const [verificationFilter, setVerificationFilter] = React.useState('');
  const [availabilityFilter, setAvailabilityFilter] = React.useState('');
  const [areaFilter, setAreaFilter] = React.useState('');
  const [createDialogOpen, setCreateDialogOpen] = React.useState(false);

  const { data: serviceAreasData } = useServiceAreas({ limit: 100 });
  const areaOptions = React.useMemo(
    () => [
      { label: 'All Areas', value: '' },
      ...(serviceAreasData?.items ?? []).map((area) => ({
        label: area.name,
        value: area.id,
      })),
    ],
    [serviceAreasData],
  );

  const { data, isLoading } = useTechnicians({
    page,
    limit,
    verificationStatus: (verificationFilter as VerificationStatus | undefined) || undefined,
    isAvailable: availabilityFilter === '' ? undefined : availabilityFilter === 'true',
    serviceAreaId: areaFilter || undefined,
    sortBy: 'createdAt',
    sortOrder: 'desc',
  });

  const updateStatus = useUpdateTechnicianStatus();

  const columns: ColumnDef<Technician, unknown>[] = [
    {
      id: 'name',
      header: 'Technician',
      cell: ({ row }) => {
        const t = row.original;
        const name = t.user?.name;
        const hasName = Boolean(name && name.trim());
        return (
          <div className="flex items-center gap-3">
            <Avatar name={hasName ? name : 'Incomplete'} src={t.profilePictureUrl} size="md" />
            <div>
              <div className="text-sm font-semibold text-[#111827]">
                {hasName ? (
                  name
                ) : (
                  <span className="text-[#9CA3AF] italic">Incomplete Registration</span>
                )}
              </div>
              <div className="text-xs text-[#9CA3AF]">{t.user?.phone || t.user?.email || '—'}</div>
            </div>
          </div>
        );
      },
      size: 220,
    },
    {
      id: 'verification',
      header: 'Verification',
      cell: ({ row }) => <VerificationBadge status={row.original.verificationStatus} />,
      size: 140,
    },
    {
      id: 'availability',
      header: 'Availability',
      cell: ({ row }) => {
        const isAvailable = Boolean(row.original.user?.isActive && row.original.isAvailable);
        return (
          <Badge variant={isAvailable ? 'success' : 'neutral'}>
            {isAvailable ? 'Available' : 'Offline'}
          </Badge>
        );
      },
      size: 110,
    },
    {
      id: 'rating',
      header: ({ column }) => <SortableHeader column={column}>Rating</SortableHeader>,
      accessorKey: 'rating',
      cell: ({ row }) => <StarRating rating={row.original.rating} />,
      size: 90,
    },
    {
      id: 'jobs',
      header: ({ column }) => <SortableHeader column={column}>Jobs</SortableHeader>,
      accessorKey: 'totalJobs',
      cell: ({ row }) => (
        <span className="text-sm font-medium text-[#374151]">{row.original.totalJobs}</span>
      ),
      size: 80,
    },
    {
      id: 'areas',
      header: 'Areas',
      cell: ({ row }) => {
        const areas = row.original.serviceAreas?.slice(0, 2) ?? [];
        const extra = (row.original.serviceAreas?.length ?? 0) - 2;
        return (
          <div className="flex flex-wrap gap-1">
            {areas.map((a) => (
              <span
                key={a.serviceArea.id}
                className="rounded bg-[#F3F4F6] px-1.5 py-0.5 text-[10px] text-[#6B7280]"
              >
                {a.serviceArea.name}
              </span>
            ))}
            {extra > 0 && (
              <span className="rounded bg-[#F3F4F6] px-1.5 py-0.5 text-[10px] text-[#9CA3AF]">
                +{extra}
              </span>
            )}
          </div>
        );
      },
      size: 180,
    },
    {
      id: 'status',
      header: 'Account',
      cell: ({ row }) => (
        <Badge variant={row.original.user?.isActive ? 'success' : 'danger'}>
          {row.original.user?.isActive ? 'Active' : 'Suspended'}
        </Badge>
      ),
      size: 100,
    },
    {
      id: 'joined',
      header: 'Joined',
      accessorKey: 'createdAt',
      cell: ({ row }) => (
        <span className="text-xs text-[#9CA3AF]">{formatDate(row.original.createdAt)}</span>
      ),
      size: 110,
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => {
        const t = row.original;
        return (
          <div className="flex gap-1" onClick={(e) => e.stopPropagation()}>
            <Button
              size="sm"
              variant={t.user?.isActive ? 'ghost' : 'secondary'}
              onClick={() =>
                updateStatus.mutate(
                  { userId: t.userId, isActive: !t.user?.isActive },
                  {
                    onSuccess: () =>
                      toast.success(`Account ${t.user?.isActive ? 'suspended' : 'activated'}`),
                  },
                )
              }
            >
              {t.user?.isActive ? 'Suspend' : 'Activate'}
            </Button>
          </div>
        );
      },
      size: 150,
    },
  ];

  const pageCount = data?.meta ? Math.ceil(data.meta.total / limit) : 1;

  return (
    <div className="space-y-4 fade-in">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-[#111827]">Technicians</h1>
          <p className="mt-0.5 text-sm text-[#6B7280]">
            {data?.meta?.total ? `${data.meta.total} technicians on platform` : 'Loading...'}
          </p>
        </div>
        <Button variant="primary" onClick={() => setCreateDialogOpen(true)}>
          New Technician
        </Button>
      </div>

      <DataTable
        columns={columns}
        data={data?.items ?? []}
        loading={isLoading}
        searchPlaceholder="Search technicians..."
        totalItems={data?.meta?.total}
        page={page}
        pageSize={limit}
        pageCount={pageCount}
        onPageChange={setPage}
        onRowClick={(tech) => router.push(`/technicians/${tech.id}`)}
        emptyTitle="No technicians found"
        emptyDescription="Technicians will appear here once they register on the platform."
        toolbar={
          <>
            <Select
              options={VERIFICATION_OPTIONS}
              value={verificationFilter}
              onChange={(e) => {
                setVerificationFilter(e.target.value);
                setPage(1);
              }}
              className="w-[170px]"
              placeholder=""
            />
            <Select
              options={AVAILABILITY_OPTIONS}
              value={availabilityFilter}
              onChange={(e) => {
                setAvailabilityFilter(e.target.value);
                setPage(1);
              }}
              className="w-[160px]"
              placeholder=""
            />
            <Select
              options={areaOptions}
              value={areaFilter}
              onChange={(e) => {
                setAreaFilter(e.target.value);
                setPage(1);
              }}
              className="w-[170px]"
              placeholder=""
            />
          </>
        }
      />

      <CreateTechnicianDialog open={createDialogOpen} onClose={() => setCreateDialogOpen(false)} />
    </div>
  );
}
