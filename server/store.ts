import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import type { Coordinates } from './domain.ts';
import { snapshotSource } from './domain.ts';

export type Role = 'donor' | 'recipient' | 'volunteer' | 'recycler' | 'admin';

export interface UserDoc {
  _id: string;
  name: string;
  email: string;
  password: string;
  role: Role;
  district: string;
  contactNumber: string;
  verificationStatus: 'pending' | 'verified' | 'rejected';
  status: 'active' | 'suspended';
  organization: string | null;
  isDemo: boolean;
  createdAt: string;
}

export interface OrganizationDoc {
  _id: string;
  name: string;
  type: 'ngo' | 'charity' | 'shelter' | 'recycler' | 'composting_facility' | 'waste_management';
  registrationInfo: string;
  district: string;
  city?: string;
  area?: string;
  address?: string;
  capacityKg: number;
  reservedKg: number;
  serviceDistricts: string[];
  storageConditions: string[];
  foodTypes: string[];
  materialTypesHandled: string[];
  location: Coordinates | null;
  accepting: boolean;
  verificationStatus: 'pending' | 'verified' | 'rejected';
  verificationRemarks: string;
  verifiedAt: string | null;
  verifiedBy: string | null;
  linkedUser: string;
  isDemo: boolean;
  createdAt: string;
}

export interface DonationDoc {
  _id: string;
  donor: string;
  foodType: string;
  quantity: string;
  quantityValue?: number;
  quantityUnit?: string;
  preparedTime: string;
  availableTime: string;
  storageCondition: 'refrigerated' | 'room_temperature' | 'frozen';
  pickupDeadline: string;
  district: string;
  city?: string;
  area?: string;
  address?: string;
  location: Coordinates | null;
  specialInstructions?: string;
  photo?: string | null;
  status: 'posted' | 'matched' | 'pickup_scheduled' | 'picked_up' | 'delivered' | 'completed' | 'cancelled' | 'expired';
  matchedRecipient: string | null;
  completedAt: string | null;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface WasteRequestDoc {
  _id: string;
  donor: string;
  wasteCategory: 'plastic' | 'glass' | 'paper' | 'metal' | 'organic' | 'non_recyclable';
  quantity: string;
  quantityValue?: number;
  quantityUnit?: string;
  district: string;
  city?: string;
  area?: string;
  address?: string;
  location: Coordinates | null;
  availableTime: string;
  pickupDeadline: string;
  specialInstructions?: string;
  photo?: string | null;
  status: 'posted' | 'matched' | 'pickup_scheduled' | 'picked_up' | 'delivered' | 'completed' | 'cancelled' | 'expired';
  matchedCollector: string | null;
  processingOutcome: 'recycled' | 'composted' | 'disposed' | 'rejected' | null;
  processingNotes: string;
  completedAt: string | null;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StatusHistoryEntry {
  status: string;
  timestamp: string;
  note?: string;
  actor?: string;
}

export interface PickupDoc {
  _id: string;
  donation: string | null;
  wasteRequest: string | null;
  volunteer: string | null;
  receivingOrganization: string;
  active: boolean;
  reservedKg: number;
  statusPipeline: 'matched' | 'pickup_scheduled' | 'picked_up' | 'delivered_or_recycled' | 'completed' | 'cancelled' | 'expired' | 'rejected';
  statusHistory: StatusHistoryEntry[];
  routeLocation: Coordinates | null;
  locationUpdatedAt: string | null;
  processingOutcome: 'recycled' | 'composted' | 'disposed' | 'rejected' | null;
  processingNotes: string;
  receiptNotes: string;
  completionConfirmedAt: string | null;
  sourceSnapshot: Record<string, unknown> | null;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationDoc {
  _id: string;
  recipientUser: string;
  message: string;
  relatedType: 'organization' | 'donation' | 'waste' | 'pickup' | 'system';
  relatedId: string | null;
  readStatus: boolean;
  createdAt: string;
}

export interface ImpactRecordDoc {
  _id: string;
  mealsRescued: number;
  kgRecycled: { plastic: number; glass: number; paper: number; metal: number };
  kgOrganicDiverted: number;
  districtsCovered: string[];
  period: string;
  isDemo: boolean;
  createdAt: string;
}

export interface ComplaintDoc {
  _id: string;
  reporter: string;
  subject: string;
  description: string;
  relatedType: string;
  relatedId: string | null;
  status: 'open' | 'investigating' | 'resolved' | 'dismissed';
  history: StatusHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export function newId(prefix = 'id'): string {
  return `${prefix}_${randomBytes(8).toString('hex')}`;
}

export interface Store {
  users: UserDoc[];
  organizations: OrganizationDoc[];
  donations: DonationDoc[];
  wasteRequests: WasteRequestDoc[];
  pickups: PickupDoc[];
  notifications: NotificationDoc[];
  impactRecords: ImpactRecordDoc[];
  complaints: ComplaintDoc[];
}

export function createSeededStore(): Store {
  const now = Date.now();
  const h = (hours: number) => new Date(now + hours * 3600000).toISOString();
  const d = (days: number) => new Date(now + days * 86400000).toISOString();

  const adminHash = bcrypt.hashSync('admin123', 10);
  const userHash = bcrypt.hashSync('user123', 10);

  const users: UserDoc[] = [
    {
      _id: 'usr_admin_1',
      name: 'System Administrator',
      email: 'admin@foodbridge.com',
      password: adminHash,
      role: 'admin',
      district: 'Colombo',
      contactNumber: '0771122334',
      verificationStatus: 'verified',
      status: 'active',
      organization: null,
      isDemo: false,
      createdAt: d(-45),
    },
    {
      _id: 'usr_donor_1',
      name: 'Grand Cinnamon Hotel',
      email: 'cinnamon@hotel.com',
      password: userHash,
      role: 'donor',
      district: 'Colombo',
      contactNumber: '0112345678',
      verificationStatus: 'verified',
      status: 'active',
      organization: null,
      isDemo: false,
      createdAt: d(-40),
    },
    {
      _id: 'usr_donor_2',
      name: 'Royal Heritage Banquet',
      email: 'banquet@royal.com',
      password: userHash,
      role: 'donor',
      district: 'Kandy',
      contactNumber: '0812233445',
      verificationStatus: 'verified',
      status: 'active',
      organization: null,
      isDemo: false,
      createdAt: d(-35),
    },
    {
      _id: 'usr_donor_3',
      name: 'Fort Galle Kitchen',
      email: 'kitchen@fortgalle.lk',
      password: userHash,
      role: 'donor',
      district: 'Galle',
      contactNumber: '0912244556',
      verificationStatus: 'verified',
      status: 'active',
      organization: null,
      isDemo: false,
      createdAt: d(-20),
    },
    {
      _id: 'usr_rec_1',
      name: 'Sister Mary Care Home',
      email: 'carehome@ngo.org',
      password: userHash,
      role: 'recipient',
      district: 'Colombo',
      contactNumber: '0119988776',
      verificationStatus: 'verified',
      status: 'active',
      organization: 'org_carehome_1',
      isDemo: false,
      createdAt: d(-38),
    },
    {
      _id: 'usr_rec_2',
      name: 'Community Food Shelter',
      email: 'shelter@hope.org',
      password: userHash,
      role: 'recipient',
      district: 'Kandy',
      contactNumber: '0815566778',
      verificationStatus: 'pending',
      status: 'active',
      organization: 'org_shelter_2',
      isDemo: false,
      createdAt: d(-4),
    },
    {
      _id: 'usr_rec_3',
      name: 'Southern Hope Kitchen',
      email: 'hello@southernhope.org',
      password: userHash,
      role: 'recipient',
      district: 'Galle',
      contactNumber: '0917788990',
      verificationStatus: 'verified',
      status: 'active',
      organization: 'org_southernhope_3',
      isDemo: false,
      createdAt: d(-28),
    },
    {
      _id: 'usr_ryc_1',
      name: 'EcoCycle Lanka',
      email: 'info@ecocycle.lk',
      password: userHash,
      role: 'recycler',
      district: 'Colombo',
      contactNumber: '0114433221',
      verificationStatus: 'verified',
      status: 'active',
      organization: 'org_ecocycle_1',
      isDemo: false,
      createdAt: d(-32),
    },
    {
      _id: 'usr_ryc_2',
      name: 'GreenEarth BioCompost',
      email: 'compost@greenearth.lk',
      password: userHash,
      role: 'recycler',
      district: 'Gampaha',
      contactNumber: '0332211445',
      verificationStatus: 'pending',
      status: 'active',
      organization: 'org_greenearth_2',
      isDemo: false,
      createdAt: d(-3),
    },
    {
      _id: 'usr_vol_1',
      name: 'Saman Perera',
      email: 'saman@volunteer.org',
      password: userHash,
      role: 'volunteer',
      district: 'Colombo',
      contactNumber: '0714455667',
      verificationStatus: 'verified',
      status: 'active',
      organization: null,
      isDemo: false,
      createdAt: d(-30),
    },
    {
      _id: 'usr_vol_2',
      name: 'Kavindi Jayasinghe',
      email: 'kavindi@volunteer.org',
      password: userHash,
      role: 'volunteer',
      district: 'Kandy',
      contactNumber: '0778899112',
      verificationStatus: 'verified',
      status: 'active',
      organization: null,
      isDemo: false,
      createdAt: d(-18),
    },
  ];

  const organizations: OrganizationDoc[] = [
    {
      _id: 'org_carehome_1',
      name: 'Sister Mary Care Home',
      type: 'shelter',
      registrationInfo: 'NGO-COL-2021-049',
      district: 'Colombo',
      city: 'Colombo 07',
      area: 'Cinnamon Gardens',
      address: '42 Rosmead Place, Colombo 07',
      capacityKg: 500,
      reservedKg: 25,
      serviceDistricts: ['Colombo', 'Gampaha', 'Kalutara'],
      storageConditions: ['refrigerated', 'room_temperature', 'frozen'],
      foodTypes: [],
      materialTypesHandled: [],
      location: { lat: 6.9147, lng: 79.8698 },
      accepting: true,
      verificationStatus: 'verified',
      verificationRemarks: 'Verified cold-storage capacity and NGO registration certificate.',
      verifiedAt: d(-12),
      verifiedBy: 'usr_admin_1',
      linkedUser: 'usr_rec_1',
      isDemo: false,
      createdAt: d(-38),
    },
    {
      _id: 'org_shelter_2',
      name: 'Community Food Shelter',
      type: 'charity',
      registrationInfo: 'REG-KDY-2024-912',
      district: 'Kandy',
      city: 'Kandy',
      area: 'Peradeniya Road',
      address: '188 Peradeniya Rd, Kandy',
      capacityKg: 300,
      reservedKg: 0,
      serviceDistricts: ['Kandy', 'Matale'],
      storageConditions: ['room_temperature', 'refrigerated'],
      foodTypes: [],
      materialTypesHandled: [],
      location: { lat: 7.2833, lng: 80.625 },
      accepting: true,
      verificationStatus: 'pending',
      verificationRemarks: '',
      verifiedAt: null,
      verifiedBy: null,
      linkedUser: 'usr_rec_2',
      isDemo: false,
      createdAt: d(-4),
    },
    {
      _id: 'org_southernhope_3',
      name: 'Southern Hope Kitchen',
      type: 'ngo',
      registrationInfo: 'NGO-GAL-2022-304',
      district: 'Galle',
      city: 'Galle',
      area: 'Karapitiya',
      address: '19 Wakwella Rd, Galle',
      capacityKg: 400,
      reservedKg: 0,
      serviceDistricts: ['Galle', 'Matara'],
      storageConditions: ['refrigerated', 'room_temperature'],
      foodTypes: [],
      materialTypesHandled: [],
      location: { lat: 6.0622, lng: 80.2238 },
      accepting: true,
      verificationStatus: 'verified',
      verificationRemarks: 'Active daily meal distribution kitchen.',
      verifiedAt: d(-15),
      verifiedBy: 'usr_admin_1',
      linkedUser: 'usr_rec_3',
      isDemo: false,
      createdAt: d(-28),
    },
    {
      _id: 'org_ecocycle_1',
      name: 'EcoCycle Lanka (Pvt) Ltd',
      type: 'recycler',
      registrationInfo: 'WST-PVT-2023-887',
      district: 'Colombo',
      city: 'Dehiwala',
      area: 'Ratmalana',
      address: '12 Industrial Estate, Ratmalana',
      capacityKg: 2000,
      reservedKg: 0,
      serviceDistricts: ['Colombo', 'Gampaha', 'Kandy', 'Kalutara'],
      storageConditions: [],
      foodTypes: [],
      materialTypesHandled: ['plastic', 'glass', 'paper', 'metal'],
      location: { lat: 6.8211, lng: 79.8825 },
      accepting: true,
      verificationStatus: 'verified',
      verificationRemarks: 'CEA licensed dry recyclables processor.',
      verifiedAt: d(-10),
      verifiedBy: 'usr_admin_1',
      linkedUser: 'usr_ryc_1',
      isDemo: false,
      createdAt: d(-32),
    },
    {
      _id: 'org_greenearth_2',
      name: 'GreenEarth BioCompost Facility',
      type: 'composting_facility',
      registrationInfo: 'ENV-GMP-2025-110',
      district: 'Gampaha',
      city: 'Kadawatha',
      area: 'Industrial Zone',
      address: '88 Kandy Rd, Kadawatha',
      capacityKg: 1500,
      reservedKg: 0,
      serviceDistricts: ['Gampaha', 'Colombo', 'Kandy'],
      storageConditions: [],
      foodTypes: [],
      materialTypesHandled: ['organic'],
      location: { lat: 7.0014, lng: 79.9522 },
      accepting: true,
      verificationStatus: 'pending',
      verificationRemarks: '',
      verifiedAt: null,
      verifiedBy: null,
      linkedUser: 'usr_ryc_2',
      isDemo: false,
      createdAt: d(-3),
    },
  ];

  const donations: DonationDoc[] = [
    {
      _id: 'don_completed_1',
      donor: 'usr_donor_1',
      foodType: 'Cooked Buffet Rice & Curry',
      quantity: '60 plates',
      quantityValue: 60,
      quantityUnit: 'plates',
      preparedTime: d(-2),
      availableTime: d(-2),
      storageCondition: 'refrigerated',
      pickupDeadline: d(-1),
      district: 'Colombo',
      city: 'Colombo 03',
      area: 'Kollupitiya',
      address: '77 Galle Road, Colombo 03',
      location: { lat: 6.9177, lng: 79.848 },
      specialInstructions: 'Sealed food-grade trays collected at back loading bay.',
      photo: null,
      status: 'completed',
      matchedRecipient: 'org_carehome_1',
      completedAt: d(-1),
      isDemo: false,
      createdAt: d(-2),
      updatedAt: d(-1),
    },
    {
      _id: 'don_completed_2',
      donor: 'usr_donor_3',
      foodType: 'Hotel Breakfast Bakery Assortment',
      quantity: '35 kg',
      quantityValue: 35,
      quantityUnit: 'kg',
      preparedTime: d(-5),
      availableTime: d(-5),
      storageCondition: 'room_temperature',
      pickupDeadline: d(-4),
      district: 'Galle',
      city: 'Galle',
      area: 'Galle Fort',
      address: '21 Church Street, Galle Fort',
      location: { lat: 6.0268, lng: 80.217 },
      specialInstructions: 'Packed in lined cardboard crates.',
      photo: null,
      status: 'completed',
      matchedRecipient: 'org_southernhope_3',
      completedAt: d(-4),
      isDemo: false,
      createdAt: d(-5),
      updatedAt: d(-4),
    },
    {
      _id: 'don_posted_1',
      donor: 'usr_donor_1',
      foodType: 'Fresh Breads & Pastries',
      quantity: '40 kg',
      quantityValue: 40,
      quantityUnit: 'kg',
      preparedTime: h(-2),
      availableTime: h(-1),
      storageCondition: 'room_temperature',
      pickupDeadline: h(8),
      district: 'Colombo',
      city: 'Colombo 02',
      area: 'Slave Island',
      address: '115 Galle Face Terrace, Colombo 02',
      location: { lat: 6.924, lng: 79.8465 },
      specialInstructions: 'Individually wrapped artisan loaves and buns ready at bakery entrance.',
      photo: null,
      status: 'posted',
      matchedRecipient: null,
      completedAt: null,
      isDemo: false,
      createdAt: h(-2),
      updatedAt: h(-1),
    },
    {
      _id: 'don_posted_2',
      donor: 'usr_donor_2',
      foodType: 'Banquet Vegetable Fried Rice',
      quantity: '80 plates',
      quantityValue: 80,
      quantityUnit: 'plates',
      preparedTime: h(-1),
      availableTime: h(-0.5),
      storageCondition: 'refrigerated',
      pickupDeadline: h(6),
      district: 'Kandy',
      city: 'Kandy',
      area: 'City Centre',
      address: '24 Dalada Veediya, Kandy',
      location: { lat: 7.2931, lng: 80.635 },
      specialInstructions: 'Chilled in 4 insulated gastronorm trays. Bring thermal bag.',
      photo: null,
      status: 'posted',
      matchedRecipient: null,
      completedAt: null,
      isDemo: false,
      createdAt: h(-1),
      updatedAt: h(-0.5),
    },
    {
      _id: 'don_matched_1',
      donor: 'usr_donor_1',
      foodType: 'Fresh Cut Fruit & Salad Packs',
      quantity: '25 kg',
      quantityValue: 25,
      quantityUnit: 'kg',
      preparedTime: h(-2),
      availableTime: h(-1),
      storageCondition: 'refrigerated',
      pickupDeadline: h(10),
      district: 'Colombo',
      city: 'Colombo 03',
      area: 'Bambalapitiya',
      address: '77 Galle Road, Colombo 03',
      location: { lat: 6.901, lng: 79.855 },
      specialInstructions: 'Keep chilled ≤5°C during transit.',
      photo: null,
      status: 'matched',
      matchedRecipient: 'org_carehome_1',
      completedAt: null,
      isDemo: false,
      createdAt: h(-3),
      updatedAt: h(-1),
    },
  ];

  const wasteRequests: WasteRequestDoc[] = [
    {
      _id: 'wst_completed_1',
      donor: 'usr_donor_1',
      wasteCategory: 'plastic',
      quantity: '85 kg',
      quantityValue: 85,
      quantityUnit: 'kg',
      district: 'Colombo',
      city: 'Colombo 03',
      area: 'Kollupitiya',
      address: '77 Galle Road, Colombo 03',
      location: { lat: 6.9177, lng: 79.848 },
      availableTime: d(-4),
      pickupDeadline: d(-2),
      specialInstructions: 'Clean baled PET bottles and HDPE containers.',
      photo: null,
      status: 'completed',
      matchedCollector: 'org_ecocycle_1',
      processingOutcome: 'recycled',
      processingNotes: 'Sorted, washed, and baled into clear PET flakes.',
      completedAt: d(-2),
      isDemo: false,
      createdAt: d(-4),
      updatedAt: d(-2),
    },
    {
      _id: 'wst_posted_1',
      donor: 'usr_donor_1',
      wasteCategory: 'paper',
      quantity: '120 kg',
      quantityValue: 120,
      quantityUnit: 'kg',
      district: 'Colombo',
      city: 'Colombo 03',
      area: 'Kollupitiya',
      address: '77 Galle Road, Colombo 03',
      location: { lat: 6.9177, lng: 79.848 },
      availableTime: h(-2),
      pickupDeadline: d(2),
      specialInstructions: 'Flattened dry corrugated cardboard cartons.',
      photo: null,
      status: 'posted',
      matchedCollector: null,
      processingOutcome: null,
      processingNotes: '',
      completedAt: null,
      isDemo: false,
      createdAt: h(-2),
      updatedAt: h(-2),
    },
    {
      _id: 'wst_posted_2',
      donor: 'usr_donor_2',
      wasteCategory: 'glass',
      quantity: '65 kg',
      quantityValue: 65,
      quantityUnit: 'kg',
      district: 'Kandy',
      city: 'Kandy',
      area: 'Katugastota',
      address: '102 Kurunegala Rd, Kandy',
      location: { lat: 7.319, lng: 80.625 },
      availableTime: h(-1),
      pickupDeadline: d(3),
      specialInstructions: 'Rinsed beverage glass bottles separated in crates.',
      photo: null,
      status: 'posted',
      matchedCollector: null,
      processingOutcome: null,
      processingNotes: '',
      completedAt: null,
      isDemo: false,
      createdAt: h(-1),
      updatedAt: h(-1),
    },
    {
      _id: 'wst_posted_3',
      donor: 'usr_donor_2',
      wasteCategory: 'organic',
      quantity: '150 kg',
      quantityValue: 150,
      quantityUnit: 'kg',
      district: 'Kandy',
      city: 'Kandy',
      area: 'City Centre',
      address: '24 Dalada Veediya, Kandy',
      location: { lat: 7.2931, lng: 80.635 },
      availableTime: h(-1),
      pickupDeadline: d(1),
      specialInstructions: 'Vegetable peelings and coffee grounds in sealed bins.',
      photo: null,
      status: 'posted',
      matchedCollector: null,
      processingOutcome: null,
      processingNotes: '',
      completedAt: null,
      isDemo: false,
      createdAt: h(-1),
      updatedAt: h(-1),
    },
  ];

  const pickups: PickupDoc[] = [
    {
      _id: 'pkp_completed_1',
      donation: 'don_completed_1',
      wasteRequest: null,
      volunteer: 'usr_vol_1',
      receivingOrganization: 'org_carehome_1',
      active: false,
      reservedKg: 0,
      statusPipeline: 'completed',
      statusHistory: [
        { status: 'posted', timestamp: d(-2) },
        { status: 'matched', timestamp: h(-44) },
        { status: 'pickup_scheduled', timestamp: h(-42) },
        { status: 'picked_up', timestamp: h(-40) },
        { status: 'delivered_or_recycled', timestamp: h(-38) },
        { status: 'completed', timestamp: d(-1) },
      ],
      routeLocation: { lat: 6.9147, lng: 79.8698 },
      locationUpdatedAt: d(-1),
      processingOutcome: null,
      processingNotes: '',
      receiptNotes: 'Received fresh and well-sealed.',
      completionConfirmedAt: d(-1),
      sourceSnapshot: snapshotSource(donations[0] as unknown as Record<string, unknown>),
      isDemo: false,
      createdAt: h(-44),
      updatedAt: d(-1),
    },
    {
      _id: 'pkp_completed_waste_1',
      donation: null,
      wasteRequest: 'wst_completed_1',
      volunteer: 'usr_vol_1',
      receivingOrganization: 'org_ecocycle_1',
      active: false,
      reservedKg: 0,
      statusPipeline: 'completed',
      statusHistory: [
        { status: 'posted', timestamp: d(-4) },
        { status: 'matched', timestamp: d(-3) },
        { status: 'pickup_scheduled', timestamp: h(-68) },
        { status: 'picked_up', timestamp: h(-64) },
        { status: 'delivered_or_recycled', timestamp: h(-60) },
        { status: 'completed', timestamp: d(-2) },
      ],
      routeLocation: { lat: 6.8211, lng: 79.8825 },
      locationUpdatedAt: d(-2),
      processingOutcome: 'recycled',
      processingNotes: 'Sorted, washed, and baled into clear PET flakes.',
      receiptNotes: '85 kg clean PET received.',
      completionConfirmedAt: d(-2),
      sourceSnapshot: snapshotSource(wasteRequests[0] as unknown as Record<string, unknown>),
      isDemo: false,
      createdAt: d(-3),
      updatedAt: d(-2),
    },
    {
      _id: 'pkp_open_1',
      donation: 'don_matched_1',
      wasteRequest: null,
      volunteer: null,
      receivingOrganization: 'org_carehome_1',
      active: true,
      reservedKg: 25,
      statusPipeline: 'matched',
      statusHistory: [
        { status: 'posted', timestamp: h(-3) },
        { status: 'matched', timestamp: h(-1) },
      ],
      routeLocation: null,
      locationUpdatedAt: null,
      processingOutcome: null,
      processingNotes: '',
      receiptNotes: '',
      completionConfirmedAt: null,
      sourceSnapshot: null,
      isDemo: false,
      createdAt: h(-1),
      updatedAt: h(-1),
    },
  ];

  const impactRecords: ImpactRecordDoc[] = [
    {
      _id: 'imp_2026_09',
      mealsRescued: 2850,
      kgRecycled: { plastic: 650, glass: 320, paper: 410, metal: 190 },
      kgOrganicDiverted: 1200,
      districtsCovered: ['Colombo', 'Gampaha', 'Kandy'],
      period: '2026-09',
      isDemo: false,
      createdAt: d(-85),
    },
    {
      _id: 'imp_2026_10',
      mealsRescued: 3180,
      kgRecycled: { plastic: 740, glass: 380, paper: 490, metal: 230 },
      kgOrganicDiverted: 1480,
      districtsCovered: ['Colombo', 'Gampaha', 'Kandy', 'Galle'],
      period: '2026-10',
      isDemo: false,
      createdAt: d(-55),
    },
    {
      _id: 'imp_2026_11',
      mealsRescued: 3560,
      kgRecycled: { plastic: 825, glass: 420, paper: 540, metal: 260 },
      kgOrganicDiverted: 1690,
      districtsCovered: ['Colombo', 'Gampaha', 'Kandy', 'Galle'],
      period: '2026-11',
      isDemo: false,
      createdAt: d(-25),
    },
  ];

  const notifications: NotificationDoc[] = [
    {
      _id: 'ntf_1',
      recipientUser: 'usr_admin_1',
      message: 'New organization "GreenEarth BioCompost Facility" submitted registration details for verification.',
      relatedType: 'organization',
      relatedId: 'org_greenearth_2',
      readStatus: false,
      createdAt: d(-3),
    },
    {
      _id: 'ntf_2',
      recipientUser: 'usr_admin_1',
      message: 'New organization "Community Food Shelter" submitted registration details for verification.',
      relatedType: 'organization',
      relatedId: 'org_shelter_2',
      readStatus: false,
      createdAt: d(-4),
    },
    {
      _id: 'ntf_3',
      recipientUser: 'usr_rec_1',
      message: 'Fresh Breads & Pastries (40 kg) posted in Colombo — matches your storage profile.',
      relatedType: 'donation',
      relatedId: 'don_posted_1',
      readStatus: false,
      createdAt: h(-2),
    },
    {
      _id: 'ntf_4',
      recipientUser: 'usr_vol_1',
      message: 'New pickup job open in Colombo: Fresh Cut Fruit & Salad Packs (25 kg).',
      relatedType: 'pickup',
      relatedId: 'pkp_open_1',
      readStatus: false,
      createdAt: h(-1),
    },
    {
      _id: 'ntf_5',
      recipientUser: 'usr_ryc_1',
      message: 'New paper waste batch (120 kg) available in Colombo.',
      relatedType: 'waste',
      relatedId: 'wst_posted_1',
      readStatus: false,
      createdAt: h(-2),
    },
  ];

  const complaints: ComplaintDoc[] = [
    {
      _id: 'cmp_1',
      reporter: 'usr_rec_1',
      subject: 'Late arrival window notification',
      description: 'Would appreciate an earlier heads-up when traffic delays chilled deliveries beyond 20 minutes.',
      relatedType: 'pickup',
      relatedId: 'pkp_completed_1',
      status: 'open',
      history: [{ status: 'open', actor: 'usr_rec_1', timestamp: d(-1) }],
      createdAt: d(-1),
      updatedAt: d(-1),
    },
  ];

  return {
    users,
    organizations,
    donations,
    wasteRequests,
    pickups,
    notifications,
    impactRecords,
    complaints,
  };
}

export function sanitizeUser(user: UserDoc | undefined) {
  if (!user) return null;
  const { password: _password, ...safe } = user;
  return safe;
}
