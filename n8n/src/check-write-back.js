// Make partial failures loud: if any reminder failed, fail the execution
// so the error workflow alerts someone (results are already recorded).
const failed = $('Sign write-back').first().json.failed;
const res = $input.first().json;
if (failed > 0) throw new Error(`${failed} reminder(s) failed to send; recorded in Convex as reminder_failed`);
if (res.unknown > 0) throw new Error(`Convex did not recognise ${res.unknown} loan id(s)`);
return [{ json: res }];
