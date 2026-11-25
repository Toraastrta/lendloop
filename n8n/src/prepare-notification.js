// Drops duplicate deliveries (Convex retries are at-least-once) and builds
// the email. Seen event ids are kept for 24h in workflow static data.
const p = $input.first().json.payload;
const store = $getWorkflowStaticData('global');
store.seen = store.seen || {};
const now = Date.now();
for (const [id, at] of Object.entries(store.seen)) {
  if (now - at > 24 * 3600 * 1000) delete store.seen[id];
}

const appUrl = $env.LENDLOOP_APP_URL || 'http://localhost:3000';
const name = p.recipient.firstName;
const tool = p.loan.toolName;
const dates = `${p.loan.startDate} to ${p.loan.endDate}`;
// Declines made by the system, not the lender, say why.
const declined = {
  listing_removed: `The ${tool} listing was removed, so your booking (${dates}) is cancelled.`,
  dates_taken: `The ${tool} was lent to someone else for overlapping dates, so your request (${dates}) was closed.`,
};
const templates = {
  'loan.requested': [`New request to borrow your ${tool}`, `Hi ${name},\n\nA neighbor would like to borrow your ${tool} from ${dates}.\nApprove or decline it here: ${appUrl}/dashboard`],
  'loan.approved': [`Your request for ${tool} was approved`, `Hi ${name},\n\nGood news: your request to borrow ${tool} (${dates}) was approved.\nDetails: ${appUrl}/dashboard`],
  'loan.rejected': [`Your request for ${tool} was declined`, `Hi ${name},\n\n${declined[p.loan.reason] || `Your request to borrow ${tool} (${dates}) was declined.`} You can look for another tool here: ${appUrl}`],
  'loan.cancelled': [`A request for your ${tool} was withdrawn`, `Hi ${name},\n\nThe neighbor who asked to borrow your ${tool} (${dates}) withdrew the request. Nothing to do.`],
  'loan.returned': [`Thanks for returning ${tool}`, `Hi ${name},\n\nThe lender marked ${tool} as returned. Thanks for sharing!`],
};
const [subject, text] = templates[p.type] || [`LendLoop update for ${tool}`, `Hi ${name},\n\nThere is an update on ${tool}: ${p.loan.status}.`];

return [{
  json: {
    eventId: p.eventId,
    duplicate: Boolean(store.seen[p.eventId]),
    sendable: Boolean(p.recipient && p.recipient.email),
    to: p.recipient.email,
    subject,
    text,
  },
}];
