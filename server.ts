import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import path from 'node:path';
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import {
  DISTRICT_COORDINATES,
  WASTE_STREAMS,
  calculateSmartMatchScore,
  calculateWasteEnvironmentalImpact,
  checkEligibility,
  classifyWasteItem,
  distanceFor,
  estimateTransitMinutes,
  getDistrictDistanceKm,
  normalizeDistrict,
  parseMealsCount,
  parseQuantity,
  parseWeightKg,
  snapshotSource,
  type Coordinates,
} from './server/domain.ts';
import {
  createSeededStore,
  newId,
  sanitizeUser,
  type DonationDoc,
  type OrganizationDoc,
  type PickupDoc,
  type Role,
  type UserDoc,
  type WasteRequestDoc,
} from './server/store.ts';
import {
  formatSupabaseSetupError,
  hasInvalidSupabaseUrl,
  hydrateStoreFromSupabase,
  isSupabaseConfigured,
  syncStoreToSupabase,
} from './server/supabase.ts';

const JWT_SECRET = process.env.JWT_SECRET || randomBytes(32).toString('hex');
const store = createSeededStore();
let supabaseHydrated = false;
let supabaseHydratePromise: Promise<void> | null = null;

async function ensureSupabaseHydrated() {
  if (!isSupabaseConfigured || supabaseHydrated) return;
  if (!supabaseHydratePromise) {
    supabaseHydratePromise = hydrateStoreFromSupabase(store)
      .then(() => {
        supabaseHydrated = true;
      })
      .catch((err) => {
        supabaseHydratePromise = null;
        console.error('Supabase hydration error:', err);
        throw err;
      });
  }
  await supabaseHydratePromise;
}

function signToken(id: string, role: Role): string {
  return jwt.sign({ id, role }, JWT_SECRET, { expiresIn: '7d' });
}

interface AuthedRequest extends Request {
  user?: UserDoc;
}

function getUserById(id?: string | null) {
  return id ? store.users.find((u) => u._id === id) : undefined;
}
function getOrgById(id?: string | null) {
  return id ? store.organizations.find((o) => o._id === id) : undefined;
}
function getOrgByUser(userId: string) {
  return store.organizations.find((o) => o.linkedUser === userId);
}
function getDonationById(id?: string | null) {
  return id ? store.donations.find((d) => d._id === id) : undefined;
}
function getWasteById(id?: string | null) {
  return id ? store.wasteRequests.find((w) => w._id === id) : undefined;
}
function getPickupById(id?: string | null) {
  return id ? store.pickups.find((p) => p._id === id) : undefined;
}

function addNotification(
  recipientUser: string,
  message: string,
  relatedType: 'organization' | 'donation' | 'waste' | 'pickup' | 'system',
  relatedId: string | null = null
) {
  store.notifications.unshift({
    _id: newId('ntf'),
    recipientUser,
    message,
    relatedType,
    relatedId,
    readStatus: false,
    createdAt: new Date().toISOString(),
  });
}

function notifyUsers(
  userIds: string[],
  message: string,
  relatedType: 'organization' | 'donation' | 'waste' | 'pickup' | 'system',
  relatedId: string | null = null
) {
  for (const id of new Set(userIds)) {
    if (id) addNotification(id, message, relatedType, relatedId);
  }
}

function protect(req: AuthedRequest, res: Response, next: NextFunction) {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) {
    res.status(401).json({ message: 'Not authorized, no token provided' });
    return;
  }
  try {
    const decoded = jwt.verify(auth.slice(7), JWT_SECRET) as { id: string; role: Role };
    const user = getUserById(decoded.id);
    if (!user) {
      res.status(401).json({ message: 'User not found' });
      return;
    }
    if (user.status === 'suspended') {
      res.status(403).json({ message: 'Account has been suspended by an administrator' });
      return;
    }
    req.user = user;
    next();
  } catch {
    res.status(401).json({ message: 'Not authorized, token invalid or expired' });
  }
}

function authorize(...roles: Role[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ message: 'Not authorized' });
      return;
    }
    if (req.user.role === 'admin' || roles.includes(req.user.role)) {
      next();
      return;
    }
    res.status(403).json({ message: `Role '${req.user.role}' is not authorized for this action` });
  };
}

function populateUserSummary(id?: string | null) {
  const u = getUserById(id);
  if (!u) return null;
  return {
    _id: u._id,
    name: u.name,
    email: u.email,
    contactNumber: u.contactNumber,
    district: u.district,
    verificationStatus: u.verificationStatus,
    status: u.status,
  };
}

function populateOrgSummary(id?: string | null) {
  const o = getOrgById(id);
  if (!o) return null;
  return {
    ...o,
    linkedUser: populateUserSummary(o.linkedUser),
    verifiedBy: o.verifiedBy ? populateUserSummary(o.verifiedBy) : null,
  };
}

function hydrateDonation(d: DonationDoc) {
  return {
    ...d,
    donor: populateUserSummary(d.donor),
    matchedRecipient: d.matchedRecipient ? getOrgById(d.matchedRecipient) || null : null,
  };
}

function hydrateWaste(w: WasteRequestDoc) {
  return {
    ...w,
    donor: populateUserSummary(w.donor),
    matchedCollector: w.matchedCollector ? getOrgById(w.matchedCollector) || null : null,
  };
}

function historicalPickupView(p: PickupDoc) {
  const isTerminal = ['cancelled', 'expired', 'rejected', 'completed'].includes(p.statusPipeline);
  const rawDon = p.donation ? getDonationById(p.donation) : null;
  const rawWst = p.wasteRequest ? getWasteById(p.wasteRequest) : null;

  let donationObj: Record<string, unknown> | null = null;
  let wasteObj: Record<string, unknown> | null = null;

  if (p.donation) {
    if (isTerminal && p.sourceSnapshot) {
      donationObj = {
        ...p.sourceSnapshot,
        donor: populateUserSummary(String(p.sourceSnapshot.donor || rawDon?.donor || '')),
        status: p.statusPipeline,
      };
    } else if (rawDon) {
      donationObj = { ...rawDon, donor: populateUserSummary(rawDon.donor) };
    }
  }
  if (p.wasteRequest) {
    if (isTerminal && p.sourceSnapshot) {
      wasteObj = {
        ...p.sourceSnapshot,
        donor: populateUserSummary(String(p.sourceSnapshot.donor || rawWst?.donor || '')),
        status: p.statusPipeline,
      };
    } else if (rawWst) {
      wasteObj = { ...rawWst, donor: populateUserSummary(rawWst.donor) };
    }
  }

  return {
    ...p,
    donation: donationObj,
    wasteRequest: wasteObj,
    volunteer: p.volunteer ? populateUserSummary(p.volunteer) : null,
    receivingOrganization: populateOrgSummary(p.receivingOrganization),
  };
}

function enrichPickup(p: PickupDoc, user: UserDoc) {
  const view = historicalPickupView(p);
  const source = (view.donation || view.wasteRequest) as {
    district?: string;
    quantity?: string;
    location?: Coordinates | null;
    pickupDeadline?: string;
  } | null;
  const org = view.receivingOrganization as OrganizationDoc | null;
  const dist =
    source && org && source.district && org.district
      ? distanceFor({ district: source.district, location: source.location }, org)
      : { distanceKm: null as number | null, distanceBasis: 'unavailable' };
  const q = parseQuantity(source?.quantity);
  return {
    ...view,
    metrics: {
      meals: view.wasteRequest ? 0 : q?.meals || 0,
      kg: q?.kg || 0,
      estimatedWeight: q?.estimatedWeight || false,
    },
    routeDetails: {
      originDistrict: source?.district || null,
      destinationDistrict: org?.district || null,
      routeDistanceKm: dist.distanceKm,
      distanceBasis: dist.distanceBasis,
      transitTimeMinutes: dist.distanceKm === null ? null : estimateTransitMinutes(dist.distanceKm * 1.25),
      volunteerToOriginKm: source?.district ? getDistrictDistanceKm(user.district, source.district) : null,
      originCoords: source?.location || null,
      destinationCoords: org?.location || null,
      currentLocation: p.routeLocation || null,
      locationUpdatedAt: p.locationUpdatedAt,
    },
  };
}

function calculateImpactMetrics(filter?: { fromDate?: Date; toDate?: Date; district?: string }) {
  const inRange = (iso?: string | null) => {
    if (!iso) return false;
    const t = new Date(iso).getTime();
    if (filter?.fromDate && t < filter.fromDate.getTime()) return false;
    if (filter?.toDate && t > filter.toDate.getTime()) return false;
    return true;
  };
  const donations = store.donations.filter(
    (d) =>
      d.status === 'completed' &&
      d.completedAt &&
      inRange(d.completedAt) &&
      (!filter?.district || d.district === filter.district)
  );
  const waste = store.wasteRequests.filter(
    (w) =>
      w.status === 'completed' &&
      w.completedAt &&
      inRange(w.completedAt) &&
      (!filter?.district || w.district === filter.district)
  );
  const stats = {
    mealsRescued: 0,
    kgRecycled: { plastic: 0, glass: 0, paper: 0, metal: 0 } as Record<string, number>,
    kgOrganicDiverted: 0,
    districtsCovered: [] as string[],
  };
  const districts = new Set<string>();
  for (const item of donations) {
    stats.mealsRescued += parseMealsCount(item.quantity);
    if (item.district) districts.add(item.district);
  }
  for (const item of waste) {
    const kg = parseWeightKg(item.quantity);
    if (item.wasteCategory === 'organic' && item.processingOutcome === 'composted') {
      stats.kgOrganicDiverted += kg;
      if (item.district) districts.add(item.district);
    } else if (stats.kgRecycled[item.wasteCategory] !== undefined && item.processingOutcome === 'recycled') {
      stats.kgRecycled[item.wasteCategory] += kg;
      if (item.district) districts.add(item.district);
    }
  }
  stats.districtsCovered = [...districts].sort();
  return { stats, donations, waste };
}

function validateCoordinates(value: unknown): Coordinates | null {
  if (value === null || value === undefined) return null;
  const v = value as { lat?: unknown; lng?: unknown };
  if (
    typeof v.lat !== 'number' ||
    typeof v.lng !== 'number' ||
    !Number.isFinite(v.lat) ||
    !Number.isFinite(v.lng) ||
    Math.abs(v.lat) > 90 ||
    Math.abs(v.lng) > 180
  ) {
    throw Object.assign(new Error('Valid numeric latitude and longitude are required'), { status: 400 });
  }
  return { lat: v.lat, lng: v.lng };
}

function requireText(value: unknown, label: string, max = 2000): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw Object.assign(new Error(`${label} must be non-empty text (maximum ${max} characters)`), { status: 400 });
  }
  return value.trim();
}

function requireDistrict(value: unknown): string {
  const d = normalizeDistrict(value);
  if (!d) throw Object.assign(new Error('Unknown or missing district'), { status: 400 });
  return d;
}

function canReadPost(post: DonationDoc | WasteRequestDoc, user: UserDoc, kind: 'donation' | 'wasteRequest'): boolean {
  if (user.role === 'admin') return true;
  if (post.donor === user._id) return true;
  const org = getOrgByUser(user._id);
  if (kind === 'donation') {
    if (org && (post as DonationDoc).matchedRecipient === org._id) return true;
    return store.pickups.some(
      (p) => p.donation === post._id && (p.volunteer === user._id || (org && p.receivingOrganization === org._id))
    );
  }
  if (org && (post as WasteRequestDoc).matchedCollector === org._id) return true;
  return store.pickups.some(
    (p) => p.wasteRequest === post._id && (p.volunteer === user._id || (org && p.receivingOrganization === org._id))
  );
}

function createPosting(body: Record<string, unknown>, user: UserDoc, kind: 'donation' | 'wasteRequest') {
  const now = new Date().toISOString();
  const q = parseQuantity(body.quantity);
  if (!q) throw Object.assign(new Error('Provide a valid quantity such as "20 kg" or "50 plates"'), { status: 400 });
  if (kind === 'wasteRequest' && q.estimatedWeight) {
    throw Object.assign(new Error('Waste requests require a measured weight (kg, g, or tonnes)'), { status: 400 });
  }
  const dist = requireDistrict(body.district || user.district);
  const availableTime = body.availableTime ? new Date(String(body.availableTime)).toISOString() : now;
  const deadlineDate = body.pickupDeadline ? new Date(String(body.pickupDeadline)) : null;
  if (!deadlineDate || !Number.isFinite(deadlineDate.getTime()) || deadlineDate.getTime() <= Date.now()) {
    throw Object.assign(new Error('Pickup deadline must be a valid future date and time'), { status: 400 });
  }
  const loc = body.location ? validateCoordinates(body.location) : null;

  if (kind === 'donation') {
    const foodType = requireText(body.foodType, 'Food type', 200);
    const storageCondition = String(body.storageCondition || '');
    if (!['refrigerated', 'room_temperature', 'frozen'].includes(storageCondition)) {
      throw Object.assign(new Error('Invalid storage condition'), { status: 400 });
    }
    const preparedTime = body.preparedTime ? new Date(String(body.preparedTime)).toISOString() : now;
    const donation: DonationDoc = {
      _id: newId('don'),
      donor: user._id,
      foodType,
      quantity: String(body.quantity).trim(),
      quantityValue: q.amount,
      quantityUnit: q.unit,
      preparedTime,
      availableTime,
      storageCondition: storageCondition as DonationDoc['storageCondition'],
      pickupDeadline: deadlineDate.toISOString(),
      district: dist,
      city: typeof body.city === 'string' ? body.city.trim() : '',
      area: typeof body.area === 'string' ? body.area.trim() : '',
      address: typeof body.address === 'string' ? body.address.trim() : '',
      location: loc,
      specialInstructions: typeof body.specialInstructions === 'string' ? body.specialInstructions.trim() : '',
      photo: typeof body.photo === 'string' && body.photo.trim() ? body.photo.trim() : null,
      status: 'posted',
      matchedRecipient: null,
      completedAt: null,
      isDemo: false,
      createdAt: now,
      updatedAt: now,
    };
    store.donations.unshift(donation);
    const recipientUsers = store.organizations
      .filter((o) => ['ngo', 'charity', 'shelter'].includes(o.type) && o.verificationStatus === 'verified')
      .map((o) => o.linkedUser);
    notifyUsers(recipientUsers, `New food surplus posted in ${dist}: ${foodType} (${donation.quantity}).`, 'donation', donation._id);
    return donation;
  }

  const cat = String(body.wasteCategory || '');
  if (!WASTE_STREAMS[cat]) {
    throw Object.assign(new Error('Invalid waste category'), { status: 400 });
  }
  const waste: WasteRequestDoc = {
    _id: newId('wst'),
    donor: user._id,
    wasteCategory: cat as WasteRequestDoc['wasteCategory'],
    quantity: String(body.quantity).trim(),
    quantityValue: q.amount,
    quantityUnit: q.unit,
    district: dist,
    city: typeof body.city === 'string' ? body.city.trim() : '',
    area: typeof body.area === 'string' ? body.area.trim() : '',
    address: typeof body.address === 'string' ? body.address.trim() : '',
    location: loc,
    availableTime,
    pickupDeadline: deadlineDate.toISOString(),
    specialInstructions: typeof body.specialInstructions === 'string' ? body.specialInstructions.trim() : '',
    photo: typeof body.photo === 'string' && body.photo.trim() ? body.photo.trim() : null,
    status: 'posted',
    matchedCollector: null,
    processingOutcome: null,
    processingNotes: '',
    completedAt: null,
    isDemo: false,
    createdAt: now,
    updatedAt: now,
  };
  store.wasteRequests.unshift(waste);
  const collectorUsers = store.organizations
    .filter((o) => o.materialTypesHandled.includes(cat) && o.verificationStatus === 'verified')
    .map((o) => o.linkedUser);
  notifyUsers(collectorUsers, `New ${WASTE_STREAMS[cat].label.toLowerCase()} batch in ${dist} (${waste.quantity}).`, 'waste', waste._id);
  return waste;
}

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '5mb' }));

// Hydrate from Supabase (when configured) and persist mutations before sending response
app.use('/api', async (req, res, next) => {
  if (!isSupabaseConfigured || req.path === '/health') {
    next();
    return;
  }
  try {
    await ensureSupabaseHydrated();
  } catch (err) {
    console.error('Database unavailable during request hydration:', err);
    res.status(503).json({ message: formatSupabaseSetupError(err) });
    return;
  }
  const isMutation = req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH' || req.method === 'DELETE';
  if (isMutation) {
    const origJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (res.statusCode < 400) {
        syncStoreToSupabase(store)
          .then(() => origJson(body))
          .catch((err) => {
            console.error('Supabase sync failed:', err);
            res.status(500);
            origJson({ message: formatSupabaseSetupError(err) });
          });
        return res;
      }
      return origJson(body);
    }) as Response['json'];
  }
  next();
});

// Health check
app.get('/api/health', async (_req, res) => {
  if (isSupabaseConfigured) {
    try {
      await ensureSupabaseHydrated();
      res.json({
        status: 'ok',
        message: 'FoodBridge API is running',
        storage: 'supabase',
        supabaseReady: true,
        timestamp: new Date().toISOString(),
      });
      return;
    } catch (err) {
      res.status(503).json({
        status: 'error',
        storage: 'supabase',
        supabaseReady: false,
        invalidUrl: hasInvalidSupabaseUrl,
        message: formatSupabaseSetupError(err),
        timestamp: new Date().toISOString(),
      });
      return;
    }
  }
  res.json({
    status: 'ok',
    message: 'FoodBridge API is running',
    storage: 'memory',
    timestamp: new Date().toISOString(),
  });
});

// ============================================================
// AUTH
// ============================================================
app.post('/api/auth/register', async (req, res) => {
  const { name, email, password, role, district, contactNumber } = req.body || {};
  const publicRoles: Role[] = ['donor', 'recipient', 'volunteer', 'recycler'];
  if (!name || !email || !password || !role || !district || !contactNumber) {
    res.status(400).json({ message: 'All fields are required' });
    return;
  }
  if (!publicRoles.includes(role)) {
    res.status(400).json({ message: 'This role cannot be registered publicly' });
    return;
  }
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    res.status(400).json({ message: 'Valid email address is required' });
    return;
  }
  const normalizedEmail = email.trim().toLowerCase();
  if (store.users.some((u) => u.email === normalizedEmail)) {
    res.status(400).json({ message: 'Email is already registered' });
    return;
  }
  if (typeof password !== 'string' || password.length < 8) {
    res.status(400).json({ message: 'Password must be at least 8 characters' });
    return;
  }
  const validDistrict = normalizeDistrict(district);
  if (!validDistrict) {
    res.status(400).json({ message: 'Unknown district' });
    return;
  }
  const user: UserDoc = {
    _id: newId('usr'),
    name: String(name).trim(),
    email: normalizedEmail,
    password: await bcrypt.hash(password, 10),
    role,
    district: validDistrict,
    contactNumber: String(contactNumber).trim(),
    verificationStatus: role === 'donor' || role === 'volunteer' ? 'verified' : 'pending',
    status: 'active',
    organization: null,
    isDemo: false,
    createdAt: new Date().toISOString(),
  };
  store.users.push(user);
  res.status(201).json({
    _id: user._id,
    name: user.name,
    email: user.email,
    role: user.role,
    district: user.district,
    verificationStatus: user.verificationStatus,
    status: user.status,
    token: signToken(user._id, user.role),
  });
});

app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
    res.status(400).json({ message: 'Email and password are required' });
    return;
  }
  const user = store.users.find((u) => u.email === email.trim().toLowerCase());
  if (!user || !(await bcrypt.compare(password, user.password))) {
    res.status(401).json({ message: 'Invalid email or password' });
    return;
  }
  if (user.status === 'suspended') {
    res.status(403).json({ message: 'Account has been suspended by an administrator' });
    return;
  }
  res.json({
    _id: user._id,
    name: user.name,
    email: user.email,
    role: user.role,
    district: user.district,
    verificationStatus: user.verificationStatus,
    status: user.status,
    token: signToken(user._id, user.role),
  });
});

app.get('/api/auth/me', protect, (req: AuthedRequest, res) => {
  res.json(sanitizeUser(req.user));
});

// ============================================================
// PUBLIC IMPACT
// ============================================================
app.get('/api/impact', (_req, res) => {
  const { stats } = calculateImpactMetrics();
  const activeIds = new Set(store.users.filter((u) => u.status === 'active').map((u) => u._id));
  const verifiedOrgs = store.organizations.filter(
    (o) => o.verificationStatus === 'verified' && activeIds.has(o.linkedUser)
  );
  res.json({
    summary: {
      ...stats,
      totalKgRecycled: Object.values(stats.kgRecycled).reduce((a, b) => a + b, 0),
      districtsCoveredCount: stats.districtsCovered.length,
    },
    ecosystem: {
      verifiedNGOs: verifiedOrgs.filter((o) => ['ngo', 'charity', 'shelter'].includes(o.type)).length,
      verifiedRecyclers: verifiedOrgs.filter((o) => ['recycler', 'composting_facility'].includes(o.type)).length,
      activeVolunteers: store.users.filter((u) => u.role === 'volunteer' && u.status === 'active').length,
      totalDonationsLogged: store.donations.length,
      totalWasteLogged: store.wasteRequests.length,
      completedDonationsCount: store.donations.filter((d) => d.status === 'completed').length,
      completedWasteCount: store.wasteRequests.filter((w) => w.status === 'completed').length,
    },
    snapshotType: 'cumulative',
    quantityBasis: 'organization-confirmed donor quantities; meals estimated at 2.5 per kg',
    monthlyHistory: [...store.impactRecords].sort((a, b) => a.period.localeCompare(b.period)).slice(-12),
  });
});

app.get('/api/impact/live-feed', (_req, res) => {
  const items = [
    ...store.donations.slice(0, 6).map((d) => ({
      id: d._id,
      type: 'food',
      itemTitle: d.foodType,
      quantity: d.quantity,
      district: d.district,
      status: d.status,
      storageCondition: d.storageCondition,
      createdAt: d.createdAt,
      deadline: d.pickupDeadline,
    })),
    ...store.wasteRequests.slice(0, 6).map((w) => ({
      id: w._id,
      type: 'waste',
      itemTitle: WASTE_STREAMS[w.wasteCategory]?.label || w.wasteCategory,
      quantity: w.quantity,
      district: w.district,
      status: w.status,
      wasteCategory: w.wasteCategory,
      createdAt: w.createdAt,
      deadline: w.pickupDeadline,
    })),
  ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  res.json({ success: true, items });
});

app.get('/api/impact/district-stats', (_req, res) => {
  const districts: Record<string, { donations?: number; organizations?: number; volunteers?: number }> = {};
  for (const d of store.donations) {
    districts[d.district] = { ...districts[d.district], donations: (districts[d.district]?.donations || 0) + 1 };
  }
  for (const o of store.organizations.filter((x) => x.verificationStatus === 'verified')) {
    districts[o.district] = { ...districts[o.district], organizations: (districts[o.district]?.organizations || 0) + 1 };
  }
  for (const u of store.users.filter((x) => x.role === 'volunteer' && x.status === 'active')) {
    districts[u.district] = { ...districts[u.district], volunteers: (districts[u.district]?.volunteers || 0) + 1 };
  }
  res.json({ success: true, districts });
});

// ============================================================
// NOTIFICATIONS
// ============================================================
app.get('/api/notifications', protect, (req: AuthedRequest, res) => {
  const notifications = store.notifications
    .filter((n) => n.recipientUser === req.user!._id)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 50);
  const unreadCount = notifications.filter((n) => !n.readStatus).length;
  res.json({ notifications, unreadCount });
});

app.put('/api/notifications/read-all', protect, (req: AuthedRequest, res) => {
  for (const n of store.notifications) {
    if (n.recipientUser === req.user!._id) n.readStatus = true;
  }
  res.json({ message: 'All notifications marked as read' });
});

app.put('/api/notifications/:id/read', protect, (req: AuthedRequest, res) => {
  const n = store.notifications.find((x) => x._id === req.params.id && x.recipientUser === req.user!._id);
  if (!n) {
    res.status(404).json({ message: 'Notification not found' });
    return;
  }
  n.readStatus = true;
  res.json(n);
});

app.delete('/api/notifications/:id', protect, (req: AuthedRequest, res) => {
  const idx = store.notifications.findIndex((x) => x._id === req.params.id && x.recipientUser === req.user!._id);
  if (idx === -1) {
    res.status(404).json({ message: 'Notification not found' });
    return;
  }
  store.notifications.splice(idx, 1);
  res.json({ message: 'Notification removed' });
});

// ============================================================
// ORGANIZATIONS
// ============================================================
app.get('/api/organizations/me', protect, authorize('recipient', 'recycler'), (req: AuthedRequest, res) => {
  const organization = getOrgByUser(req.user!._id) || null;
  res.json({ organization });
});

app.put('/api/organizations/me', protect, authorize('recipient', 'recycler'), (req: AuthedRequest, res) => {
  const user = req.user!;
  const body = req.body || {};
  const recipientTypes = ['ngo', 'charity', 'shelter'];
  const collectorTypes = ['recycler', 'composting_facility', 'waste_management'];
  const validTypes = user.role === 'recipient' ? recipientTypes : collectorTypes;
  if (!validTypes.includes(body.type)) {
    res.status(400).json({ message: 'Organization type does not match account role' });
    return;
  }
  const capacityKg = Number(body.capacityKg);
  if (!Number.isFinite(capacityKg) || capacityKg <= 0) {
    res.status(400).json({ message: 'Positive capacityKg is required' });
    return;
  }
  const existing = getOrgByUser(user._id);
  if (existing && existing.reservedKg > 0) {
    res.status(409).json({ message: 'Release or complete active claims before changing the organization profile' });
    return;
  }
  const details = {
    name: requireText(body.name, 'Name', 200),
    type: body.type as OrganizationDoc['type'],
    registrationInfo: requireText(body.registrationInfo, 'Registration information', 1000),
    district: requireDistrict(body.district),
    capacityKg,
    serviceDistricts: Array.isArray(body.serviceDistricts)
      ? [...new Set<string>(body.serviceDistricts.map((d: string) => requireDistrict(d)))]
      : [],
    storageConditions: Array.isArray(body.storageConditions) ? [...new Set<string>(body.storageConditions)] : [],
    foodTypes: Array.isArray(body.foodTypes) ? [...new Set<string>(body.foodTypes.map((f: string) => f.trim().toLowerCase()).filter(Boolean))] : [],
    materialTypesHandled: Array.isArray(body.materialTypesHandled) ? [...new Set<string>(body.materialTypesHandled)] : [],
    accepting: body.accepting === undefined ? true : Boolean(body.accepting),
    city: typeof body.city === 'string' ? body.city.trim() : '',
    area: typeof body.area === 'string' ? body.area.trim() : '',
    address: typeof body.address === 'string' ? body.address.trim() : '',
    location: body.location !== undefined ? validateCoordinates(body.location) : existing?.location || null,
  };

  if (existing) {
    Object.assign(existing, details, {
      verificationStatus: 'pending',
      verificationRemarks: '',
      verifiedAt: null,
      verifiedBy: null,
    });
    user.verificationStatus = 'pending';
    notifyUsers(
      store.users.filter((u) => u.role === 'admin' && u.status === 'active').map((u) => u._id),
      `Organization ${existing.name} updated details and is awaiting verification.`,
      'organization',
      existing._id
    );
    res.status(201).json({ organization: existing, message: 'Organization submitted for verification' });
    return;
  }
  const org: OrganizationDoc = {
    _id: newId('org'),
    ...details,
    reservedKg: 0,
    verificationStatus: 'pending',
    verificationRemarks: '',
    verifiedAt: null,
    verifiedBy: null,
    linkedUser: user._id,
    isDemo: false,
    createdAt: new Date().toISOString(),
  };
  store.organizations.push(org);
  user.organization = org._id;
  user.verificationStatus = 'pending';
  notifyUsers(
    store.users.filter((u) => u.role === 'admin' && u.status === 'active').map((u) => u._id),
    `Organization ${org.name} is awaiting verification.`,
    'organization',
    org._id
  );
  res.status(201).json({ organization: org, message: 'Organization submitted for verification' });
});

// ============================================================
// COMPLAINTS
// ============================================================
app.get('/api/complaints', protect, (req: AuthedRequest, res) => {
  const list = store.complaints
    .filter((c) => req.user!.role === 'admin' || c.reporter === req.user!._id)
    .filter((c) => !req.query.status || c.status === req.query.status)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  res.json({ complaints: list });
});

app.post('/api/complaints', protect, (req: AuthedRequest, res) => {
  const subject = requireText(req.body?.subject, 'Subject', 200);
  const description = requireText(req.body?.description, 'Description', 5000);
  const now = new Date().toISOString();
  const complaint = {
    _id: newId('cmp'),
    reporter: req.user!._id,
    subject,
    description,
    relatedType: typeof req.body?.relatedType === 'string' ? req.body.relatedType : 'system',
    relatedId: req.body?.relatedId || null,
    status: 'open' as const,
    history: [{ status: 'open', actor: req.user!._id, timestamp: now }],
    createdAt: now,
    updatedAt: now,
  };
  store.complaints.unshift(complaint);
  notifyUsers(
    store.users.filter((u) => u.role === 'admin').map((u) => u._id),
    'A new complaint requires review.',
    'system',
    complaint._id
  );
  res.status(201).json({ complaint });
});

app.put('/api/complaints/:id', protect, authorize('admin'), (req: AuthedRequest, res) => {
  const item = store.complaints.find((c) => c._id === req.params.id);
  if (!item) {
    res.status(404).json({ message: 'Complaint not found' });
    return;
  }
  const { status, note } = req.body || {};
  if (!['investigating', 'resolved', 'dismissed'].includes(status)) {
    res.status(400).json({ message: 'Invalid complaint status' });
    return;
  }
  const resolutionNote = requireText(note, 'Resolution note');
  const now = new Date().toISOString();
  item.status = status;
  item.updatedAt = now;
  item.history.push({ status, note: resolutionNote, actor: req.user!._id, timestamp: now });
  addNotification(item.reporter, `Your complaint "${item.subject}" is now ${status}.`, 'system', item._id);
  res.json({ complaint: item });
});

// ============================================================
// SURPLUS & DONATIONS
// ============================================================
app.post('/api/surplus', protect, authorize('donor'), (req: AuthedRequest, res) => {
  const { itemType, condition, description, ...details } = req.body || {};
  if (!['food', 'material'].includes(itemType)) {
    res.status(400).json({ message: 'itemType must be food or material' });
    return;
  }
  let kind: 'donation' | 'wasteRequest';
  let classification: Record<string, unknown>;
  if (itemType === 'food') {
    if (!['edible', 'inedible'].includes(condition)) {
      res.status(400).json({ message: 'Donor must explicitly declare food condition' });
      return;
    }
    if (condition === 'edible') {
      kind = 'donation';
      classification = { pathway: 'donation', basis: 'donor-declared edible; recipient acceptance required' };
    } else {
      kind = 'wasteRequest';
      classification = { pathway: 'composting', basis: 'donor-declared inedible food' };
      details.wasteCategory = 'organic';
    }
  } else {
    classification = classifyWasteItem({ ...details, description });
    if (classification.requiresConfirmation) {
      res.status(422).json({ message: classification.reason, classification });
      return;
    }
    kind = 'wasteRequest';
    details.wasteCategory = classification.category;
  }
  const post = createPosting(details, req.user!, kind);
  res.status(201).json({ kind, classification, post });
});

app.get('/api/donations/stats', protect, authorize('donor', 'admin'), (req: AuthedRequest, res) => {
  const donations = store.donations.filter((d) => req.user!.role === 'admin' || d.donor === req.user!._id);
  const waste = store.wasteRequests.filter((w) => req.user!.role === 'admin' || w.donor === req.user!._id);
  const active = ['posted', 'matched', 'pickup_scheduled', 'picked_up', 'delivered'];
  const completed = donations.filter((d) => d.status === 'completed');
  res.json({
    totalDonations: donations.length,
    activeDonations: donations.filter((d) => active.includes(d.status)).length,
    completedDonations: completed.length,
    cancelledDonations: donations.filter((d) => d.status === 'cancelled').length,
    totalWasteRequests: waste.length,
    activeWasteRequests: waste.filter((w) => active.includes(w.status)).length,
    completedWasteRequests: waste.filter((w) => w.status === 'completed').length,
    estimatedMeals: completed.reduce((sum, d) => sum + parseMealsCount(d.quantity), 0),
    mealBasis: 'estimated from declared quantities',
  });
});

app.get('/api/donations', protect, (req: AuthedRequest, res) => {
  const user = req.user!;
  const org = getOrgByUser(user._id);
  let list = store.donations.filter((d) => {
    if (user.role === 'admin') return true;
    if (user.role === 'donor') return d.donor === user._id;
    return org ? d.matchedRecipient === org._id : false;
  });
  if (req.query.status && req.query.status !== 'all') list = list.filter((d) => d.status === req.query.status);
  if (req.query.search) {
    const s = String(req.query.search).toLowerCase();
    list = list.filter((d) => d.foodType.toLowerCase().includes(s) || d.district.toLowerCase().includes(s));
  }
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(100, Math.max(1, Number(req.query.limit || 50)));
  const total = list.length;
  const sliced = list.slice((page - 1) * limit, page * limit).map(hydrateDonation);
  res.json({ donations: sliced, total, page, pages: Math.max(1, Math.ceil(total / limit)) });
});

app.post('/api/donations', protect, authorize('donor'), (req: AuthedRequest, res) => {
  const donation = createPosting(req.body || {}, req.user!, 'donation');
  res.status(201).json(donation);
});

app.get('/api/donations/:id', protect, (req: AuthedRequest, res) => {
  const d = getDonationById(req.params.id);
  if (!d) {
    res.status(404).json({ message: 'Donation not found' });
    return;
  }
  if (!canReadPost(d, req.user!, 'donation')) {
    res.status(403).json({ message: 'Not a participant in this donation' });
    return;
  }
  const pickups = store.pickups
    .filter((p) => p.donation === d._id)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .map(historicalPickupView);
  res.json({
    donation: hydrateDonation(d),
    pickup: pickups.find((p) => p.active) || pickups[0] || null,
    history: pickups,
  });
});

app.put('/api/donations/:id', protect, authorize('donor'), (req: AuthedRequest, res) => {
  const d = getDonationById(req.params.id);
  if (!d || (d.donor !== req.user!._id && req.user!.role !== 'admin')) {
    res.status(404).json({ message: 'Donation not found' });
    return;
  }
  if (d.status !== 'posted') {
    res.status(409).json({ message: 'Only open posted donations can be edited' });
    return;
  }
  const body = req.body || {};
  if (body.quantity) {
    const q = parseQuantity(body.quantity);
    if (!q) throw Object.assign(new Error('Invalid quantity'), { status: 400 });
    d.quantity = String(body.quantity).trim();
    d.quantityValue = q.amount;
    d.quantityUnit = q.unit;
  }
  if (body.foodType) d.foodType = requireText(body.foodType, 'Food type', 200);
  if (body.district) d.district = requireDistrict(body.district);
  if (body.storageCondition) d.storageCondition = body.storageCondition;
  if (body.preparedTime) d.preparedTime = new Date(body.preparedTime).toISOString();
  if (body.availableTime) d.availableTime = new Date(body.availableTime).toISOString();
  if (body.pickupDeadline) d.pickupDeadline = new Date(body.pickupDeadline).toISOString();
  for (const field of ['city', 'area', 'address', 'specialInstructions'] as const) {
    if (body[field] !== undefined) d[field] = String(body[field] || '').trim();
  }
  if (body.photo !== undefined) d.photo = body.photo || null;
  d.updatedAt = new Date().toISOString();
  res.json(d);
});

app.delete('/api/donations/:id', protect, authorize('donor'), (req: AuthedRequest, res) => {
  const d = getDonationById(req.params.id);
  if (!d || (d.donor !== req.user!._id && req.user!.role !== 'admin')) {
    res.status(404).json({ message: 'Donation not found' });
    return;
  }
  if (!['posted', 'matched'].includes(d.status)) {
    res.status(409).json({ message: 'Cannot cancel a donation already in transit or completed' });
    return;
  }
  d.status = 'cancelled';
  d.updatedAt = new Date().toISOString();
  for (const p of store.pickups.filter((x) => x.donation === d._id && x.active)) {
    const org = getOrgById(p.receivingOrganization);
    if (org) org.reservedKg = Math.max(0, org.reservedKg - p.reservedKg);
    p.active = false;
    p.statusPipeline = 'cancelled';
    p.sourceSnapshot = snapshotSource(d as unknown as Record<string, unknown>);
    p.updatedAt = d.updatedAt;
    p.statusHistory.push({ status: 'cancelled', timestamp: d.updatedAt, note: 'Cancelled by donor' });
  }
  res.json({ message: 'Donation cancelled', donation: d });
});

// ============================================================
// MATCHING (RECIPIENT)
// ============================================================
app.get('/api/match/stats', protect, authorize('recipient'), (req: AuthedRequest, res) => {
  const org = getOrgByUser(req.user!._id);
  const claims = org ? store.pickups.filter((p) => p.receivingOrganization === org._id && p.donation) : [];
  const completed = claims.filter((p) => p.statusPipeline === 'completed');
  const available = store.donations.filter(
    (d) => d.status === 'posted' && new Date(d.pickupDeadline).getTime() > Date.now()
  );
  res.json({
    success: true,
    stats: {
      district: req.user!.district,
      availableInDistrict: available.filter((d) => d.district === req.user!.district).length,
      totalAvailable: available.length,
      activeClaimsCount: claims.filter((p) => p.active).length,
      completedClaimsCount: completed.length,
      estimatedMealsRescued: completed.reduce((sum, p) => {
        const d = getDonationById(p.donation);
        return sum + parseMealsCount(d?.quantity || p.sourceSnapshot?.quantity);
      }, 0),
      isVerified: org?.verificationStatus === 'verified',
    },
  });
});

app.get('/api/match/nearby-donations', protect, authorize('recipient'), (req: AuthedRequest, res) => {
  const org = getOrgByUser(req.user!._id);
  if (!org || org.verificationStatus !== 'verified' || !org.accepting) {
    res.status(403).json({ message: 'Organization must be verified and accepting requests' });
    return;
  }
  let donations = store.donations
    .filter((d) => d.status === 'posted' && new Date(d.pickupDeadline).getTime() > Date.now())
    .filter((d) => {
      const donor = getUserById(d.donor);
      return donor?.status === 'active';
    })
    .map((d) => ({
      ...hydrateDonation(d),
      ...calculateSmartMatchScore({ donation: d, recipientDistrict: org.district, organization: org }),
      ...checkEligibility(d, org, 'donation'),
    }))
    .filter((d) => d.eligible);

  if (req.query.storageCondition && req.query.storageCondition !== 'all') {
    donations = donations.filter((d) => d.storageCondition === req.query.storageCondition);
  }
  if (req.query.search) {
    const s = String(req.query.search).toLowerCase();
    donations = donations.filter((d) => [d.foodType, d.district, d.specialInstructions].join(' ').toLowerCase().includes(s));
  }
  donations.sort((a, b) =>
    req.query.sortBy === 'distance'
      ? a.distanceKm - b.distanceKm
      : req.query.sortBy === 'urgency'
        ? a.hoursRemaining - b.hoursRemaining
        : req.query.sortBy === 'newest'
          ? new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
          : b.matchScore - a.matchScore
  );
  res.json({ success: true, recipientDistrict: org.district, totalCount: donations.length, donations });
});

app.post('/api/match/:donationId/claim', protect, authorize('recipient'), (req: AuthedRequest, res) => {
  const org = getOrgByUser(req.user!._id);
  if (!org || org.verificationStatus !== 'verified' || !org.accepting) {
    res.status(403).json({ message: 'Organization must be verified and accepting requests' });
    return;
  }
  const d = getDonationById(req.params.donationId);
  if (!d) {
    res.status(404).json({ message: 'Donation not found' });
    return;
  }
  if (d.status !== 'posted') {
    res.status(409).json({ message: 'Donation is no longer available' });
    return;
  }
  const elig = checkEligibility(d, org, 'donation');
  if (!elig.eligible) {
    res.status(409).json({ message: elig.reason || 'Organization is not eligible for this donation' });
    return;
  }
  const now = new Date().toISOString();
  d.status = 'matched';
  d.matchedRecipient = org._id;
  d.updatedAt = now;
  org.reservedKg += elig.weightKg;
  const pickup: PickupDoc = {
    _id: newId('pkp'),
    donation: d._id,
    wasteRequest: null,
    volunteer: null,
    receivingOrganization: org._id,
    active: true,
    reservedKg: elig.weightKg,
    statusPipeline: 'matched',
    statusHistory: [
      { status: 'posted', timestamp: d.createdAt },
      { status: 'matched', timestamp: now, actor: req.user!._id },
    ],
    routeLocation: null,
    locationUpdatedAt: null,
    processingOutcome: null,
    processingNotes: '',
    receiptNotes: '',
    completionConfirmedAt: null,
    sourceSnapshot: null,
    isDemo: false,
    createdAt: now,
    updatedAt: now,
  };
  store.pickups.unshift(pickup);
  addNotification(d.donor, `${org.name} claimed your donation "${d.foodType}". Awaiting volunteer pickup.`, 'donation', d._id);
  notifyUsers(
    store.users.filter((u) => u.role === 'volunteer' && u.status === 'active').map((u) => u._id),
    `New pickup available in ${d.district}: ${d.foodType} → ${org.name}.`,
    'pickup',
    pickup._id
  );
  res.json({ success: true, message: 'Donation claimed; awaiting volunteer assignment', donation: d, pickup: historicalPickupView(pickup) });
});

app.put('/api/match/:donationId/cancel-claim', protect, authorize('recipient'), (req: AuthedRequest, res) => {
  const org = getOrgByUser(req.user!._id);
  const d = getDonationById(req.params.donationId);
  if (!org || !d || d.matchedRecipient !== org._id) {
    res.status(404).json({ message: 'Active claim not found' });
    return;
  }
  const pickup = store.pickups.find((p) => p.donation === d._id && p.active);
  if (!pickup || !['matched', 'pickup_scheduled'].includes(pickup.statusPipeline)) {
    res.status(409).json({ message: 'Cannot release claim once food is picked up' });
    return;
  }
  const now = new Date().toISOString();
  org.reservedKg = Math.max(0, org.reservedKg - pickup.reservedKg);
  d.status = 'posted';
  d.matchedRecipient = null;
  d.updatedAt = now;
  pickup.active = false;
  pickup.statusPipeline = 'cancelled';
  pickup.sourceSnapshot = snapshotSource(d as unknown as Record<string, unknown>);
  pickup.updatedAt = now;
  pickup.statusHistory.push({ status: 'cancelled', timestamp: now, note: req.body?.reason || 'Claim released' });
  res.json({ success: true, message: 'Claim released', donation: d, pickup: historicalPickupView(pickup) });
});

app.get('/api/match/my-claims', protect, authorize('recipient'), (req: AuthedRequest, res) => {
  const org = getOrgByUser(req.user!._id);
  if (!org) {
    res.json({ success: true, count: 0, claims: [] });
    return;
  }
  let claims = store.pickups.filter((p) => p.receivingOrganization === org._id && p.donation);
  if (req.query.status === 'active') claims = claims.filter((p) => p.active);
  else if (req.query.status === 'completed') claims = claims.filter((p) => p.statusPipeline === 'completed');
  claims.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  res.json({ success: true, count: claims.length, claims: claims.map(historicalPickupView) });
});

app.get('/api/match/recipients-for-donation/:donationId', protect, (req: AuthedRequest, res) => {
  const d = getDonationById(req.params.donationId);
  if (!d) {
    res.status(404).json({ message: 'Donation not found' });
    return;
  }
  const orgs = store.organizations
    .filter((o) => ['ngo', 'charity', 'shelter'].includes(o.type) && o.verificationStatus === 'verified' && o.accepting)
    .map((o) => ({
      _id: o._id,
      name: o.name,
      type: o.type,
      district: o.district,
      ...calculateSmartMatchScore({ donation: d, recipientDistrict: o.district, organization: o }),
      ...checkEligibility(d, o, 'donation'),
    }))
    .filter((o) => o.eligible)
    .sort((a, b) => b.matchScore - a.matchScore);
  res.json({ success: true, donationId: d._id, totalMatchedOrgs: orgs.length, organizations: orgs });
});

// ============================================================
// WASTE & RECYCLER
// ============================================================
app.post('/api/waste/classify', (req, res) => {
  const classification = classifyWasteItem(req.body || {});
  res.json({
    success: !classification.requiresConfirmation,
    classification,
    impact: classification.category ? calculateWasteEnvironmentalImpact(classification.category, String(req.body?.quantity || '')) : null,
    availableStreams: Object.values(WASTE_STREAMS),
  });
});

app.get('/api/waste/recycler/stats', protect, authorize('recycler'), (req: AuthedRequest, res) => {
  const org = getOrgByUser(req.user!._id);
  const pickups = org ? store.pickups.filter((p) => p.receivingOrganization === org._id && p.wasteRequest) : [];
  const completed = pickups.filter((p) => p.statusPipeline === 'completed');
  const materialBreakdown: Record<string, { count: number; weightKg: number; co2eKg: null }> = Object.fromEntries(
    Object.keys(WASTE_STREAMS).map((k) => [k, { count: 0, weightKg: 0, co2eKg: null }])
  );
  let totalWeightKg = 0;
  let totalDivertedKg = 0;
  for (const p of completed) {
    const batch = getWasteById(p.wasteRequest);
    if (!batch) continue;
    const w = parseWeightKg(batch.quantity);
    totalWeightKg += w;
    if (['recycled', 'composted'].includes(p.processingOutcome || '')) totalDivertedKg += w;
    materialBreakdown[batch.wasteCategory].count++;
    materialBreakdown[batch.wasteCategory].weightKg += w;
  }
  res.json({
    success: true,
    organizationName: org?.name,
    verificationStatus: org?.verificationStatus,
    totalBatches: pickups.length,
    activeBatches: pickups.filter((p) => p.active).length,
    completedBatches: completed.length,
    totalWeightKg,
    totalDivertedKg,
    totalCo2eSavedKg: null,
    treeEquivalents: null,
    materialBreakdown,
  });
});

app.get('/api/waste/recycler/feed', protect, authorize('recycler'), (req: AuthedRequest, res) => {
  const org = getOrgByUser(req.user!._id);
  if (!org || org.verificationStatus !== 'verified' || !org.accepting) {
    res.status(403).json({ message: 'Organization must be verified and accepting requests' });
    return;
  }
  let feed = store.wasteRequests
    .filter((w) => w.status === 'posted' && new Date(w.pickupDeadline).getTime() > Date.now())
    .map((w) => ({
      ...hydrateWaste(w),
      ...checkEligibility(w, org, 'wasteRequest'),
      impact: calculateWasteEnvironmentalImpact(w.wasteCategory, w.quantity),
      pathwayTitle: WASTE_STREAMS[w.wasteCategory]?.pathwayTitle,
      hoursRemaining: Math.max(0, (new Date(w.pickupDeadline).getTime() - Date.now()) / 3600000),
    }))
    .filter((w) => w.eligible);

  if (req.query.category && req.query.category !== 'all') feed = feed.filter((w) => w.wasteCategory === req.query.category);
  if (req.query.search) {
    const s = String(req.query.search).toLowerCase();
    feed = feed.filter((w) => [w.wasteCategory, w.district, w.donor?.name].join(' ').toLowerCase().includes(s));
  }
  feed.sort((a, b) =>
    req.query.sortBy === 'distance'
      ? a.distanceKm - b.distanceKm
      : req.query.sortBy === 'quantity'
        ? b.impact.weightKg - a.impact.weightKg
        : a.hoursRemaining - b.hoursRemaining
  );
  res.json({
    success: true,
    count: feed.length,
    recyclerDistrict: org.district,
    organization: {
      id: org._id,
      name: org.name,
      type: org.type,
      verificationStatus: org.verificationStatus,
      materialTypesHandled: org.materialTypesHandled,
    },
    feed,
  });
});

app.get('/api/waste/recycler/claims', protect, authorize('recycler'), (req: AuthedRequest, res) => {
  const org = getOrgByUser(req.user!._id);
  if (!org) {
    res.json({ success: true, count: 0, claims: [] });
    return;
  }
  let pickups = store.pickups.filter((p) => p.receivingOrganization === org._id && p.wasteRequest);
  if (req.query.status === 'active') pickups = pickups.filter((p) => p.active);
  else if (req.query.status && req.query.status !== 'all') pickups = pickups.filter((p) => p.statusPipeline === req.query.status);
  pickups.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const claims = pickups.map((raw) => {
    const p = historicalPickupView(raw);
    const wr = (p.wasteRequest || {}) as Record<string, unknown>;
    return {
      ...wr,
      claimId: p._id,
      claimStatus: p.statusPipeline,
      pickup: { ...p, wasteRequest: wr._id },
      impact: calculateWasteEnvironmentalImpact(String(wr.wasteCategory || ''), String(wr.quantity || '')),
    };
  });
  res.json({ success: true, count: claims.length, claims });
});

app.get('/api/waste', protect, (req: AuthedRequest, res) => {
  const user = req.user!;
  const org = getOrgByUser(user._id);
  let list = store.wasteRequests.filter((w) => {
    if (user.role === 'admin') return true;
    if (user.role === 'donor') return w.donor === user._id;
    return org ? w.matchedCollector === org._id : false;
  });
  if (req.query.status && req.query.status !== 'all') list = list.filter((w) => w.status === req.query.status);
  if (req.query.category && req.query.category !== 'all') list = list.filter((w) => w.wasteCategory === req.query.category);
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(100, Math.max(1, Number(req.query.limit || 50)));
  const total = list.length;
  res.json({
    wasteRequests: list.slice((page - 1) * limit, page * limit).map(hydrateWaste),
    total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
  });
});

app.post('/api/waste', protect, authorize('donor'), (req: AuthedRequest, res) => {
  res.status(201).json(createPosting(req.body || {}, req.user!, 'wasteRequest'));
});

app.get('/api/waste/:id', protect, (req: AuthedRequest, res) => {
  const w = getWasteById(req.params.id);
  if (!w) {
    res.status(404).json({ message: 'Waste request not found' });
    return;
  }
  if (!canReadPost(w, req.user!, 'wasteRequest')) {
    res.status(403).json({ message: 'Not a participant in this waste request' });
    return;
  }
  const pickups = store.pickups
    .filter((p) => p.wasteRequest === w._id)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .map(historicalPickupView);
  res.json({
    wasteRequest: hydrateWaste(w),
    pickup: pickups.find((p) => p.active) || pickups[0] || null,
    history: pickups,
  });
});

app.put('/api/waste/:id', protect, authorize('donor'), (req: AuthedRequest, res) => {
  const w = getWasteById(req.params.id);
  if (!w || (w.donor !== req.user!._id && req.user!.role !== 'admin')) {
    res.status(404).json({ message: 'Waste request not found' });
    return;
  }
  if (w.status !== 'posted') {
    res.status(409).json({ message: 'Only open posted waste requests can be edited' });
    return;
  }
  const body = req.body || {};
  if (body.quantity) {
    const q = parseQuantity(body.quantity);
    if (!q || q.estimatedWeight) throw Object.assign(new Error('Measured weight required'), { status: 400 });
    w.quantity = String(body.quantity).trim();
    w.quantityValue = q.amount;
    w.quantityUnit = q.unit;
  }
  if (body.wasteCategory && WASTE_STREAMS[body.wasteCategory] && w.wasteCategory !== 'organic') {
    w.wasteCategory = body.wasteCategory;
  }
  if (body.district) w.district = requireDistrict(body.district);
  if (body.pickupDeadline) w.pickupDeadline = new Date(body.pickupDeadline).toISOString();
  for (const field of ['city', 'area', 'address', 'specialInstructions'] as const) {
    if (body[field] !== undefined) w[field] = String(body[field] || '').trim();
  }
  w.updatedAt = new Date().toISOString();
  res.json(w);
});

app.delete('/api/waste/:id', protect, authorize('donor'), (req: AuthedRequest, res) => {
  const w = getWasteById(req.params.id);
  if (!w || (w.donor !== req.user!._id && req.user!.role !== 'admin')) {
    res.status(404).json({ message: 'Waste request not found' });
    return;
  }
  if (!['posted', 'matched'].includes(w.status)) {
    res.status(409).json({ message: 'Cannot cancel a waste request already in transit or completed' });
    return;
  }
  w.status = 'cancelled';
  w.updatedAt = new Date().toISOString();
  for (const p of store.pickups.filter((x) => x.wasteRequest === w._id && x.active)) {
    const org = getOrgById(p.receivingOrganization);
    if (org) org.reservedKg = Math.max(0, org.reservedKg - p.reservedKg);
    p.active = false;
    p.statusPipeline = 'cancelled';
    p.sourceSnapshot = snapshotSource(w as unknown as Record<string, unknown>);
    p.updatedAt = w.updatedAt;
  }
  res.json({ message: 'Waste request cancelled', wasteRequest: w });
});

app.post('/api/waste/:id/claim', protect, authorize('recycler'), (req: AuthedRequest, res) => {
  const org = getOrgByUser(req.user!._id);
  if (!org || org.verificationStatus !== 'verified' || !org.accepting) {
    res.status(403).json({ message: 'Organization must be verified and accepting requests' });
    return;
  }
  const w = getWasteById(req.params.id);
  if (!w || w.status !== 'posted') {
    res.status(409).json({ message: 'Waste batch is no longer available' });
    return;
  }
  const elig = checkEligibility(w, org, 'wasteRequest');
  if (!elig.eligible) {
    res.status(409).json({ message: elig.reason || 'Facility is not eligible for this waste stream' });
    return;
  }
  const now = new Date().toISOString();
  w.status = 'matched';
  w.matchedCollector = org._id;
  w.updatedAt = now;
  org.reservedKg += elig.weightKg;
  const pickup: PickupDoc = {
    _id: newId('pkp'),
    donation: null,
    wasteRequest: w._id,
    volunteer: null,
    receivingOrganization: org._id,
    active: true,
    reservedKg: elig.weightKg,
    statusPipeline: 'matched',
    statusHistory: [
      { status: 'posted', timestamp: w.createdAt },
      { status: 'matched', timestamp: now, actor: req.user!._id },
    ],
    routeLocation: null,
    locationUpdatedAt: null,
    processingOutcome: null,
    processingNotes: '',
    receiptNotes: '',
    completionConfirmedAt: null,
    sourceSnapshot: null,
    isDemo: false,
    createdAt: now,
    updatedAt: now,
  };
  store.pickups.unshift(pickup);
  addNotification(w.donor, `${org.name} claimed your ${w.wasteCategory} batch (${w.quantity}).`, 'waste', w._id);
  res.json({ success: true, message: 'Waste claimed; awaiting volunteer assignment', wasteRequest: w, pickup: historicalPickupView(pickup) });
});

app.put('/api/waste/:id/cancel-claim', protect, authorize('recycler'), (req: AuthedRequest, res) => {
  const org = getOrgByUser(req.user!._id);
  const w = getWasteById(req.params.id);
  if (!org || !w || w.matchedCollector !== org._id) {
    res.status(404).json({ message: 'Active claim not found' });
    return;
  }
  const pickup = store.pickups.find((p) => p.wasteRequest === w._id && p.active);
  if (!pickup || !['matched', 'pickup_scheduled'].includes(pickup.statusPipeline)) {
    res.status(409).json({ message: 'Cannot release claim once material is picked up' });
    return;
  }
  const now = new Date().toISOString();
  org.reservedKg = Math.max(0, org.reservedKg - pickup.reservedKg);
  w.status = 'posted';
  w.matchedCollector = null;
  w.updatedAt = now;
  pickup.active = false;
  pickup.statusPipeline = 'cancelled';
  pickup.sourceSnapshot = snapshotSource(w as unknown as Record<string, unknown>);
  pickup.updatedAt = now;
  res.json({ success: true, wasteRequest: w, pickup: historicalPickupView(pickup) });
});

app.get('/api/waste/:id/certificate', protect, (req: AuthedRequest, res) => {
  const w = getWasteById(req.params.id);
  if (!w) {
    res.status(404).json({ message: 'Waste request not found' });
    return;
  }
  const pickup = store.pickups.find((p) => p.wasteRequest === w._id && p.statusPipeline === 'completed' && p.completionConfirmedAt);
  if (w.status !== 'completed' || !pickup) {
    res.status(409).json({ message: 'A processing record exists only after confirmed processing' });
    return;
  }
  const org = getOrgById(pickup.receivingOrganization);
  const donor = getUserById(w.donor);
  res.json({
    success: true,
    certificate: {
      certificateId: `FB-DIV-${w._id.slice(-6).toUpperCase()}`,
      recordType: 'organization-reported processing outcome',
      issuedAt: pickup.completionConfirmedAt,
      donorName: donor?.name || null,
      donorDistrict: w.district,
      facilityName: org?.name || null,
      facilityLicense: org?.registrationInfo || null,
      facilityDistrict: org?.district || null,
      wasteCategory: w.wasteCategory,
      quantity: w.quantity,
      processingOutcome: w.processingOutcome,
      processingNotes: w.processingNotes,
      status: w.status,
    },
  });
});

// ============================================================
// PICKUPS (VOLUNTEER + CONFIRM RECEIPT)
// ============================================================
app.get('/api/pickups/open', protect, authorize('volunteer'), (req: AuthedRequest, res) => {
  let jobs = store.pickups
    .filter((p) => p.statusPipeline === 'matched' && !p.volunteer && p.active)
    .map((p) => enrichPickup(p, req.user!));
  if (req.query.district && req.query.district !== 'all') {
    jobs = jobs.filter(
      (p) => p.routeDetails.originDistrict === req.query.district || p.routeDetails.destinationDistrict === req.query.district
    );
  }
  jobs.sort((a, b) => (a.routeDetails.volunteerToOriginKm ?? 999) - (b.routeDetails.volunteerToOriginKm ?? 999));
  res.json({ success: true, count: jobs.length, volunteerDistrict: req.user!.district, jobs });
});

app.get('/api/pickups/my-active', protect, authorize('volunteer'), (req: AuthedRequest, res) => {
  const activeJobs = store.pickups
    .filter(
      (p) =>
        p.volunteer === req.user!._id &&
        p.active &&
        ['pickup_scheduled', 'picked_up', 'delivered_or_recycled'].includes(p.statusPipeline)
    )
    .map((p) => enrichPickup(p, req.user!));
  res.json({ success: true, count: activeJobs.length, activeJobs });
});

app.get('/api/pickups/history', protect, authorize('volunteer'), (req: AuthedRequest, res) => {
  const history = store.pickups
    .filter((p) => p.volunteer === req.user!._id && !p.active)
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
    .map((p) => enrichPickup(p, req.user!));
  res.json({ success: true, count: history.length, history });
});

app.get('/api/pickups/stats', protect, authorize('volunteer'), (req: AuthedRequest, res) => {
  const jobs = store.pickups.filter((p) => p.volunteer === req.user!._id);
  const completed = jobs.filter((p) => p.statusPipeline === 'completed');
  let totalMealsTransported = 0;
  let totalKgDiverted = 0;
  let totalKmTraveled = 0;
  for (const p of completed) {
    const source = (p.donation ? getDonationById(p.donation) : getWasteById(p.wasteRequest)) || null;
    const org = getOrgById(p.receivingOrganization);
    const q = parseQuantity(source?.quantity || p.sourceSnapshot?.quantity);
    if (p.donation) totalMealsTransported += q?.meals || 0;
    if (p.donation || ['recycled', 'composted'].includes(p.processingOutcome || '')) totalKgDiverted += q?.kg || 0;
    if (source && org) totalKmTraveled += distanceFor(source, org).distanceKm * 1.25;
  }
  res.json({
    success: true,
    stats: {
      completedMissions: completed.length,
      activeMissions: jobs.filter((p) => p.active).length,
      totalMissions: jobs.length,
      totalMealsTransported,
      totalKgDiverted: Math.round(totalKgDiverted * 10) / 10,
      totalKmTraveled: Math.round(totalKmTraveled * 10) / 10,
      distanceBasis: 'estimated, not recorded travel',
      volunteerDistrict: req.user!.district,
      volunteerName: req.user!.name,
      verificationStatus: req.user!.verificationStatus,
    },
  });
});

app.post('/api/pickups/:id/accept', protect, authorize('volunteer'), (req: AuthedRequest, res) => {
  const p = getPickupById(req.params.id);
  if (!p || !p.active || p.volunteer || p.statusPipeline !== 'matched') {
    res.status(409).json({ message: 'Pickup job is no longer available' });
    return;
  }
  const now = new Date().toISOString();
  p.volunteer = req.user!._id;
  p.statusPipeline = 'pickup_scheduled';
  p.updatedAt = now;
  p.statusHistory.push({ status: 'pickup_scheduled', timestamp: now, actor: req.user!._id });
  const source = p.donation ? getDonationById(p.donation) : getWasteById(p.wasteRequest);
  if (source) {
    source.status = 'pickup_scheduled';
    source.updatedAt = now;
    addNotification(source.donor, `${req.user!.name} accepted pickup for your listing.`, 'pickup', p._id);
  }
  const org = getOrgById(p.receivingOrganization);
  if (org) addNotification(org.linkedUser, `${req.user!.name} is assigned to deliver your claimed batch.`, 'pickup', p._id);
  res.json({ success: true, pickup: enrichPickup(p, req.user!) });
});

app.put('/api/pickups/:id/status', protect, authorize('volunteer'), (req: AuthedRequest, res) => {
  const p = getPickupById(req.params.id);
  if (!p || !p.active || (p.volunteer !== req.user!._id && req.user!.role !== 'admin')) {
    res.status(404).json({ message: 'Active pickup assignment not found' });
    return;
  }
  const next = String(req.body?.status || '');
  const validNext: Record<string, string> = {
    pickup_scheduled: 'picked_up',
    picked_up: 'delivered_or_recycled',
  };
  if (validNext[p.statusPipeline] !== next) {
    res.status(409).json({ message: `Invalid transition from ${p.statusPipeline} to ${next}` });
    return;
  }
  const now = new Date().toISOString();
  p.statusPipeline = next as PickupDoc['statusPipeline'];
  p.updatedAt = now;
  p.statusHistory.push({ status: next, timestamp: now, note: req.body?.note || req.body?.proofNotes || '', actor: req.user!._id });
  const source = p.donation ? getDonationById(p.donation) : getWasteById(p.wasteRequest);
  if (source) {
    source.status = next === 'picked_up' ? 'picked_up' : 'delivered';
    source.updatedAt = now;
    addNotification(source.donor, `Pickup updated to ${next.replaceAll('_', ' ')}.`, 'pickup', p._id);
  }
  const org = getOrgById(p.receivingOrganization);
  if (org) {
    addNotification(
      org.linkedUser,
      next === 'delivered_or_recycled'
        ? 'Your claimed batch has arrived! Please confirm receipt or processing outcome.'
        : 'Volunteer has collected the batch and is en route.',
      'pickup',
      p._id
    );
  }
  res.json({ success: true, pickup: enrichPickup(p, req.user!) });
});

app.put('/api/pickups/:id/cancel', protect, authorize('volunteer'), (req: AuthedRequest, res) => {
  const p = getPickupById(req.params.id);
  if (!p || !p.active || p.volunteer !== req.user!._id || p.statusPipeline !== 'pickup_scheduled') {
    res.status(409).json({ message: 'Only scheduled pickups can be released before collection' });
    return;
  }
  const now = new Date().toISOString();
  p.volunteer = null;
  p.statusPipeline = 'matched';
  p.updatedAt = now;
  p.statusHistory.push({ status: 'matched', timestamp: now, note: req.body?.reason || 'Volunteer released job' });
  const source = p.donation ? getDonationById(p.donation) : getWasteById(p.wasteRequest);
  if (source) {
    source.status = 'matched';
    source.updatedAt = now;
  }
  res.json({ success: true, pickup: enrichPickup(p, req.user!) });
});

app.put('/api/pickups/:id/location', protect, authorize('volunteer'), (req: AuthedRequest, res) => {
  const p = getPickupById(req.params.id);
  if (!p || !p.active || p.volunteer !== req.user!._id) {
    res.status(404).json({ message: 'Active pickup not found' });
    return;
  }
  const coords = validateCoordinates(req.body);
  p.routeLocation = coords;
  p.locationUpdatedAt = new Date().toISOString();
  res.json({ success: true, routeLocation: p.routeLocation, locationUpdatedAt: p.locationUpdatedAt });
});

app.put('/api/pickups/:id/confirm-receipt', protect, authorize('recipient', 'recycler'), (req: AuthedRequest, res) => {
  const p = getPickupById(req.params.id);
  const org = getOrgByUser(req.user!._id);
  if (!p || !p.active || !org || p.receivingOrganization !== org._id) {
    res.status(404).json({ message: 'Active pickup awaiting confirmation not found' });
    return;
  }
  if (p.statusPipeline !== 'delivered_or_recycled') {
    res.status(409).json({ message: 'Volunteer must record arrival before confirmation' });
    return;
  }
  const accepted = Boolean(req.body?.accepted);
  const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
  const now = new Date().toISOString();
  org.reservedKg = Math.max(0, org.reservedKg - p.reservedKg);
  p.active = false;
  p.receiptNotes = note;
  p.completionConfirmedAt = now;
  p.updatedAt = now;

  if (p.donation) {
    const d = getDonationById(p.donation)!;
    if (accepted) {
      p.statusPipeline = 'completed';
      d.status = 'completed';
      d.completedAt = now;
    } else {
      p.statusPipeline = 'rejected';
      d.status = 'cancelled';
    }
    d.updatedAt = now;
    p.sourceSnapshot = snapshotSource(d as unknown as Record<string, unknown>);
    addNotification(d.donor, `${org.name} ${accepted ? 'confirmed receipt of' : 'rejected'} "${d.foodType}".`, 'donation', d._id);
  } else if (p.wasteRequest) {
    const w = getWasteById(p.wasteRequest)!;
    if (accepted) {
      const outcome = (req.body?.processingOutcome || (w.wasteCategory === 'organic' ? 'composted' : w.wasteCategory === 'non_recyclable' ? 'disposed' : 'recycled')) as WasteRequestDoc['processingOutcome'];
      p.statusPipeline = 'completed';
      p.processingOutcome = outcome;
      p.processingNotes = req.body?.processingNotes || note;
      w.status = 'completed';
      w.processingOutcome = outcome;
      w.processingNotes = p.processingNotes;
      w.completedAt = now;
    } else {
      p.statusPipeline = 'rejected';
      p.processingOutcome = 'rejected';
      w.status = 'cancelled';
      w.processingOutcome = 'rejected';
    }
    w.updatedAt = now;
    p.sourceSnapshot = snapshotSource(w as unknown as Record<string, unknown>);
    addNotification(w.donor, `${org.name} ${accepted ? `confirmed processing (${w.processingOutcome}) for` : 'rejected'} your ${w.wasteCategory} batch.`, 'waste', w._id);
  }
  p.statusHistory.push({ status: p.statusPipeline, timestamp: now, note, actor: req.user!._id });
  res.json({ success: true, pickup: enrichPickup(p, req.user!) });
});

// ============================================================
// ADMIN
// ============================================================
app.get('/api/admin/stats', protect, authorize('admin'), (_req, res) => {
  const userCounts = { donor: 0, recipient: 0, volunteer: 0, recycler: 0, admin: 0, total: store.users.length };
  for (const u of store.users) userCounts[u.role]++;
  const orgCounts = { pending: 0, verified: 0, rejected: 0, total: store.organizations.length };
  for (const o of store.organizations) orgCounts[o.verificationStatus]++;
  const { stats } = calculateImpactMetrics();
  const groupBy = <T,>(items: T[], key: (item: T) => string) =>
    items.reduce<Record<string, number>>((acc, item) => {
      const k = key(item);
      acc[k] = (acc[k] || 0) + 1;
      return acc;
    }, {});

  res.json({
    kpis: {
      totalUsers: store.users.length,
      pendingVerifications: orgCounts.pending,
      totalDonations: store.donations.length,
      totalWasteRequests: store.wasteRequests.length,
      totalMealsRescued: stats.mealsRescued,
      totalKgRecycled: Object.values(stats.kgRecycled).reduce((a, b) => a + b, 0),
      totalOrganicKg: stats.kgOrganicDiverted,
    },
    userCounts,
    orgCounts,
    donationsByStatus: groupBy(store.donations, (d) => d.status),
    wasteByStatus: groupBy(store.wasteRequests, (w) => w.status),
    wasteByCategory: groupBy(store.wasteRequests, (w) => w.wasteCategory),
    pickupsByStatus: groupBy(store.pickups, (p) => p.statusPipeline),
    recentActivity: {
      donations: store.donations.slice(0, 5).map(hydrateDonation),
      wasteRequests: store.wasteRequests.slice(0, 5).map(hydrateWaste),
      organizations: [...store.organizations].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).slice(0, 5).map((o) => populateOrgSummary(o._id)),
    },
  });
});

app.get('/api/admin/organizations', protect, authorize('admin'), (req, res) => {
  let list = store.organizations.map((o) => populateOrgSummary(o._id)!);
  if (req.query.status && req.query.status !== 'all') list = list.filter((o) => o.verificationStatus === req.query.status);
  if (req.query.type && req.query.type !== 'all') list = list.filter((o) => o.type === req.query.type);
  if (req.query.district && req.query.district !== 'all') list = list.filter((o) => o.district === req.query.district);
  if (req.query.search) {
    const s = String(req.query.search).toLowerCase();
    list = list.filter((o) => o.name.toLowerCase().includes(s) || o.registrationInfo.toLowerCase().includes(s));
  }
  res.json(list);
});

app.get('/api/admin/organizations/:id', protect, authorize('admin'), (req, res) => {
  const organization = populateOrgSummary(req.params.id);
  if (!organization) {
    res.status(404).json({ message: 'Organization not found' });
    return;
  }
  res.json({
    organization,
    activity: {
      donations: store.donations.filter((d) => d.matchedRecipient === organization._id).slice(0, 10),
      wasteRequests: store.wasteRequests.filter((w) => w.matchedCollector === organization._id).slice(0, 10),
    },
  });
});

app.put('/api/admin/organizations/:id/verify', protect, authorize('admin'), (req: AuthedRequest, res) => {
  const org = getOrgById(req.params.id);
  if (!org) {
    res.status(404).json({ message: 'Organization not found' });
    return;
  }
  const { verificationStatus, remarks } = req.body || {};
  if (!['verified', 'rejected'].includes(verificationStatus)) {
    res.status(400).json({ message: "Status must be either 'verified' or 'rejected'" });
    return;
  }
  if (verificationStatus === 'rejected' && store.pickups.some((p) => p.receivingOrganization === org._id && p.active)) {
    res.status(409).json({ message: "Release this organization's active claims before rejecting it" });
    return;
  }
  org.verificationStatus = verificationStatus;
  org.verificationRemarks = remarks || '';
  org.verifiedAt = new Date().toISOString();
  org.verifiedBy = req.user!._id;
  const owner = getUserById(org.linkedUser);
  if (owner) owner.verificationStatus = verificationStatus;
  addNotification(org.linkedUser, `Organization ${org.name} is ${verificationStatus}.${remarks ? ' Remarks: ' + remarks : ''}`, 'organization', org._id);
  res.json({ message: `Organization has been marked as ${verificationStatus}`, organization: populateOrgSummary(org._id) });
});

app.get('/api/admin/donations', protect, authorize('admin'), (req, res) => {
  let list = store.donations.map(hydrateDonation);
  if (req.query.status && req.query.status !== 'all') list = list.filter((d) => d.status === req.query.status);
  if (req.query.district && req.query.district !== 'all') list = list.filter((d) => d.district === req.query.district);
  if (req.query.search) {
    const s = String(req.query.search).toLowerCase();
    list = list.filter((d) => d.foodType.toLowerCase().includes(s));
  }
  res.json(list);
});

app.get('/api/admin/waste-requests', protect, authorize('admin'), (req, res) => {
  let list = store.wasteRequests.map(hydrateWaste);
  if (req.query.category && req.query.category !== 'all') list = list.filter((w) => w.wasteCategory === req.query.category);
  if (req.query.status && req.query.status !== 'all') list = list.filter((w) => w.status === req.query.status);
  if (req.query.district && req.query.district !== 'all') list = list.filter((w) => w.district === req.query.district);
  res.json(list);
});

app.get('/api/admin/pickups', protect, authorize('admin'), (req, res) => {
  let list = store.pickups.map(historicalPickupView);
  if (req.query.status && req.query.status !== 'all') list = list.filter((p) => p.statusPipeline === req.query.status);
  res.json(list);
});

app.get('/api/admin/users', protect, authorize('admin'), (req, res) => {
  let list = store.users.map((u) => ({
    ...sanitizeUser(u)!,
    organization: u.organization ? getOrgById(u.organization) || null : null,
  }));
  if (req.query.role && req.query.role !== 'all') list = list.filter((u) => u.role === req.query.role);
  if (req.query.status && req.query.status !== 'all') list = list.filter((u) => u.status === req.query.status);
  if (req.query.district && req.query.district !== 'all') list = list.filter((u) => u.district === req.query.district);
  if (req.query.search) {
    const s = String(req.query.search).toLowerCase();
    list = list.filter((u) => [u.name, u.email, u.contactNumber].join(' ').toLowerCase().includes(s));
  }
  res.json(list);
});

app.put('/api/admin/users/:id/status', protect, authorize('admin'), (req: AuthedRequest, res) => {
  if (req.user!._id === req.params.id) {
    res.status(400).json({ message: 'Administrators cannot suspend their own account' });
    return;
  }
  const user = getUserById(req.params.id);
  if (!user) {
    res.status(404).json({ message: 'User not found' });
    return;
  }
  const { status, reason } = req.body || {};
  if (!['active', 'suspended'].includes(status)) {
    res.status(400).json({ message: "Status must be 'active' or 'suspended'" });
    return;
  }
  user.status = status;
  addNotification(user._id, status === 'suspended' ? `Your account has been suspended.${reason ? ' Reason: ' + reason : ''}` : 'Your account has been reactivated.', 'system');
  res.json({ message: `User status updated to ${status}`, user: sanitizeUser(user) });
});

app.delete('/api/admin/users/:id', protect, authorize('admin'), (req: AuthedRequest, res) => {
  if (req.user!._id === req.params.id) {
    res.status(400).json({ message: 'Administrators cannot delete their own account' });
    return;
  }
  const user = getUserById(req.params.id);
  if (!user) {
    res.status(404).json({ message: 'User not found' });
    return;
  }
  user.status = 'suspended';
  res.json({ message: 'Account disabled; transaction and organization history retained' });
});

app.get('/api/admin/reports', protect, authorize('admin'), (req, res) => {
  const fromDate = req.query.fromDate ? new Date(String(req.query.fromDate)) : undefined;
  const toDate = req.query.toDate ? new Date(String(req.query.toDate)) : undefined;
  if (toDate && /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.toDate))) {
    toDate.setUTCHours(23, 59, 59, 999);
  }
  const district = req.query.district && req.query.district !== 'all' ? String(req.query.district) : undefined;
  const { stats, donations, waste } = calculateImpactMetrics({ fromDate, toDate, district });
  const groupDistrict = (items: Array<{ district: string }>) =>
    Object.entries(
      items.reduce<Record<string, number>>((acc, item) => {
        acc[item.district] = (acc[item.district] || 0) + 1;
        return acc;
      }, {})
    ).map(([_id, completed]) => ({ _id, completed }));

  res.json({
    filters: { fromDate: req.query.fromDate, toDate: req.query.toDate, district: district || 'all' },
    periodBasis: 'post counts use createdAt; outcomes use completedAt; UTC dates include the full final day',
    summary: {
      totalDonations: store.donations.filter((d) => !district || d.district === district).length,
      totalWasteRequests: store.wasteRequests.filter((w) => !district || w.district === district).length,
      completedDonations: donations.length,
      completedWasteRequests: waste.length,
      donationSuccessRate: null,
      wasteSuccessRate: null,
    },
    impact: stats,
    donationsByDistrict: groupDistrict(donations),
    wasteByDistrict: groupDistrict(waste),
    wasteCategories: waste.reduce<Record<string, number>>((acc, item) => {
      acc[item.wasteCategory] = (acc[item.wasteCategory] || 0) + 1;
      return acc;
    }, {}),
  });
});

app.post('/api/admin/impact/snapshot', protect, authorize('admin'), (_req, res) => {
  const period = new Date().toISOString().slice(0, 7);
  const { stats } = calculateImpactMetrics();
  const existing = store.impactRecords.find((r) => r.period === period);
  if (existing) {
    Object.assign(existing, stats);
    res.json({ message: `Cumulative impact snapshot saved for period ${period}`, record: existing });
    return;
  }
  const record = { _id: newId('imp'), ...stats, kgRecycled: stats.kgRecycled as { plastic: number; glass: number; paper: number; metal: number }, period, isDemo: false, createdAt: new Date().toISOString() };
  store.impactRecords.push(record);
  res.json({ message: `Cumulative impact snapshot saved for period ${period}`, record });
});

// Unknown API routes
app.use('/api', (_req, res) => {
  res.status(404).json({ message: 'API endpoint not found' });
});

// Error handler
app.use((err: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
  const status = err.status || 500;
  res.status(status).json({ message: err.message || 'Internal server error' });
});

const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production' || (fs.existsSync(path.resolve('dist/index.html')) && process.argv.includes('--prod'));

async function start() {
  if (!isProd && process.env.NODE_ENV !== 'production') {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve('dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FoodBridge full-stack server running on http://0.0.0.0:${PORT} (${Object.keys(DISTRICT_COORDINATES).length} districts seeded)`);
  });
}

if (!process.env.VERCEL) {
  start();
}

export default app;
