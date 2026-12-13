/** Where this device is now. Asks the person for permission the first time. */
export function whereAmI(timeout = 20_000, maximumAge = 30_000): Promise<GeolocationPosition> {
  return new Promise((found, failed) =>
    navigator.geolocation.getCurrentPosition(
      found,
      (e) => failed(new Error(e.code === e.PERMISSION_DENIED ? "Location is not allowed. Say your village instead, or allow it in the phone's settings." : "Your place was not found. Turn on location, or say your village.")),
      { enableHighAccuracy: true, timeout, maximumAge },
    ),
  );
}
