// The email node continues on error, so every loan reaches this node with
// either a send result or an `error`. Failed sends are reported, not lost.
const loan = $('Split overdue loans').item.json;
const err = $json.error;
return {
  json: err
    ? { loanId: loan.loanId, status: 'failed', error: String(err.message || err).slice(0, 120) }
    : { loanId: loan.loanId, status: 'sent' },
};
