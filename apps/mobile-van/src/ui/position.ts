import type { GeoPoint } from '../engine/index.js';

/** Where the phone is, or null when it does not know or the driver refused. */
export const currentPosition = (now: () => number): Promise<GeoPoint | null> =>
  new Promise((resolve) => {
    if (!('geolocation' in navigator)) {
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        resolve({
          latitude: coords.latitude.toFixed(6),
          longitude: coords.longitude.toFixed(6),
          accuracy: Math.round(coords.accuracy).toString(),
          at: new Date(now()).toISOString(),
        });
      },
      () => {
        resolve(null);
      },
      { enableHighAccuracy: true, timeout: 25_000, maximumAge: 60_000 },
    );
  });
