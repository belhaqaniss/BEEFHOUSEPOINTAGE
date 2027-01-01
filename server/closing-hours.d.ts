export const CLOSING_POLICY_START:string;
export const KITCHEN_CLOSING_POLICY_START:string;
export type ClosingEmployee={id?:number;employeeId?:number;first?:string;last?:string;name?:string;role?:string};
export function closingLimit(workDate:string,employee?:ClosingEmployee):number;
export function countedDeparture(timestamp:string,workDate:string,employee?:ClosingEmployee):string;
export function countedShiftMilliseconds(start:string|number|Date,end:string|number|Date,workDate:string,employee?:ClosingEmployee):number;

export const CLOSING_POLICY_END:string;
