import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseQuantity,
  parseMealsCount,
  parseWeightKg,
  getDistrictDistanceKm,
  calculateSmartMatchScore,
  classifyWasteItem,
  checkEligibility,
} from './domain';

test('parseQuantity handles mass and portion units accurately', () => {
  const kg = parseQuantity('40 kg');
  assert.ok(kg);
  assert.equal(kg.kg, 40);
  assert.equal(kg.meals, 100);
  assert.equal(kg.estimatedWeight, false);

  const plates = parseQuantity('60 plates');
  assert.ok(plates);
  assert.equal(plates.meals, 60);
  assert.equal(plates.kg, 24);
  assert.equal(plates.estimatedWeight, true);

  assert.equal(parseWeightKg('50 plates'), 0);
  assert.equal(parseMealsCount('10 kg'), 25);
  assert.equal(parseQuantity('invalid'), null);
});

test('getDistrictDistanceKm returns intra-district and inter-district distances', () => {
  assert.equal(getDistrictDistanceKm('Colombo', 'Colombo'), 3.0);
  const colToKandy = getDistrictDistanceKm('Colombo', 'Kandy');
  assert.ok(colToKandy > 80 && colToKandy < 120);
});

test('calculateSmartMatchScore ranks urgent nearby donations high and expired as zero', () => {
  const soon = new Date(Date.now() + 90 * 60000).toISOString();
  const active = calculateSmartMatchScore({
    donation: { district: 'Colombo', pickupDeadline: soon, quantity: '40 kg', storageCondition: 'room_temperature' },
    recipientDistrict: 'Colombo',
  });
  assert.equal(active.isExpired, false);
  assert.ok(active.matchScore >= 90);

  const expired = calculateSmartMatchScore({
    donation: { district: 'Colombo', pickupDeadline: new Date(Date.now() - 60000).toISOString(), quantity: '40 kg' },
    recipientDistrict: 'Colombo',
  });
  assert.equal(expired.isExpired, true);
  assert.equal(expired.matchScore, 0);
});

test('classifyWasteItem detects single streams and rejects hazardous or mixed material', () => {
  const plastic = classifyWasteItem('clean PET plastic bottles');
  assert.equal(plastic.category, 'plastic');
  assert.equal(plastic.requiresConfirmation, false);

  const mixed = classifyWasteItem('glass jars and cardboard boxes');
  assert.equal(mixed.category, null);
  assert.equal(mixed.requiresConfirmation, true);

  const hazardous = classifyWasteItem('used lithium batteries');
  assert.equal(hazardous.category, null);
  assert.equal(hazardous.requiresConfirmation, true);
});

test('checkEligibility enforces verification, capacity, storage, and material pathways', () => {
  const future = new Date(Date.now() + 8 * 3600000).toISOString();
  const shelter = {
    type: 'shelter',
    district: 'Colombo',
    verificationStatus: 'verified',
    accepting: true,
    capacityKg: 100,
    reservedKg: 0,
    serviceDistricts: ['Colombo'],
    storageConditions: ['refrigerated'],
    foodTypes: [],
    materialTypesHandled: [],
  };

  assert.equal(
    checkEligibility({ quantity: '20 kg', district: 'Colombo', storageCondition: 'refrigerated', foodType: 'Rice', pickupDeadline: future }, shelter, 'donation').eligible,
    true
  );
  assert.equal(
    checkEligibility({ quantity: '20 kg', district: 'Colombo', storageCondition: 'frozen', foodType: 'Meat', pickupDeadline: future }, shelter, 'donation').eligible,
    false
  );
  assert.equal(
    checkEligibility({ quantity: '150 kg', district: 'Colombo', storageCondition: 'refrigerated', foodType: 'Rice', pickupDeadline: future }, shelter, 'donation').eligible,
    false
  );
});
