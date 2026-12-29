'use client';

import type { ColumnDef } from '@tanstack/react-table';
import * as React from 'react';

import { DataTable, SortableHeader } from '@/components/data-table/data-table';
import { Badge, Tabs } from '@/components/ui';
import { usePayments } from '@/lib/api/queries/use-payments';
import { formatCurrency, formatDateTime, paymentStatusVariant } from '@/lib/utils';

export default function PaymentsPage() {
  const [tab, setTab] = React.useState('all');
  const [page, setPage] = React.useState(1);

  // Payments are fetched directly from the dedicated payments endpoint
  const { data, isLoading } = usePayments({ page, limit: 20 });

  const columns: ColumnDef<any, unknown>[] = [
    {
      id: 'bookingNumber',
      header: 'Booking',
      cell: ({ row }) => (
        <span className="font-mono text-xs font-semibold text-[#1F2937]">
          {row.original.booking?.bookingNumber ?? '—'}
        </span>
      ),
      size: 160,
    },
    {
      id: 'customer',
      header: 'Customer',
      cell: ({ row }) => (
        <div>
          <p className="text-sm font-medium text-[#111827]">
            {row.original.booking?.customer?.user?.name ?? '—'}
          </p>
          <p className="text-xs text-[#9CA3AF]">
            {row.original.booking?.customer?.user?.phone ||
              row.original.booking?.customer?.user?.email ||
              '—'}
          </p>
        </div>
      ),
      size: 180,
    },
    {
      id: 'amount',
      header: ({ column }) => <SortableHeader column={column}>Amount</SortableHeader>,
      accessorFn: (row) => row.amount,
      cell: ({ row }) => (
        <span className="text-sm font-semibold text-[#111827]">
          {row.original.amount ? formatCurrency(row.original.amount) : '—'}
        </span>
      ),
      size: 120,
    },
    {
      id: 'type',
      header: 'For',
      cell: ({ row }) => (
        <span className="text-sm text-[#374151]">
          {row.original.type === 'ADDITIONAL' ? 'Additional charge' : 'Booking'}
        </span>
      ),
      size: 130,
    },
    {
      id: 'method',
      header: 'Method',
      cell: ({ row }) => (
        <span className="text-sm text-[#374151]">{row.original.method ?? '—'}</span>
      ),
      size: 110,
    },
    {
      id: 'status',
      header: 'Status',
      cell: ({ row }) => {
        const ps = row.original.status;
        return ps ? (
          <Badge variant={paymentStatusVariant(ps as any)}>{ps}</Badge>
        ) : (
          <span className="text-xs text-[#9CA3AF]">No payment</span>
        );
      },
      size: 130,
    },
    {
      id: 'gatewayId',
      header: 'Gateway ID',
      cell: ({ row }) => (
        <span className="font-mono text-xs text-[#6B7280]">
          {row.original.razorpayPaymentId ?? '—'}
        </span>
      ),
      size: 200,
    },
    {
      id: 'date',
      header: 'Date',
      cell: ({ row }) => (
        <span className="text-xs text-[#9CA3AF]">
          {row.original.paidAt
            ? formatDateTime(row.original.paidAt)
            : formatDateTime(row.original.createdAt)}
        </span>
      ),
      size: 150,
    },
  ];

  const pageCount = data?.meta ? Math.ceil(data.meta.total / 20) : 1;

  return (
    <div className="space-y-4 fade-in">
      <div>
        <h1 className="text-xl font-bold text-[#111827]">Payments</h1>
        <p className="mt-0.5 text-sm text-[#6B7280]">Transaction and refund management</p>
      </div>

      <Tabs
        tabs={[
          { id: 'all', label: 'All Transactions' },
          { id: 'captured', label: 'Captured' },
          { id: 'failed', label: 'Failed' },
          { id: 'refunded', label: 'Refunded' },
        ]}
        activeTab={tab}
        onChange={setTab}
      />

      <DataTable
        columns={columns}
        data={data?.items ?? []}
        loading={isLoading}
        searchPlaceholder="Search transactions..."
        totalItems={data?.meta?.total}
        page={page}
        pageCount={pageCount}
        onPageChange={setPage}
        emptyTitle="No transactions"
        emptyDescription="Payment transactions will appear here."
      />
    </div>
  );
}
