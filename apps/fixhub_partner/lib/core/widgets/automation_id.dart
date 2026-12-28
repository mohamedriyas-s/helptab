import 'package:flutter/material.dart';

/// Attaches both a [ValueKey] (for Flutter driver) and a [Semantics.identifier]
/// (for Appium resource-id / accessibilityIdentifier) to an interactive widget.
class AutomationId extends StatelessWidget {
  const AutomationId({
    super.key,
    required this.id,
    required this.child,
  });

  final String id;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      identifier: id,
      child: KeyedSubtree(
        key: ValueKey<String>(id),
        child: child,
      ),
    );
  }
}

