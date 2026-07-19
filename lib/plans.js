// ════════════════════════════════════════════════════════════════
//  Mobile membership plan catalog — mirrors hittrack-web/src/lib/plans.js
//  Wild Bout Fitness Gym, Makati. All amounts in Philippine pesos (₱).
//  The gym is cash-only: admins ASSIGN a plan when extending (which sets the
//  duration + a plan label); no online payment is taken in the app.
// ════════════════════════════════════════════════════════════════

export const peso = (n) => '₱' + Number(n || 0).toLocaleString();

export const PLANS = [
  // Monthly training (2 sessions/day)
  { id: 'box-1mo', discipline: 'Boxing',    category: 'Monthly Training', label: '1 Month',  amount: 15600,  durationDays: 30 },
  { id: 'box-3mo', discipline: 'Boxing',    category: 'Monthly Training', label: '3 Months', amount: 42900,  durationDays: 90 },
  { id: 'box-6mo', discipline: 'Boxing',    category: 'Monthly Training', label: '6 Months', amount: 81900,  durationDays: 180 },
  { id: 'mt-1mo',  discipline: 'Muay Thai', category: 'Monthly Training', label: '1 Month',  amount: 20800,  durationDays: 30 },
  { id: 'mt-3mo',  discipline: 'Muay Thai', category: 'Monthly Training', label: '3 Months', amount: 58500,  durationDays: 90 },
  { id: 'mt-6mo',  discipline: 'Muay Thai', category: 'Monthly Training', label: '6 Months', amount: 113100, durationDays: 180 },
  // Group session packs (1 hour) — validity window
  { id: 'box-10s', discipline: 'Boxing',    category: 'Session Pack', label: '10 Sessions', amount: 3500, durationDays: 30, sessions: 10 },
  { id: 'box-15s', discipline: 'Boxing',    category: 'Session Pack', label: '15 Sessions', amount: 5000, durationDays: 45, sessions: 15 },
  { id: 'mt-10s',  discipline: 'Muay Thai', category: 'Session Pack', label: '10 Sessions', amount: 4500, durationDays: 30, sessions: 10 },
  { id: 'mt-15s',  discipline: 'Muay Thai', category: 'Session Pack', label: '15 Sessions', amount: 6500, durationDays: 45, sessions: 15 },
  { id: 'priv-10s',discipline: 'Private',   category: 'Session Pack', label: '10 Sessions (+1 free)', amount: 10000, durationDays: 30, sessions: 11 },
  // Drop-in single sessions
  { id: 'box-1s',  discipline: 'Boxing',    category: 'Drop-in', label: '1 Session', amount: 400,  durationDays: 0 },
  { id: 'mt-1s',   discipline: 'Muay Thai', category: 'Drop-in', label: '1 Session', amount: 500,  durationDays: 0 },
  { id: 'priv-1s', discipline: 'Private',   category: 'Drop-in', label: '1 Session', amount: 1000, durationDays: 0 },
];

// Quick presets the admin picks in the Extend modal: a plan name + how many days.
export const EXTEND_PLANS = [
  { label: 'Monthly',  days: 30 },
  { label: '3-Month',  days: 90 },
  { label: '6-Month',  days: 180 },
  { label: '1 Year',   days: 365 },
];
