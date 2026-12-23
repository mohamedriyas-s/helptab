import { PrismaClient, Role } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

// ============================================================
// SEED STRATEGY
// ============================================================
// Layer 1: Foundation — Admin user, permissions
// Layer 2: Geography — Service areas (Kolathur pilot)
// Layer 3: Catalog — Categories + sub-services (real pricing)
//
// Rules:
//   • Idempotent — safe to run multiple times (upsert by natural keys)
//   • Production-safe — no test data
//   • Ordered — permissions → user → geography → catalog
// ============================================================

async function main() {
  console.log('🌱 Starting FixHub database seed...\n');

  // ── Layer 1: Permissions ──────────────────────────────────

  const permissions = [
    // Booking
    { action: 'booking:create', description: 'Create a new booking' },
    { action: 'booking:read', description: 'View booking details' },
    { action: 'booking:read:own', description: 'View own bookings' },
    { action: 'booking:update', description: 'Update any booking' },
    { action: 'booking:cancel', description: 'Cancel a booking' },
    { action: 'booking:assign', description: 'Assign technician to booking' },
    // Technician
    { action: 'technician:read', description: 'View technician details' },
    { action: 'technician:verify', description: 'Verify a technician' },
    { action: 'technician:manage', description: 'Manage technician profiles' },
    { action: 'technician:availability', description: 'Toggle own availability' },
    { action: 'technician:job:accept', description: 'Accept an assigned job' },
    { action: 'technician:job:update', description: 'Update job status' },
    // Customer
    { action: 'customer:read', description: 'View customer details' },
    { action: 'customer:read:own', description: 'View own profile' },
    { action: 'customer:update:own', description: 'Update own profile' },
    { action: 'customer:address:manage', description: 'Manage own addresses' },
    // Catalog
    { action: 'category:read', description: 'View categories' },
    { action: 'category:manage', description: 'Create/update/delete categories' },
    { action: 'service:read', description: 'View sub-services' },
    { action: 'service:manage', description: 'Create/update/delete sub-services' },
    { action: 'service_area:read', description: 'View service areas' },
    { action: 'service_area:manage', description: 'Create/update/delete service areas' },
    // Payment
    { action: 'payment:create', description: 'Initiate payment' },
    { action: 'payment:read', description: 'View payment details' },
    { action: 'payment:refund', description: 'Issue refund' },
    // Review
    { action: 'review:create', description: 'Submit a review' },
    { action: 'review:read', description: 'View reviews' },
    // Admin
    { action: 'admin:dashboard', description: 'View admin dashboard' },
    { action: 'admin:reports', description: 'Access reports' },
    { action: 'admin:audit_logs', description: 'View audit logs' },
    // Notification
    { action: 'notification:read:own', description: 'View own notifications' },
    { action: 'notification:send', description: 'Send notifications' },
  ];

  for (const perm of permissions) {
    await prisma.permission.upsert({
      where: { action: perm.action },
      update: { description: perm.description },
      create: perm,
    });
  }
  console.log(`  ✅ ${permissions.length} permissions seeded`);

  // ── Layer 1: Role-Permission Mappings ─────────────────────

  const customerPermissions = [
    'booking:create',
    'booking:read:own',
    'booking:cancel',
    'customer:read:own',
    'customer:update:own',
    'customer:address:manage',
    'category:read',
    'service:read',
    'service_area:read',
    'payment:create',
    'review:create',
    'review:read',
    'notification:read:own',
  ];

  const technicianPermissions = [
    'booking:read:own',
    'technician:availability',
    'technician:job:accept',
    'technician:job:update',
    'category:read',
    'service:read',
    'service_area:read',
    'review:read',
    'notification:read:own',
  ];

  // Admin gets everything
  const allPermissionActions = permissions.map((p) => p.action);

  const rolePermissionMap: Array<{ role: Role; actions: string[] }> = [
    { role: Role.CUSTOMER, actions: customerPermissions },
    { role: Role.TECHNICIAN, actions: technicianPermissions },
    { role: Role.ADMIN, actions: allPermissionActions },
  ];

  for (const { role, actions } of rolePermissionMap) {
    for (const action of actions) {
      const permission = await prisma.permission.findUnique({ where: { action } });
      if (!permission) continue;

      await prisma.rolePermission.upsert({
        where: { role_permissionId: { role, permissionId: permission.id } },
        update: {},
        create: { role, permissionId: permission.id },
      });
    }
  }
  console.log('  ✅ Role-permission mappings seeded');

  // ── Layer 1: Admin User ───────────────────────────────────

  const adminPassword = await bcrypt.hash('admin123', 10);
  let adminUser = await prisma.user.findFirst({ where: { phone: '+919999999999' } });
  if (adminUser) {
    adminUser = await prisma.user.update({
      where: { id: adminUser.id },
      data: { password: adminPassword },
    });
  } else {
    adminUser = await prisma.user.create({
      data: {
        phone: '+919999999999',
        name: 'HelpTab Admin',
        email: 'admin@helptab.in',
        password: adminPassword,
        role: Role.ADMIN,
        isActive: true,
      },
    });
  }
  console.log(`  ✅ Admin user: ${adminUser.phone} (${adminUser.id})`);

  // ── Layer 2: Service Areas (Kolathur Pilot) ───────────────

  const serviceAreas = [
    { name: 'Kolathur', pincode: '600099', city: 'Chennai', state: 'Tamil Nadu' },
    { name: 'Villivakkam', pincode: '600049', city: 'Chennai', state: 'Tamil Nadu' },
    { name: 'Perambur', pincode: '600011', city: 'Chennai', state: 'Tamil Nadu' },
    { name: 'Madhavaram', pincode: '600060', city: 'Chennai', state: 'Tamil Nadu' },
    { name: 'Ponniammanmedu', pincode: '600110', city: 'Chennai', state: 'Tamil Nadu' },
  ];

  for (const area of serviceAreas) {
    const existingArea = await prisma.serviceArea.findFirst({
      where: { pincode: area.pincode, deletedAt: null },
    });
    if (existingArea) {
      await prisma.serviceArea.update({
        where: { id: existingArea.id },
        data: { name: area.name },
      });
    } else {
      await prisma.serviceArea.create({
        data: { ...area, isActive: area.pincode === '600099' }, // Only Kolathur active for pilot
      });
    }
  }
  console.log(`  ✅ ${serviceAreas.length} service areas seeded (Kolathur active)`);

  // ── Layer 3: Categories (All active, excluding Entertainment & Electronics) ──

  const categories = [
    {
      name: 'Electrical Services',
      slug: 'electrical',
      iconUrl: 'https://img.icons8.com/fluency/96/electrical.png',
      sortOrder: 1,
      isActive: true,
    },
    {
      name: 'Kitchen Appliances',
      slug: 'kitchen-appliances',
      iconUrl: 'https://img.icons8.com/fluency/96/kitchen-room.png',
      sortOrder: 2,
      isActive: true,
    },
    {
      name: 'Cooling & Climate',
      slug: 'cooling-climate',
      iconUrl: 'https://img.icons8.com/fluency/96/air-conditioner.png',
      sortOrder: 3,
      isActive: true,
    },
    {
      name: 'Washing & Cleaning',
      slug: 'washing-cleaning',
      iconUrl: 'https://img.icons8.com/fluency/96/washing-machine.png',
      sortOrder: 4,
      isActive: true,
    },
    {
      name: 'Water Systems & Heating',
      slug: 'water-systems-heating',
      iconUrl: 'https://img.icons8.com/fluency/96/water-heater.png',
      sortOrder: 5,
      isActive: true,
    },
    {
      name: 'Plumbing & Home Services',
      slug: 'plumbing',
      iconUrl: 'https://img.icons8.com/fluency/96/plumbing.png',
      sortOrder: 6,
      isActive: true,
    },
  ];

  const categoryBySlug = new Map<string, string>();
  for (const cat of categories) {
    const existingCat = await prisma.category.findFirst({
      where: { slug: cat.slug, deletedAt: null },
    });
    const upserted = existingCat
      ? await prisma.category.update({
          where: { id: existingCat.id },
          data: {
            name: cat.name,
            sortOrder: cat.sortOrder,
            iconUrl: cat.iconUrl,
            isActive: true,
          },
        })
      : await prisma.category.create({ data: cat });
    categoryBySlug.set(cat.slug, upserted.id);
  }
  console.log(`  ✅ ${categories.length} categories seeded (all active)`);

  // ── Layer 3: Sub-Services (75 across 6 active categories) ─

  const subServicesByCategory: Record<
    string,
    Array<{
      name: string;
      slug: string;
      description: string;
      iconUrl: string;
      basePrice: number;
      estimatedDurationMins: number;
    }>
  > = {
    electrical: [
      {
        name: 'Ceiling Fan',
        slug: 'ceiling-fan',
        description: 'Repair, installation, balancing, regulator replacement',
        iconUrl: 'https://img.icons8.com/fluency/96/fan.png',
        basePrice: 299,
        estimatedDurationMins: 60,
      },
      {
        name: 'Exhaust Fan',
        slug: 'exhaust-fan',
        description: 'Repair, installation, motor replacement',
        iconUrl: 'https://img.icons8.com/fluency/96/fan.png',
        basePrice: 299,
        estimatedDurationMins: 45,
      },
      {
        name: 'Switchboard',
        slug: 'switchboard',
        description: 'Switch, socket and board replacement',
        iconUrl: 'https://img.icons8.com/fluency/96/wall-socket.png',
        basePrice: 199,
        estimatedDurationMins: 30,
      },
      {
        name: 'House Wiring',
        slug: 'house-wiring',
        description: 'New wiring, rewiring, fault finding',
        iconUrl: 'https://img.icons8.com/fluency/96/electrical-sensor.png',
        basePrice: 499,
        estimatedDurationMins: 120,
      },
      {
        name: 'Lighting',
        slug: 'lighting',
        description: 'LED, tube light, panel light and decorative light repair/installation',
        iconUrl: 'https://img.icons8.com/fluency/96/light-on.png',
        basePrice: 249,
        estimatedDurationMins: 45,
      },
      {
        name: 'MCB & Fuse',
        slug: 'mcb-fuse',
        description: 'MCB replacement, fuse repair, tripping diagnosis',
        iconUrl: 'https://img.icons8.com/fluency/96/circuit.png',
        basePrice: 349,
        estimatedDurationMins: 45,
      },
      {
        name: 'Electrical Panel',
        slug: 'electrical-panel',
        description: 'Distribution board, main switch and circuit breaker service',
        iconUrl: 'https://img.icons8.com/fluency/96/circuit.png',
        basePrice: 499,
        estimatedDurationMins: 90,
      },
      {
        name: 'Inverter & UPS',
        slug: 'inverter-ups',
        description: 'Installation, battery connection and troubleshooting',
        iconUrl: 'https://img.icons8.com/fluency/96/charge-battery.png',
        basePrice: 599,
        estimatedDurationMins: 90,
      },
      {
        name: 'Doorbell',
        slug: 'doorbell',
        description: 'Wired and wireless doorbell installation and repair',
        iconUrl: 'https://img.icons8.com/fluency/96/doorbell.png',
        basePrice: 199,
        estimatedDurationMins: 30,
      },
      {
        name: 'Earthing',
        slug: 'earthing',
        description: 'Earthing inspection and repair',
        iconUrl: 'https://img.icons8.com/fluency/96/electrical.png',
        basePrice: 499,
        estimatedDurationMins: 90,
      },
      {
        name: 'Power Failure & Short Circuit',
        slug: 'power-failure-short-circuit',
        description: 'Internal power fault diagnosis and short-circuit inspection',
        iconUrl: 'https://img.icons8.com/fluency/96/high-voltage.png',
        basePrice: 399,
        estimatedDurationMins: 60,
      },
      {
        name: 'Plug & Socket',
        slug: 'plug-socket',
        description: '5A/15A socket and plug-point repair',
        iconUrl: 'https://img.icons8.com/fluency/96/wall-socket.png',
        basePrice: 199,
        estimatedDurationMins: 30,
      },
      {
        name: 'Outdoor Lighting',
        slug: 'outdoor-lighting',
        description: 'Gate, balcony and garden lighting',
        iconUrl: 'https://img.icons8.com/fluency/96/light-on.png',
        basePrice: 349,
        estimatedDurationMins: 60,
      },
      {
        name: 'Electrical Motor',
        slug: 'electrical-motor',
        description: 'Motor wiring and starter repair',
        iconUrl: 'https://img.icons8.com/fluency/96/engine.png',
        basePrice: 449,
        estimatedDurationMins: 75,
      },
      {
        name: 'Voltage Protection',
        slug: 'voltage-protection',
        description: 'Surge protector and stabilizer installation',
        iconUrl: 'https://img.icons8.com/fluency/96/charge-battery.png',
        basePrice: 399,
        estimatedDurationMins: 60,
      },
    ],
    'kitchen-appliances': [
      {
        name: 'Electric Rice Cooker',
        slug: 'electric-rice-cooker',
        description: 'Not heating, cooking issue and switch repair',
        iconUrl: 'https://img.icons8.com/fluency/96/rice-cooker.png',
        basePrice: 249,
        estimatedDurationMins: 45,
      },
      {
        name: 'Induction Stove',
        slug: 'induction-stove',
        description: 'Power, heating, touch-panel and error-code diagnosis',
        iconUrl: 'https://img.icons8.com/fluency/96/induction-cooker.png',
        basePrice: 349,
        estimatedDurationMins: 60,
      },
      {
        name: 'Mixer Grinder',
        slug: 'mixer-grinder',
        description: 'Motor, jar coupling and speed-control repair',
        iconUrl: 'https://img.icons8.com/fluency/96/blender.png',
        basePrice: 249,
        estimatedDurationMins: 45,
      },
      {
        name: 'Wet Grinder',
        slug: 'wet-grinder',
        description: 'Motor, drum and belt repair',
        iconUrl: 'https://img.icons8.com/fluency/96/blender.png',
        basePrice: 299,
        estimatedDurationMins: 60,
      },
      {
        name: 'Tabletop Grinder',
        slug: 'tabletop-grinder',
        description: 'Motor and grinding-mechanism repair',
        iconUrl: 'https://img.icons8.com/fluency/96/blender.png',
        basePrice: 299,
        estimatedDurationMins: 60,
      },
      {
        name: 'Microwave Oven',
        slug: 'microwave-oven',
        description: 'Heating, turntable and keypad repair',
        iconUrl: 'https://img.icons8.com/fluency/96/microwave.png',
        basePrice: 449,
        estimatedDurationMins: 60,
      },
      {
        name: 'OTG Oven',
        slug: 'otg-oven',
        description: 'Heating-element and thermostat repair',
        iconUrl: 'https://img.icons8.com/fluency/96/toaster-oven.png',
        basePrice: 349,
        estimatedDurationMins: 60,
      },
      {
        name: 'Electric Kettle',
        slug: 'electric-kettle',
        description: 'Heating and power repair',
        iconUrl: 'https://img.icons8.com/fluency/96/electric-kettle.png',
        basePrice: 199,
        estimatedDurationMins: 30,
      },
      {
        name: 'Toaster',
        slug: 'toaster',
        description: 'Heating and switch repair',
        iconUrl: 'https://img.icons8.com/fluency/96/toaster.png',
        basePrice: 199,
        estimatedDurationMins: 30,
      },
      {
        name: 'Electric Sandwich Maker',
        slug: 'electric-sandwich-maker',
        description: 'Heating-plate and thermostat repair',
        iconUrl: 'https://img.icons8.com/fluency/96/toaster.png',
        basePrice: 199,
        estimatedDurationMins: 30,
      },
      {
        name: 'Electric Pressure Cooker',
        slug: 'electric-pressure-cooker',
        description: 'Heating, control-panel and pressure-sensor diagnosis',
        iconUrl: 'https://img.icons8.com/fluency/96/pressure-cooker.png',
        basePrice: 349,
        estimatedDurationMins: 60,
      },
      {
        name: 'Electric Idli Cooker',
        slug: 'electric-idli-cooker',
        description: 'Heating and electrical-fault repair',
        iconUrl: 'https://img.icons8.com/fluency/96/cooking-pot.png',
        basePrice: 249,
        estimatedDurationMins: 45,
      },
      {
        name: 'Dishwasher',
        slug: 'dishwasher',
        description: 'Drainage, water-inlet, cleaning and control-panel repair',
        iconUrl: 'https://img.icons8.com/fluency/96/dishwasher.png',
        basePrice: 549,
        estimatedDurationMins: 90,
      },
      {
        name: 'Kitchen Chimney',
        slug: 'kitchen-chimney',
        description: 'Motor, suction, lighting and control repair',
        iconUrl: 'https://img.icons8.com/fluency/96/kitchen-hood.png',
        basePrice: 499,
        estimatedDurationMins: 75,
      },
      {
        name: 'Electric Kitchen Hob',
        slug: 'electric-kitchen-hob',
        description: 'Ignition and electrical-control repair',
        iconUrl: 'https://img.icons8.com/fluency/96/stove.png',
        basePrice: 399,
        estimatedDurationMins: 60,
      },
      {
        name: 'Food Processor',
        slug: 'food-processor',
        description: 'Motor, blade and control repair',
        iconUrl: 'https://img.icons8.com/fluency/96/food-processor.png',
        basePrice: 299,
        estimatedDurationMins: 45,
      },
      {
        name: 'Hand Blender',
        slug: 'hand-blender',
        description: 'Motor and switch repair',
        iconUrl: 'https://img.icons8.com/fluency/96/blender.png',
        basePrice: 199,
        estimatedDurationMins: 30,
      },
      {
        name: 'Electric Juicer',
        slug: 'electric-juicer',
        description: 'Motor and blade-mechanism repair',
        iconUrl: 'https://img.icons8.com/fluency/96/juicer.png',
        basePrice: 249,
        estimatedDurationMins: 45,
      },
    ],
    'cooling-climate': [
      {
        name: 'Split AC',
        slug: 'split-ac',
        description: 'Installation, servicing and cooling repair',
        iconUrl: 'https://img.icons8.com/fluency/96/air-conditioner.png',
        basePrice: 599,
        estimatedDurationMins: 90,
      },
      {
        name: 'Window AC',
        slug: 'window-ac',
        description: 'Installation, servicing and repair',
        iconUrl: 'https://img.icons8.com/fluency/96/air-conditioner.png',
        basePrice: 499,
        estimatedDurationMins: 75,
      },
      {
        name: 'Inverter AC',
        slug: 'inverter-ac',
        description: 'PCB, sensor and cooling-issue diagnosis',
        iconUrl: 'https://img.icons8.com/fluency/96/air-conditioner.png',
        basePrice: 649,
        estimatedDurationMins: 90,
      },
      {
        name: 'Portable AC',
        slug: 'portable-ac',
        description: 'Repair and servicing',
        iconUrl: 'https://img.icons8.com/fluency/96/air-conditioner.png',
        basePrice: 449,
        estimatedDurationMins: 60,
      },
      {
        name: 'Air Cooler',
        slug: 'air-cooler',
        description: 'Pump, motor, fan and water-leakage repair',
        iconUrl: 'https://img.icons8.com/fluency/96/fan.png',
        basePrice: 349,
        estimatedDurationMins: 60,
      },
      {
        name: 'Refrigerator',
        slug: 'refrigerator',
        description: 'Cooling, compressor and thermostat diagnosis',
        iconUrl: 'https://img.icons8.com/fluency/96/fridge.png',
        basePrice: 449,
        estimatedDurationMins: 60,
      },
      {
        name: 'Deep Freezer',
        slug: 'deep-freezer',
        description: 'Cooling, compressor and thermostat repair',
        iconUrl: 'https://img.icons8.com/fluency/96/fridge.png',
        basePrice: 549,
        estimatedDurationMins: 75,
      },
      {
        name: 'Table Fan',
        slug: 'table-fan',
        description: 'Motor, capacitor and speed-control repair',
        iconUrl: 'https://img.icons8.com/fluency/96/fan.png',
        basePrice: 199,
        estimatedDurationMins: 45,
      },
      {
        name: 'Pedestal Fan',
        slug: 'pedestal-fan',
        description: 'Motor and oscillation repair',
        iconUrl: 'https://img.icons8.com/fluency/96/fan.png',
        basePrice: 249,
        estimatedDurationMins: 45,
      },
      {
        name: 'Wall Fan',
        slug: 'wall-fan',
        description: 'Motor repair and installation',
        iconUrl: 'https://img.icons8.com/fluency/96/fan.png',
        basePrice: 249,
        estimatedDurationMins: 45,
      },
      {
        name: 'Tower Fan',
        slug: 'tower-fan',
        description: 'Motor and control-panel repair',
        iconUrl: 'https://img.icons8.com/fluency/96/fan.png',
        basePrice: 299,
        estimatedDurationMins: 45,
      },
    ],
    'washing-cleaning': [
      {
        name: 'Front Load Washing Machine',
        slug: 'front-load-washing-machine',
        description: 'Drum, motor, drainage and PCB repair',
        iconUrl: 'https://img.icons8.com/fluency/96/washing-machine.png',
        basePrice: 499,
        estimatedDurationMins: 75,
      },
      {
        name: 'Top Load Washing Machine',
        slug: 'top-load-washing-machine',
        description: 'Spin, water-inlet and motor repair',
        iconUrl: 'https://img.icons8.com/fluency/96/washing-machine.png',
        basePrice: 449,
        estimatedDurationMins: 60,
      },
      {
        name: 'Semi-Automatic Washing Machine',
        slug: 'semi-automatic-washing-machine',
        description: 'Timer, motor and drainage repair',
        iconUrl: 'https://img.icons8.com/fluency/96/washing-machine.png',
        basePrice: 349,
        estimatedDurationMins: 60,
      },
      {
        name: 'Washer-Dryer',
        slug: 'washer-dryer',
        description: 'Drying, heating and drum diagnosis',
        iconUrl: 'https://img.icons8.com/fluency/96/washing-machine.png',
        basePrice: 549,
        estimatedDurationMins: 90,
      },
      {
        name: 'Clothes Dryer',
        slug: 'clothes-dryer',
        description: 'Heating and motor repair',
        iconUrl: 'https://img.icons8.com/fluency/96/tumble-dryer.png',
        basePrice: 449,
        estimatedDurationMins: 60,
      },
      {
        name: 'Vacuum Cleaner',
        slug: 'vacuum-cleaner',
        description: 'Motor, suction and filter-related repair',
        iconUrl: 'https://img.icons8.com/fluency/96/vacuum-cleaner.png',
        basePrice: 299,
        estimatedDurationMins: 45,
      },
      {
        name: 'Robot Vacuum Cleaner',
        slug: 'robot-vacuum-cleaner',
        description: 'Sensor, battery and charging repair',
        iconUrl: 'https://img.icons8.com/fluency/96/vacuum-cleaner.png',
        basePrice: 499,
        estimatedDurationMins: 60,
      },
      {
        name: 'Steam Cleaner',
        slug: 'steam-cleaner',
        description: 'Heating and pump repair',
        iconUrl: 'https://img.icons8.com/fluency/96/broom.png',
        basePrice: 349,
        estimatedDurationMins: 60,
      },
      {
        name: 'Floor Cleaning Machine',
        slug: 'floor-cleaning-machine',
        description: 'Motor and electrical repair',
        iconUrl: 'https://img.icons8.com/fluency/96/broom.png',
        basePrice: 449,
        estimatedDurationMins: 60,
      },
    ],
    'water-systems-heating': [
      {
        name: 'RO Water Purifier',
        slug: 'ro-water-purifier',
        description: 'Filter, membrane, pump and electrical repair',
        iconUrl: 'https://img.icons8.com/fluency/96/water-purifier.png',
        basePrice: 399,
        estimatedDurationMins: 60,
      },
      {
        name: 'UV Water Purifier',
        slug: 'uv-water-purifier',
        description: 'UV lamp and electrical repair',
        iconUrl: 'https://img.icons8.com/fluency/96/water-purifier.png',
        basePrice: 349,
        estimatedDurationMins: 45,
      },
      {
        name: 'UF Water Purifier',
        slug: 'uf-water-purifier',
        description: 'Filter and water-flow issue diagnosis',
        iconUrl: 'https://img.icons8.com/fluency/96/water-purifier.png',
        basePrice: 299,
        estimatedDurationMins: 45,
      },
      {
        name: 'Water Dispenser',
        slug: 'water-dispenser',
        description: 'Cooling, heating and leakage repair',
        iconUrl: 'https://img.icons8.com/fluency/96/water-cooler.png',
        basePrice: 349,
        estimatedDurationMins: 60,
      },
      {
        name: 'Electric Geyser',
        slug: 'electric-geyser',
        description: 'Heating element, thermostat and wiring repair',
        iconUrl: 'https://img.icons8.com/fluency/96/water-heater.png',
        basePrice: 399,
        estimatedDurationMins: 60,
      },
      {
        name: 'Instant Water Heater',
        slug: 'instant-water-heater',
        description: 'Heating and electrical repair',
        iconUrl: 'https://img.icons8.com/fluency/96/water-heater.png',
        basePrice: 349,
        estimatedDurationMins: 45,
      },
      {
        name: 'Solar Water Heater',
        slug: 'solar-water-heater',
        description: 'Controller and electrical-component service',
        iconUrl: 'https://img.icons8.com/fluency/96/solar-panel.png',
        basePrice: 549,
        estimatedDurationMins: 90,
      },
      {
        name: 'Water Pump',
        slug: 'water-pump',
        description: 'Motor, starter and electrical repair',
        iconUrl: 'https://img.icons8.com/fluency/96/water-pump.png',
        basePrice: 449,
        estimatedDurationMins: 75,
      },
      {
        name: 'Sump Motor',
        slug: 'sump-motor',
        description: 'Motor and wiring repair',
        iconUrl: 'https://img.icons8.com/fluency/96/water-pump.png',
        basePrice: 449,
        estimatedDurationMins: 75,
      },
      {
        name: 'Overhead Tank Pump',
        slug: 'overhead-tank-pump',
        description: 'Pump and automatic-controller repair',
        iconUrl: 'https://img.icons8.com/fluency/96/water-pump.png',
        basePrice: 449,
        estimatedDurationMins: 75,
      },
      {
        name: 'Automatic Water Level Controller',
        slug: 'automatic-water-level-controller',
        description: 'Sensor and control-panel repair',
        iconUrl: 'https://img.icons8.com/fluency/96/sensor.png',
        basePrice: 349,
        estimatedDurationMins: 60,
      },
      {
        name: 'Pressure Pump',
        slug: 'pressure-pump',
        description: 'Motor and pressure-control repair',
        iconUrl: 'https://img.icons8.com/fluency/96/water-pump.png',
        basePrice: 499,
        estimatedDurationMins: 75,
      },
    ],
    plumbing: [
      {
        name: 'Tap & Faucet',
        slug: 'tap-faucet',
        description: 'Leakage repair and replacement',
        iconUrl: 'https://img.icons8.com/fluency/96/faucet.png',
        basePrice: 199,
        estimatedDurationMins: 30,
      },
      {
        name: 'Wash Basin',
        slug: 'wash-basin',
        description: 'Blockage and installation',
        iconUrl: 'https://img.icons8.com/fluency/96/sink.png',
        basePrice: 299,
        estimatedDurationMins: 45,
      },
      {
        name: 'Bathroom Plumbing',
        slug: 'bathroom-plumbing',
        description: 'Leakage and pipe repair',
        iconUrl: 'https://img.icons8.com/fluency/96/plumbing.png',
        basePrice: 349,
        estimatedDurationMins: 60,
      },
      {
        name: 'Kitchen Sink',
        slug: 'kitchen-sink',
        description: 'Blockage and drainage repair',
        iconUrl: 'https://img.icons8.com/fluency/96/sink.png',
        basePrice: 299,
        estimatedDurationMins: 45,
      },
      {
        name: 'Water Pipeline',
        slug: 'water-pipeline',
        description: 'Leakage repair and pipe replacement',
        iconUrl: 'https://img.icons8.com/fluency/96/pipe.png',
        basePrice: 449,
        estimatedDurationMins: 75,
      },
      {
        name: 'Flush Tank',
        slug: 'flush-tank',
        description: 'Flush-mechanism repair',
        iconUrl: 'https://img.icons8.com/fluency/96/toilet-bowl.png',
        basePrice: 299,
        estimatedDurationMins: 45,
      },
      {
        name: 'Shower',
        slug: 'shower',
        description: 'Installation and leakage repair',
        iconUrl: 'https://img.icons8.com/fluency/96/shower.png',
        basePrice: 299,
        estimatedDurationMins: 45,
      },
      {
        name: 'Drainage',
        slug: 'drainage',
        description: 'Blockage removal',
        iconUrl: 'https://img.icons8.com/fluency/96/drain.png',
        basePrice: 349,
        estimatedDurationMins: 60,
      },
      {
        name: 'Toilet Plumbing',
        slug: 'toilet-plumbing',
        description: 'Flush and water-flow repair',
        iconUrl: 'https://img.icons8.com/fluency/96/toilet-bowl.png',
        basePrice: 349,
        estimatedDurationMins: 60,
      },
      {
        name: 'Bathroom Accessories',
        slug: 'bathroom-accessories',
        description: 'Installation and replacement',
        iconUrl: 'https://img.icons8.com/fluency/96/towel-rack.png',
        basePrice: 249,
        estimatedDurationMins: 45,
      },
    ],
  };

  let totalSubServicesSeeded = 0;
  for (const [categorySlug, items] of Object.entries(subServicesByCategory)) {
    const categoryId = categoryBySlug.get(categorySlug);
    if (!categoryId) continue;

    for (const [index, sub] of items.entries()) {
      const existingSub = await prisma.subService.findFirst({
        where: { slug: sub.slug, deletedAt: null },
      });
      if (existingSub) {
        await prisma.subService.update({
          where: { id: existingSub.id },
          data: {
            categoryId,
            name: sub.name,
            description: sub.description,
            basePrice: sub.basePrice,
            estimatedDurationMins: sub.estimatedDurationMins,
            sortOrder: index + 1,
            iconUrl: sub.iconUrl,
            isActive: true,
          },
        });
      } else {
        await prisma.subService.create({
          data: {
            ...sub,
            categoryId,
            sortOrder: index + 1,
            isActive: true,
          },
        });
      }
      totalSubServicesSeeded++;
    }
  }
  console.log(`  ✅ ${totalSubServicesSeeded} sub-services seeded (all active)`);

  // ── Layer 4: Technician for testing ───────────────────────
  const electricalId = categoryBySlug.get('electrical');
  if (electricalId) {
    let technicianUser = await prisma.user.findFirst({ where: { phone: '+918888888888' } });
    if (!technicianUser) {
      technicianUser = await prisma.user.create({
        data: {
          phone: '+918888888888',
          name: 'Test Technician',
          email: 'technician@helptab.in',
          role: Role.TECHNICIAN,
          isActive: true,
        },
      });
    }

    const technician = await prisma.technician.upsert({
      where: { userId: technicianUser.id },
      update: { isAvailable: true, verificationStatus: 'VERIFIED' },
      create: {
        userId: technicianUser.id,
        isAvailable: true,
        verificationStatus: 'VERIFIED',
      },
    });

    const kolathurArea = await prisma.serviceArea.findFirst({
      where: { pincode: '600099', deletedAt: null },
    });

    if (kolathurArea) {
      await prisma.technicianServiceArea.upsert({
        where: {
          technicianId_serviceAreaId: {
            technicianId: technician.id,
            serviceAreaId: kolathurArea.id,
          },
        },
        update: {},
        create: {
          technicianId: technician.id,
          serviceAreaId: kolathurArea.id,
        },
      });
    }

    const dbSubServices = await prisma.subService.findMany({
      where: { categoryId: electricalId },
      orderBy: { sortOrder: 'asc' },
      take: 1,
    });

    for (const sub of dbSubServices) {
      await prisma.technicianSpecialization.upsert({
        where: {
          technicianId_subServiceId: {
            technicianId: technician.id,
            subServiceId: sub.id,
          },
        },
        update: {},
        create: {
          technicianId: technician.id,
          subServiceId: sub.id,
        },
      });
    }
    console.log(
      `  ✅ Test technician seeded (mapped to Kolathur & only 1 sub-service: ${dbSubServices[0]?.name})`,
    );
  }

  console.log('\n🎉 Database seed completed successfully!');
}

main()
  .catch((e) => {
    console.error('❌ Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
