double parseAmount(dynamic value) =>
    value is num ? value.toDouble() : double.tryParse('$value') ?? 0;

DateTime? parseDate(dynamic value) => DateTime.tryParse('${value ?? ''}');
