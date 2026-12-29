import '../../../../core/utils/json_utils.dart';

class InvoiceModel {
  const InvoiceModel({
    required this.invoiceNumber,
    required this.bookingNumber,
    required this.serviceName,
    required this.scheduledSlot,
    required this.items,
    required this.payments,
    required this.total,
    required this.amountPaid,
    required this.amountDue,
    this.invoiceDate,
    this.scheduledDate,
    this.customerName,
    this.address,
    this.taxNote,
  });

  final String invoiceNumber;
  final DateTime? invoiceDate;
  final String bookingNumber;
  final String serviceName;
  final DateTime? scheduledDate;
  final String scheduledSlot;
  final String? customerName;
  final String? address;
  final List<({String label, String? description, double amount})> items;
  final List<({String type, String method, String status, double amount, DateTime? paidAt})>
      payments;
  final double total;
  final double amountPaid;
  final double amountDue;
  final String? taxNote;

  factory InvoiceModel.fromJson(Map<String, dynamic> json) {
    List<Map<dynamic, dynamic>> list(String key) =>
        (json[key] as List? ?? const []).whereType<Map>().toList();

    return InvoiceModel(
      invoiceNumber: json['invoiceNumber']?.toString() ?? '',
      invoiceDate: parseDate(json['invoiceDate']),
      bookingNumber: json['bookingNumber']?.toString() ?? '',
      serviceName: json['serviceName']?.toString() ?? 'Service',
      scheduledDate: parseDate(json['scheduledDate']),
      scheduledSlot: json['scheduledSlot']?.toString() ?? '',
      customerName: json['customerName']?.toString(),
      address: json['address']?.toString(),
      items: [
        for (final item in list('items'))
          (
            label: item['label']?.toString() ?? '',
            description: item['description']?.toString(),
            amount: parseAmount(item['amount']),
          ),
      ],
      payments: [
        for (final item in list('payments'))
          (
            type: item['type']?.toString() ?? '',
            method: item['method']?.toString() ?? '',
            status: item['status']?.toString() ?? '',
            amount: parseAmount(item['amount']),
            paidAt: parseDate(item['paidAt']),
          ),
      ],
      total: parseAmount(json['total']),
      amountPaid: parseAmount(json['amountPaid']),
      amountDue: parseAmount(json['amountDue']),
      taxNote: json['taxNote']?.toString(),
    );
  }
}
