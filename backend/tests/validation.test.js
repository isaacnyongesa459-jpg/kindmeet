import test from 'node:test';
import assert from 'node:assert/strict';
import { preferencesSchema, registerSchema } from '../src/routes/schemas.js';

function yearsAgo(years) {
  const date = new Date();
  date.setFullYear(date.getFullYear() - years);
  return date.toISOString().slice(0, 10);
}

const validRegistration = {
  email: 'person@example.com',
  password: 'long-enough-password',
  displayName: 'Kind Member',
  birthDate: yearsAgo(25),
  country: 'Kenya',
  city: 'Nairobi',
  consentToTerms: true,
};

test('registration schema normalizes email and accepts an adult registration', () => {
  const parsed = registerSchema.parse({ ...validRegistration, email: ' PERSON@example.com ' });
  assert.equal(parsed.email, 'person@example.com');
});

test('registration schema rejects under-18 accounts', () => {
  const result = registerSchema.safeParse({ ...validRegistration, birthDate: yearsAgo(17) });
  assert.equal(result.success, false);
  assert.ok(result.error.issues.some((issue) => issue.path[0] === 'birthDate'));
});

test('preference schema accepts bounded age and country filters', () => {
  const parsed = preferencesSchema.parse({ minAge: 21, maxAge: 35, countries: ['Kenya', 'Uganda'], maxDistanceKm: 50 });
  assert.deepEqual(parsed.countries, ['Kenya', 'Uganda']);
});

test('preference schema rejects an inverted age range and unknown fields', () => {
  assert.equal(preferencesSchema.safeParse({ minAge: 40, maxAge: 25 }).success, false);
  assert.equal(preferencesSchema.safeParse({ minAge: 18, unknown: true }).success, false);
});
