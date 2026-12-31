export type TableType={seats:number;count:number};
export type ReservationEvent={tableLimitedSlots?:string[];independentSlots?:boolean;capacity?:number;minGuests?:number;maxGuests?:number;id:string;name:string;date:string;enabled:boolean;slots:string[];slotsText?:string;durationMinutes:number;tables:TableType[]};
export const initialSettings = { tables:[] as TableType[],durationMinutes:120,events:[] as ReservationEvent[],emailTemplates:{} as Record<string,{subject:string;body:string}>, instantBooking:false,enabled:false, maxGuests:8, capacity:40, daysAhead:60, leadHours:2, notificationEmail:'', privacyContact:'', slotsByDay:[[],[],[],[],[],[],[]] as string[][] };
export type Settings = typeof initialSettings;
