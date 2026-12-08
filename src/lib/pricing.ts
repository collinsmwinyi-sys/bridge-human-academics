export type StudyHumanService =
  | "Essay & Paper Writing"
  | "Survey Participants"
  | "Editing & Proofreading"
  | "PowerPoint Presentations"
  | "Data Analysis & Maths"
  | "AI Check & Humanizing";

export type AcademicLevel =
  | "High School"
  | "Diploma"
  | "Undergraduate"
  | "Master's"
  | "PhD";

export type Deadline =
  | "7+ Days"
  | "3-6 Days"
  | "24-48 Hours"
  | "Under 24 Hours";

export type QuantityType = "pages" | "hours" | "slides" | "participants";

export interface PriceEstimateInput {
  serviceType: StudyHumanService;
  academicLevel: AcademicLevel;
  deadline: Deadline;
  quantity: number;
  quantityType?: QuantityType;
  supportLevel?: "Standard" | "Advanced" | "Urgent Review";
  /** Survey Participants only: completion time in minutes and the
      per-participant incentive (null/undefined = not given). */
  minutes?: number;
  incentive?: number | null;
}

export interface PriceEstimate {
  minPrice: number;
  maxPrice: number;
  currency: "USD";
  note: string;
}

const serviceBasePrices: Record<StudyHumanService, number> = {
  "Essay & Paper Writing": 12,
  "Survey Participants": 0.75,
  "Editing & Proofreading": 6,
  "PowerPoint Presentations": 8,
  "Data Analysis & Maths": 15,
  "AI Check & Humanizing": 6,
};

export function getServiceBasePrice(service: StudyHumanService): number {
  return serviceBasePrices[service] ?? 10;
}

const academicLevelMultipliers: Record<AcademicLevel, number> = {
  "High School": 0.8,
  "Diploma": 0.9,
  "Undergraduate": 1,
  "Master's": 1.25,
  "PhD": 1.5,
};

const deadlineMultipliers: Record<Deadline, number> = {
  "7+ Days": 1,
  "3-6 Days": 1.2,
  "24-48 Hours": 1.5,
  "Under 24 Hours": 2,
};

const supportLevelMultipliers = {
  Standard: 1,
  Advanced: 1.25,
  "Urgent Review": 1.5,
};

/* ---------- Survey Participants: the Prolific model ----------
   Participants are paid for their time at an hourly rate — a floor
   and a recommended rate — and the recruitment fee is a percentage
   on top of participant payments. No deadline/level multipliers.
   Config-driven: change the numbers here and every calculator
   follows. */
export interface SurveyPricingConfig {
  hourlyMin: number;
  hourlyRecommended: number;
  feePercent: number;
}

export const surveyPricing: SurveyPricingConfig = {
  hourlyMin: 8,
  hourlyRecommended: 12,
  feePercent: 33.3,
};

export function surveyRecommendedIncentive(minutes: number): number {
  const mins = Number(minutes) > 0 ? Number(minutes) : 10;
  return Math.round(((mins * surveyPricing.hourlyRecommended) / 60) * 100) / 100;
}

export interface SurveyEstimateInput {
  participants: number;
  minutes: number;
  /** Per-participant incentive; null/undefined = not given (the
      recommended rate is used). Below the hourly floor, the floor
      is priced instead and `belowFloor` is set. */
  incentive?: number | null;
}

export interface SurveyEstimate {
  minutes: number;
  participants: number;
  floorIncentive: number;
  recommendedIncentive: number;
  enteredIncentive: number | null;
  effectiveIncentive: number;
  belowFloor: boolean;
  payments: number;
  fee: number;
  total: number;
  minPrice: number;
  maxPrice: number;
  currency: "USD";
  note: string;
}

export function calculateSurveyEstimate(input: SurveyEstimateInput): SurveyEstimate {
  const participants = Math.max(1, Number(input.participants) || 1);
  const minutes = Number(input.minutes) > 0 ? Number(input.minutes) : 10;
  const floorIncentive = (minutes * surveyPricing.hourlyMin) / 60;
  const recommendedIncentive = (minutes * surveyPricing.hourlyRecommended) / 60;
  const hasEntered = input.incentive != null && !Number.isNaN(Number(input.incentive));
  const enteredIncentive = hasEntered ? Math.max(0, Number(input.incentive)) : null;
  const effectiveIncentive = Math.max(enteredIncentive ?? recommendedIncentive, floorIncentive);
  const mult = 1 + surveyPricing.feePercent / 100;
  const payments = participants * effectiveIncentive;
  const fee = (payments * surveyPricing.feePercent) / 100;
  const minPrice = Math.max(5, Math.round(participants * floorIncentive * mult));
  const maxPrice = Math.max(minPrice, Math.round(participants * Math.max(effectiveIncentive, recommendedIncentive) * mult));
  return {
    minutes,
    participants,
    floorIncentive,
    recommendedIncentive,
    enteredIncentive,
    effectiveIncentive,
    belowFloor: enteredIncentive != null && enteredIncentive < floorIncentive,
    payments,
    fee,
    total: payments + fee,
    minPrice,
    maxPrice,
    currency: "USD",
    note: "This is an estimate. Final pricing is confirmed by a human helper after review.",
  };
}

export function calculateSupportEstimate(input: PriceEstimateInput): PriceEstimate {
  /* Survey Participants follows the Prolific model above — level,
     deadline, and support multipliers do not apply. */
  if (input.serviceType === "Survey Participants") {
    const est = calculateSurveyEstimate({
      participants: input.quantity,
      minutes: input.minutes ?? 10,
      incentive: input.incentive,
    });
    return { minPrice: est.minPrice, maxPrice: est.maxPrice, currency: "USD", note: est.note };
  }
  const safeQuantity = Math.max(1, Number(input.quantity) || 1);
  const basePrice = serviceBasePrices[input.serviceType] ?? 10;
  const academicMultiplier = academicLevelMultipliers[input.academicLevel] ?? 1;
  const deadlineMultiplier = deadlineMultipliers[input.deadline] ?? 1;
  const supportMultiplier =
    supportLevelMultipliers[input.supportLevel ?? "Standard"] ?? 1;

  const rawPrice =
    basePrice * safeQuantity * academicMultiplier * deadlineMultiplier * supportMultiplier;

  const minPrice = Math.max(5, Math.round(rawPrice));
  const maxPrice = Math.round(minPrice * 1.35);

  return {
    minPrice,
    maxPrice,
    currency: "USD",
    note: "This is an estimate. Final pricing is confirmed by a human helper after review.",
  };
}
