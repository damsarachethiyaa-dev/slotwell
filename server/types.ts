/** Everything the server and the pages say to each other. Times are UTC milliseconds, money is in hundredths. */

export type Status = "booked" | "done" | "missed" | "cancelled";

export interface Service {
  id: number;
  name: string;
  about: string;
  minutes: number;
  /** Quiet time after the appointment, for cleaning up or writing notes. Customers never see it. */
  gap: number;
  price: number;
}

export interface Person {
  id: number;
  name: string;
  color: string;
  services: number[];
}

/** Minutes after midnight, on a weekday where Monday is 1. Two spans on one day leave a break between them. */
export interface Hours {
  day: number;
  from: number;
  to: number;
}

export interface StaffMember extends Person {
  hours: Hours[];
}

export interface Settings {
  name: string;
  about: string;
  address: string;
  phone: string;
  tz: string;
  currency: string;
  /** Minutes between two offered times. */
  step: number;
  /** Hours before the start when online booking closes. */
  noticeHours: number;
  /** How many days ahead customers can book. */
  aheadDays: number;
  /** Hours before the start when customers can no longer move or cancel by themselves. */
  changeHours: number;
}

export interface Shop extends Omit<Settings, "step" | "noticeHours"> {
  ready: boolean;
  today: string;
  services: Service[];
  staff: Person[];
}

export interface Time {
  start: number;
  staff: number[];
}

export interface Booking {
  token: string;
  service: number;
  serviceName: string;
  minutes: number;
  price: number;
  staff: number;
  staffName: string;
  start: number;
  end: number;
  status: Status;
  name: string;
  email: string;
  note: string;
  canChange: boolean;
}

export interface Appointment {
  id: number;
  service: number;
  serviceName: string;
  staff: number;
  customer: number;
  start: number;
  end: number;
  busyEnd: number;
  price: number;
  status: Status;
  name: string;
  email: string;
  phone: string;
  note: string;
  online: boolean;
}

export interface Away {
  id: number;
  /** Nobody in particular means everybody. */
  staff: number | null;
  from: number;
  to: number;
  reason: string;
}

export interface Customer {
  id: number;
  name: string;
  email: string;
  phone: string;
  note: string;
  visits: number;
  missed: number;
  next: number | null;
  last: number | null;
}

export interface OwnerView {
  settings: Settings;
  services: Service[];
  staff: StaffMember[];
  away: Away[];
  today: string;
  mail: boolean;
}
