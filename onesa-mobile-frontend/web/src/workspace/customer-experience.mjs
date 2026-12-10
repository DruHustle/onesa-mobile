/** Customer-facing wording and state rules for the account workspace.
 * Plain .mjs so the rules are unit-tested without a browser. */

export const onesaAccountUrl = 'https://account.onesa.eu/account';
export const onesaAccountClosureUrl = 'https://account.onesa.eu/account/closure';

/** The Vercel holding response: accounts were never connected, not a temporary outage. */
export function isNotConnected(error) {
  return Boolean(error && error.status === 503 && error.code === 'BACKEND_NOT_CONNECTED');
}

export function notOpenCopy(surface) {
  return surface === 'staff'
    ? {
        title: 'Staff operations aren’t connected yet',
        body: 'The Onesa Mobile operations service hasn’t been connected to this website. Nothing was saved and no network or payment action was taken.',
        next: 'Use the staff introduction for what the workspace covers, or check again once the service is connected.',
      }
    : {
        title: 'Customer accounts open soon',
        body: 'Onesa Mobile accounts haven’t opened yet. When they do, you can register your interest for free, ask the team questions and download your records here.',
        next: 'Until then you can explore the app preview, read common questions or visit PasoFi Wi-Fi.',
      };
}

/** Facts for the overview band. Production customers see only what they can act on. */
export function overviewFacts({ mode, launchInterestState, planName, openCases, casesClipped }) {
  const cases = { label: casesClipped ? 'Open cases shown' : 'Open support cases', value: String(openCases) };
  if (mode === 'production') {
    const interest = launchInterestState === 'registered' ? 'Registered'
      : launchInterestState === 'withdrawn' ? 'Withdrawn' : 'Not registered';
    return [
      { label: 'Launch interest', value: interest },
      { label: 'Mobile service', value: 'Not available yet' },
      cases,
    ];
  }
  return [
    { label: 'Mobile service', value: 'Not activated' },
    { label: 'Plan concept', value: planName },
    { label: 'Usage', value: 'Not available' },
    cases,
  ];
}

/** Values match the API enum; labels are written for customers. SIM and billing apply to the lab pilot only. */
export function supportCategories(mode) {
  return [
    { value: 'registration', label: mode === 'production' ? 'My account or launch interest' : 'My pilot application' },
    { value: 'coverage', label: 'Coverage, phones or satellite' },
    ...(mode === 'production' ? [] : [
      { value: 'sim', label: 'SIM or eSIM' },
      { value: 'billing', label: 'A test payment or receipt' },
    ]),
    { value: 'other', label: 'Something else' },
  ];
}

const categoryNames = {
  registration: 'Account', coverage: 'Coverage', sim: 'SIM', billing: 'Billing', other: 'Other',
};
export function categoryName(value) {
  return categoryNames[value] ?? 'Other';
}

const requestNames = {
  data_correction: 'Correct my information',
  account_closure: 'Close my Onesa Mobile account',
  sim_replacement: 'SIM replacement question',
  number_porting: 'Moving a number question',
};
export function requestName(value) {
  return requestNames[value] ?? 'Account request';
}

const statusNames = { open: 'Waiting for the team', in_progress: 'In progress', resolved: 'Resolved', declined: 'Declined', received: 'Received' };
/** Customer wording for case and request statuses. Unknown values stay readable. */
export function customerStatus(value) {
  const text = String(value ?? '');
  return statusNames[text] ?? (text ? text.replaceAll('_', ' ').replace(/^./, s => s.toUpperCase()) : 'Not recorded');
}

/** Short, verified answers. They must never imply a live network, a price or a launch date. */
export const customerQuestions = [
  {
    question: 'When will Onesa Mobile launch?',
    answer: 'There is no launch date yet. Onesa needs a licensed host network partner and the required Zimbabwe approvals before it can sell plans or activate SIMs. Registered interest helps the team plan where to start.',
  },
  {
    question: 'Can I buy a plan or a SIM today?',
    answer: 'No. Onesa Mobile is not selling plans, SIMs or eSIMs and is not taking payments. Registering your interest is free and doesn’t reserve a plan or a number.',
  },
  {
    question: 'Will I need a Starlink dish or a new phone?',
    answer: 'Direct-to-cell satellite service is planned for compatible phones with an eligible subscription, without your own dish. Which phones qualify isn’t confirmed yet, so keep your current phone and service.',
  },
  {
    question: 'Will satellite work everywhere and for every app?',
    answer: 'We can’t promise that. Eligibility depends on the network partner, your exact phone, its software, the location and the service. Messages, app data and calls each need separate approval.',
  },
  {
    question: 'Is this the same account as PasoFi Wi-Fi?',
    answer: 'Yes. One Onesa account signs you in to Onesa products, including PasoFi Wi-Fi. PasoFi purchases and hotspot connections are currently paused.',
  },
  {
    question: 'What happens to my information?',
    answer: 'Your launch preference, support cases and requests are kept with your Onesa Mobile account. In Account & requests you can download them or ask the team to correct them or close your account.',
  },
  {
    question: 'Can I use this for emergencies?',
    answer: 'No. Onesa Mobile is not an emergency service. Use your current mobile network to call for help.',
  },
];
