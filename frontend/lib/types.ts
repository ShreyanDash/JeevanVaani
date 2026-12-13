export type Level = "RED" | "AMBER" | "GREEN";
export type Lang = "en" | "hi" | "or";
export type Text3 = Record<Lang, string>;
export type Role = "caller" | "dispatcher" | "asha" | "admin" | "auditor";

export interface User {
  name: string;
  role: Role;
  permissions: string[];
}

export interface Evidence {
  signal: string;
  phrase: string;
  start_ms: number;
  stamp: string;
}

export interface Assessment {
  level: Level | null;
  primary_rule: string | null;
  label: string;
  rule_ids: string[];
  model_score: number | null;
  model_version: string | null;
  evidence: Evidence[];
  suggested_action: string;
  script_id: string;
  emergency_type: string | null;
  human_review_required: boolean;
  rules_version: string;
  lexicon_version: string;
  signals: string[];
  negated: string[];
  latched: boolean;
  explanation: string;
}

export interface Extraction {
  emergency_type: string | null;
  primary_complaint: string | null;
  red_flags: string[];
  victim_count: number;
  age_group: string | null;
  pregnancy_status: string;
  location_text: string | null;
  landmark: string | null;
  time_since_onset: string | null;
  language: { primary: Lang | null; mix: { lang: Lang; name: string; share: number }[]; code_mixed: boolean; confidence: number };
  confidence: Record<string, number>;
}

/** The danger question waiting for the caller. */
export interface Question {
  id: string;
  text: Text3;
}

export interface Line {
  seq: number;
  text: string;
  confidence: number;
  start_ms: number;
  stamp: string;
  low_confidence: boolean;
  flagged: boolean;
  source: string;
}

export interface Repair {
  key: string;
  kind: string;
  reason: string;
  text: Text3;
  lang: Lang;
}

export interface Summary {
  id: string;
  call_id: string;
  level: Level | null;
  system_level: Level | null;
  status: string;
  label: string | null;
  primary_rule: string | null;
  emergency_type: string | null;
  human_review_required: boolean;
  model_score: number | null;
  village: string | null;
  landmark: string | null;
  lat: number | null;
  lng: number | null;
  location_masked: boolean;
  exact_m: number | null; // how sure the phone was, when the caller shared their exact place
  asha_id: string | null;
  facility_id: string | null;
  ambulance_id: string | null;
  overridden: boolean;
  outcome: string | null;
  time_to_red_ms: number | null;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
}

export interface Override {
  level: Level;
  by: string;
  at: string;
  superseded?: boolean;
}
export interface Closure {
  outcome: string;
  by: string;
  at: string;
}

export interface Detail extends Summary {
  assessment: Assessment | null;
  extraction: Extraction | null;
  repairs: Repair[];
  action: string | null;
  override: Override | null;
  closure: Closure | null;
  call: { id: string; status: string; language: Lang; started_at: string; ended_at: string | null; channel: string };
  transcript: Line[];
  timeline: { kind: string; detail: string; actor: string; ts: string }[];
  notes: { author: string; role: string; kind: string; text: string; ts: string }[];
  assigned: { asha: Asha | null; facility: Facility | null; ambulance: Ambulance | null } | null;
  safety_line: string;
}

export interface Report extends Detail {
  generated_at: string;
  generated_by: string;
}

interface Place {
  id: string;
  name: string;
  lat: number;
  lng: number;
  distance_km?: number;
}
export interface Facility extends Place {
  type: string;
  capabilities: string[];
  eta_min?: number;
  missing?: string[];
  suitable?: boolean;
}
export interface Asha extends Place {
  coverage: string[];
  covers?: boolean;
}
export interface Ambulance extends Place {
  available?: boolean;
  eta_min?: number;
}
export interface Picks {
  facility_id?: string | null;
  asha_id?: string | null;
  ambulance_id?: string | null;
}
export interface Recommendation {
  ready: boolean;
  reason?: string;
  needs: string[];
  facilities: Facility[];
  ashas: Asha[];
  ambulances: Ambulance[];
  recommended: Picks;
}
export interface Resources {
  center: { lat: number; lng: number };
  villages: { name: string; lat: number; lng: number }[];
  facilities: Facility[];
  ashas: Asha[];
  ambulances: Ambulance[];
}

/** What the caller sees about the help that is coming. */
export interface Help {
  status: string;
  names: string[];
  eta_at: string | null;
  sent_at: string | null; // when a dispatcher sent it
  shared_place: boolean;
}
export interface CallState {
  help: Help | null;
  call: { id: string; status: string; language: Lang; consent: boolean | null; replaying: boolean };
  incident: Summary | null;
  assessment: Assessment | null;
  extraction: Extraction | null;
  repairs: Repair[];
  transcript: Line[];
  question: Question | null;
  script: ({ title: string } & Text3) | null;
  script_status: string;
}

export interface Scripts {
  version: string;
  approval: { status: string; note: string };
  scripts: Record<string, { title: string } & Text3>;
  prompts: Record<string, Text3>;
}
export interface DemoScript {
  id: string;
  title: string;
  expected: string;
  language: Lang;
  chunks: { text: string; start_ms: number; confidence: number }[];
}

export interface Metrics {
  red_recall: number;
  red_precision: number;
  red_false_negative_rate: number;
  accuracy: number;
  green_escalations: number;
  withheld_family_recall: number | null;
  confusion: Record<Level, Record<Level, number>>;
  n: number;
  median_time_to_red_s?: number | null;
}
export interface ModelVersion {
  id: string;
  number: number;
  active: boolean;
  metrics: { model_only: Metrics; system: Metrics };
  training: { base: number; feedback_seed: number; live_corrections: number; total: number; trainer: string };
  trained_by: string;
  trained_at: string;
}
