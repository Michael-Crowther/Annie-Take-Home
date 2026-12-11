import type {
  AvailableSlot,
  ClubConfiguration,
  ClubId,
} from "@annie/domain";

/**
 * Both clubs can do these operations. Member search stays on the concrete
 * adapters: Northside has a search endpoint, and Riverside only has a
 * paginated directory. Deciding which person matches is a later service.
 */
export interface ClubAdapter {
  readonly clubId: ClubId;
  getConfiguration(): Promise<ClubConfiguration>;
  getAvailability(date: string, sport: AvailableSlot["sport"]): Promise<AvailableSlot[]>;
  getMember(externalId: string): Promise<ExternalMember>;
  createMember(input: CreateMemberInput): Promise<CreateMemberResult>;
  createBooking(input: CreateBookingInput): Promise<ExternalBooking>;
  cancelBooking(externalId: string): Promise<void>;
}

export type ExternalMember = {
  clubId: ClubId;
  externalId: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string | null;
  /** Provider `updatedAt`, when the directory payload includes one. */
  updatedAt?: string | null;
};

export type CreateMemberInput = {
  firstName: string;
  lastName: string;
  phone: string;
};

export type CreateMemberResult =
  | { outcome: "created"; member: ExternalMember }
  | { outcome: "exists"; externalId: string };

export type CreateBookingInput = {
  courtId: string;
  reservationTypeId: string;
  startsAt: string;
  durationMinutes: number;
  memberId: string;
};

export type ExternalBooking = {
  clubId: ClubId;
  externalId: string;
  courtId: string;
  reservationTypeId: string;
  memberId: string;
  startsAt: string;
  endsAt: string;
  status: "confirmed" | "cancelled";
};

export type MemberSearch = {
  phone?: string;
  firstName?: string;
  lastName?: string;
};

export type MemberPage = {
  members: ExternalMember[];
  page: number;
  pageSize: number;
  hasMore: boolean;
};
