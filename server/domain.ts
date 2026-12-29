export interface Coordinates {
  lat: number;
  lng: number;
}

export const DISTRICT_COORDINATES: Record<string, Coordinates> = {
  Colombo: { lat: 6.9271, lng: 79.8612 },
  Gampaha: { lat: 7.084, lng: 79.9943 },
  Kalutara: { lat: 6.5854, lng: 79.9607 },
  Kandy: { lat: 7.2906, lng: 80.6337 },
  Matale: { lat: 7.4675, lng: 80.6234 },
  'Nuwara Eliya': { lat: 6.9497, lng: 80.7891 },
  Galle: { lat: 6.0535, lng: 80.221 },
  Matara: { lat: 5.9549, lng: 80.555 },
  Hambantota: { lat: 6.1429, lng: 81.1212 },
  Jaffna: { lat: 9.6615, lng: 80.0255 },
  Kilinochchi: { lat: 9.3803, lng: 80.377 },
  Mannar: { lat: 8.981, lng: 79.9044 },
  Vavuniya: { lat: 8.7542, lng: 80.4982 },
  Mullaitivu: { lat: 9.2671, lng: 80.8142 },
  Batticaloa: { lat: 7.731, lng: 81.6747 },
  Ampara: { lat: 7.2912, lng: 81.6724 },
  Trincomalee: { lat: 8.5874, lng: 81.2152 },
  Kurunegala: { lat: 7.4863, lng: 80.3623 },
  Puttalam: { lat: 8.0362, lng: 79.8283 },
  Anuradhapura: { lat: 8.3114, lng: 80.4037 },
  Polonnaruwa: { lat: 7.9403, lng: 81.0188 },
  Badulla: { lat: 6.9934, lng: 81.055 },
  Monaragala: { lat: 6.8728, lng: 81.3507 },
  Ratnapura: { lat: 6.6828, lng: 80.4037 },
  Kegalle: { lat: 7.2513, lng: 80.3464 },
};

export function normalizeDistrict(name: unknown): string | null {
  if (typeof name !== 'string' || !name.trim()) return null;
  const clean = name.trim().toLowerCase();
  for (const district of Object.keys(DISTRICT_COORDINATES)) {
    if (district.toLowerCase() === clean) return district;
  }
  return null;
}

export function haversineDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

export function getDistrictDistanceKm(districtA?: string, districtB?: string): number {
  if (!districtA || !districtB) return 25;
  if (districtA.toLowerCase() === districtB.toLowerCase()) return 3.0;
  const coordsA = DISTRICT_COORDINATES[districtA] || (normalizeDistrict(districtA) ? DISTRICT_COORDINATES[normalizeDistrict(districtA)!] : null);
  const coordsB = DISTRICT_COORDINATES[districtB] || (normalizeDistrict(districtB) ? DISTRICT_COORDINATES[normalizeDistrict(districtB)!] : null);
  if (!coordsA || !coordsB) return 35;
  return haversineDistance(coordsA.lat, coordsA.lng, coordsB.lat, coordsB.lng);
}

export function estimateTransitMinutes(distanceKm: number): number {
  return Math.round((distanceKm / 30) * 60 + 10);
}

const UNIT_ALIASES: Record<string, string[]> = {
  kg: ['kg', 'kgs', 'kilogram', 'kilograms', 'kilo', 'kilos'],
  g: ['g', 'gram', 'grams'],
  tonne: ['t', 'ton', 'tons', 'tonne', 'tonnes'],
  portion: ['plate', 'plates', 'meal', 'meals', 'portion', 'portions', 'packet', 'packets', 'box', 'boxes'],
};

export interface ParsedQuantity {
  amount: number;
  unit: string;
  kg: number;
  meals: number;
  estimatedWeight: boolean;
}

export function parseQuantity(value: unknown): ParsedQuantity | null {
  if (typeof value !== 'string') return null;
  const match = value
    .trim()
    .toLowerCase()
    .match(/^(\d+(?:\.\d+)?|\.\d+)\s+([a-z]+)(?:\s+.*)?$/);
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = Object.keys(UNIT_ALIASES).find((key) => UNIT_ALIASES[key].includes(match[2]));
  if (!unit || !Number.isFinite(amount) || amount <= 0 || amount > 1e9) return null;
  const factor: Record<string, number> = { kg: 1, g: 0.001, tonne: 1000 };
  const kg = unit === 'portion' ? amount * 0.4 : amount * factor[unit];
  return {
    amount,
    unit,
    kg: Math.round(kg * 1000) / 1000,
    meals: unit === 'portion' ? Math.round(amount) : Math.round(kg * 2.5),
    estimatedWeight: unit === 'portion',
  };
}

export const parseMealsCount = (value: unknown): number => parseQuantity(value)?.meals || 0;

export const parseWeightKg = (value: unknown): number => {
  const q = parseQuantity(value);
  return q && !q.estimatedWeight ? q.kg : 0;
};

export function calculateProximityScore(distanceKm: number): number {
  if (distanceKm <= 5) return 100;
  if (distanceKm <= 15) return 92;
  if (distanceKm <= 30) return 80;
  if (distanceKm <= 60) return 65;
  if (distanceKm <= 100) return 45;
  if (distanceKm <= 150) return 30;
  return Math.max(10, Math.round(100 - distanceKm * 0.5));
}

export function calculateUrgencyScore(pickupDeadline: string | Date): {
  score: number;
  hoursRemaining: number;
  urgencyLevel: string;
} {
  const hoursRemaining = (new Date(pickupDeadline).getTime() - Date.now()) / (1000 * 60 * 60);
  if (hoursRemaining <= 0) return { score: 0, hoursRemaining: 0, urgencyLevel: 'expired' };
  if (hoursRemaining <= 2) return { score: 100, hoursRemaining, urgencyLevel: 'critical' };
  if (hoursRemaining <= 4) return { score: 90, hoursRemaining, urgencyLevel: 'high' };
  if (hoursRemaining <= 8) return { score: 75, hoursRemaining, urgencyLevel: 'medium' };
  if (hoursRemaining <= 16) return { score: 60, hoursRemaining, urgencyLevel: 'standard' };
  if (hoursRemaining <= 24) return { score: 45, hoursRemaining, urgencyLevel: 'flexible' };
  return { score: 30, hoursRemaining, urgencyLevel: 'relaxed' };
}

export function calculateStorageScore(storageCondition?: string): number {
  if (storageCondition === 'room_temperature') return 100;
  if (storageCondition === 'refrigerated') return 85;
  if (storageCondition === 'frozen') return 75;
  return 80;
}

export function calculateQuantityScore(estimatedPortions: number): number {
  if (estimatedPortions >= 20 && estimatedPortions <= 150) return 100;
  if (estimatedPortions > 150) return 90;
  if (estimatedPortions >= 10) return 80;
  return 60;
}

export function calculateSmartMatchScore(args: {
  donation: {
    district: string;
    pickupDeadline: string;
    quantity: string;
    storageCondition?: string;
    location?: Coordinates | null;
  };
  recipientDistrict: string;
  organization?: { location?: Coordinates | null } | null;
}) {
  const { donation, recipientDistrict, organization } = args;
  const hasActualCoords =
    typeof donation.location?.lat === 'number' &&
    typeof donation.location?.lng === 'number' &&
    typeof organization?.location?.lat === 'number' &&
    typeof organization?.location?.lng === 'number';
  const distanceKm = hasActualCoords
    ? haversineDistance(
        donation.location!.lat,
        donation.location!.lng,
        organization!.location!.lat,
        organization!.location!.lng
      )
    : getDistrictDistanceKm(donation.district, recipientDistrict);
  const proximityScore = calculateProximityScore(distanceKm);
  const urgencyInfo = calculateUrgencyScore(donation.pickupDeadline);
  const portions = parseMealsCount(donation.quantity);
  const quantityScore = calculateQuantityScore(portions);
  const storageScore = calculateStorageScore(donation.storageCondition);

  if (urgencyInfo.hoursRemaining <= 0) {
    return {
      matchScore: 0,
      distanceKm,
      hoursRemaining: 0,
      urgencyLevel: 'expired',
      isExpired: true,
      estimatedPortions: portions,
      breakdown: { proximityScore, urgencyScore: 0, quantityScore, storageScore },
    };
  }

  const compositeScore = Math.round(
    proximityScore * 0.4 + urgencyInfo.score * 0.35 + quantityScore * 0.15 + storageScore * 0.1
  );

  return {
    matchScore: Math.min(100, Math.max(0, compositeScore)),
    distanceKm,
    hoursRemaining: Math.round(urgencyInfo.hoursRemaining * 10) / 10,
    urgencyLevel: urgencyInfo.urgencyLevel,
    isExpired: false,
    estimatedPortions: portions,
    breakdown: {
      proximityScore,
      urgencyScore: urgencyInfo.score,
      quantityScore,
      storageScore,
    },
  };
}

export interface WasteStreamDef {
  key: string;
  label: string;
  facilityType: string;
  facilityTypeLabel: string;
  keywords: string[];
  pathwayTitle: string;
  pathwayDescription: string;
  handlingGuidelines: string[];
  landfillDivertRate: number;
  co2FactorKg: null;
}

const STREAM_DEFINITIONS: Array<[string, string, string, string[]]> = [
  ['plastic', 'Plastic', 'recycler', ['plastic', 'pet', 'hdpe', 'ldpe', 'polythene']],
  ['glass', 'Glass', 'recycler', ['glass', 'cullet']],
  ['paper', 'Paper and cardboard', 'recycler', ['paper', 'cardboard', 'paperboard', 'carton']],
  ['metal', 'Metal', 'recycler', ['metal', 'aluminium', 'aluminum', 'steel', 'copper', 'iron', 'tin']],
  [
    'organic',
    'Organic waste',
    'composting_facility',
    ['organic', 'compost', 'peels', 'scraps', 'spoiled', 'rotten', 'food waste', 'kitchen waste'],
  ],
  [
    'non_recyclable',
    'Non-recyclable residuals',
    'waste_management',
    ['non recyclable', 'non_recyclable', 'ceramic', 'general waste'],
  ],
];

export const WASTE_STREAMS: Record<string, WasteStreamDef> = Object.fromEntries(
  STREAM_DEFINITIONS.map(([key, label, facilityType, keywords]) => [
    key,
    {
      key,
      label,
      facilityType,
      facilityTypeLabel: facilityType.replaceAll('_', ' '),
      keywords,
      pathwayTitle:
        facilityType === 'recycler'
          ? 'Recycling'
          : facilityType === 'composting_facility'
            ? 'Composting'
            : 'Disposal',
      pathwayDescription: 'Collector must confirm supported material and processing outcome.',
      handlingGuidelines: ['Keep material streams separate and disclose contamination to the collector.'],
      landfillDivertRate: key === 'non_recyclable' ? 0 : 1,
      co2FactorKg: null,
    },
  ])
);

export function classifyWasteItem(input: string | Record<string, unknown>) {
  const body = typeof input === 'string' ? { description: input } : input || {};
  const description = [body.title, body.description, body.notes, body.specialInstructions, body.item]
    .filter((v): v is string => typeof v === 'string')
    .join(' ')
    .toLowerCase();

  if (/\b(battery|batteries|medical|chemical|hazardous)\b/.test(description)) {
    return {
      category: null,
      requiresConfirmation: true,
      reason: 'This material is outside the supported waste streams',
      confidence: null,
    };
  }

  let categories: string[] = [];
  if (typeof body.wasteCategory === 'string' && WASTE_STREAMS[body.wasteCategory]) {
    categories = [body.wasteCategory];
  } else {
    categories = Object.keys(WASTE_STREAMS).filter((key) =>
      WASTE_STREAMS[key].keywords.some((word) => new RegExp(`\\b${word}\\b`).test(description))
    );
  }

  if (categories.length !== 1) {
    return {
      category: null,
      requiresConfirmation: true,
      candidates: categories,
      reason: categories.length
        ? 'Separate mixed materials or explicitly declare the category'
        : 'Explicit material information is required',
      confidence: null,
    };
  }

  const stream = WASTE_STREAMS[categories[0]];
  return {
    ...stream,
    category: stream.key,
    categoryLabel: stream.label,
    requiresConfirmation: false,
    confidence: null,
    basis: body.wasteCategory ? 'donor-declared category' : 'deterministic keyword rule',
  };
}

export function calculateWasteEnvironmentalImpact(category: string, quantity: string) {
  const stream = WASTE_STREAMS[category];
  const weightKg = parseWeightKg(quantity);
  return {
    category,
    categoryLabel: stream?.label || 'Unknown',
    weightKg,
    divertedKg: stream ? weightKg * stream.landfillDivertRate : 0,
    co2eSavedKg: null,
    treeEquivalents: null,
    co2FactorKg: null,
    landfillDivertRate: stream?.landfillDivertRate || 0,
    pathwayTitle: stream?.pathwayTitle || 'Unknown',
    quantityBasis: 'declared mass',
    environmentalEstimateStatus: 'No validated emissions model configured',
  };
}

export function distanceFor(
  post: { district: string; location?: Coordinates | null },
  org: { district: string; location?: Coordinates | null }
): { distanceKm: number; distanceBasis: string } {
  if (
    typeof post.location?.lat === 'number' &&
    typeof post.location?.lng === 'number' &&
    typeof org.location?.lat === 'number' &&
    typeof org.location?.lng === 'number'
  ) {
    return {
      distanceKm: haversineDistance(post.location.lat, post.location.lng, org.location.lat, org.location.lng),
      distanceBasis: 'straight-line coordinates estimate',
    };
  }
  return {
    distanceKm: getDistrictDistanceKm(post.district, org.district),
    distanceBasis: 'district estimate',
  };
}

export function checkEligibility(
  post: {
    quantity: string;
    district: string;
    storageCondition?: string;
    foodType?: string;
    wasteCategory?: string;
    pickupDeadline: string;
    availableTime?: string;
    location?: Coordinates | null;
  },
  org: {
    type: string;
    district: string;
    verificationStatus: string;
    accepting: boolean;
    capacityKg: number;
    reservedKg: number;
    serviceDistricts: string[];
    storageConditions: string[];
    foodTypes: string[];
    materialTypesHandled: string[];
    location?: Coordinates | null;
  },
  kind: 'donation' | 'wasteRequest'
) {
  const q = parseQuantity(post.quantity);
  let reason: string | null = null;
  if (org.verificationStatus !== 'verified' || !org.accepting) {
    reason = 'Organization is not available and verified';
  } else if (!q || (kind === 'wasteRequest' && q.estimatedWeight)) {
    reason = 'A supported measured quantity is required';
  } else if (!Number.isFinite(org.capacityKg) || q.kg > org.capacityKg - (org.reservedKg || 0)) {
    reason = 'Insufficient declared available capacity';
  } else if (org.serviceDistricts.length > 0 && !org.serviceDistricts.includes(post.district)) {
    reason = 'Outside service districts';
  } else if (kind === 'donation') {
    if (!['ngo', 'charity', 'shelter'].includes(org.type)) {
      reason = 'Food recipient organization required';
    } else if (!post.storageCondition || !org.storageConditions.includes(post.storageCondition)) {
      reason = 'Storage requirements are unsupported';
    } else if (
      org.foodTypes.length > 0 &&
      !org.foodTypes.some((t) => t.toLowerCase() === (post.foodType || '').toLowerCase())
    ) {
      reason = 'Food type is not accepted';
    }
  } else {
    const expected =
      post.wasteCategory === 'organic'
        ? 'composting_facility'
        : post.wasteCategory === 'non_recyclable'
          ? 'waste_management'
          : 'recycler';
    if (org.type !== expected || !post.wasteCategory || !org.materialTypesHandled.includes(post.wasteCategory)) {
      reason = 'Material or processing pathway is unsupported';
    }
  }

  const distance = distanceFor(post, org);
  const transitMinutes = Math.ceil(((distance.distanceKm * 1.25) / 30) * 60 + 10);
  const start = Math.max(Date.now(), post.availableTime ? new Date(post.availableTime).getTime() : 0);
  const deadlineMs = new Date(post.pickupDeadline).getTime();
  if (!reason && (!Number.isFinite(deadlineMs) || start + transitMinutes * 60000 >= deadlineMs)) {
    reason = 'Insufficient time for estimated transport';
  }

  return {
    eligible: !reason,
    reason,
    ...distance,
    estimatedTransitMinutes: transitMinutes,
    weightKg: q?.kg || 0,
    estimatedWeight: q?.estimatedWeight || false,
  };
}

export function snapshotSource(post: Record<string, unknown>): Record<string, unknown> {
  const fields = [
    '_id',
    'donor',
    'foodType',
    'wasteCategory',
    'quantity',
    'quantityValue',
    'quantityUnit',
    'district',
    'city',
    'area',
    'address',
    'location',
    'availableTime',
    'pickupDeadline',
    'preparedTime',
    'storageCondition',
    'specialInstructions',
    'photo',
  ];
  return Object.fromEntries(fields.filter((key) => post[key] !== undefined).map((key) => [key, post[key]]));
}
