export const initialSettings = { emailTemplates:{} as Record<string,{subject:string;body:string}>, enabled:false, maxGuests:8, capacity:40, daysAhead:60, leadHours:2, notificationEmail:'', privacyContact:'', slotsByDay:[[],[],[],[],[],[],[]] as string[][] };
export type Settings = typeof initialSettings;
