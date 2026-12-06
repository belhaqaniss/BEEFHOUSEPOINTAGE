export const initialSettings = { enabled:false, maxGuests:8, capacity:40, daysAhead:60, leadHours:2, notificationEmail:'', privacyContact:'', slotsByDay:[[],[],[],[],[],[],[]] as string[][] };
export type Settings = typeof initialSettings;
