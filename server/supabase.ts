import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  ComplaintDoc,
  DonationDoc,
  ImpactRecordDoc,
  NotificationDoc,
  OrganizationDoc,
  PickupDoc,
  Store,
  UserDoc,
  WasteRequestDoc,
} from './store.ts';

function cleanEnv(value?: string): string {
  return (value ?? '').trim().replace(/^["']|["']$/g, '').trim();
}

const rawSupabaseUrl = cleanEnv(process.env.SUPABASE_URL).replace(/\/+$/, '');
const supabaseServiceRoleKey = cleanEnv(process.env.SUPABASE_SERVICE_ROLE_KEY);

export const hasInvalidSupabaseUrl = Boolean(rawSupabaseUrl && !/^https?:\/\//i.test(rawSupabaseUrl));
export const isSupabaseConfigured = Boolean(rawSupabaseUrl && supabaseServiceRoleKey);

let cachedClient: SupabaseClient | null = null;

export function getSupabaseAdmin(): SupabaseClient | null {
  if (!isSupabaseConfigured || hasInvalidSupabaseUrl) {
    return null;
  }
  if (!cachedClient) {
    cachedClient = createClient(rawSupabaseUrl, supabaseServiceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  return cachedClient;
}

export function formatSupabaseSetupError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const safeDetail = raw
    .replace(/eyJ[A-Za-z0-9._-]+/g, '[redacted]')
    .replace(/sb_(secret|publishable)_[A-Za-z0-9._-]+/g, '[redacted]')
    .replace(/https?:\/\/[^\s]+/g, '[url]')
    .slice(0, 220);

  if (hasInvalidSupabaseUrl || /invalid supabase url|must be a valid http/i.test(raw)) {
    return 'SUPABASE_URL must be your HTTPS Project URL (https://your-project.supabase.co), not a postgresql:// link.';
  }
  if (/relation .* does not exist|could not find the table|schema cache/i.test(raw)) {
    return `Supabase tables are missing (${safeDetail}). Run supabase/schema.sql in Supabase SQL Editor and redeploy or try again.`;
  }
  if (/invalid api key|jwt|unauthorized|401|legacy api keys/i.test(raw)) {
    return `SUPABASE_SERVICE_ROLE_KEY is invalid (${safeDetail}). Copy the service_role or secret key from Supabase Project Settings → API.`;
  }
  if (/row-level security|permission denied|42501/i.test(raw)) {
    return `Permission denied by Supabase RLS (${safeDetail}). Make sure SUPABASE_SERVICE_ROLE_KEY is the service_role key (not anon).`;
  }
  if (/fetch failed|enotfound|econnrefused|network/i.test(raw)) {
    return `Cannot reach Supabase host (${safeDetail}). Check SUPABASE_URL and verify your Supabase project is active (not paused).`;
  }
  return safeDetail
    ? `Supabase error: ${safeDetail}`
    : 'Database connection failed. Please check SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and run supabase/schema.sql.';
}

const mapUserToRow = (u: UserDoc) => ({
  id: u._id,
  name: u.name,
  email: u.email,
  password: u.password,
  role: u.role,
  district: u.district,
  contact_number: u.contactNumber,
  verification_status: u.verificationStatus,
  status: u.status,
  organization_id: u.organization,
  is_demo: u.isDemo,
  created_at: u.createdAt,
});

const mapRowToUser = (r: Record<string, any>): UserDoc => ({
  _id: r.id,
  name: r.name,
  email: r.email,
  password: r.password,
  role: r.role,
  district: r.district,
  contactNumber: r.contact_number ?? '',
  verificationStatus: r.verification_status,
  status: r.status,
  organization: r.organization_id ?? null,
  isDemo: Boolean(r.is_demo),
  createdAt: r.created_at,
});

const mapOrgToRow = (o: OrganizationDoc) => ({
  id: o._id,
  name: o.name,
  type: o.type,
  registration_info: o.registrationInfo,
  district: o.district,
  city: o.city ?? null,
  area: o.area ?? null,
  address: o.address ?? null,
  capacity_kg: o.capacityKg,
  reserved_kg: o.reservedKg,
  service_districts: o.serviceDistricts,
  storage_conditions: o.storageConditions,
  food_types: o.foodTypes,
  material_types_handled: o.materialTypesHandled,
  location: o.location,
  accepting: o.accepting,
  verification_status: o.verificationStatus,
  verification_remarks: o.verificationRemarks,
  verified_at: o.verifiedAt,
  verified_by: o.verifiedBy,
  linked_user: o.linkedUser,
  is_demo: o.isDemo,
  created_at: o.createdAt,
});

const mapRowToOrg = (r: Record<string, any>): OrganizationDoc => ({
  _id: r.id,
  name: r.name,
  type: r.type,
  registrationInfo: r.registration_info ?? '',
  district: r.district,
  city: r.city ?? undefined,
  area: r.area ?? undefined,
  address: r.address ?? undefined,
  capacityKg: Number(r.capacity_kg ?? 0),
  reservedKg: Number(r.reserved_kg ?? 0),
  serviceDistricts: r.service_districts ?? [],
  storageConditions: r.storage_conditions ?? [],
  foodTypes: r.food_types ?? [],
  materialTypesHandled: r.material_types_handled ?? [],
  location: r.location ?? null,
  accepting: Boolean(r.accepting),
  verificationStatus: r.verification_status,
  verificationRemarks: r.verification_remarks ?? '',
  verifiedAt: r.verified_at ?? null,
  verifiedBy: r.verified_by ?? null,
  linkedUser: r.linked_user,
  isDemo: Boolean(r.is_demo),
  createdAt: r.created_at,
});

const mapDonationToRow = (d: DonationDoc) => ({
  id: d._id,
  donor: d.donor,
  food_type: d.foodType,
  quantity: d.quantity,
  quantity_value: d.quantityValue ?? null,
  quantity_unit: d.quantityUnit ?? null,
  prepared_time: d.preparedTime,
  available_time: d.availableTime,
  storage_condition: d.storageCondition,
  pickup_deadline: d.pickupDeadline,
  district: d.district,
  city: d.city ?? null,
  area: d.area ?? null,
  address: d.address ?? null,
  location: d.location,
  special_instructions: d.specialInstructions ?? null,
  photo: d.photo ?? null,
  status: d.status,
  matched_recipient: d.matchedRecipient,
  completed_at: d.completedAt,
  is_demo: d.isDemo,
  created_at: d.createdAt,
  updated_at: d.updatedAt,
});

const mapRowToDonation = (r: Record<string, any>): DonationDoc => ({
  _id: r.id,
  donor: r.donor,
  foodType: r.food_type,
  quantity: r.quantity,
  quantityValue: r.quantity_value ?? undefined,
  quantityUnit: r.quantity_unit ?? undefined,
  preparedTime: r.prepared_time,
  availableTime: r.available_time,
  storageCondition: r.storage_condition,
  pickupDeadline: r.pickup_deadline,
  district: r.district,
  city: r.city ?? undefined,
  area: r.area ?? undefined,
  address: r.address ?? undefined,
  location: r.location ?? null,
  specialInstructions: r.special_instructions ?? undefined,
  photo: r.photo ?? null,
  status: r.status,
  matchedRecipient: r.matched_recipient ?? null,
  completedAt: r.completed_at ?? null,
  isDemo: Boolean(r.is_demo),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const mapWasteToRow = (w: WasteRequestDoc) => ({
  id: w._id,
  donor: w.donor,
  waste_category: w.wasteCategory,
  quantity: w.quantity,
  quantity_value: w.quantityValue ?? null,
  quantity_unit: w.quantityUnit ?? null,
  district: w.district,
  city: w.city ?? null,
  area: w.area ?? null,
  address: w.address ?? null,
  location: w.location,
  available_time: w.availableTime,
  pickup_deadline: w.pickupDeadline,
  special_instructions: w.specialInstructions ?? null,
  photo: w.photo ?? null,
  status: w.status,
  matched_collector: w.matchedCollector,
  processing_outcome: w.processingOutcome,
  processing_notes: w.processingNotes,
  completed_at: w.completedAt,
  is_demo: w.isDemo,
  created_at: w.createdAt,
  updated_at: w.updatedAt,
});

const mapRowToWaste = (r: Record<string, any>): WasteRequestDoc => ({
  _id: r.id,
  donor: r.donor,
  wasteCategory: r.waste_category,
  quantity: r.quantity,
  quantityValue: r.quantity_value ?? undefined,
  quantityUnit: r.quantity_unit ?? undefined,
  district: r.district,
  city: r.city ?? undefined,
  area: r.area ?? undefined,
  address: r.address ?? undefined,
  location: r.location ?? null,
  availableTime: r.available_time,
  pickupDeadline: r.pickup_deadline,
  specialInstructions: r.special_instructions ?? undefined,
  photo: r.photo ?? null,
  status: r.status,
  matchedCollector: r.matched_collector ?? null,
  processingOutcome: r.processing_outcome ?? null,
  processingNotes: r.processing_notes ?? '',
  completedAt: r.completed_at ?? null,
  isDemo: Boolean(r.is_demo),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const mapPickupToRow = (p: PickupDoc) => ({
  id: p._id,
  donation_id: p.donation,
  waste_request_id: p.wasteRequest,
  volunteer: p.volunteer,
  receiving_organization: p.receivingOrganization,
  active: p.active,
  reserved_kg: p.reservedKg,
  status_pipeline: p.statusPipeline,
  status_history: p.statusHistory,
  route_location: p.routeLocation,
  location_updated_at: p.locationUpdatedAt,
  processing_outcome: p.processingOutcome,
  processing_notes: p.processingNotes,
  receipt_notes: p.receiptNotes,
  completion_confirmed_at: p.completionConfirmedAt,
  source_snapshot: p.sourceSnapshot,
  is_demo: p.isDemo,
  created_at: p.createdAt,
  updated_at: p.updatedAt,
});

const mapRowToPickup = (r: Record<string, any>): PickupDoc => ({
  _id: r.id,
  donation: r.donation_id ?? null,
  wasteRequest: r.waste_request_id ?? null,
  volunteer: r.volunteer ?? null,
  receivingOrganization: r.receiving_organization,
  active: Boolean(r.active),
  reservedKg: Number(r.reserved_kg ?? 0),
  statusPipeline: r.status_pipeline,
  statusHistory: r.status_history ?? [],
  routeLocation: r.route_location ?? null,
  locationUpdatedAt: r.location_updated_at ?? null,
  processingOutcome: r.processing_outcome ?? null,
  processingNotes: r.processing_notes ?? '',
  receiptNotes: r.receipt_notes ?? '',
  completionConfirmedAt: r.completion_confirmed_at ?? null,
  sourceSnapshot: r.source_snapshot ?? null,
  isDemo: Boolean(r.is_demo),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const mapNotificationToRow = (n: NotificationDoc) => ({
  id: n._id,
  recipient_user: n.recipientUser,
  message: n.message,
  related_type: n.relatedType,
  related_id: n.relatedId,
  read_status: n.readStatus,
  created_at: n.createdAt,
});

const mapRowToNotification = (r: Record<string, any>): NotificationDoc => ({
  _id: r.id,
  recipientUser: r.recipient_user,
  message: r.message,
  relatedType: r.related_type,
  relatedId: r.related_id ?? null,
  readStatus: Boolean(r.read_status),
  createdAt: r.created_at,
});

const mapImpactToRow = (i: ImpactRecordDoc) => ({
  id: i._id,
  meals_rescued: i.mealsRescued,
  kg_recycled: i.kgRecycled,
  kg_organic_diverted: i.kgOrganicDiverted,
  districts_covered: i.districtsCovered,
  period: i.period,
  is_demo: i.isDemo,
  created_at: i.createdAt,
});

const mapRowToImpact = (r: Record<string, any>): ImpactRecordDoc => ({
  _id: r.id,
  mealsRescued: Number(r.meals_rescued ?? 0),
  kgRecycled: r.kg_recycled ?? { plastic: 0, glass: 0, paper: 0, metal: 0 },
  kgOrganicDiverted: Number(r.kg_organic_diverted ?? 0),
  districtsCovered: r.districts_covered ?? [],
  period: r.period,
  isDemo: Boolean(r.is_demo),
  createdAt: r.created_at,
});

const mapComplaintToRow = (c: ComplaintDoc) => ({
  id: c._id,
  reporter: c.reporter,
  subject: c.subject,
  description: c.description,
  related_type: c.relatedType,
  related_id: c.relatedId,
  status: c.status,
  history: c.history,
  created_at: c.createdAt,
  updated_at: c.updatedAt,
});

const mapRowToComplaint = (r: Record<string, any>): ComplaintDoc => ({
  _id: r.id,
  reporter: r.reporter,
  subject: r.subject,
  description: r.description,
  relatedType: r.related_type ?? 'general',
  relatedId: r.related_id ?? null,
  status: r.status,
  history: r.history ?? [],
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

async function syncTable(client: SupabaseClient, table: string, rows: Record<string, any>[]) {
  if (rows.length > 0) {
    const { error } = await client.from(table).upsert(rows, { onConflict: 'id' });
    if (error) {
      throw new Error(`Supabase upsert failed for ${table}: ${error.message}`);
    }
  }
  const existing = await client.from(table).select('id');
  if (existing.error) {
    throw new Error(`Supabase id scan failed for ${table}: ${existing.error.message}`);
  }
  const activeIds = new Set(rows.map((r) => String(r.id)));
  const removedIds = (existing.data ?? []).map((r: { id: string }) => String(r.id)).filter((id) => !activeIds.has(id));
  if (removedIds.length > 0) {
    const del = await client.from(table).delete().in('id', removedIds);
    if (del.error) {
      throw new Error(`Supabase delete failed for ${table}: ${del.error.message}`);
    }
  }
}

export async function syncStoreToSupabase(store: Store): Promise<boolean> {
  const client = getSupabaseAdmin();
  if (!client) return false;
  await syncTable(client, 'users', store.users.map(mapUserToRow));
  await syncTable(client, 'organizations', store.organizations.map(mapOrgToRow));
  await syncTable(client, 'donations', store.donations.map(mapDonationToRow));
  await syncTable(client, 'waste_requests', store.wasteRequests.map(mapWasteToRow));
  await syncTable(client, 'pickups', store.pickups.map(mapPickupToRow));
  await syncTable(client, 'notifications', store.notifications.map(mapNotificationToRow));
  await syncTable(client, 'impact_records', store.impactRecords.map(mapImpactToRow));
  await syncTable(client, 'complaints', store.complaints.map(mapComplaintToRow));
  return true;
}

export async function hydrateStoreFromSupabase(store: Store): Promise<boolean> {
  if (hasInvalidSupabaseUrl) {
    throw new Error('Invalid Supabase URL: must start with https://');
  }
  const client = getSupabaseAdmin();
  if (!client) return false;

  const usersRes = await client.from('users').select('*');
  if (usersRes.error) {
    throw new Error(`Supabase read failed for users: ${usersRes.error.message}`);
  }

  // First boot on a fresh Supabase database: seed it once from the default FoodBridge records.
  if (!usersRes.data || usersRes.data.length === 0) {
    await syncStoreToSupabase(store);
    return true;
  }

  const [orgsRes, donationsRes, wasteRes, pickupsRes, notifRes, impactRes, complaintsRes] =
    await Promise.all([
      client.from('organizations').select('*'),
      client.from('donations').select('*'),
      client.from('waste_requests').select('*'),
      client.from('pickups').select('*'),
      client.from('notifications').select('*').order('created_at', { ascending: false }),
      client.from('impact_records').select('*'),
      client.from('complaints').select('*'),
    ]);

  const firstError = [orgsRes, donationsRes, wasteRes, pickupsRes, notifRes, impactRes, complaintsRes].find(
    (r) => r.error
  )?.error;
  if (firstError) {
    throw new Error(`Supabase hydration failed: ${firstError.message}`);
  }

  store.users = usersRes.data.map(mapRowToUser);
  store.organizations = (orgsRes.data ?? []).map(mapRowToOrg);
  store.donations = (donationsRes.data ?? []).map(mapRowToDonation);
  store.wasteRequests = (wasteRes.data ?? []).map(mapRowToWaste);
  store.pickups = (pickupsRes.data ?? []).map(mapRowToPickup);
  store.notifications = (notifRes.data ?? []).map(mapRowToNotification);
  store.impactRecords = (impactRes.data ?? []).map(mapRowToImpact);
  store.complaints = (complaintsRes.data ?? []).map(mapRowToComplaint);
  return true;
}
