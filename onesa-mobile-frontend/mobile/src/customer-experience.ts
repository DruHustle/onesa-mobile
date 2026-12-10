/**
 * Customer-facing wording for the native account. Kept in this package (not
 * shared with the website) so each app builds on its own; the website keeps an
 * equivalent module and both are checked against the same API enums.
 */

/** True only when the deployment says its account API has not been connected yet. */
export function isNotConnected(error: unknown): boolean {
  const value = error as { status?: unknown; code?: unknown } | null;
  return Boolean(value && value.status === 503 && value.code === "BACKEND_NOT_CONNECTED");
}

export const notOpenCopy = {
  title: "Customer accounts open soon",
  body: "Onesa Mobile accounts haven’t opened yet. When they do, you can register your interest for free, ask the team questions and download your records here.",
  next: "Until then you can explore the app preview, read common questions or visit PasoFi Wi-Fi.",
} as const;

export type Option = readonly [value: string, label: string];

/** Values match the API enum. SIM and billing apply to the lab pilot only. */
export function supportCategories(pilot: boolean): Option[] {
  return [
    ["registration", pilot ? "My pilot application" : "My account or launch interest"],
    ["coverage", "Coverage, phones or satellite"],
    ...(pilot ? ([["sim", "SIM or eSIM"], ["billing", "A test payment or receipt"]] as const) : []),
    ["other", "Something else"],
  ];
}

const categoryNames: Record<string, string> = {
  registration: "Account", coverage: "Coverage", sim: "SIM", billing: "Billing", other: "Other",
};
export function categoryName(value: unknown): string {
  return categoryNames[String(value)] ?? "Other";
}

/** Values match the API enum. SIM and number questions apply to the lab pilot only. */
export function requestTypes(pilot: boolean): Option[] {
  return [
    ["data_correction", requestName("data_correction")],
    ["account_closure", requestName("account_closure")],
    ...(pilot ? ([["sim_replacement", requestName("sim_replacement")], ["number_porting", requestName("number_porting")]] as const) : []),
  ];
}

const requestNames: Record<string, string> = {
  data_correction: "Correct my information",
  account_closure: "Close my Onesa Mobile account",
  sim_replacement: "SIM replacement question",
  number_porting: "Moving a number question",
};
export function requestName(value: unknown): string {
  return requestNames[String(value)] ?? "Account request";
}

const statusNames: Record<string, string> = {
  open: "Waiting for the team", in_progress: "In progress", resolved: "Resolved", declined: "Declined", received: "Received",
};
/** Customer wording for case and request statuses. Unknown values stay readable. */
export function customerStatus(value: unknown): string {
  const text = String(value ?? "");
  return statusNames[text] ?? (text ? text.replaceAll("_", " ").replace(/^./, (s) => s.toUpperCase()) : "Not recorded");
}

/** Who wrote a support note, in the customer's terms. */
export function noteAuthor(role: unknown): string {
  return role === "customer" ? "You" : "Onesa team";
}

/** Launch interest as one readable line for the home card. */
export function launchInterestStatus(record: { state?: unknown; updatedAt?: unknown } | null | undefined): {
  label: string;
  registered: boolean;
  since: string | null;
} {
  const registered = record?.state === "registered";
  const label = registered ? "You’re registered" : record?.state === "withdrawn" ? "Withdrawn" : "Not registered yet";
  const since = typeof record?.updatedAt === "string" && Number.isFinite(Date.parse(record.updatedAt)) ? record.updatedAt : null;
  return { label, registered, since };
}

/** Short, verified answers. They must never imply a live network, a price or a launch date. */
export const customerQuestions: readonly { question: string; answer: string }[] = [
  {
    question: "When will Onesa Mobile launch?",
    answer: "There is no launch date yet. Onesa needs a licensed host network partner and the required Zimbabwe approvals before it can sell plans or activate SIMs. Registered interest helps the team plan where to start.",
  },
  {
    question: "Can I buy a plan or a SIM today?",
    answer: "No. Onesa Mobile is not selling plans, SIMs or eSIMs and is not taking payments. Registering your interest is free and doesn’t reserve a plan or a number.",
  },
  {
    question: "Will I need a Starlink dish or a new phone?",
    answer: "Direct-to-cell satellite service is planned for compatible phones with an eligible subscription, without your own dish. Which phones qualify isn’t confirmed yet, so keep your current phone and service.",
  },
  {
    question: "Will satellite work everywhere and for every app?",
    answer: "We can’t promise that. Eligibility depends on the network partner, your exact phone, its software, the location and the service. Messages, app data and calls each need separate approval.",
  },
  {
    question: "Is this the same account as PasoFi Wi-Fi?",
    answer: "Yes. One Onesa account signs you in to Onesa products, including PasoFi Wi-Fi. PasoFi purchases and hotspot connections are currently paused.",
  },
  {
    question: "What happens to my information?",
    answer: "Your launch preference, support cases and requests are kept with your Onesa Mobile account. In Account you can download them or ask the team to correct them or close your account.",
  },
  {
    question: "Can I use this for emergencies?",
    answer: "No. Onesa Mobile is not an emergency service. Use your current mobile network to call for help.",
  },
];

export const onesaAccountUrl = "https://account.onesa.eu/account";
export const onesaAccountClosureUrl = "https://account.onesa.eu/account/closure";

/** Customer-facing date and time: short, no seconds, the device's locale. */
export function formatWhen(value: string | number | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

/** Customer-facing date without a time. */
export function formatDay(value: string | number | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString([], { dateStyle: "medium" });
}
