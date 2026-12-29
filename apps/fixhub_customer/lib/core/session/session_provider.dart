import 'package:flutter_riverpod/legacy.dart';

/// True while a customer is logged in. Lists that need a login watch this, so they
/// load after the login and stop at the logout.
final isLoggedInProvider = StateProvider<bool>((ref) => false);
