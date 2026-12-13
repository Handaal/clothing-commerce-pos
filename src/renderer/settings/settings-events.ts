/** Business settings were saved on this till: the selling screen re-reads its context at once. */
export const BUSINESS_SETTINGS_CHANGED_EVENT = "pos:business-settings-changed";

export function announceBusinessSettingsChanged(): void {
  window.dispatchEvent(new Event(BUSINESS_SETTINGS_CHANGED_EVENT));
}
