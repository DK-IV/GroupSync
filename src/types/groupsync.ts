export type PermissionLevel = "full_edit" | "suggestion" | "view_only";

export type EventStatus = "planning" | "planned" | "finalized" | "archived";

export type BlockStatus = "green" | "orange" | "red";

export type AvailabilityStatus = "not_submitted" | "editing" | "submitted";

export type EventRecord = {
  id: string;
  host_id: string;
  title: string;
  description?: string | null;
  status?: EventStatus | string;
  start_date?: string | null;
  end_date?: string | null;
  image_url?: string | null;
  agenda_date?: string | null;
  agenda_start_time?: string | null;
  agenda_end_time?: string | null;
  default_permission?: PermissionLevel;
};

export type ParticipantRecord = {
  id: string;
  event_id: string;
  user_id: string | null;
  guest_name?: string | null;
  permission_level?: PermissionLevel;
  has_pin?: boolean;
  availability_status?: AvailabilityStatus;
  availability_submitted_at?: string | null;
};

export type GuestDirectoryEntry = {
  guest_name: string;
  has_pin: boolean;
  joined_at?: string;
};

export type BrainstormIdea = {
  id: string;
  event_id: string;
  participant_id: string;
  url: string;
  title: string;
  description?: string | null;
  image_url?: string | null;
  provider_name?: string | null;
  created_at?: string;
};

export type IdeaVote = {
  id: string;
  event_id: string;
  idea_id: string;
  participant_id: string;
  rank_value?: number;
  rank_position?: number;
};

export type AgendaItem = {
  id: string;
  event_id: string;
  idea_id: string | null;
  custom_title?: string | null;
  notes?: string | null;
  is_completed?: boolean;
  completed_at?: string | null;
  completed_by_name?: string | null;
  duration_mins: number;
  order_index: number;
  idea: {
    title: string;
    url: string;
    provider_name: string;
  } | null;
};
