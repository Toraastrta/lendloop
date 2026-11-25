// Runs only after the email was accepted by SMTP. Recording the id here
// (not earlier) means a failed send is retried on Convex's next attempt.
const { eventId } = $('Prepare notification').first().json;
const store = $getWorkflowStaticData('global');
store.seen = store.seen || {};
store.seen[eventId] = Date.now();
return [{ json: { ok: true, eventId } }];
