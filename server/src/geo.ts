import type { EtaBreakdown } from './types.js';

export const CITY_CENTERS: Record<string, { lat: number; lng: number; address: string }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946, address: 'MG Road, Indiranagar, Bengaluru 560038' },
  Mumbai: { lat: 19.076, lng: 72.8777, address: 'Bandra West, Mumbai 400050' },
  Delhi: { lat: 28.6139, lng: 77.209, address: 'Connaught Place, New Delhi 110001' },
  Hyderabad: { lat: 17.385, lng: 78.4867, address: 'Jubilee Hills, Hyderabad 500033' },
  Chennai: { lat: 13.0827, lng: 80.2707, address: 'T. Nagar, Chennai 600017' },
  Pune: { lat: 18.5204, lng: 73.8567, address: 'Koregaon Park, Pune 411001' },
};

export function getCityCenter(city: string): { lat: number; lng: number; address: string } {
  const key = Object.keys(CITY_CENTERS).find(
    (c) => c.toLowerCase() === (city || '').trim().toLowerCase()
  );
  return CITY_CENTERS[key ?? 'Bengaluru'];
}

export function normalizeCity(city?: string): string {
  if (!city) return 'Bengaluru';
  const match = Object.keys(CITY_CENTERS).find(
    (c) => c.toLowerCase() === city.trim().toLowerCase()
  );
  return match ?? city.trim();
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

/**
 * Delivery ETA = prep_minutes + travel time from restaurant lat/lng to user address.
 * Urban India courier heuristic: 4 min pickup/handoff + 2.5 min/km (min 5 min travel).
 */
export function calculateTravelMinutes(distanceKm: number): number {
  return Math.max(5, Math.min(45, Math.round(4 + distanceKm * 2.5)));
}

export function calculateEta(
  prepMinutes: number,
  restLat: number,
  restLng: number,
  userLat: number,
  userLng: number
): EtaBreakdown {
  const distance_km = haversineKm(restLat, restLng, userLat, userLng);
  const travel_minutes = calculateTravelMinutes(distance_km);
  return {
    prep_minutes: prepMinutes,
    distance_km,
    travel_minutes,
    eta_minutes: prepMinutes + travel_minutes,
  };
}
