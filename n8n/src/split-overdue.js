// One item per overdue loan. Convex already excludes loans reminded today.
const res = $input.first().json;
const appUrl = $env.LENDLOOP_APP_URL || 'http://localhost:3000';
return (res.loans || []).map((l) => ({
  json: {
    asOf: res.asOf,
    loanId: l.loanId,
    to: l.borrower.email,
    subject: `Reminder: please return ${l.toolName}`,
    text: `Hi ${l.borrower.firstName},\n\n${l.toolName} was due back on ${l.endDate} (${l.daysOverdue} day(s) ago). Please return it to its owner, who can then mark it returned.\n\n${appUrl}/dashboard`,
  },
}));
